using System.IO.Compression;
using System.IO.MemoryMappedFiles;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace XiyuDesk;

internal sealed partial class NativeSessions
{
    private bool ArchiveMode => initial == -2;
    [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
    internal Func<Form?>? PickOwner { private get; set; }
    private bool importing;
    private const int LogLimit = 8 * 1024 * 1024;
    private sealed record ArchiveCopy(MemoryStream Data, List<Row> Notes);
    private sealed record ArchiveHeader(Project Project);
    private sealed record ArchiveDetail(History Detail);
    private readonly Dictionary<string, ArchiveCopy> archives = [];

    private void ChooseArchive()
    {
        if (!ArchiveMode || importing || leaving) return;
        using var picker = new OpenFileDialog
        {
            Filter = "DSH 会话导出 (*.jsonl, *.zip)|*.jsonl;*.zip",
            Title = "导入本地 DSH 会话",
            CheckFileExists = true, Multiselect = true, RestoreDirectory = true, AddToRecent = false
        };
        using var owner = PickOwner?.Invoke();
        if (picker.ShowDialog((IWin32Window?)owner ?? this) == DialogResult.OK && !IsDisposed)
            _ = ImportFiles(picker.FileNames);
    }

    private void ClearArchive()
    {
        if (!ArchiveMode || importing) return;
        foreach (var copy in archives.Values) copy.Data.Dispose();
        archives.Clear();
        projects = [];
        history = null;
        chosen = null;
        edited = false;
        drafts.Clear();
        draftProjects.Clear();
        search.Clear();
        issue = null;
        stateIndex = 0;
        Pick(null);
    }

    private async Task ImportFiles(string[] files)
    {
        if (!ArchiveMode || importing || leaving || files.Length == 0) return;
        importing = true;
        RefreshActions();
        var errors = new List<string>();
        try
        {
            foreach (var file in files)
            {
                if (archives.Count >= 16)
                {
                    errors.Add("每次最多打开 16 个会话，请先清空已导入的记录。");
                    break;
                }
                try
                {
                    var data = await ImportLog(file);
                    var header = await DecodeArchive<ArchiveHeader>(data);
                    if (IsDisposed) return;
                    string id = Guid.NewGuid().ToString();
                    archives.Add(id, new(data, []));
                    projects = [.. projects, header.Project with { Bookmark = id, Id = id }];
                }
                catch (Exception)
                {
                    if (IsDisposed) return;
                    errors.Add(Path.GetFileName(file) + " · 无法导入，请检查导出格式、公开状态和大小。");
                }
            }
        }
        finally { importing = false; }
        if (IsDisposed) return;
        Pick(null);
        if (errors.Count > 0) Dialog("部分文件无法导入", string.Join("\n", errors));
    }

    private async Task<MemoryStream> ImportLog(string file)
    {
        await EnsureReadEndpoint();
        bool zip = string.Equals(Path.GetExtension(file), ".zip", StringComparison.OrdinalIgnoreCase);
        if (!zip && !string.Equals(Path.GetExtension(file), ".jsonl", StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException();
        using var source = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read, 4096, true);
        if (source.Length < 1 || source.Length > (zip ? 64 * 1024 * 1024 : LogLimit))
            throw new InvalidDataException();
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        timeout.CancelAfter(TimeSpan.FromSeconds(30));
        using var log = zip ? await Task.Run(() => ReadZip(source), timeout.Token).ConfigureAwait(false) : null;
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/native/archive");
        request.Headers.Add("x-xiyu-sync", key);
        request.Content = new StreamContent((Stream?)log ?? source);
        request.Content.Headers.ContentType = new("application/octet-stream");
        using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token)
            .ConfigureAwait(false);
        response.EnsureSuccessStatusCode();
        if (!response.Content.Headers.ContentEncoding.Contains("gzip")) throw new InvalidDataException();
        var data = new MemoryStream();
        await response.Content.CopyToAsync(data, timeout.Token).ConfigureAwait(false);
        return data;
    }

    // Keep inactive snapshots compressed in memory. Switching projects never
    // reopens the original file and does not contact any service.
    private static Task<T> DecodeArchive<T>(MemoryStream data) => Task.Run(() =>
    {
        using var input = new MemoryStream(data.GetBuffer(), 0, (int)data.Length, false);
        using var stream = new GZipStream(input, CompressionMode.Decompress);
        return JsonSerializer.Deserialize<T>(stream, Json) ?? throw new JsonException();
    });

    private async void OpenArchive(Project p)
    {
        if (importing || !archives.TryGetValue(p.Id, out var copy)) return;
        importing = true;
        thread = true;
        RefreshActions();
        try
        {
            var item = await DecodeArchive<ArchiveDetail>(copy.Data);
            if (IsDisposed || chosen != p.Id) return;
            var h = item.Detail;
            history = h with
            {
                Id = p.Id,
                Summary = h.Events.LastOrDefault(r => r.Kind == "ai")?.Body ?? h.Summary,
                Events = copy.Notes.Count > 0 ? [.. h.Events, .. copy.Notes] : h.Events
            };
        }
        catch (Exception) { issue = "无法打开本次导入，请重新选取文件"; }
        finally
        {
            importing = false;
            if (!IsDisposed) Present(true);
        }
    }

    private void AppendNote(string text)
    {
        if (history == null || text.Length > 1800 || !archives.TryGetValue(history.Id, out var copy)) return;
        int index = Array.FindIndex(history.Nodes, n => n.Title == step);
        var row = new Row(DateTime.Now.ToString("HH:mm"), "me", index, text, "本地备注");
        copy.Notes.Add(row);
        history = history with { Events = [.. history.Events, row] };
        edited = true;
        draft.Clear();
        notice = "备注仅暂存于本次导入";
        ShowThread(null);
    }

    // Mirrors web/archive.js. Scan the central directory in a read-only view
    // without materialising ZIP attachments, paths or an entire 64 MiB export.
    private static MemoryStream ReadZip(FileStream file)
    {
        using var mapped = MemoryMappedFile.CreateFromFile(file, null, 0, MemoryMappedFileAccess.Read,
            HandleInheritability.None, true);
        using var view = mapped.CreateViewAccessor(0, file.Length, MemoryMappedFileAccess.Read);
        int U16(long at) => view.ReadUInt16(at);
        long U32(long at) => view.ReadUInt32(at);
        string Name(long at, int length)
        {
            if (length > 40) return "";
            byte[] buffer = new byte[length];
            view.ReadArray(at, buffer, 0, length);
            return Encoding.UTF8.GetString(buffer);
        }
        static void Check(bool ok) { if (!ok) throw new InvalidDataException(); }
        long end = file.Length - 22, min = Math.Max(0, end - 65535);
        while (end >= min && (U32(end) != 0x06054b50 || end + 22 + U16(end + 20) != file.Length)) end--;
        Check(end >= min && U32(end + 4) == 0 && U16(end + 8) == U16(end + 10));
        int count = U16(end + 10);
        long dir = U32(end + 16), at = dir, found = -1;
        Check(count <= 8192 && dir + U32(end + 12) == end);
        for (int i = 0; i < count; i++)
        {
            Check(at + 46 <= end && U32(at) == 0x02014b50);
            int n = U16(at + 28);
            long next = at + 46 + n + U16(at + 30) + U16(at + 32);
            Check(next <= end);
            if (Regex.IsMatch(Name(at + 46, n), @"\Asession(?:\.v[0-9]+)?\.jsonl\z"))
            {
                Check(found < 0);
                found = at;
            }
            at = next;
        }
        Check(at == end && found >= 0);
        long offset = U32(found + 42), size = U32(found + 24), length = U32(found + 20);
        int method = U16(found + 10);
        Check(size is > 0 and <= LogLimit && (U16(found + 8) & 1) == 0 && method is 0 or 8 &&
            offset + 30 <= dir && U32(offset) == 0x04034b50 && U16(offset + 8) == method);
        int localName = U16(offset + 26);
        long start = offset + 30 + localName + U16(offset + 28);
        Check(length > 0 && start + length <= dir && (method != 0 || length == size) &&
            Name(offset + 30, localName) == Name(found + 46, U16(found + 28)));
        using var slice = mapped.CreateViewStream(start, length, MemoryMappedFileAccess.Read);
        using var inflate = method == 8 ? new DeflateStream(slice, CompressionMode.Decompress) : null;
        Stream payload = (Stream?)inflate ?? slice;
        var bytes = new byte[size];
        payload.ReadExactly(bytes);
        Check(payload.ReadByte() == -1);
        uint crc = uint.MaxValue;
        foreach (byte b in bytes)
        {
            crc ^= b;
            for (int bit = 0; bit < 8; bit++)
                crc = (crc >> 1) ^ ((crc & 1) == 0 ? 0u : 0xedb88320u);
        }
        Check(~crc == U32(found + 16));
        return new MemoryStream(bytes, false);
    }
}
