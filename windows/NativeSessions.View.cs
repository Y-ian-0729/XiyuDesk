namespace XiyuDesk;

internal sealed partial class NativeSessions
{
    private static readonly Color Navy = Color.FromArgb(10, 19, 31), Card = Color.FromArgb(18, 34, 50),
        Raised = Color.FromArgb(29, 51, 71), Edge = Color.FromArgb(40, 65, 82),
        White = Color.FromArgb(236, 245, 252), Muted = Color.FromArgb(167, 191, 210),
        Mint = Color.FromArgb(105, 237, 213), Blue = Color.FromArgb(151, 180, 255),
        Gold = Color.FromArgb(255, 195, 132), Coral = Color.FromArgb(255, 148, 146);
    private static readonly string[] Categories = ["全部消息", "对话", "执行过程", "回复", "异常"];
    private static readonly string[] States = ["全部", "待处理", "执行中", "已完成", "待审批", "草稿"];
    private readonly Panel surface = new(), dialog = new();
    private readonly Label status = new(), title = new(), meta = new(), info = new(), lead = new(),
        description = new(), caption = new();
    private readonly TextBox search = new(), query = new(), draft = new(), body = new();
    private readonly ActionButton back = new(), more = new(), refresh = new(), mode = new(), read = new(),
        control = new(), overview = new(), state = new(), graph = new(), messages = new(), category = new(),
        reference = new(), run = new(), review = new(), send = new(), cancel = new(), accept = new(), deny = new();
    private readonly Strip rail = new(), feed = new();
    private int stateIndex, graphHeight = 116;
    private bool initialized;
    private float scale;
    private Font regular = null!, strong = null!, small = null!, large = null!, hero = null!;
    private Action? positive, negative;
    private Control? previous;
    private readonly Label draftPrompt = new();

    private sealed class ActionButton : Button
    {
        private bool hover;
        protected override void OnMouseEnter(EventArgs e) { hover = true; base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = false; base.OnMouseLeave(e); }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.Clear(Parent?.BackColor ?? Navy);
            g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            var rect = ClientRectangle;
            int radius = Math.Min(rect.Height / 4, DeviceDpi / 10);
            using var bg = new SolidBrush(Enabled && hover ? FlatAppearance.MouseOverBackColor : BackColor);
            g.FillRoundedRectangle(bg, rect, new Size(radius, radius));
            TextRenderer.DrawText(g, Text, Font, rect, Enabled ? ForeColor : Muted,
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix |
                TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine | TextFormatFlags.NoPadding);
            if (Focused && ShowFocusCues) ControlPaint.DrawFocusRectangle(g, Rectangle.Inflate(rect, -4, -4));
        }
    }

    private void Build()
    {
        Name = "NativeSessions";
        AccessibleName = "汐屿 · DSH 工作台";
        Dock = DockStyle.Fill;
        BackColor = Navy;
        AutoScaleMode = AutoScaleMode.None;
        surface.Dock = DockStyle.Fill;
        dialog.Visible = false;
        dialog.BackColor = Card;
        Controls.AddRange([surface, dialog]);
        dialog.BringToFront();

        void ButtonFor(Button b, string name, string text, Action onClick, Panel? parent = null)
        {
            b.Name = name;
            b.Text = text;
            b.FlatStyle = FlatStyle.Flat;
            b.FlatAppearance.BorderSize = 0;
            b.FlatAppearance.MouseOverBackColor = Color.FromArgb(46, 85, 103);
            b.Cursor = Cursors.Hand;
            b.AutoEllipsis = true;
            b.UseMnemonic = false;
            b.ForeColor = White;
            b.BackColor = Raised;
            b.Click += (_, _) => onClick();
            (parent ?? surface).Controls.Add(b);
        }
        void Field(TextBox box, string name, string hint, bool lines = false, Panel? parent = null)
        {
            box.Name = name;
            box.AccessibleName = hint;
            box.AutoSize = false;
            box.BackColor = Raised;
            box.ForeColor = White;
            box.BorderStyle = BorderStyle.None;
            box.Multiline = lines;
            box.ScrollBars = box == body ? ScrollBars.Vertical : ScrollBars.None;
            (parent ?? surface).Controls.Add(box);
            if (box == body) return;
            var prompt = box == draft ? draftPrompt : new Label();
            prompt.ForeColor = Muted;
            prompt.BackColor = Raised;
            prompt.TextAlign = ContentAlignment.MiddleLeft;
            prompt.Text = hint;
            prompt.Cursor = Cursors.IBeam;
            prompt.UseMnemonic = false;
            prompt.Click += (_, _) => box.Focus();
            box.Controls.Add(prompt);
            prompt.Dock = DockStyle.Fill;
            prompt.Padding = new Padding(8, 0, 4, 0);
            void UpdatePrompt(object? sender, EventArgs e) => prompt.Visible = box.TextLength == 0 && !box.Focused;
            box.TextChanged += UpdatePrompt;
            box.GotFocus += UpdatePrompt;
            box.LostFocus += UpdatePrompt;
        }
        void TextFor(Label label, Color color, Panel? parent = null)
        {
            label.ForeColor = color;
            label.TextAlign = ContentAlignment.MiddleLeft;
            label.AutoEllipsis = true;
            label.UseMnemonic = false;
            (parent ?? surface).Controls.Add(label);
        }

        ButtonFor(back, "Back", "‹  主页", () => RequestLeave(close));
        ButtonFor(more, "Full", "完整版", () => RequestLeave(details));
        ButtonFor(refresh, "Refresh", ArchiveMode ? "导入" : "刷新", ArchiveMode ? ChooseArchive : Poll);
        ButtonFor(mode, "Mode", "", () =>
        {
            if (ArchiveMode) Dialog("清空本次导入？", "已导入的记录、草稿和备注将清空。导出文件保持原样。",
                "确认清空", ClearArchive);
            else if (dual) Connect(false);
            else Dialog("启用双向交互？", Consent, "启用双向", () => Connect(true));
        });
        TextFor(status, Mint);
        TextFor(lead, White);
        TextFor(description, Muted);
        lead.Text = "连接本机 DSH";
        description.Text = "查看项目进度、公开过程消息与 Token 用量。\n\n只读同步可查看会话和复制追问，不会执行操作。\n" + Consent;
        if (ArchiveMode)
        {
            lead.Text = "导入会话归档";
            description.Text = "选择 DSH /export 导出的 ZIP 或根目录中的 JSONL 文件。\n" +
                "一次最多 16 个会话，ZIP 上限 64 MiB，JSONL 上限 8 MiB。\n\n" +
                "仅在本机解析，离开后清除。工具输出可能包含敏感内容，\n请留意屏幕隐私。";
        }
        ButtonFor(read, "Read", ArchiveMode ? "选择文件…" : "只读同步", ArchiveMode ? ChooseArchive : () => Connect(false));
        ButtonFor(control, "Dual", "启用双向", () => Connect(true));
        Accent(read, true);
        ButtonFor(overview, "Overview", "项目总览", () => Pick(null));
        ButtonFor(state, "State", "", () => { stateIndex = (stateIndex + 1) % States.Length; Present(true); });
        Field(search, "Search", "搜索项目或模型");
        search.TextChanged += (_, _) => { FilterProjects(); rail.Reset(false); };
        rail.AccessibleName = "项目列表";
        rail.Draw = DrawProject;
        rail.ActivateItem = i => Pick(visible[i]);
        TextFor(title, White);
        TextFor(meta, Muted);
        ButtonFor(graph, "Graph", "流程图", () => { step = null; thread = false; Present(true); });
        ButtonFor(messages, "Messages", "消息详情", () => ShowThread(null));
        ButtonFor(category, "Category", "", () => { filter = (filter + 1) % Categories.Length; Present(true); });
        ButtonFor(reference, "Reference", "", () => { step = null; Present(true); });
        Field(query, "Query", "搜索消息与工具输出");
        query.TextChanged += (_, _) => { FilterRows(); feed.Reset(false); };
        feed.AccessibleName = "项目内容";
        feed.Draw = DrawContent;
        feed.ActivateItem = Activate;
        surface.Controls.AddRange([rail, feed]);
        TextFor(info, Muted);
        Field(draft, "Draft", ArchiveMode ? "输入本地备注" : "输入补充要求", true);
        draft.MaxLength = ArchiveMode ? 1800 : 4000;
        draft.TextChanged += (_, _) => Remember();
        draft.KeyDown += (_, e) =>
        {
            if (e.KeyCode != Keys.Enter || !e.Control) return;
            e.SuppressKeyPress = true;
            Submit();
        };
        ButtonFor(review, "Review", "待审批", () => Review(true));
        ButtonFor(run, "Run", "", () =>
        {
            if (samples is { } demo && ExampleIndex is int i && i >= 0)
            {
                if (draft.TextLength == 0) draft.Text = demo.Content[i].ExampleText;
                draft.Focus();
            }
            else Review(false);
        });
        ButtonFor(send, "Send", "发送", Submit);
        TextFor(caption, White, dialog);
        Field(body, "Body", "详细内容", true, dialog);
        body.ReadOnly = true;
        body.BackColor = Navy;
        ButtonFor(cancel, "Cancel", "关闭", Dismiss, dialog);
        ButtonFor(deny, "Reject", "拒绝", () => Decide(negative), dialog);
        ButtonFor(accept, "Confirm", "", () => Decide(positive), dialog);
        Accent(accept, true);
        initialized = true;
        Arrange();
    }

    private const string Consent = "双向模式允许向原会话追问、继续执行、审批或停止任务。\n发送后可能消耗模型额度，连接本身不会执行任务。";

    private static void Accent(Button b, bool active)
    {
        b.BackColor = active ? Mint : Raised;
        b.ForeColor = active ? Navy : White;
        b.FlatAppearance.MouseOverBackColor = active ? Color.FromArgb(149, 255, 232) : Edge;
    }

    private void ReleaseFonts()
    {
        regular?.Dispose();
        strong?.Dispose();
        large?.Dispose();
        small?.Dispose();
        hero?.Dispose();
    }
    private int U(int value) => (int)Math.Round(scale * value);

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        Arrange();
    }

    private void Arrange()
    {
        if (!initialized || IsDisposed || Width == 0 || Height == 0) return;
        float ratio = Math.Max(.75f, Math.Min(Math.Min(Width / 820f, Height / 520f), DeviceDpi / 96f));
        if (scale != ratio)
        {
            scale = ratio;
            // WinForms ignores assignments equal to the current font. Keep the
            // actual scale so a one-pixel resize never disposes a font still in use.
            Font Face(int size, bool bold = false) => new("Microsoft YaHei UI", size * scale,
                bold ? FontStyle.Bold : FontStyle.Regular, GraphicsUnit.Pixel);
            var old = new[] { regular, strong, small, large, hero };
            regular = Face(15);
            strong = Face(16, true);
            small = Face(13);
            large = Face(21, true);
            hero = Face(30, true);
            Font = regular;
            foreach (var field in new[] { draft, search, query }) field.Controls[0].Font = small;
            meta.Font = info.Font = small;
            title.Font = caption.Font = large;
            lead.Font = hero;
            foreach (var f in old) f?.Dispose();
        }

        int w = (int)(Width / scale), h = (int)(Height / scale), gap = w < 1040 ? 14 : 24;
        bool intro = !connected && !ExampleMode && (!ArchiveMode || projects.Length == 0);
        int left = Math.Clamp(w / 4, 194, 344), x = left + gap * 2, right = w - gap, width = right - x;
        void Put(Control c, int a, int b, int width, int height, bool show = true)
        {
            if (show) c.SetBounds(U(a), U(b), Math.Max(1, U(width)), U(height));
            c.Visible = show;
        }
        surface.SuspendLayout();
        Put(back, gap, 14, 84, 34);
        Put(more, right - 90, 14, 90, 34);
        bool toolbar = connected || ArchiveMode && !intro;
        Put(refresh, right - 168, 14, 68, 34, toolbar || ExampleMode && issue != null);
        Put(mode, right - 282, 14, 104, 34, toolbar);
        Put(status, gap + 104, 12, right - gap - (toolbar ? 394 : 284), 38);
        int center = w / 2 - 238, top = Math.Max(64, h / 2 - 145);
        Put(lead, center, top, 520, 56, intro);
        Put(description, center, top + 58, 540, 138, intro);
        Put(read, center, top + 220, 154, 42, intro);
        Put(control, center + 170, top + 220, 154, 42, intro && !ArchiveMode);
        Put(overview, gap, 72, left - 102, 36, !intro);
        Put(state, gap + left - 94, 72, 94, 36, !intro);
        Put(search, gap, 120, left, 26, !intro);
        Put(rail, gap, 158, left, h - 158 - gap, !intro);
        bool detail = chosen != null && !intro;
        Put(title, x, 65, width - (detail ? 200 : 0), 38, !intro);
        Put(meta, x, 101, width, 27, !intro);
        Put(graph, right - 186, 70, 80, 34, detail);
        Put(messages, right - 98, 70, 98, 34, detail);
        bool filtered = detail && thread;
        int referenceWidth = step != null ? 138 : 0;
        Put(reference, x, 136, 130, 30, filtered && step != null);
        Put(category, x + referenceWidth, 136, 114, 30, filtered);
        Put(query, x + referenceWidth + 124, 138, width - referenceWidth - 124, 26, filtered);
        int start = filtered ? 178 : 138, bottom = h - gap;
        int editor = h < 640 ? 46 : 65, pad = bottom - editor - 46;
        Put(feed, x, start, width, (detail ? pad : bottom) - start, !intro);
        int actions = right;
        bool canRun = detail && (ExampleMode || Ready is { } c && (c.Stop || c.Continue || c.Resume));
        bool canReview = detail && Ready?.First != null;
        if (canRun) actions -= 112;
        Put(run, actions + 8, pad + 7, 104, 30, canRun);
        if (canReview) actions -= 124;
        Put(review, actions + 8, pad + 7, 116, 30, canReview);
        Put(info, x, pad + 5, actions - x - 4, 34, detail);
        Put(draft, x, bottom - editor, width - 112, editor, detail);
        Put(send, right - 100, bottom - editor, 100, editor, detail);
        rail.RowHeight = U(86);
        graphHeight = Math.Clamp((int)(feed.ClientSize.Height / scale / (1 + (history?.Nodes.Length ?? 0))), 65, 116);
        feed.RowHeight = chosen == null ? U(104) : thread ? U(128) : (int)(graphHeight * scale);
        surface.ResumeLayout();
        int dw = Math.Min(w - 90, 820), dh = Math.Min(h - 72, 630);
        dialog.SetBounds(U((w - dw) / 2), U((h - dh) / 2), U(dw), U(dh));
        Put(caption, 26, 14, dw - 52, 48);
        Put(body, 26, 70, dw - 52, dh - 148);
        Put(cancel, 26, dh - 58, 102, 36);
        Put(deny, dw - 272, dh - 58, 100, 36, negative != null);
        Put(accept, dw - 158, dh - 58, 132, 36, positive != null);
    }

    private void Present(bool reset = false)
    {
        var project = Current;
        if (history != null && !history.Nodes.Any(n => n.Title == step)) step = null;
        title.Text = chosen == null ? "项目总览" : (project ?? draftProjects.GetValueOrDefault(chosen))?.Name ?? "项目已离线";
        meta.Text = project == null
            ? chosen != null ? "原会话暂不可用，草稿可以复制" :
                ExampleMode ? "本地演示 · 用量为示例数据" : ArchiveMode ? $"已导入 {projects.Length} 个会话   ·   仅本次查看" :
                $"{projects.Length} 个会话   ·   {projects.Count(p => p.Status == "待审批")} 个待审批   ·   用量按已记录的公开轮次统计"
            : string.Join("    ·    ", new[] { project.Title, project.Model, project.Mode, LabelFor(project),
                Progress(project), Tokens(project), project.Partial ? "部分记录" : project.Truncated ? "记录已截取" : null }
                .Where(v => !string.IsNullOrWhiteSpace(v)));
        category.Text = (filter == 3 && ExampleMode ? "成果" : Categories[filter]) + "  ▾";
        state.Text = States[stateIndex] + "  ▾";
        reference.Text = "×  " + step;
        Accent(graph, !thread);
        Accent(messages, thread);
        Accent(overview, chosen == null);
        FilterProjects();
        FilterRows();
        RefreshActions();
        if (reset) feed.Reset(thread);
    }

    private void RefreshActions()
    {
        string source = snapshot?.Source == "host" ? "插件" : "本机";
        status.Text = issue ?? (ArchiveMode ? (importing ? "正在读取本地归档…" : "会话归档   ·   离线只读") :
            ExampleMode ? "汐屿   /   项目演示     ·     未连接 DSH" : !connected ? "汐屿   /   DSH" :
            (dual ? channel is { Online: true } ? "双向在线" : channel == null ? "双向连接中" : Failure(channel.Code)
                  : "只读同步") + "   ·   " + source +
            (snapshot?.Remaining > 0 ? $"   ·   待读取 {snapshot.Remaining}" : "") +
            (snapshot?.Skipped > 0 ? $"   ·   已跳过 {snapshot.Skipped}" : ""));
        status.ForeColor = issue != null || channel is { Online: false } ? Gold : Mint;
        mode.Text = ArchiveMode ? "清空导入" : dual ? "切换只读" : "启用双向";
        var c = Ready;
        bool queued = c is { Running: true } or { Queued: > 0 };
        read.Enabled = refresh.Enabled = !importing;
        back.Enabled = more.Enabled = mode.Enabled = overview.Enabled = rail.Enabled = !sending && !importing;
        send.Text = ArchiveMode ? "记录备注" : ExampleMode ? "演示发送" : !dual || Current == null ? "复制追问" : queued ? "加入队列" : "发送";
        run.Text = ExampleMode ? "示例追问" : c?.Stop == true ? "停止本轮" : c?.Resume == true ? "恢复队列" :
            c?.CanContinue == true ? "继续执行" : "填写继续";
        run.ForeColor = c?.Stop == true ? Coral : White;
        review.Text = "待审批  " + c?.Approvals?.Length;
        review.ForeColor = Gold;
        send.Enabled = !sending && !importing && (!dual || Current == null || c?.Supports?.Prompt == true)
            && !string.IsNullOrWhiteSpace(draft.Text);
        Accent(send, send.Enabled);
        draftPrompt.Text = ArchiveMode ? "添加本地备注，离开后清除…" : ExampleMode ? "补充演示要求，或试试“示例追问”…" :
            !dual ? "只读模式 · 输入追问后可复制…" :
            c?.Supports?.Prompt != true ? "当前无法发送，可以先写草稿…" : "向原会话追问…";
        info.Text = notice.Length > 0 ? notice :
            c is { PendingInput: true, First: null } ? "有请求需在 DSH 中处理" :
            (step == null ? "" : "引用 " + step + "  ·  ") +
            (c?.Queued > 0 ? $"排队 {c.Queued} 条  ·  " : "") + "Ctrl + Enter  " + send.Text;
        Arrange();
    }

    private void Dialog(string heading, string text, string? confirm = null, Action? yes = null, Action? reject = null)
    {
        previous = surface.ContainsFocus ? ActiveControl : null;
        positive = yes;
        negative = reject;
        accept.Text = confirm ?? "";
        cancel.Text = yes == null ? "关闭" : "取消";
        caption.Text = heading;
        body.Text = text.Replace("\0", "␀").ReplaceLineEndings("\r\n");
        body.Select(0, 0);
        body.ScrollToCaret();
        surface.Enabled = false;
        surface.Visible = false;
        Arrange();
        dialog.Show();
        cancel.Focus();
    }
    private void Dismiss()
    {
        validate = null;
        negative = positive = null;
        dialog.Hide();
        body.Clear();
        surface.Visible = true;
        surface.Enabled = true;
        previous?.Focus();
    }
    private void Decide(Action? decision)
    {
        Dismiss();
        decision?.Invoke();
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
    {
        if (keyData == Keys.Escape && dialog.Visible) { Dismiss(); return true; }
        return base.ProcessCmdKey(ref msg, keyData);
    }
}
