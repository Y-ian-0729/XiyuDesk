using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Win32.SafeHandles;

namespace XiyuDesk;

// The WebView receives only a short-lived plan and opaque handles. Neither the
// bridge nor the journal can choose a source folder or a destination path.
internal sealed class DesktopOrganizer(string desktopPath, string stateDirectory)
{
    public sealed record Item(string Id, string Name, string Category, long Size);
    public sealed record UndoInfo(string Token, int Count);
    public sealed record Plan(string Token, List<Item> Files, int Skipped, UndoInfo? Undo);
    public sealed record Outcome(int Moved, int Skipped, UndoInfo? Undo);

    private sealed record Identity(uint Volume, ulong Index);
    private sealed record Entry(string Name, Identity Identity, long Size, ulong Created, ulong Written);
    private sealed record Batch(string Token, List<Entry> Entries);
    private sealed record History(int Version, Identity Desktop, List<Batch> Batches)
    {
        internal UndoInfo? Latest => Batches.LastOrDefault() is { } b ? new(b.Token, b.Entries.Count) : null;
    }

    private sealed record Selection(string Token, Identity Desktop, long Created, Dictionary<string, Entry> Files);
    private Selection? selection;
    private readonly object gate = new();
    private const string Destination = "汐屿整理";
    private const int Limit = 1000;
    private const int JournalLimit = 16 * 1024 * 1024;
    private static readonly JsonSerializerOptions Json = new() { UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow };
    private static string Token() => Guid.NewGuid().ToString("N");
    private static InvalidOperationException Expired() => new("整理清单已失效，请重新预览。");
    private static InvalidOperationException Damaged() => new("无法验证整理记录，请检查本地记录和桌面位置。");

    private static string? Category(string name)
    {
        if (string.IsNullOrWhiteSpace(name) || name.Length > 255 || name.StartsWith('.') ||
            name.StartsWith("~$", StringComparison.Ordinal) || name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
            name.Any(c => char.GetUnicodeCategory(c) == System.Globalization.UnicodeCategory.Format))
            return null;
        var stem = name.Split('.')[0].TrimEnd().ToUpperInvariant();
        if (stem is "NUL" or "CON" or "PRN" or "AUX" or "CONIN$" or "CONOUT$" ||
            (stem.Length == 4 && (stem.StartsWith("COM", StringComparison.Ordinal) ||
            stem.StartsWith("LPT", StringComparison.Ordinal)) && "0123456789¹²³".Contains(stem[3]))) return null;
        return Path.GetExtension(name).ToLowerInvariant() switch
        {
            ".txt" or ".md" or ".pdf" or ".doc" or ".docx" or ".odt" or ".rtf" or ".wps" or ".epub" => "文档",
            ".xls" or ".xlsx" or ".csv" or ".tsv" or ".ods" or ".et" => "表格",
            ".ppt" or ".pptx" or ".odp" or ".dps" => "演示",
            ".jpg" or ".jpeg" or ".png" or ".bmp" or ".gif" or ".webp" or ".heic" or ".avif" or
                ".tiff" or ".tif" or ".ico" or ".heif" or ".raw" => "图片",
            ".mp3" or ".wav" or ".m4a" or ".flac" or ".aac" or ".ogg" or ".wma" or ".opus" => "音频",
            ".mp4" or ".mkv" or ".mov" or ".avi" or ".webm" or ".wmv" or ".flv" or ".m4v" => "视频",
            ".zip" or ".7z" or ".rar" or ".tar" or ".gz" or ".bz2" or ".xz" => "压缩包",
            ".svg" or ".psd" or ".ai" or ".fig" or ".sketch" or ".blend" or ".dwg" => "设计",
            ".cs" or ".cpp" or ".c" or ".h" or ".hpp" or ".java" or ".rs" or ".go" or
                ".json" or ".yaml" or ".yml" or ".css" or ".sql" => "代码",
            _ => null
        };
    }

    public Plan Preview() => WithJournal((desktop, history, _) =>
    {
        selection = null;
        var files = new Dictionary<string, Entry>();
        var items = new List<Item>();
        var skipped = 0;
        foreach (var path in Directory.EnumerateFileSystemEntries(desktop))
        {
            var name = Path.GetFileName(path);
            if (name.Equals(Destination, StringComparison.OrdinalIgnoreCase)) continue;
            if (files.Count < Limit && Category(name) is { } category && ReadEntry(path) is { } entry)
            {
                string id = Token();
                files.Add(id, entry);
                items.Add(new(id, name, category, entry.Size));
            }
            else skipped++;
        }
        selection = new(Token(), history.Desktop, Environment.TickCount64, files);
        return new Plan(selection.Token, items, skipped, history.Latest);
    });

    public Outcome Apply(string token, string[] ids) => WithJournal((desktop, history, journal) =>
    {
        var plan = selection;
        if (plan == null || token != plan.Token || plan.Desktop != history.Desktop ||
            Environment.TickCount64 - plan.Created > 900_000 || ids is not { Length: > 0 and <= Limit } ||
            ids.Distinct(StringComparer.Ordinal).Count() != ids.Length || ids.Any(id => id == null || !plan.Files.ContainsKey(id)))
            throw Expired();
        selection = null;
        var batch = new Batch(Token(), ids.Select(id => plan.Files[id]).ToList());
        history.Batches.Add(batch);
        // Flush intent before the first rename. On restart, unexecuted moves are
        // distinguished from completed moves by the original Windows file ID.
        Save(journal, history);
        var failed = batch.Entries.RemoveAll(entry => !Move(desktop, entry, undo: false));
        if (batch.Entries.Count == 0) history.Batches.Remove(batch);
        Save(journal, history);
        return new Outcome(ids.Length - failed, failed, history.Latest);
    });

    public Outcome Undo(string token) => WithJournal((desktop, history, journal) =>
    {
        if (history.Batches.LastOrDefault() is not { } batch || token != batch.Token) throw Expired();
        selection = null;
        var restored = batch.Entries.RemoveAll(entry => Move(desktop, entry, undo: true));
        if (batch.Entries.Count == 0) history.Batches.Remove(batch);
        Save(journal, history);
        return new Outcome(restored, batch.Entries.Count, history.Latest);
    });

    private T WithJournal<T>(Func<string, History, string, T> action)
    {
        lock (gate)
        {
            try
            {
                var desktop = LocalPath(desktopPath);
                var state = LocalPath(stateDirectory);
                if (state.Equals(desktop, StringComparison.OrdinalIgnoreCase) ||
                    state.StartsWith(desktop + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                    throw new IOException();
                using var pins = new DirectoryPins();
                var identity = pins.Pin(desktop, create: false);
                pins.Pin(state, create: true);
                using var exclusive = Open(Path.Combine(state, "organizer.lock"), exclusive: true);
                var journal = Path.Combine(state, "organizer-v1.json");
                var history = Load(journal, identity);
                // Handles a crash on either side of a rename, including Undo.
                while (history.Batches.LastOrDefault() is { } last)
                {
                    last.Entries.RemoveAll(e => ReadEntry(Path.Combine(desktop, e.Name))?.Identity == e.Identity);
                    if (last.Entries.Count != 0) break;
                    history.Batches.RemoveAt(history.Batches.Count - 1);
                }
                return action(desktop, history, journal);
            }
            catch (JsonException) { throw Damaged(); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
            {
                throw new InvalidOperationException("无法安全访问桌面或整理记录，请检查目录、权限和其他正在运行的窗口。");
            }
        }
    }

    private static string LocalPath(string path)
    {
        if (string.IsNullOrEmpty(path) || !Path.IsPathFullyQualified(path) || path.StartsWith('\\'))
            throw new IOException();
        path = Path.TrimEndingDirectorySeparator(Path.GetFullPath(path));
        var root = Path.GetPathRoot(path)!;
        if (path == root || root.Length != 3 || !char.IsAsciiLetter(root[0]) ||
            new DriveInfo(root).DriveType != DriveType.Fixed)
            throw new IOException();
        return path;
    }

    private static History Load(string path, Identity identity)
    {
        if (!Path.Exists(path)) return new History(1, identity, []);
        using var file = new FileStream(Open(path, read: true), FileAccess.Read);
        if (file.Length > JournalLimit) throw Damaged();
        var history = JsonSerializer.Deserialize<History>(file, Json);
        if (history is not { Version: 1, Batches: not null } || identity != history.Desktop) throw Damaged();
        foreach (var batch in history.Batches)
        {
            if (batch?.Entries is not { Count: > 0 and <= Limit } || !Guid.TryParseExact(batch.Token, "N", out _) ||
                batch.Entries.Select(e => e?.Name).Distinct(StringComparer.Ordinal).Count() != batch.Entries.Count ||
                batch.Entries.Any(e => e?.Identity == null || e.Identity.Volume != identity.Volume ||
                    e.Size < 0 || Category(e.Name) == null))
                throw Damaged();
        }
        return history;
    }

    private static void Save(string path, History history)
    {
        byte[] data = JsonSerializer.SerializeToUtf8Bytes(history, Json);
        if (data.Length > JournalLimit) throw new InvalidOperationException("整理记录已满，请先撤销之前的批次。");
        var stage = path + "." + Token() + ".tmp";
        using (var file = new FileStream(stage, FileMode.CreateNew, FileAccess.Write, FileShare.None))
        {
            file.Write(data);
            file.Flush(flushToDisk: true);
        }
        // Only our own journal is replaced. User files are renamed without overwrite.
        File.Move(stage, path, overwrite: true);
    }

    private static Entry? ReadEntry(string path)
    {
        try
        {
            using var source = Open(path, moving: true);
            return Describe(source, path);
        }
        catch (IOException) { return null; }
    }

    private static Entry Describe(SafeFileHandle handle, string path)
    {
        var info = Inspect(handle);
        return new Entry(Path.GetFileName(path), info.Key, (long)Combine(info.SizeHigh, info.SizeLow),
            Combine(info.CreatedHigh, info.CreatedLow), Combine(info.WrittenHigh, info.WrittenLow));
    }

    private static bool Move(string desktop, Entry entry, bool undo)
    {
        try
        {
            var root = Path.Combine(desktop, Destination);
            var folder = Path.Combine(root, Category(entry.Name)!);
            var original = Path.Combine(desktop, entry.Name);
            var sorted = Path.Combine(folder, entry.Name);
            using var pins = new DirectoryPins();
            void GuardDestination()
            {
                pins.Child(root, create: !undo);
                pins.Child(folder, create: !undo);
            }
            if (undo) GuardDestination();
            var from = undo ? sorted : original;
            var to = undo ? original : sorted;
            using var source = Open(from, moving: true);
            if (Describe(source, from) != entry) return false;
            if (!undo) GuardDestination();

            // FILE_RENAME_INFO has two pointer-sized slots (flags + padding, root),
            // then a DWORD name length and a UTF-16 path. Both slots remain zero:
            // no replacement, absolute destination. Rename the *checked handle*.
            int lengthOffset = IntPtr.Size * 2;
            var name = Encoding.Unicode.GetBytes(to);
            byte[] buffer = new byte[lengthOffset + 4 + name.Length + 2];
            BitConverter.TryWriteBytes(buffer.AsSpan(lengthOffset), name.Length);
            name.CopyTo(buffer, lengthOffset + 4);
            const int FileRenameInfo = 3;
            return SetFileInformationByHandle(source, FileRenameInfo, buffer, (uint)buffer.Length);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return false; }
    }

    // Hold each ancestor without delete sharing. Inspect one component at a
    // time, opening the reparse point itself instead of following it.
    private sealed class DirectoryPins : IDisposable
    {
        private readonly List<SafeFileHandle> handles = [];
        public Identity Pin(string path, bool create)
        {
            var root = Path.GetPathRoot(path)!;
            string current = root;
            foreach (var component in path[root.Length..].Split(Path.DirectorySeparatorChar))
            {
                current = Path.Combine(current, component);
                Child(current, create);
            }
            return Inspect(handles[^1]).Key;
        }

        public void Child(string path, bool create)
        {
            if (create) Directory.CreateDirectory(path);
            handles.Add(Open(path, directory: true));
        }

        public void Dispose()
        {
            foreach (var handle in handles) handle.Dispose();
        }
    }

    // For a native save dialog destination, do not follow directory links.
    internal static IDisposable PinExportFolder(string path) => PinFolder(path, out _);

    internal static IDisposable PinFolder(string path, out string identity)
    {
        var pins = new DirectoryPins();
        try
        {
            var key = pins.Pin(path, create: false);
            identity = $"{key.Volume:x8}{key.Index:x16}";
            return pins;
        }
        catch
        {
            pins.Dispose();
            throw;
        }
    }

    // Reuse the same no-follow, single-link file checks for local data.
    internal static SafeFileHandle PinLocalData(string path, bool directory = false) =>
        Open(path, directory: directory, read: !directory);

    // Keep the compare-and-replace operation atomic across desktop sessions
    // that share the same local profile. Refuse a linked or redirected lock.
    internal static SafeFileHandle LockLocalData(string path) => Open(path, exclusive: true);

    private static SafeFileHandle Open(string path, bool directory = false, bool moving = false,
        bool exclusive = false, bool read = false)
    {
        const uint ReadAttributes = 0x80, RenameAccess = 0x10000, GenericRead = 0x80000000;
        const uint OpenExisting = 3, OpenAlways = 4, OpenReparsePoint = 0x200000, BackupSemantics = 0x2000000;
        var access = ReadAttributes | (moving ? RenameAccess : 0) | (read || exclusive ? GenericRead : 0);
        var share = exclusive ? FileShare.None : directory ? FileShare.ReadWrite : FileShare.Read;
        var handle = CreateFileW(path, access, share, IntPtr.Zero, exclusive ? OpenAlways : OpenExisting,
            OpenReparsePoint | (directory ? BackupSemantics : 0), IntPtr.Zero);
        try
        {
            var info = Inspect(handle);
            const FileAttributes skip = FileAttributes.Hidden | FileAttributes.System | FileAttributes.Offline |
                FileAttributes.Temporary | FileAttributes.Device | FileAttributes.ReadOnly;
            if ((info.Attributes & FileAttributes.ReparsePoint) != 0 ||
                info.Attributes.HasFlag(FileAttributes.Directory) != directory ||
                (!directory && ((info.Attributes & skip) != 0 || info.Links != 1)))
                throw new IOException();
            return handle;
        }
        catch
        {
            handle.Dispose();
            throw;
        }
    }

    private static FileInfoNative Inspect(SafeFileHandle handle)
    {
        if (handle.IsInvalid || !GetFileInformationByHandle(handle, out var info) || info.Key.Index == 0)
            throw new IOException();
        return info;
    }

    private static ulong Combine(uint high, uint low) => ((ulong)high << 32) | low;

    [StructLayout(LayoutKind.Sequential)]
    private struct FileInfoNative
    {
        internal FileAttributes Attributes;
        internal uint CreatedLow, CreatedHigh, AccessLow, AccessHigh, WrittenLow, WrittenHigh;
        internal uint Volume, SizeHigh, SizeLow, Links, IndexHigh, IndexLow;
        internal readonly Identity Key => new(Volume, Combine(IndexHigh, IndexLow));
    }

    [DllImport("kernel32.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
    private static extern SafeFileHandle CreateFileW(string path, uint access, FileShare share, IntPtr security,
        uint disposition, uint flags, IntPtr template);

    [DllImport("kernel32.dll", ExactSpelling = true)]
    private static extern bool GetFileInformationByHandle(SafeFileHandle file, out FileInfoNative info);

    [DllImport("kernel32.dll", ExactSpelling = true)]
    private static extern bool SetFileInformationByHandle(SafeFileHandle file, int informationClass,
        byte[] buffer, uint size);
}
