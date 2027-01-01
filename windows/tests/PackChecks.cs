using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;

namespace XiyuDesk;

// Use only a synthetic local data tree and two isolated desktop service
// instances. This never reads the installed profile or invokes the shell.
internal static class PackChecks
{
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern bool CreateHardLinkW(string link, string existing, nint security);

    internal static void Run(LocalSite site)
    {
        int count = 0;
        void Check(bool ok, string reason)
        {
            if (!ok) throw new InvalidOperationException(reason);
            count++;
        }

        var token = new string('c', 64);
        var source = site.Root.AbsoluteUri;
        var empty = new { };
        const string none = """{"version":2,"installed":[]}""";
        const string some = """{"version":2,"installed":["designer","studio","sessions","calendar"]}""";
        string[] oldNames = ["designer", "studio", "market", "desktop", "music", "focus", "wallpaper",
            "agenda", "moyi", "kmp", "weather", "resources", "sessions"];
        string[] names = ["sessions", "archive", "calendar", "tasks", "notes", "countdown", "focus", "moyi",
            "kmp", "explain", "translation", "apps", "dock", "organizer", "music", "weather", "resources",
            "wallpaper", "designer", "scenes", "studio", "software", "market", "extensions"];
        var old = JsonSerializer.Serialize(new { version = 1, installed = oldNames });
        var all = JsonSerializer.Serialize(new { version = 2, installed = names });
        string Frame(string method, object args) =>
            JsonSerializer.Serialize(new { id = Guid.NewGuid().ToString(), ticket = token, method, @params = args });
        DesktopRequest? Read(string method, object args) => DesktopRequest.Read(Frame(method, args), source, site, token);
        object Patch(object? value, object? previous) => new { value, previous };

        Check(Read("packs.load", empty) != null, "empty read");
        Check(Read("packs.load", new { id = token }) == null, "read scoped to this profile");
        Check(Read("packs.save", new { value = some }) == null, "require previous");
        Check(Read("packs.save", new { previous = some }) == null, "require value");
        Check(Read("packs.save", new { value = none, previous = some, path = "../" }) == null, "no write paths");
        Check(Read("packs.save", Patch(some, null)) != null, "initial write");
        Check(Read("packs.save", Patch(all, some)) != null, "all bundled packs");
        Check(Read("packs.save", Patch(none, all)) != null, "empty pack list");
        Check(Read("packs.save", Patch(all, old)) != null, "v1 may be the old value");
        Check(Read("packs.save", Patch(old, all)) == null, "no downgrades");
        Check(Read("packs.save", Patch(none.Replace("2,", "1,"), null)) == null, "no new v1 writes");
        foreach (var name in names.Union(oldNames).Append("crossScreen"))
        {
            var legacy = JsonSerializer.Serialize(new { installed = new[] { name }, version = 1 });
            var current = JsonSerializer.Serialize(new { installed = new[] { name }, version = 2 });
            Check((Read("packs.save", Patch(none, legacy)) != null) == oldNames.Contains(name), "v1 allowlist " + name);
            Check((Read("packs.save", Patch(current, null)) != null) == names.Contains(name), "v2 allowlist " + name);
        }
        var wire = Frame("packs.save", Patch(all, none));
        Check(DesktopRequest.Read(wire, source + "other", site, token) == null, "root page only");
        Check(DesktopRequest.Read(wire, source, site, new string('d', 64)) == null, "reject other ticket");
        Check(DesktopRequest.Read(wire, source, site, null) == null, "no ambient access");
        var boundary = none.PadRight(WindowSettings.PackLimit);
        Check(Read("packs.save", Patch(boundary, boundary)) != null, "exact size boundary");
        Check(Read("packs.save", Patch(null, null)) == null, "cannot delete with null");
        foreach (var bad in new object[]
        {
            1, true, new { version = 1, installed = names }, new string[0], "null", "[", "", "[]", "{}", boundary + " ",
            some.Replace("2,", "3,"), some.Replace("2,", "\"2\","), some.Replace("2,", "2,\"version\":2,"),
            old.Replace("desktop", "designer"), old.Replace("agenda", "translation"), old.Replace("agenda", "crossScreen"),
            some.Replace("2,", "2,\"enabled\":true,"), some.Replace("designer", "Designer"), some.Replace("designer", "studio"),
            some.Replace("designer", "crossScreen"), some.Replace("designer", "cross-screen"),
            some.Replace("designer", "other.js"), some.Replace("designer", "../music"),
            some.Replace("designer", "music\\u0000"), none.Replace("[]", "{}"), none.Replace("[]", "[null]"),
            none.Replace("[]", "false"), none.Replace("[]", "[1]"), none.Replace("[]", "[[]]"),
            all.Replace("[", "[\"music\",")
        })
        {
            Check(Read("packs.save", Patch(bad, none)) == null, "invalid document");
            Check(Read("packs.save", Patch(some, bad)) == null, "invalid previous");
        }

        var temp = Directory.CreateTempSubdirectory("xiyu-packs-");
        try
        {
            var directory = Path.Combine(temp.FullName, "XiyuDesk");
            var manifest = Path.Combine(directory, "packs-v1.json");
            var mutex = Path.Combine(directory, "packs-v1.lock");
            DesktopService Service() => new(temp.FullName, () => throw new InvalidOperationException(), () => new AppCatalog(() => []));
            using var service = Service();
            var first = new PageRevision();
            var second = new PageRevision();
            DesktopRequest Load(PageRevision page) => Read("packs.load", empty)! with { Page = page };
            DesktopRequest Save(PageRevision page, string value, string? previous) =>
                Read("packs.save", Patch(value, previous))! with { Page = page };
            JsonElement Call(DesktopRequest request, bool error = false)
            {
                var reply = service.Handle(request).WaitAsync(TimeSpan.FromSeconds(4)).GetAwaiter().GetResult();
                var data = JsonSerializer.Deserialize<JsonElement>(reply);
                Check(data.GetProperty("id").GetString() == request.Id && !reply.Contains(temp.Name) &&
                    data.TryGetProperty(error ? "error" : "result", out _), "response " + request.Method);
                return data.GetProperty(error ? "error" : "result");
            }
            void Inspect(bool legacy, string? value = null)
            {
                var data = Call(Load(first));
                Check(data.EnumerateObject().Count() == 2 && data.GetProperty("value").GetString() == value &&
                    data.GetProperty("legacy").GetBoolean() == legacy, "manifest and migration flag");
            }
            Inspect(false);
            Check(!Directory.Exists(directory), "first read creates nothing");
            void Put(string relative, string text)
            {
                var path = Path.Combine(directory, relative);
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                File.WriteAllText(path, text);
            }
            foreach (var random in new[] { "WebView2/Local State", "WebView2/Default/Preferences", "media-v1/music-1.bin",
                    "links-v1/moyi.peer.json", "weather-v1/forecasts.json", "display-unknown-v1.json",
                    "display-" + token + "-v2.json", "Organizer/organizer.lock", "window-abcd.tmp", "other.json" })
                Put(random, "cache only");
            Put("workspace-v1.json", "");
            Inspect(false);
            var display = $"display-{token}-v1.json";
            foreach (var prior in new[] { "workspace-v1.json", "workspace-v2.json", "widgets-v1.json", "market-v1.json",
                "moyi-v1.json", "kmp-v1.json", "window-v1.json", "multiscreen-v1.json", "background-v1.json",
                "dock-v1.json", "studio-v1.json", "download-folders-v1.json", display, "media-v1/music.json",
                "media-v1/wall0.json", "media-v1/wall1.json", "media-v1/wall2.json",
                "links-v1/kmp.state.json", "links-v1/moyi.state.json", "Organizer/organizer-v1.json" })
            {
                Put(prior, "prior private data");
                Inspect(true);
                File.Delete(Path.Combine(directory, prior));
            }
            Inspect(false);
            Put(display, "keep this screen");
            Inspect(true);
            Check(Load(first).Notification() == null, "reads do not announce changes");
            var notice = JsonSerializer.Deserialize<JsonElement>(Save(first, all, null).Notification()!);
            Check(notice.EnumerateObject().Count() == 2 && notice.GetProperty("type").GetString() == "xiyu.updated" &&
                notice.GetProperty("method").GetString() == "packs.save", "other screens receive no payload");
            Call(Load(second));
            Check(Call(Save(first, some, null)).GetBoolean(), "first page created manifest");
            Check(Call(Save(second, all, null), true).GetString()!.Contains("其他窗口"), "concurrent first write rejected");
            Inspect(false, some);
            Check(Call(Load(second)).GetProperty("value").GetString() == some, "refresh other page");
            Check(Call(Save(second, none, some)).GetBoolean(), "refreshed page writes");
            Check(Call(Save(first, some, none), true).GetString()!.Contains("其他窗口"), "stale page despite guessed previous");
            Inspect(false, none);
            Check(Call(Save(first, all, some), true).GetString()!.Contains("其他窗口"), "stale client on same page");
            var formatted = "  " + old + "\r\n";
            File.WriteAllText(manifest, formatted);
            Check(Call(Save(first, all, none), true).GetString()!.Contains("其他窗口"), "external edit detected");
            Inspect(false, formatted);
            Check(new WindowSettings(directory).LoadPacks().Value == formatted &&
                File.ReadAllText(manifest) == formatted, "v1 read does not eagerly rewrite the user's manifest");
            Check(Call(Load(second)).GetProperty("value").GetString() == formatted, "second screen reads same v1 snapshot");
            Check(Call(Save(first, all, old), true).GetString()!.Contains("其他窗口"), "v1 compare uses original text");
            Check(Call(Save(first, boundary, formatted)).GetBoolean(), "explicit edit upgrades to v2");
            Check(Call(Save(second, some, formatted), true).GetString()!.Contains("其他窗口"), "stale v1 client cannot undo upgrade");
            var restart = new WindowSettings(directory).LoadPacks();
            Check(restart.Value == boundary && !restart.Legacy, "restart preserves exact bytes");
            using (DesktopOrganizer.LockLocalData(mutex))
                Call(Save(first, all, boundary), true);
            Check(File.ReadAllText(manifest) == boundary, "parallel session lock");
            using (var other = Service())
            {
                var pending = new[] { service.Handle(Save(first, some, boundary)), other.Handle(Save(new(), all, boundary)) };
                var results = Task.WhenAll(pending).WaitAsync(TimeSpan.FromSeconds(6)).GetAwaiter().GetResult();
                var stored = File.ReadAllText(manifest);
                Check(results.Count(r => r.Contains("\"result\":true")) == 1 && (stored == some || stored == all),
                    "two desktop sessions race for a single commit");
                File.Delete(manifest);
                Call(Save(first, none, stored), true);
                Check(!File.Exists(manifest), "stale save cannot recreate deleted file");
            }
            foreach (var data in new[] { Array.Empty<byte>(), new byte[] { 0xff }, Encoding.UTF8.GetBytes("{"),
                Encoding.UTF8.GetBytes(none.Replace("2,", "3,")), Encoding.UTF8.GetBytes(boundary + " "),
                Encoding.UTF8.GetBytes(old.Replace("agenda", "notes")), Encoding.UTF8.GetBytes(some.Replace("calendar", "desktop")),
                Encoding.UTF8.GetBytes(some.Replace("designer", "crossScreen")) })
            {
                File.WriteAllBytes(manifest, data);
                Call(Load(first), true);
                Call(Save(first, some, null), true);
                Check(File.ReadAllBytes(manifest).SequenceEqual(data), "protect damaged and newer files");
            }
            File.Delete(manifest);
            File.Delete(mutex);
            var backup = Path.Combine(temp.FullName, "backup.json");
            File.WriteAllText(backup, none);
            if (CreateHardLinkW(manifest, backup, 0))
            {
                Call(Load(first), true);
                Call(Save(first, some, none), true);
                Check(File.ReadAllText(backup) == none, "refuse hard-linked manifest");
                File.Delete(manifest);
            }
            File.Delete(mutex);
            if (CreateHardLinkW(mutex, backup, 0))
            {
                Call(Save(first, some, null), true);
                Check(!File.Exists(manifest) && File.ReadAllText(backup) == none, "refuse hard-linked lock");
                File.Delete(mutex);
            }
            var linked = false;
            try { File.CreateSymbolicLink(manifest, backup); linked = true; }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
            if (linked)
            {
                try
                {
                    Call(Load(first), true);
                    Call(Save(first, all, none), true);
                    Check(File.ReadAllText(backup) == none, "refuse symlink target");
                }
                finally { if (File.ResolveLinkTarget(manifest, false)?.FullName == backup) File.Delete(manifest); }
            }
            Check(File.ReadAllText(Path.Combine(directory, display)) == "keep this screen" &&
                Directory.GetFiles(directory, "*.tmp").All(p => Path.GetFileName(p) == "window-abcd.tmp"),
                "companion settings untouched, no leftover staging files");
        }
        finally
        {
            if (temp.Parent?.FullName == Path.TrimEndingDirectorySeparator(Path.GetTempPath()) &&
                temp.Name.StartsWith("xiyu-packs-") && !temp.Attributes.HasFlag(FileAttributes.ReparsePoint))
                temp.Delete(true);
        }
        Console.WriteLine($"Passed {count} pack manifest, upgrade detection, conflict and storage checks.");
    }
}
