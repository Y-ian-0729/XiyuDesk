using System.Text.Json;

namespace XiyuDesk;

internal sealed partial class NativeExtensions
{
    private static void Verify(bool ok, string step)
    {
        if (!ok) throw new InvalidOperationException("Extensions: " + step);
    }

    internal static void VerifyExtensions(Form host, WindowSettings settings)
    {
        const string example = """
        {"version":1,"themes":[],"extensions":{
          "ext4":{"version":1,"id":"studio-list","name":"发布检查","author":"汐屿","description":"清单","type":"checklist","accent":"tide","config":{"items":["检查标题","检查字幕"]}},
          "ext0":{"version":1,"id":"studio-clock","name":"世界时钟","author":"汐屿","description":"日期与时间","type":"world-clock","accent":"blue","config":{"zones":[{"label":"上海","timeZone":"Asia/Shanghai"},{"label":"伦敦","timeZone":"Europe/London"},{"label":"纽约","timeZone":"America/New_York"}]}},
          "ext2":{"version":1,"id":"studio-sprint","name":"深度工作","author":"汐屿","description":"工作节奏","type":"timer","accent":"iris","config":{"minutes":45,"breakMinutes":10}}
        }}
        """;
        void Save(string value) => settings.SaveMarket(JsonSerializer.SerializeToElement(new { value }));
        Verify(NativeExtension.Read(settings).Length == 0, "no local market");
        Save(example);
        var definitions = NativeExtension.Read(settings);
        Verify(definitions.Length == 3 && definitions[0].Zones.Length == 3 && definitions[1].Duration == 2700000 &&
            definitions[2].Labels[1] == "检查字幕", "registry slot order");
        var clock = definitions[0].Zones[2];
        Verify(clock.GetUtcOffset(new DateTimeOffset(2026, 7, 3, 0, 0, 0, TimeSpan.Zero)) !=
            clock.GetUtcOffset(new DateTimeOffset(2026, 12, 3, 0, 0, 0, TimeSpan.Zero)), "daylight saving");
        var sprint = definitions[1];
        sprint.Toggle(10000);
        sprint.Toggle(40000);
        Verify(sprint.Until == 0 && sprint.Remaining == 2670000, "pause");
        sprint.Toggle(70000);
        sprint.Advance(5000000);
        Verify(sprint.Until == 0 && sprint.Remaining == 0, "settles after sleep");
        int details = 0;
        using (var view = new NativeExtensions(settings, () => details++) { Size = new(320, 218) })
        {
            host.Controls.Add(view);
            view.BringToFront();
            for (int i = 0; i < 500 && view.Current == null && !view.failed; i++)
            {
                Application.DoEvents();
                Thread.Sleep(5);
            }
            Verify(view.Current?.Kind == NativeExtension.View.Clock && view.tick.Enabled, "world clock active");
            view.action.PerformClick();
            Verify(view.Current!.ShortTime, "12H");
            view.next.PerformClick();
            Verify(!view.tick.Enabled && view.Current!.Duration == 2700000, "idle timer");
            view.phase.PerformClick();
            Verify(view.Current!.Duration == 600000 && view.Current.Rest, "rest");
            view.action.PerformClick();
            Verify(view.tick.Enabled && !view.phase.Enabled, "run");
            view.SetPaused(true);
            Verify(!view.tick.Enabled, "hidden stops timer");
            view.SetPaused(false);
            Verify(view.tick.Enabled, "resume");
            view.next.PerformClick();
            Verify(view.list.Visible && !view.tick.Enabled, "checklist has no timer");
            view.ToggleItem(1);
            Verify(view.Current!.Checked == 2 && view.reset.Enabled, "local toggle");
            using var picture = new Bitmap(320, 218);
            for (int i = 0; i < 3; i++)
            {
                view.DrawToBitmap(picture, view.ClientRectangle);
                view.next.PerformClick();
            }
            Verify(view.Current!.Checked == 2, "state survives switching");
            view.reset.PerformClick();
            view.manage.PerformClick();
            Verify(view.Current.Checked == 0 && details == 1 && view.CanLeave, "reset and details");
        }
        Verify(settings.LoadMarket() == example, "interactions never persist");
        foreach (string bad in new[]
        {
            example.Replace("ext4", "ext6"),
            example.Replace("studio-list", "constructor"),
            example.Replace("studio-list", "studio-clock"),
            example.Replace("发布检查", "<script>"),
            example.Replace("检查字幕", "检查标题"),
            example.Replace("Asia/Shanghai", "../other"),
            example.Replace("Asia/Shanghai", "Invalid/Zone"),
            example.Replace("checklist", "browser"),
            example.Replace("45", "181"),
            example.Replace("\"breakMinutes\"", "\"script\":\"run\",\"breakMinutes\""),
            example.Replace("\"tide\"", "\"other\""),
        })
        {
            Save(bad);
            bool rejected = false;
            try { _ = NativeExtension.Read(settings); }
            catch (Exception e) when (NativeCardStore.DataError(e) || e is KeyNotFoundException or
                TimeZoneNotFoundException or InvalidTimeZoneException) { rejected = true; }
            Verify(rejected && settings.LoadMarket() == bad, "reject unsupported manifest without modifying original");
        }
        Console.WriteLine("Declarative extensions verified.");
    }
}
