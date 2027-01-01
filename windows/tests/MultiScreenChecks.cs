using System.Text;
using System.Text.Json;

namespace XiyuDesk;

internal static class MultiScreenChecks
{
    public static void Run(LocalSite site)
    {
        int count = 0;
        void Check(bool value, string label)
        {
            if (!value) throw new InvalidOperationException(label);
            count++;
        }
        void Refuse(Action action, string label)
        {
            try { action(); throw new InvalidOperationException(label); }
            catch (Exception ex) when (ex is InvalidDataException or JsonException) { count++; }
        }

        var a = new string('a', 64);
        var b = new string('b', 64);
        var c = new string('c', 64);
        var main = new DisplayLayouts.Candidate(@"\\.\DISPLAY3", a, new(1920, 1080), true);
        var side = main with { Device = @"\\.\DISPLAY2", Key = b, Primary = false };
        var above = main with { Device = @"\\.\DISPLAY1", Key = c, Size = new Size(1080, 1920), Primary = false };
        var left = new Rectangle(-1920, 0, 1920, 1040);
        var right = new Rectangle(0, 0, 1920, 1030);
        var upper = new Rectangle(0, -1920, 1080, 1880);
        var set = DisplayLayouts.Targets([side, above, main], [left, upper, right]);
        Check(set.Length == 3 && set[0].Info.Id == a, "find primary regardless of enumeration order");
        Check(DisplayLayouts.Anchor(set, null, b)?.WorkArea == left, "remembered leader on left");
        Check(DisplayLayouts.Anchor(set, c, a)?.WorkArea == upper, "portrait screen remains assigned");
        var reduced = DisplayLayouts.Targets([main], [right]);
        Check(DisplayLayouts.Anchor(reduced, b, a) == null, "disconnected window cannot claim another screen");
        Check(DisplayLayouts.Anchor(reduced, null, b)?.Info.Id == a, "fresh launch fallback");
        Check(DisplayLayouts.Anchor([], null, b) == null, "driver restarting");
        var reconnect = DisplayLayouts.Targets([main, side with { Device = @"\\.\DISPLAY4" }], [right, left]);
        Check(DisplayLayouts.Anchor(reconnect, b, a)?.Info.Name == "显示器 4", "same identity after renumbering");
        Check(DisplayLayouts.Targets([side, main], [right, right]).Length == 0, "cloned work area");
        Check(DisplayLayouts.Targets([side with { Key = a }, main], [left, right]).Length == 0, "nonunique device key");
        Check(DisplayLayouts.Targets([side with { Key = null }, main], [left, right]).Length == 1, "unknown secondary");
        Check(DisplayLayouts.Targets([side, main], [Rectangle.Empty, right]).Length == 1, "invalid secondary size");
        Check(DisplayLayouts.Targets([main], []).Length == 0, "inconsistent enumeration");
        Check(DisplayLayouts.Targets([main, side with { Device = main.Device }], [right, left]).Length == 0,
            "duplicate device identifier");

        const string style = """
          {"version":1,"active":2,"looks":[null,[0,0,65,1,0,1,0,1,2,0,0,1,0,1,0],null],
           "switches":[{"when":"time","start":1439,"end":0,"slot":1}],
           "profiles":[null,null,{"frames":{"home":{"clock":[0,0,5000,5000]}},
           "forms":{"home":{"clock":{"rotate":-180,"shadow":100,"strokeColor":"#fffCa1","stroke":12,
           "shadowColor":"#010203","blur":96,"offsetX":-64,"offsetY":64,"visibleWhen":"quiet",
           "fromMinute":1439,"toMinute":0,"parents":[7,6,5,4,3,2,1],"group":8}}}}]}
          """;
        bool Valid(string text) => DisplayLayouts.ValidDocument(Encoding.UTF8.GetBytes(text));
        Check(Valid(style), "complete nested layout");
        foreach (var when in new[] { "time", "workday", "weekend", "focus", "running", "waiting", "wide", "narrow", "night" })
            Check(Valid(style.Replace("time", when).Replace("quiet", when)), "allowed rule " + when);
        foreach (var when in new[] { "day", "idle", "quiet" })
            Check(Valid(style.Replace("quiet", when)) && !Valid(style.Replace("time", when)), "visibility only " + when);
        foreach (var (token, invalid) in new[] {
            ("-180", "-181"), ("-180", "181"), ("-180", "1.5"), ("100,", "101,"), ("#fffCa1", "fffCa1"),
            ("#010203", "#xxxxx1"), ("#010203", "url(file)"), ("12,", "13,"), ("96,", "97,"), ("-64", "-65"),
            (":64,", ":65,"), ("quiet", "eval"), ("time", "script"), ("1439", "1440"), ("7,6,5", "7,7,5"),
            ("7,6,5", "48,6,5"), ("7,6,5", "8,7,6,5"), ("7,6,5,4,3,2,1", ""), ("active", "workspace"),
            ("active\":2", "active\":3"), ("slot\":1", "slot\":3"), ("slot\":1", "slot\":1,\"task\":1"),
            ("0,0,65,1", "0,0,65"), ("0,0,65,1", "0,0,120,1"), ("null,[0,0", "[0,0") })
            Check(!Valid(style.Replace(token, invalid)), "refuse invalid display document " + invalid);
        const string rule = """{"when":"time","start":1439,"end":0,"slot":1}""";
        Check(Valid(style.Replace(rule, string.Join(",", Enumerable.Repeat(rule, 6)))), "six rules");
        Check(!Valid(style.Replace(rule, string.Join(",", Enumerable.Repeat(rule, 7)))), "too many rules");

        var temp = Directory.CreateTempSubdirectory("xiyu-multi-");
        try
        {
            var dir = Path.Combine(temp.FullName, "XiyuDesk");
            var settings = new WindowSettings(dir);
            Check(!settings.LoadScreens().Enabled && !Directory.Exists(dir), "single screen is the default");
            var prefs = new ScreenPreference(1, true, b, []).Pin(a, true).Pin(b, true).Pin(b, true);
            settings.SaveScreens(prefs);
            var restored = new WindowSettings(dir).LoadScreens();
            Check(restored.Enabled && restored.Anchor == b && restored.Pins.SequenceEqual([a, b]), "recover on restart");
            settings.SaveScreens(restored.Pin(a, false) with { Enabled = false });
            var disabled = settings.LoadScreens();
            Check(!disabled.Enabled && disabled.Pins.SequenceEqual([b]), "retain other pin on disable");
            Check(!File.Exists(Path.Combine(dir, "window-v1.json")), "single-window preferences unaffected");
            Refuse(() => settings.SaveScreens(prefs with { Version = 2 }), "unsupported version");
            Refuse(() => settings.SaveScreens(prefs with { Anchor = null }), "no assigned leader");
            Refuse(() => settings.SaveScreens(prefs with { Pins = [a, a] }), "duplicate pin");
            Refuse(() => settings.SaveScreens(prefs with { Pins = [@"..\private"] }), "no file paths");
            var file = Path.Combine(dir, "multiscreen-v1.json");
            foreach (var bad in new[] { "{}", "{", "[]", """{"Version":2,"Enabled":false,"Anchor":null,"Pins":[]}""",
                    """{"Version":1,"Enabled":false,"Anchor":null,"Pins":[],"Extra":true}""" })
            {
                File.WriteAllText(file, bad);
                Refuse(() => settings.LoadScreens(), "bad state");
                Refuse(() => settings.SaveScreens(prefs), "preserve bad state");
                Check(File.ReadAllText(file) == bad, "never replace unrecognized state");
            }

            using var service = new DesktopService(temp.FullName, () => throw new InvalidOperationException(), () => new AppCatalog(() => []));
            var first = new PageRevision();
            var second = new PageRevision();
            var ticket = new string('e', 64);
            DesktopRequest Request(PageRevision page, string method, object args, string? bound = null, DisplayLayouts.Info? info = null)
            {
                var input = JsonSerializer.Serialize(new { ticket, method, id = Guid.NewGuid().ToString(), @params = args });
                var req = DesktopRequest.Read(input, site.Root.AbsoluteUri, site, ticket) ?? throw new InvalidOperationException(method);
                return req with { Page = page, BoundDisplay = bound, Display = info };
            }
            JsonElement Call(DesktopRequest req, bool denied = false)
            {
                var reply = service.Handle(req).WaitAsync(TimeSpan.FromSeconds(6)).GetAwaiter().GetResult();
                var obj = JsonSerializer.Deserialize<JsonElement>(reply);
                Check(obj.TryGetProperty(denied ? "error" : "result", out _), req.Method);
                return obj.GetProperty(denied ? "error" : "result");
            }
            var empty = new { };
            var lead = set.Single(t => t.Info.Id == a).Info with { Multi = true };
            var secondary = set.Single(t => t.Info.Id == b).Info with { Multi = true, Leader = false };
            Check(Call(Request(first, "display.current", empty, a, lead)).GetProperty("leader").GetBoolean(), "one leader");
            Check(!Call(Request(second, "display.current", empty, b, secondary)).GetProperty("leader").GetBoolean(), "secondary role");
            Call(Request(second, "display.load", new { id = a }), denied: true);
            Call(Request(first, "display.load", new { id = a }, a));
            Call(Request(second, "display.load", new { id = b }, b));
            var writeA = Request(first, "display.save", new { id = a, value = style }, a);
            var writeB = Request(second, "display.save", new { id = b, value = style.Replace("-180", "90") }, b);
            var jobs = new[] { service.Handle(writeA), service.Handle(writeB) };
            Check(Task.WaitAll(jobs, TimeSpan.FromSeconds(6)) && jobs.All(j => j.Result.Contains("\"result\":true")),
                "parallel edits to separate screens persist");
            Check(File.ReadAllText(Path.Combine(dir, $"display-{a}-v1.json")) == style, "screen A on disk");
            Check(File.ReadAllText(Path.Combine(dir, $"display-{b}-v1.json")) == style.Replace("-180", "90"), "screen B on disk");
            Call(writeB with { BoundDisplay = a }, denied: true);
            // The leader may have visited both screens in single-window mode.
            Call(Request(first, "display.current", empty, null, secondary with { Multi = false, Leader = true }));
            Call(Request(first, "display.load", new { id = b }, a), denied: true);
            Call(Request(first, "display.load", new { id = b }));
            Call(writeB);
            Check(Call(writeB with { Page = first, BoundDisplay = null }, denied: true).GetString()!.Contains("其他窗口"),
                "old single-screen cache cannot overwrite a secondary");
            Check(writeA.Notification()!.Contains(a) && !writeA.Notification()!.Contains("clock"), "screen event has no content");
            foreach (var (name, read, write) in new (string, object, object)[] {
                ("widgets", empty, new { value = "{}" }),
                ("workspace", empty, new { value = "{}" }),
                ("background", empty, new { mode = "auto" }),
                ("market", empty, new { value = "{}" }),
                ("dock", empty, new { order = new[] { "0" }, groups = new { } }),
                ("studio", empty, new { value = """{"version":1}""" }),
                ("personal", new { kind = "kmp" }, new { kind = "kmp", value = """{"version":1}""" }),
                ("personal", new { kind = "moyi" }, new { kind = "moyi", value = """{"version":1}""" }) })
            {
                var readFirst = Request(first, name + ".load", read);
                var readSecond = Request(second, name + ".load", read);
                var save = Request(first, name + ".save", write);
                var stale = Request(second, name + ".save", write);
                Check(readFirst.Notification() == null && !save.Notification()!.Contains("value") &&
                    save.Notification()!.Contains("xiyu.updated"), "content-free update event");
                Call(readFirst);
                Call(readSecond);
                Call(save);
                Call(save); // subsequent writes by the same page are valid
                Check(Call(stale, denied: true).GetString()!.Contains("其他窗口"), "stale " + name);
                Call(readSecond);
                Call(stale);
                Call(save, denied: true);
            }
        }
        finally
        {
            if (temp.Parent?.FullName == Path.TrimEndingDirectorySeparator(Path.GetTempPath()) &&
                temp.Name.StartsWith("xiyu-multi-") && !temp.Attributes.HasFlag(FileAttributes.ReparsePoint))
                temp.Delete(true);
        }
        Console.WriteLine($"Passed {count} multi-screen preference, role, schema and concurrency checks.");
    }
}
