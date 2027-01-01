using System.Reflection;
using System.Text.Json;

namespace XiyuDesk;

internal sealed partial class NativeApps
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();
        using var window = new Form
        {
            ShowInTaskbar = false, StartPosition = FormStartPosition.Manual,
            Location = new(-24000, -24000), ClientSize = new(1100, 810), FormBorderStyle = FormBorderStyle.None,
            Opacity = 0
        };
        Exception? failure = null;
        Application.ThreadException += (_, e) => { failure = e.Exception; Console.Error.WriteLine(failure); window.Close(); };
        window.Shown += async (_, _) =>
        {
            try
            {
                await LibraryTest(window);
                await OrganizerTest(window);
                Console.WriteLine("software..."); await SoftwareTest(window);
                Console.WriteLine("NativeApps tests passed");
            }
            catch (Exception e) { failure = e; Console.Error.WriteLine(e); }
            finally { window.Close(); }
        };
        Application.Run(window);
        if (failure != null) Environment.ExitCode = 1;
    }

    private static void Check(bool value, string test)
    {
        if (!value) throw new Exception(test);
    }

    private static void Render(Control widget, int width, int height)
    {
        widget.Size = new(width, height);
        using var target = new Bitmap(width, height);
        widget.DrawToBitmap(target, widget.ClientRectangle);
    }

    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);
    private static JsonElement Reply(object? obj) => JsonSerializer.SerializeToElement(obj, Options);
    private static void Mouse(Control widget, string method, Point point)
    {
        typeof(Control).GetMethod(method, BindingFlags.Instance | BindingFlags.NonPublic)!
            .Invoke(widget, [new MouseEventArgs(MouseButtons.Left, 1, point.X, point.Y, 0)]);
    }

    private static async Task LibraryTest(Form window)
    {
        var actions = new List<string>();
        var requests = new List<string>();
        DockLayout? stored = null;
        bool reject = false;
        int clicks = 0;
        using var image = new Bitmap(64, 64);
        using var encoded = new MemoryStream();
        image.Save(encoded, System.Drawing.Imaging.ImageFormat.Png);
        var icon = "data:image/png;base64," + Convert.ToBase64String(encoded.ToArray());
        using var local = new AppCatalog(() => Enumerable.Range(0, 400).Select(n => new AppCatalog.Source(
            n.ToString(), $"DemoApp {n:000}", () => clicks++, () => icon, () => { })));
        Task<JsonElement> Request(string method, object args)
        {
            requests.Add(method);
            var p = Reply(args);
            switch (method)
            {
                case "apps.list": return Task.FromResult(Reply(local.Scan()));
                case "apps.icon": return Task.FromResult(Reply(local.Icon(p.GetProperty("id").GetString()!)));
                case "apps.launch": return Task.FromResult(Reply(local.Launch(p.GetProperty("id").GetString()!)));
                case "dock.load": return Task.FromResult(Reply(stored));
                case "dock.save":
                    if (reject) throw new IOException();
                    stored = p.Deserialize<DockLayout>(Options)!;
                    Check(stored.Valid(), "invalid Dock write");
                    return Task.FromResult(Reply(true));
                default: throw new InvalidOperationException(method);
            }
        }
        var available = new[] { "apps", "dock", "organizer" };
        using var shelf = new NativeApps("dock", Request, actions.Add) { Size = new(660, 86) };
        shelf.SetInstalled(available);
        window.Controls.Add(shelf);
        Render(shelf, 660, 86);
        Check(shelf.pins.SequenceEqual(["0", "1", "3", "7"]) && requests.SequenceEqual(["dock.load"]),
            "default dock does not scan apps");
        using var widget = new NativeApps("apps", Request, actions.Add) { Size = new(920, 690) };
        widget.SetInstalled(available);
        window.Controls.Add(widget);
        widget.BringToFront();
        Render(widget, 920, 690);
        await Task.Delay(60);
        Check(widget.results.Length == 404 && widget.catalog.Count == 400, "scan on demand");
        Check(widget.icons.Count is > 0 and < MaxIcons && widget.icons.Values.All(b => b != null),
            "visible icons fetched and decoded");
        for (int n=1; n<=15; n++)
        {
            widget.scroll.Value = n * 4;
            await Task.Yield();
        }
        Check(widget.icons.Count <= MaxIcons && requests.Count < 400, "bounded viewport cache");
        widget.search.Text = "DemoApp 003";
        var key = widget.results.Single();
        Check(widget.scroll.Value == 0, "reset search offset");
        widget.EditCategory(key);
        Check(!widget.CanLeave, "protect edit");
        widget.editBox.Text = "音频";
        widget.EditFinished(true);
        Check(stored?.Groups[key] == "音频" && widget.CanLeave, "custom category");
        widget.search.Text = "音频";
        Check(widget.results.Single() == key, "search custom category");

        var grid = widget.list!;
        var dock = widget.tray!;
        Point destination = grid.PointToClient(dock.PointToScreen(new Point(dock.Width - 2, dock.Height / 2)));
        Mouse(grid, "OnMouseDown", new(36, 24));
        Mouse(grid, "OnMouseMove", destination);
        Mouse(grid, "OnMouseUp", destination);
        Check(stored!.Order.Last() == key && clicks == 0, "grid drag pins without launching");
        shelf.ReloadDock();
        Check(shelf.pins.Last() == key && shelf.catalog.ContainsKey(key), "external Dock reload");
        widget.Place(key, 0);
        Check(stored.Order.First() == key && stored.Order.Contains("8"), "reorder preserves hidden tools");
        widget.TogglePin("0");
        Check(stored.Order.Contains("0"), "cannot remove library");
        widget.Launch(key);
        widget.Launch("8");
        widget.Launch("7");
        widget.Launch("x");
        Check(clicks == 1 && actions.SequenceEqual(["organizer"]), "only allowed actions launch");

        reject = true;
        widget.TogglePin(key);
        Check(widget.pins.Contains(key) && widget.CanLeave, "failed save rolls back");
        reject = false;
        widget.TogglePin(key);
        Check(!stored.Order.Contains(key), "remove item");
        widget.search.Clear();
        foreach (var id in widget.catalog.Keys.Take(12)) widget.TogglePin(id);
        Check(stored.Order.Length == 13, "13 pin limit");
        widget.SetInstalled(["apps"]);
        Check(!dock.Visible && !widget.buttons["organize"].Visible, "components are independent");
        Render(widget, 540, 350);
        widget.SetInstalled(["dock", "music", "archive"]);
        Check(!widget.pins.Contains("7") && widget.pins.Contains("2") && widget.pins.Contains("8"), "installed tools");
        widget.EditCategory(key);
        Check(widget.CanLeave && !widget.editing, "standalone Dock has no category editor");
        Render(widget, 1010, 740);
        widget.SetPaused(true);
        shelf.SetPaused(true);
        int before = requests.Count;
        widget.ReloadDock();
        shelf.ReloadDock();
        await Task.Delay(25);
        Check(requests.Count == before && widget.icons.Count == 0, "pause releases pixels and defers reloads");
        widget.SetPaused(false);
        Check(requests.Count > before, "resume reloads deferred state");
    }


    private static async Task SoftwareTest(Form window)
    {
        var requests = new List<string>();
        var acted = new List<(string Method, JsonElement Params)>();
        string token = new('d', 64), folder = new('b', 32);
        string Config(object bindings) => JsonSerializer.Serialize(new { version = 1, paused = false, rules = new object[0], bindings });
        string? config = null;
        string provider = "qq";
        bool pending = false;
        TaskCompletionSource<JsonElement>? delayed = null;
        Task<JsonElement> Fake(string method, object payload)
        {
            Console.WriteLine("request " + method); requests.Add(method);
            switch (method)
            {
                case "studio.load": return Task.FromResult(Reply(config));
                case "apps.list": return Task.FromResult(Reply(new[] { new { id = token } }));
                case "player.sample":
                    if (delayed != null) return delayed.Task;
                    return Task.FromResult(Reply(new { id = token, provider, name = "test", artist = "example",
                        title = "test", controls = new[] { "pause", "next" }, playing = true }));
                case "downloads.sample":
                    return Task.FromResult(Reply(new { name = "example", truncated = false,
                        files = new[] { new { name = "demo.md", bytes = 1234, growth = 66, modified = 123L, partial = false } } }));
                case "ports.sample":
                    return Task.FromResult(Reply(new { state = new { revision = "r8", title = "test", status = "ready",
                        progress = 12, actions = new[] { new { id = "test", label = "demo" } } }, pending, modified = 0L }));
                case "apps.launch":
                case "downloads.open":
                case "player.control":
                case "ports.send":
                    acted.Add((method, Reply(payload)));
                    return Task.FromResult(Reply(true));
                default: throw new InvalidOperationException(method);
            }
        }
        int settings = 0;
        using var widget = new NativeSoftware(Fake, () => settings++) { Size = new(332, 220) };
        Button Button(string key) => (Button)widget.Controls[key]!;
        void Press(string key) => Button(key).PerformClick();
        window.Controls.Add(widget);
        widget.BringToFront();
        Render(widget, 322, 206);
        Check(requests.SequenceEqual(["studio.load"]), "unconfigured software does not sample");
        Press("settings");
        Check(settings == 1, "on-demand configuration");
        config = Config(new { app0 = new { name = "Untrusted", kind = "launcher", app = "https://example.invalid" } });
        widget.ReloadBindings();
        Check(requests.All(m => m == "studio.load") && !Button("launch").Visible, "untrusted target fails closed");
        config = Config(new
        {
            qq = new { name = "Demo player", kind = "player", source = "qq" },
            baidu = new { name = "Example folder", kind = "downloads", folder, folderName = "demo" },
            app0 = new { name = "Integration", kind = "port", port = "example" },
            app1 = new { name = "Launcher", kind = "launcher", app = token }
        });
        provider = "other";
        widget.ReloadBindings();
        Check(!Button("action1").Visible && acted.Count == 0, "mismatched player rejected");
        provider = "qq";
        widget.ReloadBindings();
        Render(widget, 422, 300);
        Check(!Button("action0").Enabled && Button("action1").Enabled && requests.Last() == "player.sample",
            "supported controls only");
        Press("action1");
        Check(acted.Single().Method == "player.control" && acted[0].Params.GetProperty("id").GetString() == token &&
            acted[0].Params.GetProperty("action").GetString() == "pause", "player targets exact session");
        Press("next");
        Check(requests.Last() == "downloads.sample" && widget.Controls["downloads"]!.Visible, "selected download folder");
        Press("action0");
        Check(acted.Last().Method == "downloads.open" && acted.Last().Params.GetProperty("id").GetString() == folder, "grant ID only");
        Press("next");
        Press("action0");
        Check(!widget.CanLeave && !Button("action1").Enabled && acted.Count == 2, "software command requires consent");
        Press("action0");
        Check(widget.CanLeave && acted.Count == 2, "cancel port command");
        Press("action0");
        ((CheckBox)widget.Controls["consent"]!).Checked = true;
        pending = true;
        Press("action1");
        Check(acted.Last().Method == "ports.send" && acted.Last().Params.GetProperty("revision").GetString() == "r8" &&
            acted.Last().Params.GetProperty("label").GetString() == "demo" && !Button("action0").Enabled, "revision and pending safeguards");
        Press("next");
        Check(!requests.Contains("apps.list") && Button("launch").Visible, "read-only until requested");
        Press("launch");
        Check(acted.Last().Method == "apps.launch" && requests.Count(m => m == "apps.list") == 1, "explicit launch only");
        delayed = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
        Press("next");
        Press("next");
        delayed.SetResult(Reply(null));
        await Task.Delay(30);
        Check(requests.Last() == "downloads.sample" && widget.Controls["downloads"]!.Visible, "stale media request ignored");
        widget.SetPaused(true);
        int before = requests.Count;
        widget.ReloadBindings();
        Check(requests.Count == before && acted.Count == 4, "hidden control is idle");
        widget.SetPaused(false);
        Check(requests[^2] == "studio.load" && requests.Last() == "downloads.sample", "resume validates saved source");
    }

    private static async Task OrganizerTest(Form window)
    {
        var temp = Directory.CreateTempSubdirectory("xiyu-native-apps-");
        try
        {
            string desktop = temp.CreateSubdirectory("demo").FullName;
            string FileName(string name) => Path.Combine(desktop, name);
            string moved = Path.Combine(desktop, "汐屿整理", "文档", "report.md");
            File.WriteAllText(FileName("report.md"), "example");
            File.WriteAllText(FileName("other.png"), "dummy");
            File.WriteAllText(FileName("keep.lnk"), "placeholder");
            Directory.CreateDirectory(FileName("folder"));
            var local = new DesktopOrganizer(desktop, Path.Combine(temp.FullName, "state"));
            var calls = new List<string>();
            async Task<JsonElement> Request(string method, object args)
            {
                calls.Add(method);
                var p = Reply(args);
                await Task.Yield();
                switch (method)
                {
                    case "organize.preview": return Reply(local.Preview());
                    case "organize.apply": return Reply(local.Apply(p.GetProperty("token").GetString()!,
                        p.GetProperty("ids").Deserialize<string[]>()!));
                    case "organize.undo": return Reply(local.Undo(p.GetProperty("token").GetString()!));
                    default: throw new InvalidOperationException(method);
                }
            }
            using var widget = new NativeApps("organizer", Request, _ => throw new Exception()) { Size = new(910, 650) };
            widget.SetInstalled(["organizer"]);
            window.Controls.Add(widget);
            Render(widget, 910, 650);
            Check(calls.Count == 0 && widget.CanLeave, "no implicit desktop access");
            await widget.PreviewAsync();
            Check(widget.plan?.Files.Count == 2 && widget.selected.Count == 0, "preview without preselection");
            Render(widget, 550, 390);
            widget.buttons["all"].PerformClick();
            Check(widget.selected.Count == 2, "select all");
            widget.buttons["all"].PerformClick();
            widget.ToggleFile(widget.files.FindIndex(row => row.Header && row.Name.Contains("文档")));
            Check(widget.selected.Count == 1, "select category");
            widget.ConfirmChanges(false);
            Render(widget, 560, 420);
            await widget.ApplyAsync();
            Check(!widget.CanLeave && calls.Count == 1 && !File.Exists(moved), "explicit consent required");
            widget.CancelChanges();
            Check(widget.CanLeave && calls.Count == 1, "cancel does not move");
            widget.ConfirmChanges(false);
            widget.accept.Checked = true;
            var move = widget.ApplyAsync();
            Check(!widget.CanLeave, "guard in-flight movement");
            await widget.ApplyAsync();
            await move;
            Check(calls.Count(m => m == "organize.apply") == 1 && File.Exists(moved) &&
                File.Exists(FileName("keep.lnk")) && File.Exists(FileName("other.png")), "move selected files once");
            Check(widget.plan?.Undo != null && widget.selected.Count == 0, "fresh plan after apply");
            widget.ConfirmChanges(true);
            await widget.ApplyAsync();
            Check(File.Exists(moved), "undo requires separate consent");
            widget.accept.Checked = true;
            await widget.ApplyAsync();
            Check(!File.Exists(moved) && File.Exists(FileName("report.md")) && widget.CanLeave, "undo complete");
            widget.ToggleFile(widget.files.FindIndex(row => row.Name == "report.md"));
            local.Preview();
            widget.ConfirmChanges(false);
            widget.accept.Checked = true;
            await widget.ApplyAsync();
            Check(widget.plan == null && !File.Exists(moved) && widget.CanLeave, "stale preview rejected, no automatic retry");
        }
        finally { temp.Delete(true); }
    }
}
