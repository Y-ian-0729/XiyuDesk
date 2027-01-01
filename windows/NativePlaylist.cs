using System.Text.Json;

namespace XiyuDesk;

internal sealed partial class WindowSettings
{
    // Only reorder or remove identities present in the validated local queue.
    // New files always receive fresh IDs. Never put input paths into the list.
    internal byte[] UpdatePlaylist(byte[]? expected, string[] retained, string[] files, CancellationToken cancel)
    {
        if (retained.Length + files.Length > 300 || retained.Distinct().Count() != retained.Length)
            throw new InvalidDataException();
        var previous = expected == null ? new LocalQueue([], 0, 0) : LocalQueue.Read(expected);
        var byId = previous.Files.ToDictionary(t => t.Id);
        var list = retained.Select(id => byId.TryGetValue(id, out var item) ? item : throw new InvalidDataException()).ToList();
        long total = list.Sum(t => t.Size);
        string? playing = previous.Files.ElementAtOrDefault(previous.Index)?.Id;
        Validate(background);
        Directory.CreateDirectory(directory);
        using var home = DesktopOrganizer.PinLocalData(directory, true);
        string media = Path.Combine(directory, "media-v1");
        Directory.CreateDirectory(media);
        using var folder = DesktopOrganizer.PinLocalData(media, true);
        var created = new List<string>();
        string Blob(string id) => Path.Combine(media, $"music-{id}.bin");
        static void Cleanup(string path)
        {
            try { DesktopOrganizer.PinLocalData(path).Dispose(); File.Delete(path); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or System.Security.SecurityException) { }
        }
        try
        {
            byte[]? buffer = null;
            foreach (var path in files)
            {
                cancel.ThrowIfCancellationRequested();
                if (!Path.IsPathFullyQualified(path) || Path.GetPathRoot(path)?.Length != 3 ||
                    path != Path.GetFullPath(path) || path.AsSpan(2).Contains(':')) throw new InvalidDataException();
                using var parent = DesktopOrganizer.PinExportFolder(Path.GetDirectoryName(path)!);
                using var file = new FileStream(DesktopOrganizer.PinLocalData(path), FileAccess.Read);
                var track = new LocalTrack(Guid.NewGuid().ToString("D"), Path.GetFileName(path), "", file.Length);
                if (!track.Valid || track.ContentType == null || (total += track.Size) > 1073741824)
                    throw new InvalidDataException();
                var blob = Blob(track.Id);
                using var output = new FileStream(blob, FileMode.CreateNew, FileAccess.Write, FileShare.None);
                created.Add(blob);
                buffer ??= new byte[65536];
                int count;
                while ((count = file.Read(buffer)) != 0)
                {
                    cancel.ThrowIfCancellationRequested();
                    output.Write(buffer, 0, count);
                }
                if (output.Length != track.Size) throw new IOException();
                output.Flush(true);
                list.Add(track with { Type = track.ContentType });
            }
            int index = list.FindIndex(t => t.Id == playing);
            var next = new LocalQueue(list.ToArray(), Math.Max(0, index), index < 0 ? 0 : previous.Position);
            var bytes = JsonSerializer.SerializeToUtf8Bytes(next, LocalQueue.Json);
            if (bytes.Length > 512 * 1024) throw new InvalidDataException();
            LocalQueue.Read(bytes);
            cancel.ThrowIfCancellationRequested();
            // Only the short final commit contends with a player saving its position.
            using var guard = DesktopOrganizer.LockLocalData(Path.Combine(media, "music.lock"));
            if (!Playlist().AsSpan().SequenceEqual(expected)) throw new IOException();
            WriteAtomic(Path.Combine(media, "music.json"), bytes, expected != null);
            created.Clear();
            foreach (var removed in byId.Keys.Except(retained)) Cleanup(Blob(removed));
            return bytes;
        }
        finally { foreach (var path in created) Cleanup(path); }
    }
}

internal sealed class NativePlaylist : UserControl, INativePanel
{
    private readonly WindowSettings settings;
    private readonly Func<Form?> owner;
    private readonly Action changed;
    private readonly ListBox list = new() { Dock = DockStyle.Fill, Font = NativeUi.Face, BackColor = NativeUi.Top,
        ForeColor = Color.White, BorderStyle = BorderStyle.None, IntegralHeight = false, AccessibleName = "本地播放列表" };
    private readonly Label status = new() { Dock = DockStyle.Bottom, Height = 52, ForeColor = NativeUi.Accent,
        TextAlign = ContentAlignment.MiddleLeft };
    private readonly FlowLayoutPanel tools = new() { Dock = DockStyle.Top, Height = 48 };
    private readonly CancellationTokenSource exit = new();
    private byte[]? original;
    private LocalQueue queue = new([], 0, 0);
    private bool busy, loaded, confirming;
    public bool CanLeave => !busy;
    public void SetPaused(bool value) { }

    internal NativePlaylist(WindowSettings settings, Func<Form?> dialogOwner, Action changed)
    {
        this.settings = settings;
        owner = dialogOwner;
        this.changed = changed;
        Padding = new(16);
        BackColor = Color.FromArgb(11, 25, 41);
        tools.Controls.AddRange([NativeUi.Button("＋ 添加音乐", 116, Pick, true),
            NativeUi.Button("上移", 76, () => MoveTrack(-1)), NativeUi.Button("下移", 76, () => MoveTrack(1)),
            NativeUi.Button("移除", 82, () => MoveTrack(0)), NativeUi.Button("重新读取", 98, () => Run(null, [], -1))]);
        list.SelectedIndexChanged += (_, _) => { if (confirming) Describe(); };
        Controls.AddRange([list, status, tools]);
        Load += (_, _) => Run(null, [], -1);
    }

    private void Describe()
    {
        confirming = false;
        status.Text = $"{queue.Files.Length} / 300 首     ·     {queue.Files.Sum(t => t.Size) / 1048576d:F1} / 1024 MiB     ·     单首上限 128 MiB     ·     更改自动保存";
    }

    private void Pick()
    {
        if (busy || !loaded) return;
        using var dialog = new OpenFileDialog { Title = "添加本地音乐", Multiselect = true, CheckFileExists = true,
            DereferenceLinks = false, RestoreDirectory = true, Filter = "音频文件|*.mp3;*.aac;*.flac;*.wav;*.m4a;*.ogg;*.opus;*.weba" };
        busy = true;
        try
        {
            using var detached = owner();
            if (dialog.ShowDialog(detached ?? FindForm()) != DialogResult.OK || IsDisposed) return;
        }
        catch (Exception) { status.Text = "暂时无法打开文件选择器。"; return; }
        finally { busy = false; }
        Run(queue.Files.Select(t => t.Id).ToArray(), dialog.FileNames, queue.Files.Length);
    }

    private void MoveTrack(int offset)
    {
        int i = list.SelectedIndex;
        if (!loaded || busy || i < 0 || i + offset < 0 || i + offset >= queue.Files.Length) return;
        var order = queue.Files.Select(t => t.Id).ToList();
        if (offset == 0)
        {
            if (!confirming)
            {
                confirming = true;
                status.Text = "再次点击「移除」以删除工作台中的本地副本，原始文件保留。";
                return;
            }
            order.RemoveAt(i);
        }
        else (order[i], order[i + offset]) = (order[i + offset], order[i]);
        Run(order.ToArray(), [], i + offset);
    }

    private async void Run(string[]? order, string[] files, int selection)
    {
        if (busy) return;
        busy = true;
        confirming = false;
        list.Enabled = tools.Enabled = false;
        status.Text = order == null ? "正在读取播放列表…" : "正在保存播放列表…";
        try
        {
            var token = exit.Token;
            var bytes = await Task.Run(() => order == null ? settings.Playlist() :
                settings.UpdatePlaylist(original, order, files, token), token);
            if (IsDisposed || token.IsCancellationRequested) return;
            queue = bytes == null ? new([], 0, 0) : LocalQueue.Read(bytes);
            original = bytes;
            loaded = true;
            list.BeginUpdate();
            list.Items.Clear();
            int n = 0;
            foreach (var song in queue.Files)
                list.Items.Add($"  {++n:D2}       {song.Name}      ·      {song.Size / 1048576d:F1} MiB");
            if (n > 0) list.SelectedIndex = selection < 0 ? queue.Index : Math.Min(n - 1, selection);
            list.EndUpdate();
            Describe();
            if (order != null) changed();
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidDataException or JsonException or
            System.Security.SecurityException or OperationCanceledException or ArgumentException or NotSupportedException)
        {
            if (!IsDisposed) status.Text = "请检查音频格式、路径及大小。列表可能已被其他窗口更新，请重新读取。";
        }
        finally
        {
            busy = false;
            if (!IsDisposed)
            {
                tools.Enabled = true;
                list.Enabled = loaded;
                for (int i = 0; i < 4; i++) tools.Controls[i].Enabled = loaded;
            }
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !IsDisposed) { exit.Cancel(); exit.Dispose(); }
        base.Dispose(disposing);
    }
}
