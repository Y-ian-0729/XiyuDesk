using System.Text.Json;

namespace XiyuDesk;

internal static class DesktopChecks
{
    public static void Run(LocalSite site)
    {
        int count = 0;
        void Check(bool condition, string label)
        {
            if (!condition) throw new InvalidOperationException(label);
            count++;
        }
        var ticket = new string('b', 64);
        var app = new string('a', 64);
        var token = Guid.NewGuid().ToString("N");
        var id = Guid.NewGuid().ToString();
        var root = site.Root.AbsoluteUri;
        string Frame(string method, object args) =>
            JsonSerializer.Serialize(new { ticket, method, id, @params = args });
        bool Accept(string method, object args) =>
            DesktopRequest.Read(Frame(method, args), root, site, ticket) != null;
        var frame = Frame("apps.list", new { });
        foreach (var url in new[] { root + "file", root + "#hash", "file:///test", "http://localhost:51632/" })
            Check(DesktopRequest.Read(frame, url, site, ticket) == null, "untrusted document");
        foreach (var wrong in new[] { null, "", app, "not-a-ticket" })
            Check(DesktopRequest.Read(frame, root, site, wrong) == null, "wrong ticket");
        foreach (var bad in new[] { "{}", "broken", "null", "[]", new string('x', 530000),
            frame.Replace("\"params\":", "\"params\":{},\"params\":") })
            Check(DesktopRequest.Read(bad, root, site, ticket) == null, "bad frame");
        Check(Accept("apps.list", new { }), "catalog");
        Check(Accept("sessions.connect", new { }), "local session access");
        Check(!Accept("sessions.connect", new { root = "../" }), "session root not controlled by page");
        Check(Accept("apps.icon", new { id = app }), "icon");
        Check(Accept("apps.launch", new { id = app }), "launch by id");
        Check(!Accept("apps.launch", new { id = "test.exe" }), "no paths");
        Check(!Accept("apps.launch", new { id = app, args = "x" }), "no arguments");
        Check(!Accept("launch", new { id = app }), "unknown operation");
        Check(!Accept("organize.preview", new { desktop = "/" }), "no root selection");
        Check(Accept("organize.apply", new { token, ids = new[] { token } }), "selection");
        Check(!Accept("organize.apply", new { token, ids = new[] { token, token } }), "duplicate selection");
        Check(!Accept("organize.apply", new { token, ids = new[] { "../a" } }), "no file paths");
        Check(!Accept("organize.undo", new { token, target = "desktop" }), "no undo target override");
        Check(Accept("organize.undo", new { token }), "undo");
        Check(Accept("dock.load", new { }), "load");
        Check(Accept("background.load", new { }), "background read");
        Check(!Accept("background.load", new { mode = "still" }), "no read arguments");
        Check(!Accept("background.save", new { }), "missing background mode");
        Check(!Accept("background.save", new { mode = "eco", path = "other" }), "no background paths");
        foreach (object? invalid in new object?[] { null, "AUTO", "eco ", "video", 1, true, new { }, new[] { "still" } })
            Check(!Accept("background.save", new { mode = invalid }), "invalid background mode");
        var duplicate = Frame("background.save", new { mode = "eco" })
            .Replace("\"mode\":\"eco\"", "\"mode\":\"auto\",\"mode\":\"eco\"");
        Check(DesktopRequest.Read(duplicate, root, site, ticket) == null, "duplicate background mode");
        Check(Accept("workspace.load", new { }), "read workspace");
        Check(!Accept("workspace.load", new { path = "other" }), "no workspace read path");
        Check(!Accept("workspace.save", new { }), "missing workspace JSON");
        Check(!Accept("workspace.save", new { value = "{}", path = "other" }), "no workspace write path");
        foreach (object? invalid in new object?[] { null, 1, true, new { }, "", "[]", "{", "null", "false",
            "{\"a\":1,\"a\":2}", "{\"a\":1}[]", "{\"a\":1,}", new string(' ', 16384) + "{}" })
            Check(!Accept("workspace.save", new { value = invalid }), "invalid workspace preferences");
        var sample = Frame("workspace.save", new { value = "{}" });
        Check(DesktopRequest.Read(sample, root + "#untrusted", site, ticket) == null, "workspace trusted source");
        Check(DesktopRequest.Read(sample, root, site, app) == null, "workspace ticket required");
        Check(DesktopRequest.Read(sample.Replace("\"value\":", "\"value\":\"{}\",\"value\":"),
            root, site, ticket) == null, "duplicate workspace args");
        Check(DesktopRequest.Read(sample.Replace("{}", "\\ud800"), root, site, ticket) == null,
            "malformed workspace string");
        // Eight ASCII bytes around 5,458 three-byte characters and two spaces.
        var maxWorkspace = "{\"a\":\"" + new string('汐', 5458) + "\"}  ";
        Check(Accept("workspace.save", new { value = maxWorkspace }), "16 KiB workspace");
        Check(!Accept("workspace.save", new { value = maxWorkspace + " " }), "UTF-8 byte limit");
        var groups = new Dictionary<string, string> { [app] = "创作" };
        Check(Accept("dock.save", new { order = new[] { app, "0" }, groups }), "save");
        foreach (var invalid in new[] { new[] { "1" }, ["0", "0"], ["0", "2", "xyz"], ["0", "9"] })
            Check(!Accept("dock.save", new { order = invalid, groups }), "invalid dock");
        Check(!Accept("dock.save", new { order = new[] { "0" }, groups = new { path = "X" } }), "invalid key");
        var folder = Directory.CreateTempSubdirectory("xiyu-settings-");
        try
        {
            var store = new DockSettings(folder.FullName);
            Check(store.Load() == null, "new profile");
            store.Save(new DockLayout(["1", app, "0"], groups));
            store.Save(new DockLayout([app, "0", "1"], groups));
            var saved = new DockSettings(folder.FullName).Load();
            Check(saved != null && saved.Order.SequenceEqual([app, "0", "1"]) &&
                saved.Groups[app] == "创作", "settings across restarts");
            Check(folder.GetFiles().Length == 1, "no scratch settings");
            var opened = 0;
            var item = new AppCatalog.Source("local", "测试工具", () => opened++, () => null, () => { });
            var desktop = folder.CreateSubdirectory("Desktop").FullName;
            File.WriteAllText(Path.Combine(desktop, "test.txt"), "fixture");
            using var service = new DesktopService(folder.FullName, () => desktop, () => new AppCatalog(() => [item]));
            JsonElement Request(string method, object args)
            {
                var request = DesktopRequest.Read(Frame(method, args), root, site, ticket)!;
                var reply = service.Handle(request).WaitAsync(TimeSpan.FromSeconds(5)).GetAwaiter().GetResult();
                var message = JsonSerializer.Deserialize<JsonElement>(reply);
                Check(message.GetProperty("id").GetString() == id, "matching response");
                return message.GetProperty("result");
            }
            var key = Request("apps.list", new { })[0].GetProperty("id").GetString();
            Check(Request("apps.launch", new { id = key }).GetBoolean() && opened == 1, "STA application launch");
            Check(!Request("apps.launch", new { id = app }).GetBoolean() && opened == 1, "unknown application");
            Check(Request("dock.save", new { order = new[] { "0", key }, groups }).GetBoolean(), "save layout");
            Check(Request("dock.load", new { }).GetProperty("order")[1].GetString() == key, "restore layout");
            var directory = Path.Combine(folder.FullName, "XiyuDesk");
            var background = Path.Combine(directory, "background-v1.json");
            Check(Request("background.load", new { }).ValueKind == JsonValueKind.Null && !File.Exists(background),
                "default background does not write");
            foreach (var mode in new[] { "auto", "eco", "still" })
            {
                Check(Request("background.save", new { mode }).GetBoolean(), "save background");
                Check(Request("background.load", new { }).GetString() == mode, "restore background");
                Check(new WindowSettings(directory).LoadBackground() == mode, "persist background across restart");
            }
            foreach (var bad in new[] { "null", "{", "{\"mode\":\"external\"}",
                "{\"mode\":\"\\ud800\"}", new string('x', 130) })
            {
                File.WriteAllText(background, bad);
                Check(Request("background.load", new { }).GetString() == "auto", "corrupt preference fallback");
            }
            Check(Request("dock.load", new { }).GetProperty("order")[1].GetString() == key, "Dock unchanged");
            Check(Directory.GetFiles(directory).Length == 2, "separate settings, no cache files");
            var workspace = Path.Combine(directory, "workspace-v1.json");
            Check(Request("workspace.load", new { }).ValueKind == JsonValueKind.Null && !File.Exists(workspace),
                "workspace reads do not create files");
            Check(Request("workspace.save", new { value = maxWorkspace }).GetBoolean(), "save full workspace");
            Check(new FileInfo(workspace).Length == 16384, "workspace stored as UTF-8 without BOM");
            Check(Request("workspace.load", new { }).GetString() == maxWorkspace, "full workspace restored unchanged");
            const string prefs = """{"theme":"星海","widgets":["dock","日程"],"view":{"compact":true}}""";
            Check(Request("workspace.save", new { value = prefs }).GetBoolean(), "replace workspace");
            Check(new WindowSettings(directory).LoadWorkspace() == prefs, "workspace persists after restart");
            using (File.OpenRead(workspace))
            {
                var write = DesktopRequest.Read(sample, root, site, ticket)!;
                var failure = service.Handle(write).WaitAsync(TimeSpan.FromSeconds(5)).GetAwaiter().GetResult();
                var error = JsonSerializer.Deserialize<JsonElement>(failure).GetProperty("error").GetString();
                Check(error != null && error.Contains("偏好") && !error.Contains(folder.Name), "write failure redacted");
            }
            Check(Request("workspace.load", new { }).GetString() == prefs, "failed replacement retained preferences");
            Check(Directory.GetFiles(directory).Length == 3, "no leftover workspace temp file");
            foreach (var bad in new[] { "null", "[]", "{", maxWorkspace + " ", "{\"a\":1,\"a\":2}" })
            {
                File.WriteAllText(workspace, bad);
                Check(Request("workspace.load", new { }).ValueKind == JsonValueKind.Null, "corrupt workspace fallback");
            }
            File.WriteAllBytes(workspace, [123, 34, 97, 34, 58, 34, 255, 34, 125]);
            Check(Request("workspace.load", new { }).ValueKind == JsonValueKind.Null, "malformed UTF-8 fallback");
            Check(Request("workspace.save", new { value = prefs }).GetBoolean(), "replace damaged preferences");
            Check(Request("dock.load", new { }).GetProperty("order")[1].GetString() == key, "independent Dock");
            var plan = Request("organize.preview", new { });
            Check(plan.GetProperty("files").GetArrayLength() == 1, "synthetic preview");
            var outcome = Request("organize.apply", new
            {
                token = plan.GetProperty("token").GetString(),
                ids = new[] { plan.GetProperty("files")[0].GetProperty("id").GetString() }
            });
            Check(outcome.GetProperty("moved").GetInt32() == 1, "synthetic move");
            var undo = Request("organize.undo", new { token = outcome.GetProperty("undo").GetProperty("token").GetString() });
            Check(undo.GetProperty("moved").GetInt32() == 1, "synthetic undo");
            // WinForms closes a Form on exit and the enclosing using scope disposes it again.
            service.Dispose();
        }
        finally
        {
            if (folder.Parent?.FullName == Path.TrimEndingDirectorySeparator(Path.GetTempPath())
                && folder.Name.StartsWith("xiyu-settings-", StringComparison.Ordinal) && folder.LinkTarget == null)
            {
                Directory.Delete(folder.FullName, recursive: true);
            }
        }
        Console.WriteLine($"Passed {count} desktop bridge and Dock checks.");
    }
}
