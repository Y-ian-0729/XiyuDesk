using Microsoft.Win32.SafeHandles;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;

namespace XiyuDesk;

internal sealed partial class NativeSessions
{
    private sealed partial class LocalIndex
    {
        private static readonly JsonDocumentOptions Strict = new() { AllowDuplicateProperties = false };
        private const int MaxLog = 32 * 1024 * 1024, MaxLine = 256 * 1024;
        private readonly record struct Stamp(uint Volume, ulong FileId, long Size, long Write, long Change)
        {
            internal double Modified => (Write - 116444736000000000L) / 10000d;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct FileInfo
        {
            internal uint Attributes, CreatedLow, CreatedHigh, AccessedLow, AccessedHigh,
                WrittenLow, WrittenHigh, Volume, SizeHigh, SizeLow, Links, IndexHigh, IndexLow;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct BasicInfo { internal long Created, Accessed, Written, Changed; internal uint Attributes; }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        private static extern SafeFileHandle CreateFileW(string path, uint access, FileShare share, IntPtr security, uint creation, uint flags, IntPtr template);
        [DllImport("kernel32.dll")]
        private static extern bool GetFileInformationByHandle(SafeFileHandle file, out FileInfo info);
        [DllImport("kernel32.dll")]
        private static extern bool GetFileInformationByHandleEx(SafeFileHandle file, int infoClass, out BasicInfo info, int size);
        [DllImport("kernel32.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
        private static extern uint GetFinalPathNameByHandleW(SafeFileHandle file, [Out] char[] value, uint size, uint flags);

        private static void Require(bool ok)
        {
            if (!ok) throw new InvalidDataException("不支持此本机会话格式。");
        }

        private static string LocalPath(string raw)
        {
            Require(Path.IsPathFullyQualified(raw));
            string path = Path.TrimEndingDirectorySeparator(Path.GetFullPath(raw));
            Require(path.Length > 3 && char.IsAsciiLetter(path[0]) && path[1] == ':' &&
                !path.AsSpan(2).Contains(':') && path.Length < 32000);
            return path;
        }

        private static Stamp Inspect(SafeFileHandle file, bool directory, int max)
        {
            Require(GetFileInformationByHandle(file, out var info));
            Require(GetFileInformationByHandleEx(file, 0, out var basic, Marshal.SizeOf<BasicInfo>()));
            Require((basic.Attributes & 0x410) == (directory ? 0x10 : 0));
            Require(directory || (info.Links == 1 && info.SizeHigh == 0 && info.SizeLow <= max));
            return new(info.Volume, ((ulong)info.IndexHigh << 32) | info.IndexLow, info.SizeLow, basic.Written, basic.Changed);
        }

        // Open the link itself, check the resolved handle, and share with active
        // log writers. Never read a new tail on the strength of a cached stamp.
        private static SafeFileHandle Open(string path, int max, out Stamp stamp, bool directory = false)
        {
            var handle = CreateFileW(path, directory ? 0x80u : 0x80000000u, FileShare.ReadWrite | FileShare.Delete,
                IntPtr.Zero, 3, 0x200000u | (directory ? 0x2000000u : 0u), IntPtr.Zero);
            try
            {
                Require(!handle.IsInvalid);
                stamp = Inspect(handle, directory, max);
                var name = new char[path.Length + 6];
                uint used = GetFinalPathNameByHandleW(handle, name, (uint)name.Length, 0);
                Require(used == path.Length + 4 && name.AsSpan(0, 4).SequenceEqual(@"\\?\") &&
                    name.AsSpan(4, path.Length).Equals(path, StringComparison.OrdinalIgnoreCase));
                return handle;
            }
            catch { handle.Dispose(); throw; }
        }

        private static void DirectoryCheck(string path)
        {
            using var handle = Open(path, 0, out _, true);
        }

        private static string Decode(string segment)
        {
            Require(segment.Length > 0 && segment[0] != '.');
            var result = new StringBuilder(segment.Length);
            for (int i = 0; i < segment.Length; i++)
            {
                char c = segment[i];
                if (c == '~')
                {
                    Require(segment.Length >= i + 5);
                    var hex = segment.AsSpan(i + 1, 4);
                    foreach (var v in hex) Require(char.IsAsciiHexDigitUpper(v));
                    result.Append((char)int.Parse(hex, NumberStyles.HexNumber, CultureInfo.InvariantCulture));
                    i += 4;
                }
                else
                {
                    Require(char.IsAsciiLetterOrDigit(c) || c is '_' or '-' or '.');
                    result.Append(c);
                }
            }
            return result.ToString();
        }

        private static void Membership(string root, HashSet<string> pinned, HashSet<string> archived)
        {
            if (!string.Equals(Path.GetFileName(root), "sessions", StringComparison.OrdinalIgnoreCase)) return;
            var storage = Path.Combine(Path.GetDirectoryName(root)!, "storages");
            var path = Path.Combine(storage, "workspace.json");
            const int max = 4 * 1024 * 1024;
            try
            {
                _ = File.GetAttributes(storage);
                DirectoryCheck(storage);
                _ = File.GetAttributes(path);
            }
            catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException) { return; }
            using var handle = Open(path, max, out var stamp);
            var bytes = new byte[checked((int)stamp.Size)];
            for (int pos = 0; pos < bytes.Length;)
            {
                int n = RandomAccess.Read(handle, bytes.AsSpan(pos), pos);
                Require(n > 0);
                pos += n;
            }
            Require(System.Text.Unicode.Utf8.IsValid(bytes));
            using var doc = JsonDocument.Parse(bytes, Strict);
            Require(stamp == Inspect(handle, false, max));
            var unit = Field(doc.RootElement, "unit");
            Require(Text(unit, "name") == "workspace" && Natural(unit, "version") is 1 or 2);
            var global = Field(doc.RootElement, "global");
            if (global.ValueKind is JsonValueKind.Undefined or JsonValueKind.Null) return;
            Require(global.ValueKind == JsonValueKind.Object);
            void Load(string name, HashSet<string> destination)
            {
                var list = Field(global, name);
                if (list.ValueKind == JsonValueKind.Undefined) return;
                foreach (var value in list.EnumerateArray())
                    destination.Add(value.GetString() ?? throw new InvalidDataException());
            }
            Load("archivedSessionIds", archived);
            Load("pinnedSessionIds", pinned);
        }

        private List<Entry> Catalog(CancellationToken token)
        {
            string dir = LocalPath(root);
            DirectoryCheck(dir);
            var pinned = new HashSet<string>();
            var archived = new HashSet<string>();
            Membership(dir, pinned, archived);
            List<Entry> files = [];
            int count = 0;
            foreach (var folder in Directory.EnumerateFileSystemEntries(dir))
            {
                token.ThrowIfCancellationRequested();
                var name = Path.GetFileName(folder);
                Require(++count <= 8192 && (name == "_no-cwd" || (name.Length is >= 5 and <= 255 &&
                    name.StartsWith("--", StringComparison.Ordinal) && name.EndsWith("--", StringComparison.Ordinal) &&
                    name.All(c => char.IsAsciiLetterOrDigit(c) || c is '.' or '_' or '~' or '-'))));
                DirectoryCheck(folder);
                foreach (var sub in Directory.EnumerateFileSystemEntries(folder))
                {
                    token.ThrowIfCancellationRequested();
                    Require(++count <= 8192);
                    DirectoryCheck(sub);
                    string key = Decode(Path.GetFileName(sub));
                    if (archived.Contains(key)) continue;
                    string? path = null;
                    int inner = 0;
                    foreach (var file in Directory.EnumerateFileSystemEntries(sub))
                    {
                        token.ThrowIfCancellationRequested();
                        Require(++inner <= 256);
                        var leaf = Path.GetFileName(file);
                        if (leaf == "session.v4.jsonl") path = file;
                        else if (leaf.StartsWith("session.", StringComparison.Ordinal) &&
                            (leaf.EndsWith(".jsonl", StringComparison.Ordinal) || leaf.EndsWith(".jsonl.zstd", StringComparison.Ordinal)))
                            Require(leaf is "session.jsonl" or "session.v1.jsonl" or "session.v2.jsonl" or "session.v3.jsonl");
                    }
                    if (path == null) throw new InvalidDataException();
                    using var handle = Open(path, MaxLog, out var stamp);
                    files.Add(new(key, path, stamp, pinned.Contains(key)));
                }
            }
            return files.OrderByDescending(x => x.Stamp.Write).ThenBy(x => x.Path, StringComparer.CurrentCulture).ToList();
        }

        private static (Project? Meta, History? Detail) ProjectLog(Entry file, string id, string revision, bool active, CancellationToken token)
        {
            using var handle = Open(file.Path, MaxLog, out var start);
            Require(start == file.Stamp);
            long remaining = start.Size;
            byte[] buffer = new byte[Math.Min(65536, (int)remaining)];
            int tail = 0, count = 0;
            var projection = new Projection(active);
            while (remaining > 0)
            {
                token.ThrowIfCancellationRequested();
                if (tail == buffer.Length)
                {
                    Require(tail < MaxLine);
                    Array.Resize(ref buffer, Math.Min(MaxLine, tail * 2));
                }
                int read = RandomAccess.Read(handle, buffer.AsSpan(tail, (int)Math.Min(buffer.Length - tail, remaining)), start.Size - remaining);
                Require(read > 0);
                remaining -= read;
                int used = tail + read, pos = 0;
                while (pos < used)
                {
                    int end = Array.IndexOf(buffer, (byte)10, pos, used - pos);
                    if (end < 0) break;
                    if ((count & 63) == 0) token.ThrowIfCancellationRequested();
                    Require(end != pos && count <= 20000);
                    var line = buffer.AsMemory(pos, end - pos);
                    if (line.Span.StartsWith(Encoding.UTF8.Preamble)) line = line[3..];
                    Require(System.Text.Unicode.Utf8.IsValid(line.Span));
                    using var doc = JsonDocument.Parse(line, Strict);
                    if (count++ == 0) projection.Header(doc.RootElement, file.Key);
                    else projection.Add(doc.RootElement);
                    pos = end + 1;
                }
                tail = used - pos;
                if (tail > 0 && pos > 0) Buffer.BlockCopy(buffer, pos, buffer, 0, tail);
            }
            var after = Inspect(handle, false, MaxLog);
            Require(count != 0 && (after.Size > start.Size || start == after));
            return projection.Finish(id, revision, Star(file.Key), file.Stamp.Modified, tail != 0);
        }
    }
}
