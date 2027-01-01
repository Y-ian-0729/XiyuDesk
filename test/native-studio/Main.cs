using System.Text.Json;

namespace XiyuDesk;
internal static class Cases
{
    static void Assert(bool result, string test)
    {
        if (!result) throw new InvalidOperationException(test);
        Console.WriteLine("✓ " + test);
    }
    [STAThread] static void Main()
    {
        var today = new DateOnly(2026, 8, 12);
        StudioPlan Parse(string text) => StudioLanguage.Parse(text, new Dictionary<string, string>
            { ["app0"] = "绘图工具", ["ext3"] = "世界时钟" }, today);
        var p = Parse("左下角放圆角便签，天气放到右上角并放大到120%");
        Assert(p.Widgets.Length == 2 && p.Widgets[1].Scale == 120, "position, shape and scale");
        p = Parse("请帮我在右上角放一个大号天气，左下角放便签；添加网易云音乐、QQ 音乐和百度网盘；把绘图工具调成宽幅，放在右侧；添加紧凑的世界时钟");
        Assert(p.Widgets.Length == 7 && p.Widgets[6].Id == "ext3", "user-defined names");
        p = Parse("便签写上“确认 QQ Music 的 UI，A 和 B；每天 08:00 暂停音乐。”；加一条明天的高优先级待办「交周报」；创建倒数日“摄影展”30天后");
        Assert(p.Widgets.Length == 3 && p.Widgets[1].Date == "2026-08-13" && p.Rules.Length == 0, "quoted data is inert");
        p = Parse("当 DSH 任务完成时添加待办“复核 {标题}”；每天早上八点切换到专注方案");
        Assert(p.Rules.Length == 2 && p.Rules[1].At == "08:00", "event and time");
        foreach (var sample in new (string Text, string Trigger, string Action, string? Value, string? At)[]
        {
            ("当专注开始时，播放本地音乐", "focus.start", "play", null, null),
            ("专注结束后暂停音乐", "focus.end", "pause", null, null),
            ("每天早上八点切换到专注方案", "daily", "preset", "1", "08:00"),
            ("每天晚上七点半打开世界时钟", "daily", "open", "ext3", "19:30"),
            ("每天 08:15 打开日历", "daily", "open", "calendar", "08:15"),
            ("每天 00:00 切换到日常模式", "daily", "preset", "0", "00:00"),
            ("当 DSH 任务完成时添加待办“复核 {标题}”", "project.done", "task", "复核 {标题}", null),
            ("DSH 项目待审批时，提醒我“请核对 {标题}”", "project.approval", "notify", "请核对 {标题}", null),
            ("日历选择日期时打开待办", "calendar.select", "open", "tasks", null),
            ("下载完成后提醒我“已下载 {标题}”", "download.new", "notify", "已下载 {标题}", null),
            ("保存日记后添加便签“{日期} 写完日记”", "diary.saved", "note", "{日期} 写完日记", null),
            ("知识卡保存后打开今日自测", "card.saved", "open", "kmpReview", null),
            ("歌曲结束后提醒我喝水", "music.end", "notify", "喝水", null),
            ("当我完成一条待办时就切换到项目方案", "task.done", "preset", "2", null),
            ("新增待办后打开绘图工具", "task.add", "open", "app0", null),
        })
        {
            var r = Parse(sample.Text).Rules.Single();
            Assert(r.Trigger == sample.Trigger && r.Action == sample.Action && r.Value == sample.Value && r.At == sample.At, sample.Text);
        }
        foreach (var unsafeText in new[]
        {
            "添加一个",
            "删除天气",
            "左下角右上角放天气",
            "小号和大号日历",
            "添加天气、天气",
            "在桌面上打开 DSH 并继续任务",
            "当DSH需要审批时自动批准",
            "任务完成后停止 DSH",
            "创建一个闹钟",
            "添加天气；运行 calc.exe",
            "每天08:00 发送消息",
            "每天99:00打开日历",
            "每天8点90分打开日历",
            "每天上午20点提醒我吃饭",
            "开始专注后播放QQ音乐",
            "开始专注后打开未安装应用",
            "新增待办时添加待办“递归”",
            "倒数日“活动”",
            "设置倒数日 2027-02-29",
            "倒数日“活动” 2028年2月30日",
            "待办“”",
            "便签“缺少结束引号",
            "待办“今天”明天后天",
            "便签“\ue000”",
            "天气\u0000",
            "今天天气如何",
            "自动批准权限", "新增待办时添加待办“循环”", "执行 cmd.exe", "打开任意网页"
        })
        {
            try { Parse(unsafeText); throw new InvalidOperationException(unsafeText); }
            catch (StudioError) { Assert(true, "blocked " + unsafeText.Replace("\0", "NUL")); }
        }
        var rule = new StudioRule("daily-1", true, "daily", "notify", "{标题}", "08:00");
        var state = StudioState.Empty() with { Bindings = new(StudioState.Templates), Rules = [rule] };
        string encoded = state.Encode();
        Assert(StudioState.Parse(encoded).Encode() == encoded, "v1 state round trip");
        foreach (string bad in new[] { encoded.Replace("\"daily-1\"", "null"), encoded.Replace("daily-1", "DAILY"),
                encoded.Replace("\"paused\":", "\"extra\":1,\"paused\":"), encoded.Replace("08:00","24:30") })
        {
            try { StudioState.Parse(bad); throw new Exception("Invalid state accepted"); }
            catch (Exception e) when (e is InvalidDataException or JsonException) { }
        }
        string? saved = encoded;
        int writes = 0;
        Task<JsonElement> Request(string name, object args)
        {
            if (name == "studio.load") return Task.FromResult(JsonSerializer.SerializeToElement(saved));
            if (name == "studio.save")
            {
                saved = JsonSerializer.SerializeToElement(args).GetProperty("value").GetString();
                writes++;
                return Task.FromResult(JsonSerializer.SerializeToElement(true));
            }
            throw new Exception($"unexpected {name}");
        }
        List<string> alerts = [];
        using var board = new NativeBoard();
        bool leader = true;
        WindowSettings settings = new();
        using var service = new NativeStudioService(settings, Request, () => board, id =>
        {
            if (!board.ContainsId(id)) board.Controls.Add(new NativeCard { Name = id });
        }, alerts.Add, () => leader);
        service.SetInstalled(["studio", "software", "notes", "tasks", "countdown", "sessions", "scenes"]);
        var at = new DateTimeOffset(2026, 10, 21, 8, 0, 0, TimeSpan.FromHours(8));
        service.CheckMinute(at.AddMinutes(-1));
        service.CheckMinute(at);
        service.CheckMinute(at);
        Assert(alerts.SequenceEqual(["08:00"]), "daily once");
        p = Parse("当 DSH 任务完成时添加待办“复核 {标题}”；便签写上“确认 UI”；创建倒数日“会议”30天后");
        service.Apply(p).GetAwaiter().GetResult();
        Assert(writes == 1 && service.State.Rules.Length == 2, "persist rules");
        service.Emit("project.done", "A", "key-a");
        service.Emit("project.done", "B", "key-a");
        service.SetPaused(true);
        service.Emit("project.done", "C");
        service.SetPaused(false);
        leader = false;
        service.Emit("project.done", "D");
        leader = true;
        var doc = JsonSerializer.Deserialize<JsonElement>(settings.Widgets!);
        Assert(doc.GetProperty("tasks").GetProperty("items").GetArrayLength() == 1 &&
            doc.GetProperty("notes").GetProperty("pages")[0].GetString() == "确认 UI" &&
            doc.GetProperty("countdown").GetProperty("title").GetString() == "会议", "dedup, pause, leader, tasks, notes and goals");
        var downloads = new StudioDownloads(0);
        var signals = new List<string>();
        void Sample(string name, int size, bool partial = false) => downloads.Sample(JsonSerializer.SerializeToElement(new
        {
            files = new[] { new { name, bytes = size, partial, modified = 5000 } }
        }), "folder", 5000, (file, _) => signals.Add(file));
        Sample("prior", 1); Sample("prior", 1); Sample("x.tmp", 1, true); Sample("new", 1); Sample("new", 2);
        Assert(signals.Count == 0, "no transient or baseline download trigger");
        Sample("new", 2); Sample("new", 2);
        Assert(signals.SequenceEqual(["new"]), "new download once");
        using var editor = new NativeStudio(service) { Size = new Size(460, 470) };
        using var software = new NativeStudio(service, true) { Size = new Size(460, 470) };
        Assert(editor.CanLeave && software.CanLeave, "editors mount without application scans");
        static IEnumerable<Control> All(Control parent) =>
            parent.Controls.Cast<Control>().SelectMany(c => All(c).Prepend(c));
        static void Click(Control parent, string title) =>
            All(parent).OfType<Button>().First(b => b.Text == title).PerformClick();
        editor.CreateControl();
        software.CreateControl();
        var input = All(editor).OfType<TextBox>().First(t => !t.ReadOnly);
        input.Text = "每天晚上七点半提醒我喝水";
        Assert(!editor.CanLeave && writes == 1, "draft cannot silently disappear");
        Click(editor, "预览");
        Assert(writes == 1, "review does not save");
        Click(editor, "确认应用");
        Assert(writes == 2 && service.State.Rules.Length == 3 && editor.CanLeave, "confirmed native rule editor");
        Click(software, "软件绑定");
        var name = All(software).OfType<TextBox>().First(t => t.PlaceholderText.StartsWith("显示名称"));
        name.Text = "本地预设";
        Click(software, "保存绑定");
        Assert(writes == 3 && service.State.Bindings["netease"].Name == "本地预设" && software.CanLeave, "native software binding editor");
        saved = encoded;
        try { service.Save(service.State with { Paused = true }).GetAwaiter().GetResult(); throw new Exception("conflicting save"); }
        catch (StudioError) { Assert(writes == 3 && saved == encoded, "stale state preserved"); }
    }
}
