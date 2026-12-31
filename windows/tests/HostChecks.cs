using System.Diagnostics;
using System.Text.Json;

namespace XiyuDesk;

internal static class HostChecks
{
    public static void Run()
    {
        int count = 0;
        void Check(bool condition, string label)
        {
            if (!condition) throw new InvalidOperationException(label);
            count++;
        }
        void Reject(Action operation, string label)
        {
            try { operation(); throw new InvalidOperationException(label); }
            catch (Exception e) when (e is InvalidDataException or JsonException) { count++; }
        }

        // Synthetic flags only. Never lock, suspend or alter the test machine's power state.
        var motion = new MotionPolicy();
        (bool paused, bool saver) Current() => motion.Hint(true, false, false);
        Check(Current() == (false, false), "visible initial motion");
        Check(motion.Hint(true, true, false).paused, "minimized");
        Check(motion.Hint(false, false, false).paused, "hidden");
        Check(motion.Hint(true, false, true).paused, "pinned while revealing icons");
        motion.SessionChanged(7);
        motion.PowerChanged(4, 0, 0, 15, 0);
        Check(Current() == (true, true), "lock, sleep and low battery");
        motion.PowerChanged(18, 1, 8, 15, 0);
        Check(Current() == (true, false), "resume under lock while charging");
        motion.SessionChanged(4);
        motion.SessionChanged(8);
        Check(Current().paused, "unlock while disconnected");
        motion.SessionChanged(3);
        Check(!Current().paused, "remote reconnect");
        motion.PowerChanged(4, 1, 128, 255, 1);
        Check(Current() == (true, true), "suspend and system saver");
        motion.PowerChanged(7, 1, 128, 255, 1);
        Check(Current() == (false, true), "resume with system saver");
        motion.PowerChanged(0, 0, 4, 255, 0);
        Check(Current().saver, "critical battery without estimate");
        motion.PowerChanged(0, 0, 0, 70, 0);
        Check(!Current().saver, "normal battery");
        motion.PowerChanged(0, 0, 255, 255, 0);
        Check(!Current().saver, "unknown battery status");
        motion.PowerChanged(0, 1, 2, 8, 0);
        Check(!Current().saver, "low battery on AC");

        string id = Guid.NewGuid().ToString("N"), name = "Test-" + id;
        using (var primary = new SessionInstance("desktop", false, name))
        {
            Check(primary.Primary && !primary.WakeRequested(), "fresh primary");
            using (var automatic = new SessionInstance("desktop", true, name))
                Check(!automatic.Primary && automatic.SameMode && !primary.WakeRequested(), "quiet login duplicate");
            using (var live = new SessionInstance("live", false, name))
                Check(!live.Primary && !live.SameMode && primary.WakeRequested(), "mode mismatch identified");

            var info = new ProcessStartInfo(Environment.ProcessPath!) { CreateNoWindow = true, UseShellExecute = false };
            if (Path.GetFileNameWithoutExtension(info.FileName).Equals("dotnet", StringComparison.OrdinalIgnoreCase))
                info.ArgumentList.Add(typeof(HostChecks).Assembly.Location);
            info.ArgumentList.Add("--wake-check");
            info.ArgumentList.Add(id);
            using var child = Process.Start(info) ?? throw new InvalidOperationException("test peer");
            Check(child.WaitForExit(10000) && child.ExitCode == 0, "peer started");
            Check(primary.WakeRequested() && !primary.WakeRequested(), "single cross-process wake");
        }
        using (var reopened = new SessionInstance("live", false, name))
            Check(reopened.Primary, "new primary after release");

        var temp = Directory.CreateTempSubdirectory("xiyu-host-");
        try
        {
            var folder = Path.Combine(temp.FullName, "preferences");
            var settings = new WindowSettings(folder);
            Check(settings.Read() == new WindowPreference() && !Directory.Exists(folder), "no preference by default");
            var saved = new WindowPreference(true, new string('A', 64));
            settings.Save(saved);
            Check(new WindowSettings(folder).Read() == saved, "explicit pin remembered");
            settings.Save(new(true));
            Check(settings.Read() == new WindowPreference(true), "explicit unpin");
            settings.Save(new());
            Check(settings.Read() == new WindowPreference(), "opt out clears display");
            Reject(() => settings.Save(saved with { Remember = false }), "monitor without consent");
            Reject(() => settings.Save(new(true, "DISPLAY1")), "unstable monitor identifier");
            var file = Directory.GetFiles(folder).Single();
            foreach (var value in new[] { "{}", "null", "{bad", new string(' ', 2048), "{\"Remember\":true,\"url\":\"file:\"}" })
            {
                File.WriteAllText(file, value);
                if (value == "{}") Check(settings.Read() == new WindowPreference(), "missing data defaults to off");
                else Reject(() => settings.Read(), "invalid preference");
            }

            var local = Path.Combine(temp.FullName, "User Profile");
            var root = Path.Combine(local, "Programs", "XiyuDesk");
            var exe = Path.Combine(root, "XiyuDesk.exe");
            var host = Path.Combine(root, "windows", "XiyuDesk.exe");
            Check(LoginStartup.Command(local, host) == null, "not installed");
            foreach (var path in new[] { exe, host, Path.Combine(root, "server", "start.js") })
            {
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                File.WriteAllText(path, "fixture");
            }
            Check(LoginStartup.Command(local, exe) == null, "portable path rejected");
            var command = LoginStartup.Command(local, host);
            Check(command == "\"" + exe + "\" --autostart", "fixed quoted installed launcher");

            // In-memory substitute. These tests never open a Windows registry key.
            int writes = 0;
            string? valueInStore = null;
            var entry = new LoginStartup(command!, () => valueInStore, text => { writes++; valueInStore = text; });
            Check(!entry.Enabled() && writes == 0, "no registry write on read");
            entry.Set(true);
            entry.Set(true);
            Check(entry.Enabled() && writes == 1 && valueInStore == command, "opt-in and idempotent");
            entry.Set(false);
            Check(!entry.Enabled() && writes == 2, "opt out");
            valueInStore = "other app";
            Reject(() => entry.Set(true), "don't overwrite unrelated command");
            Reject(() => entry.Set(false), "don't delete unrelated command");
            Check(valueInStore == "other app" && writes == 2, "foreign entry intact");
        }
        finally
        {
            if (temp.Parent?.FullName == Path.TrimEndingDirectorySeparator(Path.GetTempPath()) &&
                temp.Name.StartsWith("xiyu-host-") && !temp.Attributes.HasFlag(FileAttributes.ReparsePoint))
                temp.Delete(true);
        }
        Console.WriteLine($"Passed {count} host and preference checks.");
    }
}
