using System.Security.Cryptography;
using System.Text;
using Windows.Media.Control;

namespace XiyuDesk;

// Never use GetCurrentSession or hardware media keys. Playback focus may have
// changed between a click and the request reaching the native host.
internal sealed class SystemPlayers
{
    internal sealed record Player(string Id, string Name, string Provider);
    internal sealed record Snapshot(string Id, string Name, string Provider, string Title,
        string Artist, bool Playing, string[] Controls);
    internal sealed record Playback(bool Playing, string[] Controls, string? ToggleFor = null);
    internal sealed record Track(string? Title, string? Artist);
    internal sealed record Session(string Source, Func<Playback> Status,
        Func<CancellationToken, Task<Track>> Track, Func<string, CancellationToken, Task<bool>> Control);

    private readonly Func<CancellationToken, Task<Session[]>> read;
    internal SystemPlayers(Func<CancellationToken, Task<Session[]>>? source = null) =>
        read = source ?? ReadWindowsSessions;

    internal static bool ValidId(string? id) => id is "qq" or "netease" || DockLayout.IsApp(id);

    private static string Text(string? value, int max)
    {
        if (value == null) return "";
        var cut = value.AsSpan(0, Math.Min(max, value.Length));
        if (!cut.IsEmpty && char.IsHighSurrogate(cut[^1])) cut = cut[..^1];
        return new string(cut.ToString().Where(c => !char.IsControl(c) &&
            c is not (>= '\u202a' and <= '\u202e' or >= '\u2066' and <= '\u2069')).ToArray()).Trim();
    }

    private static Player Describe(string source)
    {
        // Exact basenames or app IDs only. Unknown versions are still selectable
        // by their full source identity, including the package or path.
        var name = Path.GetFileName(source);
        var id = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(source)));
        var alias = source == name || Path.IsPathFullyQualified(source) ? name.ToLowerInvariant() : "";
        return alias switch
        {
            "cloudmusic.exe" or "cloudmusic" or "netease.cloudmusic" or "neteasecloudmusic" =>
                new Player(id, "网易云音乐", "netease"),
            "qqmusic.exe" or "qqmusic" or "tencent.qqmusic" =>
                new Player(id, "QQ 音乐", "qq"),
            _ => new Player(id, Text(name, 100), "other")
        };
    }

    internal async Task<object?> Run(DesktopRequest request, CancellationToken token)
    {
        var sessions = await read(token).ConfigureAwait(false);
        token.ThrowIfCancellationRequested();
        var sources = sessions.Where(s => !string.IsNullOrWhiteSpace(s.Source))
            .Select(s => (Session: s, Player: Describe(s.Source))).ToArray();
        if (request.Method == "player.list")
            return sources.Select(s => s.Player).DistinctBy(p => p.Id).Take(64).ToArray();

        var id = request.Params.GetProperty("id").GetString();
        if (!ValidId(id)) throw new InvalidDataException();
        var matches = sources.Where(s => s.Player.Id == id || s.Player.Provider == id).Take(2).ToArray();
        if (matches.Length == 0 && request.Method == "player.sample") return null;
        if (matches.Length != 1) throw new InvalidDataException();
        var (session, player) = matches[0];
        if (request.Method == "player.sample")
        {
            var track = await session.Track(token).ConfigureAwait(false);
            var playback = session.Status();
            return new Snapshot(player.Id, player.Name, player.Provider, Text(track.Title, 256),
                Text(track.Artist, 160), playback.Playing, playback.Controls);
        }
        if (request.Method != "player.control") throw new InvalidDataException();
        var command = request.Params.GetProperty("action").GetString()!;
        // Some players expose only a single play/pause control. Check the state
        // again at dispatch time, so a stale pause click cannot resume a track.
        var current = session.Status();
        if (!current.Controls.Contains(command)) throw new InvalidDataException();
        if (current.ToggleFor == command) command = "toggle";
        token.ThrowIfCancellationRequested();
        if (!await session.Control(command, token).ConfigureAwait(false)) throw new InvalidOperationException();
        return true;
    }

    // Request a fresh snapshot for each operation. No subscriptions, application
    // launches, artwork downloads, saved listening history or playback on startup.
    private static async Task<Session[]> ReadWindowsSessions(CancellationToken token)
    {
        var manager = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync().AsTask(token)
            .WaitAsync(token).ConfigureAwait(false);
        return manager.GetSessions().Select(session => new Session(session.SourceAppUserModelId,
            () => Status(session), ct => ReadTrack(session, ct), (cmd, ct) => Control(session, cmd, ct))).ToArray();
    }

    private static Playback Status(GlobalSystemMediaTransportControlsSession session)
    {
        var info = session.GetPlaybackInfo();
        var enabled = info.Controls;
        var playing = info.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
        var paused = info.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Paused;
        string? toggle = enabled.IsPlayPauseToggleEnabled
            ? playing && !enabled.IsPauseEnabled ? "pause" : paused && !enabled.IsPlayEnabled ? "play" : null
            : null;
        var controls = new List<string>(4);
        if (enabled.IsPreviousEnabled) controls.Add("previous");
        if (enabled.IsPlayEnabled || toggle == "play") controls.Add("play");
        if (enabled.IsPauseEnabled || toggle == "pause") controls.Add("pause");
        if (enabled.IsNextEnabled) controls.Add("next");
        return new Playback(playing, [.. controls], toggle);
    }

    private static async Task<Track> ReadTrack(GlobalSystemMediaTransportControlsSession session, CancellationToken token)
    {
        var track = await session.TryGetMediaPropertiesAsync().AsTask(token).WaitAsync(token).ConfigureAwait(false);
        return new Track(track?.Title, track?.Artist);
    }

    private static Task<bool> Control(GlobalSystemMediaTransportControlsSession session, string command, CancellationToken token) =>
        (command switch
        {
            "previous" => session.TrySkipPreviousAsync(),
            "next" => session.TrySkipNextAsync(),
            "play" => session.TryPlayAsync(),
            "pause" => session.TryPauseAsync(),
            "toggle" => session.TryTogglePlayPauseAsync(),
            _ => throw new InvalidDataException()
        }).AsTask(token).WaitAsync(token);
}
