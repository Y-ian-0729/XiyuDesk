using System.Text.Json;
using System.Text.Json.Serialization;
using Windows.Media.Core;
using Windows.Media.Playback;
using Windows.Storage.Streams;

namespace XiyuDesk;

// This is the existing playlist, never a second copy of the user's library.
// The player is created on Play only. A UUID is the only permitted blob name.
internal sealed record LocalTrack(string Id, string Name, string Type, long Size)
{
    internal bool Valid => Id is { Length: 36 } && Guid.TryParseExact(Id, "D", out var guid) &&
        guid.ToString("D") == Id && Id[14] == '4' && "89ab".Contains(Id[19]) &&
        Size is > 0 and <= 134217728 && Name is { Length: > 0 and <= 255 } &&
        !Name.Any(c => c < 32 || c is '/' or '\\' or ':') && Type is { Length: <= 96 } &&
        (Type.StartsWith("audio/", StringComparison.OrdinalIgnoreCase) &&
            Type.Length > 6 && Type.Skip(6).All(c => char.IsAsciiLetterOrDigit(c) || ".+_-".Contains(c)) ||
         Type is "" or "application/octet-stream" or "application/ogg" or "video/mp4" or "video/webm" &&
         ContentType != null);

    internal string? ContentType => Path.GetExtension(Name).ToLowerInvariant() switch
    {
        ".mp3" => "audio/mpeg", ".aac" => "audio/aac", ".flac" => "audio/flac", ".wav" => "audio/wav",
        ".m4a" => "audio/mp4", ".ogg" or ".opus" => "audio/ogg", ".weba" => "audio/webm",
        _ => null
    };
}

internal sealed record LocalQueue(LocalTrack[] Files, int Index, double Position)
{
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        AllowDuplicateProperties = false, UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectRequiredConstructorParameters = true, MaxDepth = 5
    };

    internal static LocalQueue Read(byte[] bytes)
    {
        var list = JsonSerializer.Deserialize<LocalQueue>(bytes, Json);
        if (list?.Files is not { Length: <= 300 } || list.Index < 0 || list.Index >= Math.Max(1, list.Files.Length) ||
            !double.IsFinite(list.Position) || list.Position < 0 || list.Files.Any(t => t == null || !t.Valid) ||
            list.Files.Select(t => t.Id).Distinct().Count() != list.Files.Length || list.Files.Sum(t => t.Size) > 1073741824)
            throw new InvalidDataException();
        return list;
    }
}

internal sealed partial class WindowSettings
{
    internal byte[]? Playlist(byte[]? before = null, LocalQueue? updated = null)
    {
        if (!Directory.Exists(directory)) return null;
        using var home = DesktopOrganizer.PinLocalData(directory, true);
        string media = Path.Combine(directory, "media-v1");
        if (!Directory.Exists(media)) return null;
        using var folder = DesktopOrganizer.PinLocalData(media, true);
        using var guard = updated == null ? null : DesktopOrganizer.LockLocalData(Path.Combine(media, "music.lock"));
        string file = Path.Combine(media, "music.json");
        if (!ExistsForDocument(file)) return null;
        var original = CheckedBytes(file, 512 * 1024, 0, _ => true);
        if (updated == null) return original;
        if (before == null || !original.AsSpan().SequenceEqual(before) ||
            !LocalQueue.Read(original).Files.SequenceEqual(updated.Files)) throw new InvalidDataException();
        var data = JsonSerializer.SerializeToUtf8Bytes(updated, LocalQueue.Json);
        if (data.Length > 512 * 1024) throw new InvalidDataException();
        LocalQueue.Read(data);
        WriteDocument(file, data);
        return data;
    }

    internal FileStream OpenTrack(LocalTrack track)
    {
        if (!track.Valid) throw new InvalidDataException();
        using var home = DesktopOrganizer.PinLocalData(directory, true);
        string media = Path.Combine(directory, "media-v1");
        using var folder = DesktopOrganizer.PinLocalData(media, true);
        var handle = DesktopOrganizer.PinLocalData(Path.Combine(media, "music-" + track.Id + ".bin"));
        try
        {
            if (RandomAccess.GetLength(handle) != track.Size) throw new InvalidDataException();
            return new FileStream(handle, FileAccess.Read);
        }
        catch { handle.Dispose(); throw; }
    }
}

internal sealed partial class NativeMusic : UserControl
{
    private readonly WindowSettings settings;
    private readonly ListBox songs;
    private readonly Button toggle;
    private readonly Label status;
    private readonly System.Windows.Forms.Timer timer = new() { Interval = 1000 };
    private byte[]? original;
    private LocalQueue queue = new([], 0, 0);
    private MediaPlayer? player;
    private MediaSource? source;
    private IRandomAccessStream? stream;
    private FileStream? file;
    private bool playing, hidden, modified;
    internal bool CanLeave => !playing;

    internal NativeMusic(WindowSettings settings, Action details)
    {
        this.settings = settings;
        Padding = new(14);
        BackColor = Color.FromArgb(12, 29, 44);
        songs = new ListBox { Dock = DockStyle.Fill, BackColor = NativeUi.Top, ForeColor = Color.White,
            BorderStyle = BorderStyle.None, IntegralHeight = false, AccessibleName = "本地播放列表" };
        status = new Label { Dock = DockStyle.Top, Height = 40, ForeColor = NativeUi.Accent,
            AutoEllipsis = true, TextAlign = ContentAlignment.MiddleLeft, UseMnemonic = false };
        var actions = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 43 };
        toggle = NativeUi.Button("播放", 66, Toggle, true);
        actions.Controls.AddRange([NativeUi.Button("上首", 53, () => Skip(-1)), toggle,
            NativeUi.Button("下首", 53, () => Skip(1)), NativeUi.Button("管理列表", 84, details)]);
        Controls.AddRange([songs, status, actions]);
        try
        {
            original = settings.Playlist();
            if (original != null) queue = LocalQueue.Read(original);
            foreach (var item in queue.Files) songs.Items.Add(item.Name);
            if (queue.Files.Length != 0) songs.SelectedIndex = queue.Index;
            Caption();
        }
        catch (Exception) { status.Text = "无法读取列表，原文件已保留"; }
        toggle.Enabled = queue.Files.Length > 0;
        if (queue.Files.Length == 0)
        {
            songs.Visible = false;
            var empty = new Label
            {
                Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter,
                ForeColor = Color.LightSteelBlue, BackColor = NativeUi.Top, UseMnemonic = false,
                Text = "♫     本地播放列表\n\n从「管理列表」选择电脑中的音频文件"
            };
            Controls.Add(empty);
            empty.BringToFront();
            for (int i = 0; i < 3; i++) actions.Controls[i].Enabled = false;
        }
        songs.DoubleClick += (_, _) => { if (songs.SelectedIndex >= 0) Play(songs.SelectedIndex); };
        timer.Tick += (_, _) =>
        {
            if (player == null) return;
            try
            {
                queue = queue with { Position = player.PlaybackSession.Position.TotalSeconds };
                Caption();
            }
            catch (Exception) { Failed(); }
        };
    }

    internal void SetPaused(bool value) { hidden = value; timer.Enabled = !value && playing; }
    private void Caption() => status.Text = queue.Files.Length == 0 ? "本地音乐    /    尚未添加曲目" :
        $"{queue.Index + 1:D2} / {queue.Files.Length:D2}    {(int)(queue.Position / 60):D2}:{(int)(queue.Position % 60):D2}    {queue.Files[queue.Index].Name}";

    private void Save()
    {
        if (!modified || original == null) return;
        try
        {
            original = settings.Playlist(original, queue) ?? throw new InvalidDataException();
            modified = false;
        }
        catch (Exception) { status.Text = "列表已变化或不可写，未覆盖播放进度"; }
    }

    internal void RefreshPlaylist()
    {
        if (playing || IsDisposed) return;
        try
        {
            var bytes = settings.Playlist();
            var next = bytes == null ? new LocalQueue([],0,0) : LocalQueue.Read(bytes);
            modified = false;
            original = bytes;
            queue = next;
            songs.BeginUpdate();
            songs.Items.Clear();
            foreach (var item in queue.Files) songs.Items.Add(item.Name);
            if (queue.Files.Length != 0) songs.SelectedIndex = queue.Index;
            songs.EndUpdate();
            foreach (var label in Controls.OfType<Label>().Where(l => l.Dock == DockStyle.Fill))
                label.Visible = queue.Files.Length == 0;
            songs.Visible = queue.Files.Length != 0;
            foreach (Control action in toggle.Parent!.Controls.Cast<Control>().Take(3))
                action.Enabled = queue.Files.Length > 0;
            Caption();
        }
        catch (Exception) { status.Text = "无法刷新列表，原文件已保留"; }
    }

    private void Toggle()
    {
        if (!playing) { if (songs.SelectedIndex >= 0) Play(songs.SelectedIndex); return; }
        if (player == null) return;
        try
        {
            player.Pause();
            queue = queue with { Position = player.PlaybackSession.Position.TotalSeconds };
            StopTrack();
            Caption();
            Save();
        }
        catch (Exception) { Failed(); }
    }

    private void Skip(int offset)
    {
        int n = queue.Files.Length;
        if (n > 0) Play((queue.Index + offset + n) % n, true);
    }

    private void Play(int index, bool restart = false)
    {
        StopTrack();
        songs.SelectedIndex = index;
        if (index != queue.Index || restart) queue = queue with { Index = index, Position = 0 };
        var track = queue.Files[index];
        try
        {
            file = settings.OpenTrack(track);
            stream = file.AsRandomAccessStream();
            source = MediaSource.CreateFromStream(stream, track.ContentType ?? track.Type);
            player = new MediaPlayer { AutoPlay = false };
            player.MediaOpened += Opened;
            player.MediaEnded += Ended;
            player.MediaFailed += Error;
            player.Source = source;
            playing = modified = true;
            toggle.Text = "暂停";
            Caption();
        }
        catch (Exception) { Failed(); }
    }

    private void Post(MediaPlayer sender, Action action)
    {
        if (!IsHandleCreated || IsDisposed) return;
        try { BeginInvoke(() => { if (!IsDisposed && player == sender) action(); }); }
        catch (InvalidOperationException) { }
    }
    private void Opened(MediaPlayer sender, object args) => Post(sender, () =>
    {
        try
        {
            var session = sender.PlaybackSession;
            if (queue.Position > 0 && session.CanSeek && queue.Position < session.NaturalDuration.TotalSeconds)
                session.Position = TimeSpan.FromSeconds(queue.Position);
            sender.Play();
            timer.Enabled = !hidden;
        }
        catch (Exception) { Failed(); }
    });
    partial void StudioEnded(string name);
    private void Ended(MediaPlayer sender, object args) => Post(sender, () =>
    {
        string name = queue.Files[queue.Index].Name;
        Skip(1);
        StudioEnded(name);
    });
    private void Error(MediaPlayer sender, MediaPlayerFailedEventArgs args) => Post(sender, Failed);
    private void Failed() { StopTrack(); status.Text = "无法播放此项，请检查文件格式或重新添加"; }
    private void StopTrack()
    {
        playing = false;
        toggle.Text = "播放";
        timer.Stop();
        if (player is { } p)
        {
            player = null;
            p.MediaOpened -= Opened;
            p.MediaEnded -= Ended;
            p.MediaFailed -= Error;
            p.Dispose();
        }
        source?.Dispose();
        stream?.Dispose();
        file?.Dispose();
        source = null;
        stream = null;
        file = null;
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !IsDisposed)
        {
            StopTrack();
            Save();
            timer.Dispose();
        }
        base.Dispose(disposing);
    }
}
