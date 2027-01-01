using System.Security.Principal;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Win32;

namespace XiyuDesk;

// Only the decorative background consumes these hints. Keep session, power
// and window visibility independent so one resume cannot cancel another pause.
internal sealed class MotionPolicy
{
    private bool locked, disconnected, sleeping, saver;

    public void SessionChanged(int reason)
    {
        switch (reason) // WM_WTSSESSION_CHANGE for this login session
        {
            case 1 or 3: disconnected = false; break; // console or remote connect
            case 2 or 4: disconnected = true; break;
            case 7: locked = true; break;
            case 8: locked = false; break;
        }
    }

    public void PowerChanged(int reason, byte ac, byte flags, byte remaining, byte batterySaver)
    {
        if (reason == 4) sleeping = true; // PBT_APMSUSPEND
        if (reason is 6 or 7 or 18) sleeping = false; // critical, user or automatic resume
        const byte lowOrCritical = 2 | 4;
        // 255 is unknown, not a combination of all battery flags.
        saver = batterySaver == 1 || (ac == 0 && flags != 128 &&
            (remaining <= 20 || (flags != 255 && (flags & lowOrCritical) != 0)));
    }

    public (bool paused, bool saver) Hint(bool visible, bool minimized, bool iconsShowing) =>
        (!visible || minimized || iconsShowing || locked || disconnected || sleeping, saver);
}

// Local\ is scoped to a Windows logon session. A second process can request a
// wake-up, never send a new URL, a token or a command to the first workbench.
internal sealed class SessionInstance : IDisposable
{
    private readonly EventWaitHandle wake;
    private readonly EventWaitHandle mode;
    public bool Primary { get; }
    public bool SameMode { get; }

    public SessionInstance(string profile, bool automatic, string? testName = null)
    {
        using var identity = WindowsIdentity.GetCurrent();
        var sid = identity.User?.Value ?? throw new UnauthorizedAccessException();
        var name = @"Local\XiyuDesk." + sid + "." + (testName ?? "Workbench");
        wake = new(false, EventResetMode.AutoReset, name, out var primary);
        Primary = primary;
        mode = new(false, EventResetMode.ManualReset, name + "." + profile);
        if (primary) mode.Set();
        SameMode = primary || mode.WaitOne(200);
        // A delayed login task must never disturb an already active desktop.
        if (!primary && !automatic) wake.Set();
    }

    public bool WakeRequested() => Primary && wake.WaitOne(0);

    public void Dispose()
    {
        mode.Dispose();
        wake.Dispose();
    }
}

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
internal sealed record WindowPreference(bool Remember = false, string? Display = null)
{
    public bool Valid() => Display == null || (Remember && Display.Length == 64 && Display.All(char.IsAsciiHexDigit));
}

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
internal sealed record ScreenPreference(int Version, bool Enabled, string? Anchor, string[] Pins)
{
    internal static ScreenPreference Off => new(1, false, null, []);
    internal bool Valid() => Version == 1 &&
        (Anchor == null ? !Enabled : DisplayLayouts.ValidId(Anchor)) &&
        Pins is { Length: <= 64 } && Pins.All(DisplayLayouts.ValidId) && Pins.Distinct().Count() == Pins.Length;

    internal static ScreenPreference Parse(byte[] bytes)
    {
        using var doc = JsonDocument.Parse(bytes, new JsonDocumentOptions { AllowDuplicateProperties = false, MaxDepth = 3 });
        if (doc.RootElement.ValueKind != JsonValueKind.Object || doc.RootElement.EnumerateObject().Count() != 4)
            throw new InvalidDataException();
        var value = doc.RootElement.Deserialize<ScreenPreference>();
        return value?.Valid() == true ? value : throw new InvalidDataException();
    }

    internal ScreenPreference Pin(string id, bool enabled) => this with
    {
        Pins = enabled ? Pins.Append(id).Distinct().ToArray() : Pins.Where(key => key != id).ToArray()
    };
}

// Only the Node host verifies packages and serves code. The tray uses the
// launch verdict for automatic restore and a file marker for hot installs.
internal sealed class ScreenComponent
{
    private readonly record struct Stamp(long Size, DateTime Written, DateTime Created);
    private readonly string? directory;
    private readonly bool managed, verified;
    private readonly Stamp? rejected;

    internal ScreenComponent(string? verdict, string? root)
    {
        if (verdict == null || root == null) return; // bundled or preview host
        managed = true;
        if (verdict is not ("0" or "1") || !Path.IsPathFullyQualified(root) ||
            root.StartsWith(@"\\", StringComparison.Ordinal) || root.StartsWith("//", StringComparison.Ordinal)) return;
        directory = root;
        verified = verdict == "1";
        // Never treat an unchanged package rejected by Node as a hot install.
        if (!verified) rejected = Current();
    }

    private Stamp? Current()
    {
        if (directory == null) return null;
        try
        {
            var parent = new DirectoryInfo(directory);
            if (!parent.Exists || parent.Attributes.HasFlag(FileAttributes.ReparsePoint)) return null;
            var file = new FileInfo(Path.Combine(directory, "crossScreen.xiyu"));
            return file.Exists && !file.Attributes.HasFlag(FileAttributes.ReparsePoint) && file.Length > 0
                ? new Stamp(file.Length, file.LastWriteTimeUtc, file.CreationTimeUtc) : null;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or
            NotSupportedException or System.Security.SecurityException) { return null; }
    }

    internal bool Available => !managed || (Current() is { } now && now != rejected);

    // Suppress auto-open in memory only. Preserve anchors, pins and the
    // original preference on disk if the market package is unavailable.
    internal ScreenPreference Restore(ScreenPreference saved) =>
        !managed || (verified && Available) ? saved : saved with { Enabled = false };
}

// Both the tray and the top-level WebView ask the leader to change the same
// machine-local setting. A repeated command is idempotent, even while a
// confirmation dialog pumps messages from other workbenches.
internal sealed class ScreenSwitch
{
    private bool busy;

    internal async Task Set(bool enabled, Func<bool> actual, Func<bool> confirm, Action apply,
        Action<bool>? respond, Action publish, Func<Task> closeOthers)
    {
        if (busy || actual() == enabled)
        {
            respond?.Invoke(actual());
            return;
        }
        busy = true;
        try
        {
            if (confirm()) apply();
            // Publish the persisted value even if the request was refused or
            // saving failed. Only a successful change invalidates other views.
            var result = actual();
            try { respond?.Invoke(result); }
            finally
            {
                if (result == enabled)
                {
                    try { publish(); }
                    finally { if (!result) await closeOthers(); }
                }
            }
        }
        finally { busy = false; }
    }
}

internal sealed partial class WindowSettings(string directory)
{
    private readonly string path = Path.Combine(directory, "window-v1.json");
    internal string WebProfile => Path.Combine(directory, "WebView2");
    private readonly string speed = Path.Combine(directory, "performance-v1.json");

    internal static bool ValidSpeed(string? value) => value is "lean" or "balanced" or "smooth" or "studio";

    private static bool SpeedDocument(byte[] bytes)
    {
        using var doc = JsonDocument.Parse(bytes, new JsonDocumentOptions { AllowDuplicateProperties = false, MaxDepth = 2 });
        var item = doc.RootElement;
        return item.ValueKind == JsonValueKind.Object && item.EnumerateObject().Count() == 2 &&
            item.TryGetProperty("version", out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out var n) && n == 1 &&
            item.TryGetProperty("mode", out var m) && m.ValueKind == JsonValueKind.String && ValidSpeed(m.GetString());
    }

    internal string LoadSpeed()
    {
        var text = ReadDocument(speed, 128, validate: SpeedDocument);
        if (text == null) return "lean";
        using var doc = JsonDocument.Parse(text);
        return doc.RootElement.GetProperty("mode").GetString()!;
    }

    internal void SaveSpeed(string mode)
    {
        if (!ValidSpeed(mode)) throw new InvalidDataException();
        SaveDocument(speed, JsonSerializer.SerializeToUtf8Bytes(new { version = 1, mode }), 128, validate: SpeedDocument);
    }
    private readonly string packs = Path.Combine(directory, "packs-v1.json");
    internal const int PackLimit = 4096;
    private readonly string screens = Path.Combine(directory, "multiscreen-v1.json");
    private const int ScreenLimit = 8192;
    private readonly string background = Path.Combine(directory, "background-v1.json");
    private readonly string workspace = Path.Combine(directory, "workspace-v1.json");
    private readonly string layout = Path.Combine(directory, "workspace-v2.json");
    private readonly string widgets = Path.Combine(directory, "widgets-v1.json");
    private readonly string market = Path.Combine(directory, "market-v1.json");
    private readonly string studio = Path.Combine(directory, "studio-v1.json");
    private readonly string folders = Path.Combine(directory, "download-folders-v1.json");
    private const int WorkspaceLimit = 16 * 1024;
    internal const int LayoutLimit = 128 * 1024;
    private const int WidgetLimit = 64 * 1024;
    internal const int MarketLimit = 8 * 1024 * 1024;
    internal const int PersonalLimit = 2 * 1024 * 1024;
    internal const int StudioLimit = 256 * 1024;
    private static readonly UTF8Encoding Utf8 = new(false, true);

    private void Validate(string file)
    {
        if (!Path.IsPathFullyQualified(directory) ||
            (Directory.Exists(directory) && File.GetAttributes(directory).HasFlag(FileAttributes.ReparsePoint)) ||
            (File.Exists(file) && File.GetAttributes(file).HasFlag(FileAttributes.ReparsePoint)))
            throw new InvalidDataException();
    }

    public WindowPreference Read()
    {
        Validate(path);
        if (!File.Exists(path)) return new();
        using var file = File.OpenRead(path);
        if (file.Length > 1024) throw new InvalidDataException();
        var value = JsonSerializer.Deserialize<WindowPreference>(file);
        return value?.Valid() == true ? value : throw new InvalidDataException();
    }

    public void Save(WindowPreference value)
    {
        if (!value.Valid()) throw new InvalidDataException();
        SaveFile(path, JsonSerializer.SerializeToUtf8Bytes(value));
    }

    private static bool WellFormedScreens(byte[] data) => ScreenPreference.Parse(data).Valid();

    internal ScreenPreference LoadScreens()
    {
        var json = ReadDocument(screens, ScreenLimit, validate: WellFormedScreens);
        return json == null ? ScreenPreference.Off : ScreenPreference.Parse(Utf8.GetBytes(json));
    }

    internal void SaveScreens(ScreenPreference value)
    {
        if (!value.Valid()) throw new InvalidDataException();
        SaveDocument(screens, JsonSerializer.SerializeToUtf8Bytes(value), ScreenLimit, validate: WellFormedScreens);
    }

    internal sealed record PackSnapshot(string? Value, bool Legacy);
    internal sealed class PackConflict : IOException { }

    // This list describes only optional, bundled functionality. Cross-screen
    // workbenches remain controlled by their existing native confirmation.
    private static readonly HashSet<string> PackIdsV1 = new(StringComparer.Ordinal)
    {
        "sessions", "agenda", "focus", "moyi", "kmp", "desktop", "music", "weather",
        "resources", "wallpaper", "designer", "studio", "market"
    };
    private static readonly HashSet<string> PackIdsV2 = new(StringComparer.Ordinal)
    {
        "sessions", "archive", "calendar", "tasks", "notes", "countdown", "focus", "moyi", "kmp",
        "explain", "translation", "apps", "dock", "organizer", "music", "weather", "resources",
        "wallpaper", "designer", "scenes", "studio", "software", "market", "extensions"
    };

    // Preserve v1 byte-for-byte for reads and the optimistic write check. The
    // page expands old bundles in memory and writes v2 only on a user edit.
    private static bool ValidPacks(byte[] bytes) => ValidPacks(bytes, writing: false);

    private static bool ValidPacks(byte[] bytes, bool writing)
    {
        using var document = JsonDocument.Parse(bytes, new JsonDocumentOptions { AllowDuplicateProperties = false, MaxDepth = 2 });
        var root = document.RootElement;
        if (root.ValueKind != JsonValueKind.Object || root.EnumerateObject().Count() != 2 ||
            !root.TryGetProperty("version", out var v) || v.ValueKind != JsonValueKind.Number ||
            !v.TryGetInt32(out var number) || number is not (1 or 2) || (writing && number != 2) ||
            !root.TryGetProperty("installed", out var ids) || ids.ValueKind != JsonValueKind.Array) return false;
        var allowed = number == 1 ? PackIdsV1 : PackIdsV2;
        if (ids.GetArrayLength() > allowed.Count) return false;
        HashSet<string> seen = new(StringComparer.Ordinal);
        foreach (var item in ids.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.String || item.GetString() is not { } id ||
                !allowed.Contains(id) || !seen.Add(id)) return false;
        }
        return true;
    }

    internal static byte[]? PackBytes(JsonElement args)
    {
        static byte[]? Read(JsonElement value, bool writing)
        {
            if (value.ValueKind != JsonValueKind.String || value.GetString() is not { Length: > 0 and <= PackLimit } text ||
                Utf8.GetByteCount(text) > PackLimit) return null;
            var bytes = Utf8.GetBytes(text);
            return ValidPacks(bytes, writing) ? bytes : null;
        }
        if (args.ValueKind != JsonValueKind.Object || args.EnumerateObject().Count() != 2 ||
            !args.TryGetProperty("value", out var next) || !args.TryGetProperty("previous", out var prior) ||
            (prior.ValueKind != JsonValueKind.Null && Read(prior, writing: false) == null)) return null;
        return Read(next, writing: true);
    }

    private bool HasPriorSettings()
    {
        // Startup alone creates the WebView profile and empty media folders.
        // Look only for known documents. Never ingest their private contents,
        // walk subtrees or use the presence of an installed executable.
        if (!ExistsForDocument(directory)) return false;
        using var parent = DesktopOrganizer.PinLocalData(directory, directory: true);
        static bool Present(string file)
        {
            var info = new FileInfo(file);
            return info.Exists && (info.Attributes & (FileAttributes.ReparsePoint | FileAttributes.Temporary |
                FileAttributes.Offline | FileAttributes.Directory)) == 0 && info.Length > 0;
        }
        foreach (var entry in new[] { workspace, layout, widgets, market, studio, folders, path, screens, background,
            Path.Combine(directory, "dock-v1.json"), Path.Combine(directory, "moyi-v1.json"), Path.Combine(directory, "kmp-v1.json") })
            if (Present(entry)) return true;
        foreach (var file in Directory.EnumerateFiles(directory, "display-*-v1.json"))
        {
            var name = Path.GetFileName(file);
            if (name.Length == 80 && DisplayLayouts.ValidId(name[8..^8]) && Present(file)) return true;
        }
        bool Contains(string folder, params string[] files)
        {
            var child = Path.Combine(directory, folder);
            if (!Directory.Exists(child) || File.GetAttributes(child).HasFlag(FileAttributes.ReparsePoint)) return false;
            using var pin = DesktopOrganizer.PinLocalData(child, directory: true);
            return files.Any(name => Present(Path.Combine(child, name)));
        }
        return Contains("media-v1", "music.json", "wall0.json", "wall1.json", "wall2.json") ||
            Contains("links-v1", "moyi.state.json", "kmp.state.json") ||
            Contains("Organizer", "organizer-v1.json");
    }

    internal PackSnapshot LoadPacks()
    {
        var value = ReadDocument(packs, PackLimit, validate: ValidPacks);
        return new(value, value == null && HasPriorSettings());
    }

    internal bool SavePacks(JsonElement args)
    {
        var next = PackBytes(args) ?? throw new InvalidDataException();
        var previous = args.GetProperty("previous").GetString();
        Validate(packs);
        Directory.CreateDirectory(directory);
        using var parent = DesktopOrganizer.PinLocalData(directory, directory: true);
        using var writer = DesktopOrganizer.LockLocalData(Path.Combine(directory, "packs-v1.lock"));
        // PageRevision prevents stale writes within this process. Comparing
        // the exact bytes also protects restored files and parallel sessions.
        var current = ReadDocument(packs, PackLimit, validate: ValidPacks);
        if (!string.Equals(previous, current, StringComparison.Ordinal)) throw new PackConflict();
        WriteAtomic(packs, next, replace: current != null);
        return true;
    }

    public static string? BackgroundMode(JsonElement args)
    {
        if (args.ValueKind != JsonValueKind.Object || args.EnumerateObject().Count() != 1 ||
            !args.TryGetProperty("mode", out var value) || value.ValueKind != JsonValueKind.String) return null;
        var mode = value.GetString();
        return mode is "auto" or "eco" or "still" ? mode : null;
    }

    public string? LoadBackground()
    {
        try
        {
            Validate(background);
            if (!File.Exists(background)) return null;
            using var file = File.OpenRead(background);
            if (file.Length > 128) return "auto";
            return BackgroundMode(JsonSerializer.Deserialize<JsonElement>(file)) ?? "auto";
        }
        catch (Exception ex) when (ex is JsonException or InvalidDataException or InvalidOperationException or
            IOException or UnauthorizedAccessException)
        {
            return "auto";
        }
    }

    public bool SaveBackground(JsonElement args)
    {
        var mode = BackgroundMode(args) ?? throw new InvalidDataException();
        SaveFile(background, JsonSerializer.SerializeToUtf8Bytes(new { mode }));
        return true;
    }

    // The page owns this document's schema. The host only transports a bounded
    // JSON object, without interpreting any field as a command or file path.
    private static bool IsDocument(byte[] bytes, int requiredVersion = 0)
    {
        using var doc = JsonDocument.Parse(bytes, new JsonDocumentOptions { AllowDuplicateProperties = false });
        var root = doc.RootElement;
        if (root.ValueKind != JsonValueKind.Object) return false;
        if (requiredVersion == 0) return true;
        if (!root.TryGetProperty("version", out var version) || version.ValueKind != JsonValueKind.Number ||
            !version.TryGetInt32(out var v) || v != requiredVersion) return false;
        return v == 1 || (v == 2 && root.TryGetProperty("profiles", out var profiles) &&
            profiles.ValueKind == JsonValueKind.Array && profiles.GetArrayLength() == 3 &&
            profiles.EnumerateArray().All(p => p.ValueKind == JsonValueKind.Object &&
                p.TryGetProperty("frames", out var f) && f.ValueKind == JsonValueKind.Object &&
                p.TryGetProperty("forms", out var s) && s.ValueKind == JsonValueKind.Object));
    }

    public static byte[]? WorkspaceBytes(JsonElement args)
    {
        if (args.ValueKind != JsonValueKind.Object) return null;
        if (!args.TryGetProperty("version", out var version)) return DocumentBytes(args, WorkspaceLimit);
        if (version.ValueKind != JsonValueKind.Number || !version.TryGetInt32(out var v) || v != 2)
            return null;
        return DocumentBytes(args, LayoutLimit, requiredVersion: 2);
    }
    public static byte[]? WidgetBytes(JsonElement args) => DocumentBytes(args, WidgetLimit);
    public static byte[]? MarketBytes(JsonElement args) => DocumentBytes(args, MarketLimit);
    public static byte[]? StudioBytes(JsonElement args) => DocumentBytes(args, StudioLimit, requiredVersion: 1);

    public static string? PersonalFile(JsonElement args)
    {
        if (args.ValueKind != JsonValueKind.Object || !args.TryGetProperty("kind", out var kind) ||
            kind.ValueKind != JsonValueKind.String) return null;
        return kind.GetString() switch
        {
            "moyi" => "moyi-v1.json",
            "kmp" => "kmp-v1.json",
            _ => null
        };
    }

    private string PersonalPath(JsonElement args) =>
        Path.Combine(directory, PersonalFile(args) ?? throw new InvalidDataException());

    public static byte[]? PersonalBytes(JsonElement args) => PersonalFile(args) == null
        ? null : DocumentBytes(args, PersonalLimit, personal: true);

    private static byte[]? DocumentBytes(JsonElement args, int limit, bool personal = false, int requiredVersion = 0)
    {
        int fields = personal || requiredVersion == 2 ? 2 : 1;
        if (args.ValueKind != JsonValueKind.Object || args.EnumerateObject().Count() != fields ||
            !args.TryGetProperty("value", out var value) || value.ValueKind != JsonValueKind.String ||
            value.GetString() is not { Length: > 0 } text || text.Length > limit ||
            Utf8.GetByteCount(text) > limit) return null;
        var bytes = Utf8.GetBytes(text);
        return IsDocument(bytes, personal ? 1 : requiredVersion) ? bytes : null;
    }

    internal string? ReadForOverview()
    {
        if (ExistsForDocument(layout)) throw new InvalidDataException();
        return ReadDocument(workspace, WorkspaceLimit, requiredVersion: 1);
    }

    public string? LoadWorkspace()
    {
        // Newer profiles have their own file. Never fall back to a stale v1
        // snapshot if an existing v2 file failed to load.
        var styled = ReadDocument(layout, LayoutLimit, requiredVersion: 2);
        if (styled != null) return styled;
        try
        {
            Validate(workspace);
            if (!File.Exists(workspace)) return null;
            using var file = File.OpenRead(workspace);
            if (file.Length is 0 or > WorkspaceLimit) return null;
            var bytes = new byte[(int)file.Length];
            file.ReadExactly(bytes);
            return IsDocument(bytes) ? Utf8.GetString(bytes) : null;
        }
        catch (Exception ex) when (ex is JsonException or InvalidDataException or InvalidOperationException or
            DecoderFallbackException or IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    public bool SaveWorkspace(JsonElement args)
    {
        var bytes = WorkspaceBytes(args) ?? throw new InvalidDataException();
        if (args.TryGetProperty("version", out _))
            return SaveDocument(layout, bytes, LayoutLimit, requiredVersion: 2);
        if (ExistsForDocument(layout)) throw new InvalidDataException();
        SaveFile(workspace, bytes);
        return true;
    }

    // File.Exists also returns false for access errors. Only a genuinely missing
    // file may be treated as a new, writable store.
    private static bool ExistsForDocument(string entry)
    {
        try { _ = File.GetAttributes(entry); return true; }
        catch (FileNotFoundException) { return false; }
        catch (DirectoryNotFoundException) { return false; }
    }

    // A missing file is an empty collection. Parse or access errors are surfaced
    // separately so the page can keep the previous collection intact.
    public string? LoadWidgets() => ReadDocument(widgets, WidgetLimit);
    public string? LoadMarket() => ReadDocument(market, MarketLimit);
    public string? LoadStudio() => ReadDocument(studio, StudioLimit, requiredVersion: 1);
    internal string? LoadFolders() => ReadDocument(folders, StudioLimit, requiredVersion: 1);
    public string? LoadPersonal(JsonElement args) => ReadDocument(PersonalPath(args), PersonalLimit, requiredVersion: 1);

    // DesktopService serializes observations and saves on its existing STA.
    // An edit begun on A may finish after the user moves to B. The file must
    // still be selected by the observed id for A, never by the latest monitor.
    private readonly HashSet<string> displays = new(StringComparer.Ordinal);

    internal DisplayLayouts.Info? ObserveDisplay(DisplayLayouts.Info? info)
    {
        if (info == null || !DisplayLayouts.ValidId(info.Id)) return null;
        displays.Add(info.Id);
        return info;
    }

    private string DisplayPath(JsonElement args)
    {
        var id = args.GetProperty("id").GetString();
        if (id == null || !DisplayLayouts.ValidId(id) || !displays.Contains(id)) throw new InvalidDataException();
        return Path.Combine(directory, $"display-{id}-v1.json");
    }

    internal string? LoadDisplay(JsonElement args) =>
        ReadDocument(DisplayPath(args), DisplayLayouts.Limit, validate: DisplayLayouts.ValidDocument);

    internal bool SaveDisplay(JsonElement args) =>
        SaveDocument(DisplayPath(args), DisplayLayouts.Bytes(args), DisplayLayouts.Limit, validate: DisplayLayouts.ValidDocument);

    private string? ReadDocument(string entry, int limit, int requiredVersion = 0, Func<byte[], bool>? validate = null)
    {
        Validate(entry);
        if (!ExistsForDocument(directory)) return null;
        using var parent = DesktopOrganizer.PinLocalData(directory, directory: true);
        if (!ExistsForDocument(entry)) return null;
        return Utf8.GetString(CheckedBytes(entry, limit, requiredVersion, validate));
    }

    private static byte[] CheckedBytes(string entry, int limit, int requiredVersion, Func<byte[], bool>? validate)
    {
        using var handle = DesktopOrganizer.PinLocalData(entry);
        using var file = new FileStream(handle, FileAccess.Read);
        if (file.Length == 0 || file.Length > limit) throw new InvalidDataException();
        var bytes = new byte[(int)file.Length];
        file.ReadExactly(bytes);
        return (validate?.Invoke(bytes) ?? IsDocument(bytes, requiredVersion)) ? bytes : throw new InvalidDataException();
    }

    public bool SaveWidgets(JsonElement args) => SaveDocument(widgets, WidgetBytes(args));
    public bool SaveMarket(JsonElement args) => SaveDocument(market, MarketBytes(args));
    public bool SavePersonal(JsonElement args) => SaveDocument(PersonalPath(args), PersonalBytes(args), PersonalLimit);
    public bool SaveStudio(JsonElement args) => SaveDocument(studio, StudioBytes(args), StudioLimit);
    internal bool SaveFolders(byte[] data) => SaveDocument(folders,
        data.Length <= StudioLimit && IsDocument(data, 1) ? data : null, StudioLimit);

    private bool SaveDocument(string entry, byte[]? bytes, int versionedLimit = 0, int requiredVersion = 1,
        Func<byte[], bool>? validate = null)
    {
        if (bytes == null) throw new InvalidDataException();
        Validate(entry);
        Directory.CreateDirectory(directory);
        using var parent = DesktopOrganizer.PinLocalData(directory, directory: true);
        if (versionedLimit > 0)
        {
            // The user may have restored a newer or damaged document after opening the
            // workbench. Check again before replacement and never replace an unseen file.
            bool replace = ExistsForDocument(entry);
            if (replace) _ = Utf8.GetCharCount(CheckedBytes(entry, versionedLimit, requiredVersion, validate));
            WriteAtomic(entry, bytes, replace);
        }
        else WriteDocument(entry, bytes);
        return true;
    }

    // The caller keeps the destination directory pinned until replacement.
    internal static void WriteDocument(string destination, ReadOnlySpan<byte> bytes)
    {
        bool replace = ExistsForDocument(destination);
        if (replace) DesktopOrganizer.PinLocalData(destination).Dispose();
        WriteAtomic(destination, bytes, replace);
    }

    private void SaveFile(string destination, ReadOnlySpan<byte> bytes)
    {
        Validate(destination);
        Directory.CreateDirectory(directory);
        Validate(destination);
        WriteAtomic(destination, bytes, true);
    }

    private static void WriteAtomic(string destination, ReadOnlySpan<byte> bytes, bool replace)
    {
        var temp = Path.Combine(Path.GetDirectoryName(destination)!, "window-" + Guid.NewGuid().ToString("N") + ".tmp");
        bool created = false;
        try
        {
            using (var file = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                created = true;
                file.Write(bytes);
                file.Flush(true);
            }
            File.Move(temp, destination, replace);
            created = false;
        }
        finally
        {
            if (created) File.Delete(temp);
        }
    }
}

// Only the per-user installed launcher has a stable path. No executable path
// or startup command ever comes from a WebView, user file or registry value.
internal sealed class LoginStartup(string command, Func<string?> read, Action<string?> write)
{
    private const string RegistryPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string Value = "XiyuDesk";

    internal static string? Command(string local, string? host)
    {
        if (host == null || !Path.IsPathFullyQualified(local)) return null;
        var root = Path.Combine(local, "Programs", "XiyuDesk");
        var launcher = Path.Combine(root, "XiyuDesk.exe");
        if (!host.Equals(Path.Combine(root, "windows", "XiyuDesk.exe"), StringComparison.OrdinalIgnoreCase))
            return null;
        var text = $"\"{launcher}\" --autostart";
        if (text.Length > 260 || !File.Exists(launcher) || !File.Exists(host) ||
            !File.Exists(Path.Combine(root, "server", "start.js"))) return null;
        foreach (var path in new[] { root, launcher, Path.GetDirectoryName(host)!, host })
            if (File.GetAttributes(path).HasFlag(FileAttributes.ReparsePoint)) return null;
        return text;
    }

    public static LoginStartup? Installed(string local)
    {
        var entry = Command(local, Environment.ProcessPath);
        if (entry == null) return null;
        return new(entry, () =>
        {
            using var key = Registry.CurrentUser.OpenSubKey(RegistryPath);
            var value = key?.GetValue(Value, null, RegistryValueOptions.DoNotExpandEnvironmentNames);
            return value == null ? null :
                key!.GetValueKind(Value) == RegistryValueKind.String ? value as string ?? "" : "";
        }, value =>
        {
            using var key = Registry.CurrentUser.CreateSubKey(RegistryPath);
            if (value == null) key.DeleteValue(Value, false);
            else key.SetValue(Value, value, RegistryValueKind.String);
        });
    }

    public bool Enabled()
    {
        var value = read();
        if (value == null) return false;
        if (!command.Equals(value, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException();
        return true;
    }

    public void Set(bool enabled)
    {
        if (Enabled() != enabled) write(enabled ? command : null);
    }
}
