using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using static XiyuDesk.PersonalLibrary;

namespace XiyuDesk;

// Opened only on explicit request. The small pinned cards continue to keep
// aggregate counts only. Personal content never enters a desktop layout.
internal sealed partial class NativePersonal : UserControl, INativePanel
{
    private static readonly List<NativePersonal> editors = [];
    private readonly Func<Form?> dialogOwner;
    private readonly Action<string, string> saved;
    private readonly PersonalLibrary library;
    private readonly string kind;
    private readonly FlowLayoutPanel tabs = new() { Dock = DockStyle.Top, AutoSize = true };
    private readonly Panel body = new() { Dock = DockStyle.Fill, AutoScroll = true };
    private readonly Label status = new() { Dock = DockStyle.Bottom, Height = 54, TextAlign = ContentAlignment.MiddleLeft, UseMnemonic = false };
    private readonly List<Control> rows = [];
    private int y, page;
    private bool busy, edited, stopped, paused, syncing;
    private bool Diary => library.Diary;
    private JsonArray Entries => library.Rows;
    private string? fault;
    private string query = "";
    private DateTime selected = DateTime.Today;
    private readonly NativePersonalLinks? links;
    private Action? renderStatus;
    public bool CanLeave => !busy && !edited;
    public void SetPaused(bool value)
    {
        if (paused == value) return;
        paused = value;
        if (!value && CanLeave) Reload();
    }
    internal NativePersonal(WindowSettings settings, string id, Func<Form?> dialogOwner, Action<string, string> saved)
    {
        if (id is not ("moyi" or "kmp")) throw new ArgumentOutOfRangeException(nameof(id));
        kind = id;
        library = new(settings, kind);
        this.dialogOwner = dialogOwner;
        this.saved = saved;
        BackColor = Color.FromArgb(12, 28, 44);
        ForeColor = Color.White;
        Font = NativeUi.Face;
        Padding = new(14, 8, 14, 4);
        AutoScaleMode = AutoScaleMode.None;
        Controls.AddRange([body, tabs, status]);
        body.SizeChanged += (_, _) => ResizeRows();
        links = NativePersonalLinks.Current;
        if (links != null) links.Changed += UpdateStatus;
        editors.Add(this);
        Reload();
    }
    protected override void Dispose(bool disposing)
    {
        if (disposing && !stopped)
        {
            stopped = true;
            if (links != null) links.Changed -= UpdateStatus;
            editors.Remove(this);
        }
        base.Dispose(disposing);
    }
    internal static bool Ready(string id) => editors.All(e => e.kind != id || e.CanLeave || e.syncing && !e.edited);
    internal static void External(string id)
    {
        foreach (var editor in editors.ToArray())
            if (editor.kind == id && editor.CanLeave && !editor.paused && !editor.stopped) editor.Reload();
    }
    private void UpdateStatus()
    {
        if (!paused && !stopped && !busy) renderStatus?.Invoke();
    }
    private void Reload()
    {
        try { library.Read(); fault = null; }
        catch (Exception ex) { fault = (ex as PersonalIssue)?.Message ?? "无法读取记录，原文件已保留。请检查版本、格式和本机权限。"; }
        Build();
    }
    private void Say(string text, bool warning = false)
    {
        status.ForeColor = warning ? Color.FromArgb(255, 189, 125) : NativeUi.Accent;
        status.Text = text;
    }
    private static void Clear(Control control)
    {
        while (control.Controls.Count > 0) control.Controls[0].Dispose();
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
        Text = text, TextAlign = ContentAlignment.MiddleLeft, UseMnemonic = false,
        ForeColor = bright ? NativeUi.Accent : Color.FromArgb(179, 207, 223)
    }, height);
    private Button Button(string title, Action action, int width = 90, bool primary = false) =>
        NativeUi.Button(title, width, () =>
        {
            if (busy || stopped || paused) return;
            try { action(); }
            catch (Exception ex) { Say((ex as PersonalIssue)?.Message ?? "操作未完成，请核对记录与本地权限。", true); }
        }, primary);
    private void Buttons(params Button[] buttons)
    {
        var group = new FlowLayoutPanel { WrapContents = false, AutoScroll = true };
        group.Controls.AddRange(buttons);
        Row(group, buttons.Sum(b => b.Width + 6) <= 304 ? 40 : 58);
    }
    private TextBox Input(string name, int max, string value = "", int height = 30) => Row(new TextBox
    {
        AccessibleName = name, PlaceholderText = name, Text = value, MaxLength = max, BorderStyle = BorderStyle.FixedSingle,
        Multiline = height > 34, ScrollBars = height > 34 ? ScrollBars.Vertical : ScrollBars.None,
        ForeColor = Color.White, BackColor = NativeUi.Top, ShortcutsEnabled = true
    }, height);
    private sealed record Option(string Id, string Title)
    {
        public override string ToString() => Title;
    }
    private ComboBox Choices(string title, Dictionary<string, string> choices, string? initial = null)
    {
        var combo = Row(new ComboBox
        {
            AccessibleName = title, DropDownStyle = ComboBoxStyle.DropDownList, FlatStyle = FlatStyle.Flat,
            ForeColor = Color.White, BackColor = NativeUi.Top
        }, 28);
        if (title.Length != 0) combo.Items.Add(new Option("", title));
        foreach (var pair in choices) combo.Items.Add(new Option(pair.Key, pair.Value));
        combo.SelectedItem = combo.Items.Cast<Option>().FirstOrDefault(p => p.Id == initial) ?? combo.Items[0];
        return combo;
    }
    private static string? Value(ComboBox choice) => choice.SelectedItem is Option { Id.Length: > 0 } o ? o.Id : null;
    private void Build(Action? content = null)
    {
        if (stopped) return;
        SuspendLayout();
        body.SuspendLayout();
        try
        {
            renderStatus = null;
            Clear(tabs);
            rows.Clear();
            body.AutoScrollPosition = Point.Empty;
            Clear(body);
            y = 5;
            Say("");
            if (fault != null)
            {
                Hint(fault, 70);
                Buttons(Button("重新读取", Reload));
                return;
            }
            void Tab(string label, int index) => tabs.Controls.Add(Button(label, () =>
            {
                if (edited) { Say("请先保存或放弃草稿。", true); return; }
                page = index;
                Build();
            }, 76, page == index));
            Tab(Diary ? "速记" : "新建", 0);
            Tab(Diary ? "日记库" : "卡盒", 1);
            Tab(Diary ? "心情月历" : "今日自测", 2);
            Tab("双向同步", 3);
            if (content != null) content();
            else if (page == 0) Editor();
            else if (page == 1) Browse();
            else if (page == 2 && Diary) Calendar();
            else if (page == 2) Test();
            else Sync();
        }
        finally
        {
            body.ResumeLayout(true);
            ResumeLayout(true);
            ResizeRows();
        }
    }

    private string Heading(JsonObject row)
    {
        string name = S(row, Diary ? "title" : "question");
        if (name.Length == 0) name = S(row, "text");
        name = name[..Math.Min(name.Length, 130)].ReplaceLineEndings(" ");
        if (Diary)
        {
            string mood = Moods.GetValueOrDefault(S(row, "mood"), "");
            return S(row, "at")[..10] + "    " + (mood == "" ? "" : mood + "  ·  ") + name;
        }
        string due = S(row, "due");
        return (due == "" ? "待复习" : due) + "    " + name;
    }

    private void Save(JsonArray next, string message, string? title = null, int destination = 1)
    {
        library.Save(next);
        for (Control? parent = Parent; parent != null; parent = parent.Parent)
            if (parent is NativeBoard owner) (owner.Item(kind) as NativeCard)?.PersonalReload();
        edited = false;
        page = destination;
        if (title != null)
            saved(Diary ? "diary.saved" : "card.saved", string.IsNullOrWhiteSpace(title) ? "未命名日记" : title);
        foreach (var other in editors.ToArray())
            if (other != this && other.kind == kind && other.CanLeave && !other.paused) other.Reload();
        Build();
        Say(message);
    }
    private void Editor(JsonObject? prior = null, DateTime? day = null)
    {
        bool creating = prior == null;
        var row = prior ?? new JsonObject();
        string stamp = S(row, Diary ? "at" : "due");
        Hint(Diary ? (creating ? "记录此刻" : "修改这篇日记") : (creating ? "新建知识卡" : "编辑知识卡"), 26, true);
        var title = Input(Diary ? "标题  ·  可留空" : "问题", Diary ? 160 : 512, S(row, Diary ? "title" : "question"));
        var text = Input(Diary ? "写下今天的事…" : "答案  ·  支持 Markdown 纯文本", Diary ? 20000 : 32000,
            S(row, Diary ? "text" : "answer").ReplaceLineEndings("\r\n"), 128);
        Hint(Diary ? "记录日期" : "到期日  ·  未勾选时立即加入自测", 21);
        var date = Row(new DateTimePicker
        {
            Value = stamp.Length >= 10 && DateTime.TryParseExact(stamp[..10], "yyyy-MM-dd", CultureInfo.InvariantCulture,
                DateTimeStyles.None, out var time) && time >= DateTimePicker.MinimumDateTime && time <= DateTimePicker.MaximumDateTime ?
                time : day ?? DateTime.Today, Format = DateTimePickerFormat.Short, ShowCheckBox = !Diary, Checked = Diary || stamp != ""
        }, 27);
        ComboBox? mood = null, weather = null;
        if (Diary)
        {
            mood = Choices("心情  ·  未选择", Moods, S(row, "mood"));
            weather = Choices("天气  ·  未选择", Weather, S(row, "weather"));
        }
        var extra = Input(Diary ? "标签  ·  以逗号分隔，最多 20 个" : "来源  ·  可留空", Diary ? 1000 : 4000,
            Diary ? (row["tags"] is JsonArray tags ? string.Join("，", tags.Select(t => (string)t!)) : "") : S(row, "source"),
            Diary ? 30 : 58);
        bool deleting = false;
        Button? remove = null;
        void Change()
        {
            edited = true;
            deleting = false;
            if (remove != null) remove.Text = "删除";
            Say("有未保存的草稿  ·  同步会等到编辑结束");
        }
        foreach (var box in new[] { title, text, extra }) box.TextChanged += (_, _) => Change();
        if (mood != null) mood.SelectedIndexChanged += (_, _) => Change();
        if (weather != null) weather.SelectedIndexChanged += (_, _) => Change();
        date.ValueChanged += (_, _) => Change();
        var save = Button("保存", () =>
        {
            var next = row.DeepClone().AsObject();
            if (creating) next["id"] = Guid.NewGuid().ToString();
            string heading = title.Text.Trim();
            string content = text.Text.ReplaceLineEndings("\n");
            if (Diary)
            {
                if (heading.Length == 0 && content.Trim().Length == 0) throw new PersonalIssue("请填写标题或正文。");
                var now = Stamp();
                next["title"] = heading;
                next["text"] = content;
                next["at"] = Iso(date.Value) + (stamp.Length >= 10 ? stamp[10..] : now[10..]);
                next["updated"] = now;
                next["mood"] = Value(mood!);
                next["weather"] = Value(weather!);
                next["tags"] = JsonSerializer.SerializeToNode(extra.Text.Split([',', '，'], StringSplitOptions.TrimEntries |
                    StringSplitOptions.RemoveEmptyEntries).Distinct().ToArray());
            }
            else
            {
                if (heading.Length == 0 || content.Trim().Length == 0) throw new PersonalIssue("请填写问题和答案。");
                next["question"] = heading;
                next["answer"] = content.Trim();
                next["source"] = extra.Text.Trim();
                next["due"] = date.Checked ? Iso(date.Value) : "";
                next["last"] ??= "";
                next["interval"] ??= 0;
                if (Entries.Any(c => c != prior && SameCard(c!, next))) throw new PersonalIssue("已有相同的知识卡。");
            }
            var list = Entries.DeepClone().AsArray();
            if (prior != null) list.RemoveAt(Entries.IndexOf(prior));
            list.Insert(0, next);
            query = "";
            Save(list, "已保存到本机。", heading);
        }, 96, true);
        var cancel = Button("放弃草稿", () => { edited = false; Reload(); }, 94);
        if (prior != null)
        {
            remove = Button("删除", () =>
            {
                if (!deleting)
                {
                    deleting = true;
                    remove!.Text = "确认删除";
                    Say("启用同步后删除也会传至来源。请再次点击确认。", true);
                    return;
                }
                var list = Entries.DeepClone().AsArray();
                list.RemoveAt(Entries.IndexOf(prior));
                Save(list, "已删除记录。");
            }, 84);
            Buttons(save, cancel, remove);
        }
        else Buttons(save, cancel);
        Say("明文保存在这台电脑上。主题和桌面分享不会包含个人资料。");
    }

    private void Browse()
    {
        var search = Input(Diary ? "搜索标题、正文或标签" : "搜索问题、答案或来源", 100, query);
        var mood = Diary ? Choices("全部心情", Moods) : null;
        var list = Row(new ListBox
        {
            AccessibleName = Diary ? "日记列表" : "知识卡列表", IntegralHeight = false, HorizontalScrollbar = true,
            BackColor = NativeUi.Top, ForeColor = Color.White, BorderStyle = BorderStyle.None
        }, 172);
        JsonObject[] shown = [];
        void Filter()
        {
            query = search.Text.Trim();
            bool Match(string s) => s.Contains(query, StringComparison.OrdinalIgnoreCase);
            var selectedMood = mood == null ? null : Value(mood);
            var sequence = Entries.OfType<JsonObject>().Where(r => Diary ?
                (selectedMood == null || selectedMood == S(r, "mood")) &&
                (Match(S(r, "title")) || Match(S(r, "text")) || Match(S(r, "at")) ||
                    r["tags"]!.AsArray().Any(t => Match((string)t!))) :
                Match(S(r, "question")) || Match(S(r, "answer")) || Match(S(r, "source")));
            shown = (Diary ? sequence.OrderByDescending(r => S(r, "at")) : sequence).ToArray();
            list.BeginUpdate();
            try
            {
                list.Items.Clear();
                list.Items.AddRange(shown.Select(Heading).Cast<object>().ToArray());
                if (shown.Length > 0) list.SelectedIndex = 0;
            }
            finally { list.EndUpdate(); }
            Say($"{shown.Length} 条匹配  /  共 {Entries.Count} 条  ·  双击可编辑");
        }
        void Edit()
        {
            if (list.SelectedIndex < 0) return;
            var entry = shown[list.SelectedIndex];
            Build(() => Editor(entry));
        }
        search.TextChanged += (_, _) => Filter();
        if (mood != null) mood.SelectedIndexChanged += (_, _) => Filter();
        list.DoubleClick += (_, _) => Edit();
        Filter();
        Buttons(Button("打开", Edit, 78, true), Button("导入", Import, 76), Button(Diary ? "导出匹配项" : "导出单张", () =>
        {
            if (list.SelectedIndex < 0) throw new PersonalIssue("请先选择记录。");
            if (Diary) Build(() => ExportDiary(shown));
            else Export("markdown", Markdown(shown[list.SelectedIndex]));
        }, 112));
        Buttons(Button("刷新本机记录", Reload, 132));
    }

    private void Calendar()
    {
        var entries = Entries.OfType<JsonObject>().OrderByDescending(e => S(e, "at")).ToArray();
        var dates = entries.Select(r => DateTime.ParseExact(S(r, "at")[..10], "yyyy-MM-dd", CultureInfo.InvariantCulture)).Distinct().ToArray();
        var streak = 0;
        var days = dates.ToHashSet();
        while (days.Contains(DateTime.Today.AddDays(-streak))) streak++;
        Hint($"{dates.Length} 个记录日  ·  连续 {streak} 天  ·  共 {entries.Length} 篇", 28, true);
        var monthView = new MonthCalendar
        {
            CalendarDimensions = new Size(1, 1), MaxSelectionCount = 1, BoldedDates = dates,
            SelectionStart = selected, SelectionEnd = selected
        };
        var calendar = Row(monthView, monthView.SingleMonthSize.Height + 14);
        var summary = Hint("", 48);
        var list = Row(new ListBox
        {
            IntegralHeight = false, HorizontalScrollbar = true, BackColor = NativeUi.Top, ForeColor = Color.White, BorderStyle = BorderStyle.None
        }, 88);
        JsonObject[] matches = [];
        void ShowDay(bool recall)
        {
            string day = Iso(selected);
            var month = entries.Where(r => S(r, "at").StartsWith(day[..7], StringComparison.Ordinal)).ToArray();
            var moods = month.GroupBy(r => S(r, "mood")).Where(g => g.Key != "").Select(g => Moods[g.Key] + " " + g.Count());
            summary.Text = $"{day[..7]}   ·   {month.Length} 篇    " + string.Join("   ", moods);
            matches = entries.Where(r => recall ? S(r, "at")[5..10] == day[5..] && S(r, "at")[..10] != day :
                S(r, "at")[..10] == day).ToArray();
            list.Items.Clear();
            list.Items.AddRange(matches.Select(Heading).Cast<object>().ToArray());
            if (matches.Length > 0) list.SelectedIndex = 0;
            Say((recall ? "往年同日" : day) + $"  ·  {matches.Length} 篇");
        }
        calendar.DateChanged += (_, _) => { selected = calendar.SelectionStart; ShowDay(false); };
        ShowDay(false);
        Buttons(Button("打开", () =>
        {
            if (list.SelectedIndex < 0) return;
            var entry = matches[list.SelectedIndex];
            Build(() => Editor(entry));
        }, 72), Button("写这一天", () => Build(() => Editor(day: selected)), 94, true),
            Button("往年同日", () => ShowDay(true), 98));
    }

    private void Test()
    {
        string today = Iso(DateTime.Today);
        var due = Entries.OfType<JsonObject>().Where(c => string.CompareOrdinal(S(c, "due"), today) <= 0)
            .OrderBy(c => S(c, "due") == "" ? today : S(c, "due")).ToArray();
        Hint($"今天已学 {Entries.Count(c => S(c!, "last") == today)} 张  ·  待复习 {due.Length} 张", 28, true);
        if (due.Length == 0) { Hint("今天的复习已完成。"); return; }
        var row = due[0];
        Input("问题", 512, S(row, "question"), 80).ReadOnly = true;
        var answer = Input("想好答案后再揭晓", 40000, height: 156);
        answer.ReadOnly = true;
        var reveal = Button("查看答案", () =>
        {
            answer.Text = (S(row, "answer") + (S(row, "source") != "" ? "\n\n来源  ·  " + S(row, "source") : "")).ReplaceLineEndings("\r\n");
        }, 110, true);
        Buttons(reveal);
        Button Score(string title, int score) => Button(title, () =>
        {
            if (answer.TextLength == 0) throw new PersonalIssue("请先查看答案。");
            var next = Entries.DeepClone().AsArray();
            var rated = Grade(row, score, DateTime.Today);
            next[Entries.IndexOf(row)] = rated;
            Save(next, "下次复习  ·  " + S(rated, "due"), destination: 2);
        });
        Buttons(Score("再学", 1), Score("记得", 3), Score("熟练", 7));
        Say("按熟悉程度安排复习，最长间隔 90 天。");
    }
}
