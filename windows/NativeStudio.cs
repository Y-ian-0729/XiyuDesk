using System.Text.Json;

namespace XiyuDesk;

internal sealed class NativeStudio : UserControl, INativePanel
{
    private readonly NativeStudioService service;
    private readonly FlowLayoutPanel tabs = new() { Dock = DockStyle.Top, AutoSize = true };
    private readonly Panel body = new() { Dock = DockStyle.Fill, AutoScroll = true };
    private readonly Label status = new() { Dock = DockStyle.Bottom, Height = 50, TextAlign = ContentAlignment.MiddleLeft };
    private readonly List<Control> rows = [];
    private int page, y;
    private bool busy, paused, edited, stopped;
    private StudioState? displayed;
    private Button? confirm;
    public bool CanLeave => !busy && !edited;
    public void SetPaused(bool value)
    {
        paused = value;
        if (!paused && !busy && !edited) Changed();
    }
    internal NativeStudio(NativeStudioService service, bool software = false)
    {
        this.service = service;
        BackColor = Color.FromArgb(12, 28, 44);
        ForeColor = Color.White;
        Font = NativeUi.Face;
        Padding = new(14, 8, 14, 4);
        AutoScaleMode = AutoScaleMode.None;
        page = software || !service.Has("studio") ? 2 : 0;
        Controls.AddRange([body, tabs, status]);
        body.SizeChanged += (_, _) => ResizeRows();
        service.Changed += Changed;
        Build();
    }
    protected override void Dispose(bool disposing)
    {
        if (disposing) { stopped = true; service.Changed -= Changed; }
        base.Dispose(disposing);
    }
    private void Say(string text, bool error = false)
    {
        status.ForeColor = error ? Color.FromArgb(255, 188, 122) : NativeUi.Accent;
        status.Text = text;
    }
    private void Changed()
    {
        if (stopped || busy || paused) return;
        if (edited && displayed != service.State) Say("其他桌面已更新。请复制需要保留的文字后放弃草稿。", true);
        else if (!edited) Build();
    }
    private async Task Run(Func<Task> action, string? success = null)
    {
        if (busy || stopped || paused) return;
        if (edited && !ReferenceEquals(displayed, service.State)) { Say("配置已更新，请先放弃草稿。", true); return; }
        busy = true;
        body.Enabled = tabs.Enabled = false;
        try
        {
            await action();
            if (success != null && !stopped)
            {
                edited = false;
                Build();
                Say(success);
            }
        }
        catch (StudioError e) { if (!stopped) Say(e.Message, true); }
        catch { if (!stopped) Say("操作未完成，请检查输入、授权与存储空间。", true); }
        finally
        {
            busy = false;
            if (!stopped) body.Enabled = tabs.Enabled = true;
        }
    }

    private static void Clear(Control parent)
    {
        while (parent.Controls.Count > 0) parent.Controls[0].Dispose();
    }
    private void ResizeRows()
    {
        foreach (var row in rows) row.Width = Math.Max(306, body.ClientSize.Width - 14);
    }
    private T Row<T>(T control, int height = 32) where T : Control
    {
        control.SetBounds(0, y, Math.Max(306, body.ClientSize.Width - 14), height);
        body.Controls.Add(control);
        rows.Add(control);
        y += height + 7;
        return control;
    }
    private Label Hint(string text, int height = 28, bool bright = false) => Row(new Label
    {
        Text = text, ForeColor = bright ? NativeUi.Accent : Color.FromArgb(180, 204, 222),
        TextAlign = ContentAlignment.MiddleLeft, UseMnemonic = false
    }, height);
    private static Button Button(string text, Action action, int width = 98, bool primary = false) =>
        NativeUi.Button(text, width, action, primary);
    private void Buttons(params Button[] buttons)
    {
        var strip = new FlowLayoutPanel { WrapContents = false, AutoScroll = true };
        strip.Controls.AddRange(buttons);
        Row(strip, buttons.Sum(b => b.Width + 6) > 304 ? 58 : 40);
    }
    private Button Confirm(string text, string prompt, Action action, int width = 100)
    {
        Button? button = null;
        button = Button(text, () =>
        {
            if (confirm == button) { confirm = null; button!.Text = text; action(); return; }
            if (confirm != null) confirm.Text = confirm.AccessibleName;
            confirm = button;
            button!.Text = "确认" + text;
            Say(prompt, true);
        }, width);
        button.AccessibleName = text;
        return button;
    }
    private TextBox Input(string hint, int limit, string initial = "", int height = 30)
    {
        var input = Row(new TextBox
        {
            MaxLength = limit, PlaceholderText = hint, Text = initial, AccessibleName = hint, Multiline = height > 34,
            ScrollBars = height > 34 ? ScrollBars.Vertical : ScrollBars.None, BackColor = NativeUi.Top, ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle
        }, height);
        return input;
    }
    private sealed record Choice(string Key, string Label)
    {
        public override string ToString() => Label;
    }
    private static string Key(ComboBox box) => (box.SelectedItem as Choice)?.Key ?? "";
    private static void SelectKey(ComboBox box, string? key)
    {
        foreach (Choice option in box.Items)
            if (option.Key == key) { box.SelectedItem = option; return; }
        box.SelectedIndex = box.Items.Count == 0 ? -1 : 0;
    }
    private ComboBox SelectBox(string title, Dictionary<string, string> options, string? current = null)
    {
        Hint(title, 22);
        var box = Row(new ComboBox
        {
            AccessibleName = title, DropDownStyle = ComboBoxStyle.DropDownList, FlatStyle = FlatStyle.Flat,
            ForeColor = Color.White, BackColor = NativeUi.Top, MaxDropDownItems = 12
        }, 28);
        foreach (var p in options) box.Items.Add(new Choice(p.Key, p.Value));
        SelectKey(box, current);
        return box;
    }
    private void Switch(int next)
    {
        if (edited) { Say("请先保存或放弃当前草稿。", true); return; }
        page = next;
        Build();
    }
    private void Build(Action? content = null)
    {
        if (stopped) return;
        SuspendLayout();
        body.SuspendLayout();
        try
        {
            confirm = null;
            displayed = service.State;
            Clear(tabs);
            rows.Clear();
            body.AutoScrollPosition = Point.Empty;
            Clear(body);
            y = 6;
            Say("");
            void Tab(string label, int index) => tabs.Controls.Add(Button(label, () => Switch(index), 76, page == index));
            if (service.Has("studio")) { Tab("描述需求", 0); Tab("联动规则", 1); }
            if (service.Has("software")) Tab("软件绑定", 2);
            if (service.Has("studio")) Tab("运行记录", 3);
            if (service.Error != null)
            {
                Hint(service.Error, 60);
                Buttons(Button("重新读取", () => _ = Run(service.Reload, "已重新读取")));
                return;
            }
            if (service.Busy && !busy) { Hint("正在读取本机配置…"); return; }
            if (!service.Has("studio")) page = 2;
            else if (page == 2 && !service.Has("software")) page = 0;
            if (content != null) content();
            else if (page == 0) Language();
            else if (page == 1) Rules();
            else if (page == 2) Bindings();
            else History();
        }
        finally
        {
            body.ResumeLayout(true);
            ResumeLayout(true);
            ResizeRows();
        }
    }
    private void Cancel() { edited = false; Build(); }
    private string Describe(StudioRule rule, Dictionary<string, string> names)
    {
        var target = rule.Action switch
        {
            "open" => names.GetValueOrDefault(rule.Value!, "未绑定"),
            "preset" => StudioState.Scenes[rule.Value![0] - '0'],
            _ => rule.Value
        };
        var missing = service.Missing(rule);
        return rule.Summary + (target == null ? "" : "  ·  " + target) + (missing == null ? "" : "  ·  缺少 " + missing);
    }
    private static string Describe(StudioWidget w, Dictionary<string, string> names)
    {
        static string? Label(string? id) => id switch
        {
            "tl" => "左上", "tr" => "右上", "bl" => "左下", "br" => "右下", "t" => "顶部", "b" => "底部",
            "l" => "左侧", "r" => "右侧", "c" => "居中", "large" => "大号", "standard" => "标准", "wide" => "宽幅",
            "compact" => "紧凑", "auto" => "自动", "square" => "直角", "round" => "圆角", "pill" => "胶囊",
            "circle" => "圆形", "flow" => "重排", "contain" => "等比", "high" => "高优先级",
            "medium" => "中优先级", "low" => "低优先级", _ => id
        };
        return string.Join("  ·  ", new[] { names.GetValueOrDefault(w.Id, w.Id), Label(w.Size), Label(w.Position), Label(w.Shape),
            Label(w.Fit), w.Scale == null ? null : $"{w.Scale}%", w.Aspect, w.Date, Label(w.Priority), w.Text }.Where(s => s != null));
    }
    private void Language()
    {
        Hint("用一句话安排桌面和联动", 32, true);
        var input = Input("例如，左下角放圆角便签，天气放到右上角并放大到120%", 1000, height: 95);
        StudioPlan? plan = null;
        TextBox output = null!;
        var apply = Button("确认应用", () =>
        {
            if (plan != null) _ = Run(() => service.Apply(plan), "已应用到本机。");
        }, 92, true);
        apply.Enabled = false;
        Buttons(Button("预览", () =>
        {
            try
            {
                var names = service.Names();
                var parsed = StudioLanguage.Parse(input.Text, names, NativeCardStore.Today);
                service.Preview(parsed);
                output.Text = string.Join(Environment.NewLine, parsed.Widgets.Select(w => Describe(w, names))
                    .Concat(parsed.Rules.Select(r => Describe(r, names))));
                plan = parsed;
                apply.Enabled = true;
                Say($"{parsed.Widgets.Length} 个组件  ·  {parsed.Rules.Length} 条规则，确认后生效");
            }
            catch (StudioError e) { Say(e.Message, true); }
        }, 82), apply, Button("清空", Cancel, 76));
        output = Input("本机解析，不访问模型或 DSH 会话。确认前不会写入。", 16000, height: 112);
        output.ReadOnly = true;
        input.TextChanged += (_, _) =>
        {
            edited = input.TextLength > 0;
            plan = null;
            apply.Enabled = false;
            output.Clear();
        };
        Hint("示例  ·  选择后可改写", 26);
        foreach (var example in new[] { "左下角放圆角便签，右上角放天气", "每天早上八点切换到专注方案", "当 DSH 任务完成时添加待办“复核 {标题}”" })
            Row(Button(example, () => input.Text = example), 34);
        Say("组件位置在桌面模式下设置。最多一次处理 12 项。");
    }
    private ListBox List(int height) => Row(new ListBox
    {
        BackColor = NativeUi.Top, ForeColor = Color.White, IntegralHeight = false, HorizontalScrollbar = true,
        BorderStyle = BorderStyle.None
    }, height);
    private void Rules()
    {
        var state = service.State;
        var names = service.Names();
        Hint($"{state.Rules.Count(r => r.Enabled)} 条启用  /  {state.Rules.Length} 条规则  ·  {(state.Paused ? "全部暂停" : "运行中")}", 28, true);
        var list = List(148);
        foreach (var r in state.Rules) list.Items.Add((r.Enabled ? "●  " : "○  ") + Describe(r, names));
        StudioRule? Pick() => list.SelectedIndex < 0 ? null : state.Rules[list.SelectedIndex];
        if (list.Items.Count > 0) list.SelectedIndex = 0;
        Buttons(Button("新增规则", () => Build(() => Edit(null)), 92, true),
            Button("编辑", () => { if (Pick() is { } r) Build(() => Edit(r)); }, 72),
            Button(state.Paused ? "恢复全部" : "暂停全部", () =>
                _ = Run(() => service.Save(state with { Paused = !state.Paused }), "已更新全部规则。"), 96));
        if (state.Rules.Length > 0)
        {
            var toggle = Button("暂停", () =>
            {
                if (Pick() is { } r) _ = Run(() => service.Save(state with
                    { Rules = state.Rules.Select(x => x == r ? x with { Enabled = !x.Enabled } : x).ToArray() }), "已更新规则。");
            });
            var remove = Confirm("移除", "再次点击将移除所选规则。", () =>
            {
                if (Pick() is { } r) _ = Run(() => service.Save(state with
                    { Rules = state.Rules.Where(x => x != r).ToArray() }), "已移除规则。");
            });
            void Selected()
            {
                toggle.Text = Pick()?.Enabled == true ? "暂停" : "启用";
                confirm = null;
                remove.Text = "移除";
            }
            list.SelectedIndexChanged += (_, _) => Selected();
            Selected();
            Buttons(toggle, remove);
        }
        Hint("仅主屏执行联动。事件来自已打开的组件，暂停期间的事件不补发。联动无法控制 DSH 或审批权限。", 64);
        Say("规则保存在本机  ·  最多 64 条");
    }
    private void Edit(StudioRule? prior)
    {
        var state = service.State;
        var trigger = SelectBox("当", StudioState.Triggers, prior?.Trigger);
        var at = Input("每天时间，例如 08:30", 5, prior?.At ?? "08:00");
        var action = SelectBox("执行", StudioState.Actions, prior?.Action);
        var text = Input("支持 {标题} 和 {日期}", 500, prior?.Action is "notify" or "task" or "note" ? prior.Value! : "");
        var target = SelectBox("目标组件", service.Names(), prior?.Value);
        var scene = SelectBox("桌面方案", new() { ["0"] = "日常", ["1"] = "专注", ["2"] = "项目" }, prior?.Value);
        void RefreshForm()
        {
            at.Enabled = Key(trigger) == "daily";
            text.Enabled = Key(action) is "notify" or "task" or "note";
            target.Enabled = Key(action) == "open";
            scene.Enabled = Key(action) == "preset";
        }
        RefreshForm();
        foreach (Control c in new Control[] { trigger, at, action, text, target, scene })
            c.TextChanged += (_, _) => { edited = true; RefreshForm(); };
        Buttons(Button("保存规则", () =>
        {
            var r = new StudioRule(prior?.Id ?? Guid.NewGuid().ToString(), prior?.Enabled ?? true, Key(trigger), Key(action),
                text.Enabled ? text.Text.Trim() : target.Enabled ? Key(target) : scene.Enabled ? Key(scene) : null, at.Enabled ? at.Text.Trim() : null);
            if (!r.Valid()) { Say("请检查时间和内容。新增待办不能再触发新增待办。", true); return; }
            if (state.Rules.Any(x => x != prior && r.Same(x))) { Say("已有相同规则。", true); return; }
            if (prior == null && state.Rules.Length >= 64) { Say("已达到规则数量上限。", true); return; }
            _ = Run(() => service.Save(state with { Rules = prior == null ? [..state.Rules, r] :
                state.Rules.Select(x => x == prior ? r : x).ToArray() }), "已保存规则。");
        }, 118, true), Button("放弃草稿", Cancel));
        Say("提醒最多 160 字，待办 100 字，便签 500 字。");
    }
    private void History()
    {
        Hint("本次运行  ·  最近 80 次联动", 30, true);
        var log = List(198);
        void Read()
        {
            log.Items.Clear();
            log.Items.AddRange(service.History.Cast<object>().ToArray());
            if (log.Items.Count == 0) log.Items.Add("暂无触发记录");
        }
        Read();
        Buttons(Button("刷新", Read));
        Say("仅保存触发器、动作和结果。关闭工作台后清空。");
    }

    private string selectedSlot = "netease";
    private void Bindings()
    {
        var state = service.State;
        int number = 0;
        string Name(string id)
        {
            string prefix = StudioState.AppSlot(id) ? "自定义 " + (++number) + "  ·  " : "";
            return prefix + (state.Bindings.GetValueOrDefault(id)?.Name ?? StudioState.Templates.GetValueOrDefault(id)?.Name ?? "未配置");
        }
        var slots = SelectBox("软件组件  ·  三种预设和五个自定义位置", StudioState.Slots.ToDictionary(id => id, Name), selectedSlot);
        var binding = state.Bindings.GetValueOrDefault(selectedSlot) ?? StudioState.Templates.GetValueOrDefault(selectedSlot);
        var name = Input("显示名称，最多 24 字", 24, binding?.Name ?? "");
        var type = SelectBox("组件类型", StudioState.Kinds, binding?.Kind ?? "launcher");
        type.Enabled = StudioState.AppSlot(selectedSlot);
        slots.SelectedIndexChanged += (_, _) =>
        {
            if (Key(slots) == selectedSlot) return;
            if (edited)
            {
                SelectKey(slots, selectedSlot);
                Say("请保存或放弃草稿后再切换。", true);
                return;
            }
            selectedSlot = Key(slots);
            Build();
        };
        static Dictionary<string, string> Initial(string? key, string? label = null)
        {
            var choices = new Dictionary<string, string> { [""] = "不绑定" };
            if (key != null) choices[key] = label ?? "已绑定  ·  " + key[..Math.Min(key.Length, 8)];
            return choices;
        }
        var app = SelectBox("启动应用  ·  仅读取系统应用列表", Initial(binding?.App), binding?.App);
        var scan = Button("读取应用", () => _ = Run(() => LoadChoices(app, "apps.list", Initial(null))));
        Buttons(scan);
        var endpoint = SelectBox("媒体会话或下载目录", Initial(binding?.Source ?? binding?.Folder, binding?.FolderName ??
            (binding?.Source == selectedSlot ? binding.Name : null)), binding?.Source ?? binding?.Folder);
        Dictionary<string, string> Options()
        {
            if (Key(type) == "player" && StudioState.Templates.TryGetValue(selectedSlot, out var fixedSource))
                return Initial(fixedSource.Source, fixedSource.Name);
            return Initial(null);
        }
        void Fill(ComboBox box, Dictionary<string, string> options, string? preferred)
        {
            box.BeginUpdate();
            try
            {
                box.Items.Clear();
                foreach (var p in options) box.Items.Add(new Choice(p.Key, p.Value));
                SelectKey(box, preferred);
            }
            finally { box.EndUpdate(); }
        }
        async Task LoadChoices(ComboBox box, string method, Dictionary<string, string> options)
        {
            var result = await service.Request(method, new { });
            if (stopped || box.IsDisposed) return;
            foreach (var choice in result.EnumerateArray())
                options[choice.GetProperty("id").GetString()!] = choice.GetProperty("name").GetString()!;
            string current = Key(box);
            if (current != "" && !options.ContainsKey(current) && box.SelectedItem is Choice existing)
                options[current] = existing.Label;
            Fill(box, options, current);
            Say($"可选 {options.Count - 1} 项。选择后请保存。");
        }
        var list = Button("读取来源", () => _ = Run(() => LoadChoices(endpoint,
            Key(type) == "player" ? "player.list" : "downloads.list", Options())), 88);
        var pick = Button("授权目录", () => _ = Run(async () =>
        {
            var choice = await service.Request("downloads.pick", new { });
            if (stopped || choice.ValueKind == JsonValueKind.Null) return;
            string id = choice.GetProperty("id").GetString()!;
            var options = Initial(id, choice.GetProperty("name").GetString());
            Fill(endpoint, options, id);
            edited = true;
            Say("已授权目录，保存绑定后生效。可随时单独撤销授权。");
        }), 88);
        var revoke = Confirm("撤销", "撤销此目录在所有组件的访问授权。不会删除文件。", () =>
        {
            string folder = Key(endpoint);
            if (folder.Length != 32) { Say("请选中已授权的文件夹。", true); return; }
            _ = Run(async () =>
            {
                if (!(await service.Request("downloads.forget", new { id = folder })).GetBoolean())
                    throw new StudioError("撤销失败，请重新读取目录列表。");
                var bindings = state.Bindings.ToDictionary(p => p.Key, p => p.Value.Folder == folder ?
                    p.Value with { Folder = null, FolderName = null } : p.Value);
                await service.Save(state with { Bindings = bindings });
            }, "已撤销目录授权。");
        }, 90);
        endpoint.SelectedIndexChanged += (_, _) => { confirm = null; revoke.Text = "撤销"; };
        Buttons(list, pick, revoke);
        var port = Input("接口 ID，例如 my_player", 48, binding?.Port ?? "");
        var help = Hint("", 58);
        void UpdateFields()
        {
            var kind = Key(type);
            endpoint.Enabled = list.Enabled = kind is "player" or "downloads";
            pick.Enabled = revoke.Enabled = kind == "downloads";
            port.Enabled = kind == "port";
            help.Text = kind switch
            {
                "player" => "先在播放器中开始播放，再读取 Windows 媒体会话。保存后仍需在组件内确认控制。",
                "downloads" => "只读取授权目录中的文件名、大小和修改时间。授权与绑定分开保存。",
                "launcher" => "请选择一个系统应用。启动前会再次核对应用身份并请求确认。",
                _ => "仅接入工作台本机接口。ID 以小写字母开头，可包含小写字母、数字、短横线和下划线。"
            };
        }
        type.SelectedIndexChanged += (_, _) =>
        {
            Fill(endpoint, Options(), StudioState.Templates.GetValueOrDefault(selectedSlot)?.Source);
            edited = true;
            UpdateFields();
        };
        name.TextChanged += (_, _) => edited = true;
        port.TextChanged += (_, _) => edited = true;
        app.SelectionChangeCommitted += (_, _) => edited = true;
        endpoint.SelectionChangeCommitted += (_, _) => edited = true;
        var remove = Confirm("解绑", "再次点击将移除此绑定，文件夹授权将保留。", () =>
        {
            var bindings = new Dictionary<string, StudioBinding>(state.Bindings);
            bindings.Remove(selectedSlot);
            _ = Run(() => service.Save(state with { Bindings = bindings }), "已移除绑定。");
        }, 90);
        remove.Enabled = state.Bindings.ContainsKey(selectedSlot);
        Buttons(Button("保存绑定", () =>
        {
            var kind = Key(type);
            string? target = Key(endpoint) == "" ? null : Key(endpoint);
            var next = new StudioBinding(name.Text.Trim(), kind, Key(app) == "" ? null : Key(app),
                kind == "player" ? target : null, kind == "downloads" ? target : null,
                kind == "downloads" && target != null ? ((Choice)endpoint.SelectedItem!).Label : null,
                kind == "port" ? port.Text.Trim() : null);
            if (!next.Valid(selectedSlot)) { Say("请核对名称、应用、媒体来源或接口 ID。", true); return; }
            _ = Run(() => service.Save(state with { Bindings = new(state.Bindings) { [selectedSlot] = next } }),
                "已保存设置。打开软件组件即可使用。");
        }, 92, true), Button("放弃草稿", Cancel, 88), remove);
        UpdateFields();
        Say("只有你主动点击时才会读取应用、媒体会话或目录列表。");
    }
}
