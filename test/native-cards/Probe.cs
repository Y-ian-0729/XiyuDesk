using System.Text.Json;
using System.Text.Json.Nodes;
using static XiyuDesk.NativeCardStore;

namespace XiyuDesk;

internal sealed partial class NativeCard
{
    private static void Check(bool condition, string name)
    {
        if (!condition) throw new InvalidOperationException("Failed: " + name);
    }

    [STAThread]
    static void Main()
    {
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Application.EnableVisualStyles();
        var path = Directory.CreateTempSubdirectory("xiyu-cards-");
        try { Verify(path.FullName); }
        finally { path.Delete(true); }
        Console.WriteLine("Native cards verified.");
    }

    private static void Verify(string dir)
    {
        var settings = new WindowSettings(dir);
        static JsonElement Doc(string value) => JsonSerializer.SerializeToElement(new { value });
        var address = new Uri("http://127.0.0.1:1234/");
        int opened = 0;
        using var host = new Form
        {
            ClientSize = new Size(840, 640), StartPosition = FormStartPosition.Manual,
            Location = new Point(-15000, -15000), ShowInTaskbar = false, Opacity = 0
        };
        host.Show();
        NativeTutor.VerifyTutor(host);
        NativeExtensions.VerifyExtensions(host, settings);
        NativeCard Mount(string id)
        {
            var card = new NativeCard(id, settings, address, null, () => opened++) { Size = new(310, 210) };
            host.Controls.Add(card);
            card.BringToFront();
            return card;
        }
        JsonObject Widgets() => JsonNode.Parse(settings.LoadWidgets()!)!.AsObject();
        static void Render(NativeCard card, Size size)
        {
            card.Size = size;
            using var image = new Bitmap(size.Width, size.Height);
            card.DrawToBitmap(image, card.ClientRectangle);
            Check(card.Controls.Cast<Control>().All(c => card.ClientRectangle.Contains(c.Bounds)), card.id + " child bounds");
        }

        // No coordinates or credential exist. Rendering can never request a real forecast.
        using var weather = Mount("weather");
        Check(weather.place == null && weather.weatherRequest == null && !weather.wake.Enabled, "no weather traffic");
        weather.Command("details");
        Check(opened == 1, "details");
        string key = new('a', 64);
        Check(!CanRequest(new Uri("http://example.com/"), key) &&
            !CanRequest(new Uri("http://127.0.0.1:1234/?x"), key) && !CanRequest(address, null) && CanRequest(address, key),
            "local-only weather target");
        var loc = JsonNode.Parse("""{"consent":"old","lat":40,"lon":80}""")!.AsObject();
        Check(AuthorizedPlace(loc) == null, "expired consent");
        loc["consent"] = Consent;
        loc["lat"] = 12.34567;
        Check(AuthorizedPlace(loc) == null, "location precision");
        loc["lat"] = 12.3456;
        Check(AuthorizedPlace(loc) == (12.3456, 80d), "consent");
        var decoded = DecodeWeather("""{"rows":[{"t":120,"temp":23.0,"code":"cloudy","humidity":60}],"next":300,"reason":"busy"}"""u8.ToArray());
        Check(decoded.Stale && decoded.Rows[0].Temp == 23 && decoded.Next == 300, "weather response");

        settings.SaveWidgets(Doc("""{"version":1,"notes":{"pages":["一","二","三"],"index":1,"extra":true}}"""));
        using var calendar = Mount("calendar");
        using var tasks = Mount("tasks");
        using var goal = Mount("countdown");
        using var notes = Mount("notes");
        Check(notes.editor!.Text == "二" && !notes.wake.Enabled, "read notes");
        notes.editor.Text = "第 2 页\r\n保留换行";
        Check(!notes.CanLeave && notes.wake.Enabled, "debounce");
        calendar.Command("day", 12);
        Check(tasks.selected is { Day: 12 } && tasks.dayFilter, "linked date");
        tasks.editor!.Text = "测试";
        Check(!tasks.TrySave() && opened == 1, "block loss of draft");
        tasks.Command("save");
        Check(tasks.CanLeave && tasks.order.Length == 1 && calendar.marked!.Contains(tasks.selected), "add + calendar mark");
        tasks.Command("done", 0);
        Check(calendar.marked!.Count == 0, "complete");
        Check(notes.TrySave() && !notes.wake.Enabled, "flush notes");
        notes.Command("page", 2);
        Check(notes.editor.Text == "三" && notes.CanLeave, "switch page");
        var widgets = Widgets();
        Check((bool)widgets["tasks"]!["items"]![0]!["done"]! && (bool)widgets["notes"]!["extra"]! &&
            (string?)widgets["notes"]!["pages"]![1] == "第 2 页\n保留换行", "merge distinct slots");
        tasks.editor.Text = "另一件事";
        tasks.Command("done", 0);
        Check(!tasks.CanLeave, "mark done does not clear a draft");
        tasks.Command("cancel");
        tasks.Command("date");
        Render(tasks, new Size(210, 100));
        tasks.picker!.Value = new DateTime(2026, 2, 2);
        tasks.Command("setDate");
        Check(tasks.selected == new DateOnly(2026, 2, 2) && calendar.selected == tasks.selected, "standalone date picker");
        goal.Command("add");
        Check(!goal.CanLeave, "goal draft");
        Render(goal, new Size(210, 100));
        goal.editor!.Text = "纪念日";
        goal.Command("save");
        goal.Command("add");
        goal.editor!.Text = "第二个";
        goal.Command("save");
        goal.Command("next");
        Check(goal.GoalCount == 2 && goal.goalIndex == 0 && goal.CanLeave, "countdown list");
        notes.editor.Text = "本机";
        widgets = Widgets();
        widgets["notes"]!["pages"]![2] = "外部";
        settings.SaveWidgets(Doc(widgets.ToJsonString()));
        Check(!notes.TrySave() && notes.editor.Text == "本机" && !notes.CanLeave &&
            (string?)Widgets()["notes"]!["pages"]![2] == "外部", "reject stale save and preserve draft");
        notes.Command("cancel");
        Check(notes.editor.Text == "外部" && notes.CanLeave, "cancel and reload");
        notes.editor.Text = new string('好', 1501);
        Check(!notes.TrySave(), "notes bound");
        notes.Command("cancel");
        settings.SaveWorkspace(Doc("""{"version":1,"active":0,"profiles":[{}],"rest":3,"minutes":50,"bookmarks":["z"]}"""));
        using var focus = Mount("focus");
        focus.Command("toggle");
        Check(focus.clock is { Duration: 3000000 } && focus.wake.Enabled, "configured focus");
        focus.SetPaused(true);
        Check(!focus.wake.Enabled, "paused");
        focus.SetPaused(false);
        focus.Command("toggle");
        Check(focus.clock is { Remaining: > 0 } && !focus.wake.Enabled, "paused deadline");
        focus.Command("reset");
        focus.Command("phase");
        Check(focus.clock is { Rest: true } && focus.Minutes == 3 &&
            (string?)JsonNode.Parse(settings.LoadWorkspace()!)!["bookmarks"]![0] == "z", "rest and shared workspace");
        var start = new DateTimeOffset(2026, 12, 29, 15, 0, 0, TimeSpan.FromHours(8)).ToUnixTimeMilliseconds();
        var running = FocusClock.Read(null, start).Change("toggle", start, 1);
        var after = running.Change("tick", start + 60000, 1);
        Check(after.Count == 1 && after.Rest && after.Until == 0 && after.Change("tick", start + 65000, 1) == after, "settle once");
        Check(running.Change("tick", start + 86400000, 1).Count == 0, "no credit on later day");

        var value = """{"version":2,"profiles":[{"forms":{},"frames":{}},{"forms":{},"frames":{}},{"forms":{},"frames":{}}],"minutes":30}""";
        settings.SaveWorkspace(JsonSerializer.SerializeToElement(new { version = 2, value }));
        focus.SetPaused(true);
        focus.SetPaused(false);
        focus.Command("toggle");
        Check(focus.Minutes == 30 && JsonNode.Parse(settings.LoadWorkspace()!)!["profiles"]!.AsArray().Count == 3, "v2 layout preserved");
        focus.Command("reset");

        void Personal(string kind, JsonObject data) =>
            settings.SavePersonal(JsonSerializer.SerializeToElement(new { kind, value = data.ToJsonString() }));
        Personal("moyi", new JsonObject { ["version"] = 1, ["entries"] = new JsonArray(new JsonObject { ["at"] = Iso(Today) }) });
        Personal("kmp", new JsonObject { ["version"] = 1, ["cards"] = new JsonArray(new JsonObject { ["due"] = "", ["last"] = "" }) });
        using var moyi = Mount("moyi");
        using var kmp = Mount("kmp");
        Check(moyi.todayCount == 1 && moyi.monthCount == 1 && kmp.todayCount == 1, "private summaries");
        using var resources = Mount("resources");
        for (int i = 0; i < 100 && resources.reading == null; i++) { Application.DoEvents(); Thread.Sleep(10); }
        Check(resources.reading?.MemoryTotal > 0, "resource sample");
        foreach (NativeCard card in host.Controls)
        {
            foreach (var size in new Size[] { new(210, 100), new(320, 210), new(720, 480) }) Render(card, size);
            card.SetPaused(true);
            Check(!card.wake.Enabled && card.sampler == null && card.weatherRequest == null, card.id + " paused");
        }
        const string invalid = """{"version":1,"notes":{"pages":["broken"]}}""";
        settings.SaveWidgets(Doc(invalid));
        notes.SetPaused(false);
        Check(notes.unreadable && !notes.editor.Visible && settings.LoadWidgets() == invalid, "preserve malformed document");
    }
}
