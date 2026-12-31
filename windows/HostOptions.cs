using System.Security.Principal;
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

internal sealed class WindowSettings(string directory)
{
    private readonly string path = Path.Combine(directory, "window-v1.json");
    private readonly string background = Path.Combine(directory, "background-v1.json");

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
        SaveFile(path, value);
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
        SaveFile(background, new { mode });
        return true;
    }

    private void SaveFile<T>(string destination, T value)
    {
        Validate(destination);
        Directory.CreateDirectory(directory);
        Validate(destination);
        var temp = Path.Combine(directory, "window-" + Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            using (var file = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                JsonSerializer.Serialize(file, value);
                file.Flush(true);
            }
            File.Move(temp, destination, true);
        }
        finally
        {
            if (File.Exists(temp)) File.Delete(temp);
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
