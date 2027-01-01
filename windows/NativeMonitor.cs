using System.Drawing.Drawing2D;

namespace XiyuDesk;

// The native surface has no browser, RPC client, session reader or persisted
// process list. It keeps only the latest process tree and 30 machine samples.
internal sealed class NativeMonitor : Control
{
    private sealed record Sample(DateTime At, SystemResources.Reading? System,
        HardwareMetrics.Reading? Hardware, ProcessMetrics.Reading? Apps);

    // Retire may race one slow driver call. Close counters after that call,
    // without blocking the UI or touching a disposed control from the worker.
    private sealed class Reader
    {
        private readonly SystemResources system = new();
        private readonly HardwareMetrics hardware = new();
        private ProcessMetrics? processes;
        private int state; // 0 idle, 1 busy, 2 retired

        internal Sample? Read()
        {
            if (Interlocked.CompareExchange(ref state, 1, 0) != 0) return null;
            try
            {
                HardwareMetrics.Reading? hw = null;
                SystemResources.Reading? basic = null;
                ProcessMetrics.Reading? apps = null;
                try { hw = hardware.Sample(); } catch { /* counter provider unavailable */ }
                try { basic = system.Sample(); } catch { /* memory or disk unavailable */ }
                try { apps = (processes ??= new(false)).SampleGroups(hw?.Processes); }
                catch { /* retry independently of the machine counters */ }
                return new(DateTime.Now, basic, hw, apps);
            }
            finally
            {
                if (Interlocked.CompareExchange(ref state, 0, 1) == 2) CloseCounters();
            }
        }

        internal void Retire()
        {
            if (Interlocked.Exchange(ref state, 2) == 0) CloseCounters();
        }

        private void CloseCounters()
        {
            hardware.Dispose();
            system.Dispose();
        }
    }

    private readonly record struct Row(ProcessMetrics.Group App, ProcessMetrics.Child? Child = null)
    {
        internal string Name => Child?.Name ?? App.Name;
        internal double? Metric(int column) => column switch
        {
            1 => Child == null ? App.Cpu : Child.Cpu,
            2 => Child == null ? App.Memory : Child.Memory,
            3 => Child == null ? App.Gpu : Child.Gpu,
            4 => Child == null ? App.Read : Child.Read,
            5 => Child == null ? App.Write : Child.Write,
            _ => null
        };
    }

    private static readonly Color Base = Color.FromArgb(16, 20, 27), Panel = Color.FromArgb(26, 32, 42),
        Border = Color.FromArgb(44, 53, 67), Ink = Color.FromArgb(236, 241, 249),
        Quiet = Color.FromArgb(165, 178, 199), Accent = Color.FromArgb(115, 228, 199);
    private static readonly Color[] Colors = [Accent, Color.FromArgb(132, 190, 255),
        Color.FromArgb(191, 163, 255), Color.FromArgb(255, 190, 125), Color.FromArgb(108, 212, 235)];
    private static readonly string[] Titles = ["CPU", "内存", "GPU", "磁盘活动", "网络收发"];
    private static readonly string[] Columns = ["应用 / 进程", "CPU", "内存", "GPU", "I/O 读取", "I/O 写入"];
    private const TextFormatFlags Flags = TextFormatFlags.SingleLine | TextFormatFlags.VerticalCenter |
        TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding |
        TextFormatFlags.PreserveGraphicsClipping | TextFormatFlags.PreserveGraphicsTranslateTransform;

    private readonly Action close;
    private readonly Button back, pause, details;
    private readonly Button[] headers = new Button[Columns.Length];
    private readonly TextBox search = new()
    {
        BorderStyle = BorderStyle.None, BackColor = Panel, ForeColor = Ink, MaxLength = 120,
        PlaceholderText = "应用、进程或 PID", AccessibleName = "搜索应用、进程或 PID"
    };
    private readonly System.Windows.Forms.Timer timer = new() { Interval = 2000 };
    private readonly List<Row> rows = [];
    private readonly HashSet<string> expanded = new(StringComparer.Ordinal);
    private readonly Queue<double?[]> history = new(30);
    private readonly BufferedGraphicsContext bands = new(), charts = new();
    private Reader? reader;
    private Sample? sample;
    private bool busy, hostPaused, userPaused, descending = true, stopped;
    private int sort = 1, first, selected = -1, hover = -1, drag = -1, apps;
    private float scale;
    private Font? body, title, small;
    private Rectangle cards, toolbar, searchBox, grid, footer, track, thumb;
    private int rowHeight, visibleRows;
    private readonly ToolTip hint = new() { InitialDelay = 550, ReshowDelay = 150 };

    internal NativeMonitor(Action close, Action details)
    {
        this.close = close;
        SetStyle(ControlStyles.Opaque | ControlStyles.ResizeRedraw | ControlStyles.UserPaint |
            ControlStyles.AllPaintingInWmPaint | ControlStyles.Selectable, true);
        BackColor = Base;
        ForeColor = Ink;
        AccessibleName = "资源监控";
        TabStop = true;
        back = AddButton("‹  返回", close);
        hint.SetToolTip(search, "输入应用名、进程名或 PID 进行筛选  ·  Ctrl + F");
        pause = AddButton("暂停", () =>
        {
            userPaused = !userPaused;
            pause!.Text = userPaused ? "继续" : "暂停";
            SyncSampling();
        });
        this.details = AddButton("完整监控  ›", details);
        this.details.BackColor = Color.FromArgb(27, 62, 60);
        this.details.ForeColor = Accent;
        Controls.Add(search);
        search.TextChanged += (_, _) =>
        {
            first = 0;
            selected = -1;
            Rebuild();
        };
        for (int i = 0; i < headers.Length; i++)
        {
            int column = i;
            headers[i] = AddButton(Columns[i], () =>
            {
                descending = sort == column ? !descending : column != 0;
                sort = column;
                first = 0;
                selected = -1;
                Rebuild();
            });
            headers[i].TextAlign = i == 0 ? ContentAlignment.MiddleLeft : ContentAlignment.MiddleRight;
        }
        timer.Tick += (_, _) => Poll();
        Arrange();
        Rebuild();
    }

    private Button AddButton(string text, Action click)
    {
        var button = new Button
        {
            Text = text, FlatStyle = FlatStyle.Flat, ForeColor = Ink, BackColor = Panel,
            UseVisualStyleBackColor = false, Cursor = Cursors.Hand, UseMnemonic = false
        };
        button.FlatAppearance.BorderSize = 0;
        button.FlatAppearance.MouseOverBackColor = Border;
        button.FlatAppearance.MouseDownBackColor = Color.FromArgb(50, 80, 87);
        button.Click += (_, _) => click();
        Controls.Add(button);
        return button;
    }

    internal void SetPaused(bool paused)
    {
        hostPaused = paused;
        if (paused) { bands.Invalidate(); charts.Invalidate(); }
        SyncSampling();
    }

    protected override void OnVisibleChanged(EventArgs e)
    {
        base.OnVisibleChanged(e);
        SyncSampling();
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        Arrange();
        SyncSampling();
    }

    protected override void OnHandleDestroyed(EventArgs e)
    {
        StopSampling();
        base.OnHandleDestroyed(e);
    }

    private void StopSampling()
    {
        timer.Stop();
        reader?.Retire();
        reader = null;
    }

    private void SyncSampling()
    {
        if (stopped || !IsHandleCreated) return;
        if (hostPaused || userPaused || !Visible) StopSampling();
        else if (reader == null)
        {
            history.Clear();
            reader = new();
            timer.Start();
            Poll();
        }
        Invalidate();
    }

    private async void Poll()
    {
        var current = reader;
        if (busy || current == null || stopped) return;
        busy = true;
        Sample? next = null;
        try { next = await Task.Run(current.Read); }
        catch { /* Keep UI responsive and retry on the next tick. */ }
        finally { busy = false; }
        if (stopped || reader == null) return;
        if (reader != current) { Poll(); return; }
        sample = next ?? new(DateTime.Now, null, null, null);
        var machine = sample.System;
        var hw = sample.Hardware;
        if (history.Count == 30) history.Dequeue();
        history.Enqueue([machine?.Cpu, machine is { MemoryTotal: > 0 }
            ? machine.MemoryUsed * 100d / machine.MemoryTotal : null, hw?.Gpu, hw?.DiskActive,
            hw?.Download + hw?.Upload]);
        Rebuild();
    }

    private int Compare(Row a, Row b)
    {
        if (sort > 0)
        {
            double? x = a.Metric(sort), y = b.Metric(sort);
            if (x.HasValue != y.HasValue) return x.HasValue ? -1 : 1;
            int order = Nullable.Compare(x, y);
            if (order != 0) return descending ? -order : order;
        }
        int name = StringComparer.OrdinalIgnoreCase.Compare(a.Name, b.Name);
        if (name != 0) return sort == 0 && descending ? -name : name;
        return a.Child == null ? string.CompareOrdinal(a.App.Id, b.App.Id)
            : Nullable.Compare(a.Child.Pid, b.Child?.Pid);
    }

    private void Rebuild()
    {
        Row? prior = selected >= 0 && selected < rows.Count ? rows[selected] : null;
        var query = search.Text.Trim();
        bool Match(string name) => name.Contains(query, StringComparison.OrdinalIgnoreCase);
        bool Matches(ProcessMetrics.Child p) => Match(p.Name) || Match(p.Pid.ToString());
        var list = sample?.Apps?.Apps;
        rows.Clear();
        apps = 0;
        if (list != null)
        {
            expanded.RemoveWhere(id => !list.Any(g => g.Id == id));
            Array.Sort(list, (a, b) => Compare(new(a), new(b)));
            foreach (var group in list)
            {
                bool match = Match(group.Name);
                if (!match && !group.Processes.Any(Matches)) continue;
                rows.Add(new(group));
                apps++;
                if (match && !expanded.Contains(group.Id)) continue;
                var children = group.Processes;
                Array.Sort(children, (a, b) => Compare(new(group, a), new(group, b)));
                foreach (var child in children)
                    if (match || Matches(child)) rows.Add(new(group, child));
            }
        }
        selected = prior is Row old ? rows.FindIndex(row => row.App.Id == old.App.Id &&
            row.Child?.Pid == old.Child?.Pid) : -1;
        hover = -1;
        for (int i = 0; i < headers.Length; i++)
        {
            string label = i == 2 && sample?.Apps?.MemoryKind == "privateWorkingSet" ? "专用工作集" : Columns[i];
            headers[i].ForeColor = sort == i ? Accent : Quiet;
            headers[i].Text = label + (i == sort ? descending ? " ↓" : " ↑" : "");
        }
        ScrollTo(first);
        Invalidate();
    }

    private int U(int value) => (int)Math.Round(value * scale);
    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        Arrange();
    }

    protected override void OnDpiChangedAfterParent(EventArgs e)
    {
        base.OnDpiChangedAfterParent(e);
        Arrange();
    }

    private void Arrange()
    {
        if (stopped || headers[^1] == null) return;
        int w = ClientSize.Width, h = ClientSize.Height;
        float fit = Math.Min(w / 640f, h / 420f);
        float target = Math.Max(DeviceDpi / 96f, Math.Min(w / 1800f, h / 1050f));
        float next = Math.Clamp(Math.Min(fit, target), .8f, 2.5f);
        if (Math.Abs(next - scale) > .01f)
        {
            scale = next;
            var previous = body;
            Font = body = new Font("Microsoft YaHei UI", scale * 13, FontStyle.Regular, GraphicsUnit.Pixel);
            previous?.Dispose();
            title?.Dispose();
            var oldHeader = small;
            title = new Font(body.FontFamily, scale * 18, FontStyle.Bold, GraphicsUnit.Pixel);
            small = new Font(body.FontFamily, scale * 12, FontStyle.Regular, GraphicsUnit.Pixel);
            foreach (var button in headers) button.Font = small;
            oldHeader?.Dispose();
        }

        int x = Math.Max(U(16), (w - U(1512)) / 2), width = Math.Max(1, w - x * 2);
        int top = U(h >= U(600) ? 24 : 12), bh = U(32);
        back.Bounds = new(x, top, U(74), bh);
        details.Bounds = new(w - x - U(108), top, U(108), bh);
        pause.Bounds = new(details.Left - U(80), top, U(72), bh);
        cards = new(x, back.Bottom + U(15), width, U(h >= U(600) ? 124 : 88));
        toolbar = new(x, cards.Bottom + U(12), width, bh);
        int searchWidth = Math.Min(width * 3 / 8, U(308));
        searchBox = new(toolbar.Right - searchWidth, toolbar.Top, searchWidth, toolbar.Height);
        search.Bounds = new(searchBox.X + U(50), toolbar.Top + (bh - search.PreferredHeight) / 2,
            Math.Max(1, searchWidth - U(60)), search.PreferredHeight);
        int y = toolbar.Bottom + U(10);
        int right = toolbar.Right - U(10);
        int stretch = Math.Clamp((width - U(608)) / 8, 0, U(82));
        for (int i = headers.Length - 1; i >= 0; i--)
        {
            int cw = i == 0 ? right - x : U(i switch { 2 => 110, 1 or 3 => 71, _ => 97 }) + stretch;
            headers[i].Bounds = new(right - cw, y, Math.Max(cw, 1), bh);
            right -= cw;
        }
        rowHeight = U(h >= U(600) ? 38 : 32);
        footer = new(x, h - U(33), width, U(30));
        int start = headers[0].Bottom;
        visibleRows = Math.Max(1, (footer.Top - start) / rowHeight);
        grid = new(x, start, width - U(10), rowHeight * visibleRows);
        track = new(grid.Right, grid.Top, U(10), grid.Height);
        // Buffer only a horizontal band, never a 4K-sized second framebuffer.
        bands.MaximumBuffer = new(width + 1, rowHeight + 1);
        charts.MaximumBuffer = new(width / 4 + U(15) + 2, cards.Height + 1);
        ScrollTo(first);
        Invalidate();
    }

    private void ScrollTo(int index)
    {
        int end = Math.Max(0, rows.Count - visibleRows);
        first = Math.Clamp(index, 0, end);
        int height = end > 0 ? Math.Max(U(26), track.Height * visibleRows / rows.Count) : 0;
        thumb = end == 0 ? Rectangle.Empty : new(track.X, track.Y + first * (track.Height - height) / end,
            track.Width, height);
        Invalidate(Rectangle.Union(grid, track));
    }

    private void Toggle(int index)
    {
        if (index < 0 || index >= rows.Count) return;
        var row = rows[index];
        if (row.Child != null) return;
        if (!expanded.Add(row.App.Id)) expanded.Remove(row.App.Id);
        bool atEnd = index == first + visibleRows - 1;
        Rebuild();
        if (atEnd && expanded.Contains(row.App.Id)) ScrollTo(first + 1);
    }

    private int Hit(Point p)
    {
        if (!grid.Contains(p)) return -1;
        int i = first + (p.Y - grid.Top) / rowHeight;
        return i < rows.Count ? i : -1;
    }

    protected override void OnMouseWheel(MouseEventArgs e)
    {
        base.OnMouseWheel(e);
        int lines = SystemInformation.MouseWheelScrollLines;
        if (lines < 0) lines = visibleRows;
        ScrollTo(first - Math.Sign(e.Delta) * lines * Math.Max(1, Math.Abs(e.Delta / 120)));
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        base.OnMouseDown(e);
        if (e.Button != MouseButtons.Left) return;
        if (searchBox.Contains(e.Location)) { search.Focus(); return; }
        Focus();
        if (!thumb.IsEmpty && track.Contains(e.Location))
        {
            if (thumb.Contains(e.Location))
            {
                drag = e.Y - thumb.Y;
                Capture = true;
            }
            else ScrollTo(first + (e.Y < thumb.Y ? -visibleRows : visibleRows));
            return;
        }
        selected = Hit(e.Location);
        Toggle(selected);
        Invalidate(grid);
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        if (Capture && drag >= 0 && track.Height > thumb.Height)
        {
            ScrollTo((e.Y - track.Top - drag) * (rows.Count - visibleRows) / (track.Height - thumb.Height));
            return;
        }
        int next = Hit(e.Location);
        if (hover == next) return;
        hover = next;
        hint.SetToolTip(this, hover < 0 ? null : rows[hover].Child is { } child
            ? $"{child.Name}   ·   PID {child.Pid}"
            : $"{rows[hover].Name}   ·   {rows[hover].App.Processes.Length} 个进程");
        Cursor = next >= 0 && rows[next].Child == null ? Cursors.Hand : Cursors.Default;
        Invalidate(grid);
    }

    protected override void OnMouseCaptureChanged(EventArgs e)
    {
        if (!Capture) drag = -1;
        base.OnMouseCaptureChanged(e);
    }

    protected override void OnMouseLeave(EventArgs e)
    {
        hover = -1;
        Invalidate(grid);
        base.OnMouseLeave(e);
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
    {
        if (keyData == (Keys.Control | Keys.F)) { search.Focus(); search.SelectAll(); return true; }
        if (keyData == Keys.Escape)
        {
            if (search.TextLength != 0) search.Clear();
            else close();
            return true;
        }
        if (search.Focused && keyData is Keys.Down or Keys.Enter) Focus();
        if (!Focused || rows.Count == 0) return base.ProcessCmdKey(ref msg, keyData);
        if (keyData is Keys.Enter or Keys.Space)
        {
            Toggle(selected);
            return true;
        }
        int? next = keyData switch
        {
            Keys.Home => 0,
            Keys.End => rows.Count - 1,
            Keys.Up => selected < 0 ? first : selected - 1,
            Keys.Down => selected < 0 ? first : selected + 1,
            Keys.PageUp => (selected < 0 ? first : selected) - visibleRows,
            Keys.PageDown => (selected < 0 ? first : selected) + visibleRows,
            _ => null
        };
        if (!next.HasValue) return base.ProcessCmdKey(ref msg, keyData);
        selected = Math.Clamp(next.Value, 0, rows.Count - 1);
        ScrollTo(Math.Clamp(first, selected - visibleRows + 1, selected));
        return true;
    }

    private static string Percent(double? value) => value == null ? "—" : value.Value.ToString("0.#") + "%";
    private static string SizeText(double? value, bool rate = false)
    {
        if (value == null) return "—";
        double n = value.Value;
        int power = 0;
        while (n >= 1024 && power < 4) { n /= 1024; power++; }
        string unit = power switch { 1 => "KiB", 2 => "MiB", 3 => "GiB", 4 => "TiB", _ => "B" };
        return n.ToString(n >= 100 || power == 0 ? "0" : "0.#") + " " + unit + (rate ? "/s" : "");
    }

    private void Label(Graphics g, string text, Rectangle bounds, Color color, Font? font = null, bool right = false)
    {
        if (bounds.Width <= 0 || bounds.Height <= 0) return;
        TextRenderer.DrawText(g, text, font ?? body!, bounds, color,
            Flags | (right ? TextFormatFlags.Right : TextFormatFlags.Left));
    }

    private static void Fill(Graphics g, Color color, Rectangle bounds)
    {
        using var brush = new SolidBrush(color);
        g.FillRectangle(brush, bounds);
    }

    private void DrawCards(Graphics g, Rectangle clip)
    {
        int count = cards.Width >= U(820) ? 5 : 4;
        int gap = U(10);
        bool roomy = cards.Height > U(100);
        var sys = sample?.System;
        var hw = sample?.Hardware;
        var current = history.LastOrDefault();
        for (int i = 0; i < count; i++)
        {
            int x = cards.X + (cards.Width + gap) * i / count;
            int width = cards.X + (cards.Width + gap) * (i + 1) / count - x - gap;
            Rectangle box = new(x, cards.Top, width, cards.Height);
            // Buffer one chart at a time. A row-wide texture at 4K would
            // otherwise stay allocated alongside the process list buffer.
            Rectangle slice = Rectangle.FromLTRB(box.Left, box.Top, Math.Min(cards.Right, box.Right + gap), box.Bottom);
            if (!slice.IntersectsWith(clip)) continue;
            using var band = charts.Allocate(g, slice);
            var surface = band.Graphics;
            Fill(surface, Base, slice);
            surface.SmoothingMode = SmoothingMode.AntiAlias;
            using var brush = new SolidBrush(Panel);
            surface.FillRoundedRectangle(brush, box, new Size(U(10), U(10)));
            int pad = U(12);
            int inner = width - pad * 2;
            var value = current?[i];
            var accent = Colors[i];
            bool split = width >= U(202);
            int y = box.Top + U(7);
            Label(surface, Titles[i], new(x + pad, y, inner, U(21)), Quiet, small);
            string text = i == 4 ? SizeText(value, true) : Percent(value);
            Label(surface, text, new(x + pad, y + (split ? 0 : U(20)), inner, U(23)), accent,
                i == 4 ? body : title, split);
            int bottom = box.Bottom - U(roomy ? 33 : 9);
            int top = y + U(split ? 31 : 49);
            var line = new Rectangle(x + pad, top, inner, bottom - top);
            Fill(surface, Border, new(line.X, line.Bottom, inner, 1));
            if (history.Count > 0 && line.Height > 0)
            {
                double peak = i == 4 ? Math.Max(1, history.Max(r => r[i] ?? 0)) : 100;
                using var pen = new Pen(accent, Math.Max(1.5f, 1.65f * scale)) { StartCap = LineCap.Round, EndCap = LineCap.Round };
                PointF? previous = null;
                int j = 30 - history.Count;
                foreach (var values in history)
                {
                    float px = line.Left + line.Width * j++ / 29f;
                    if (values[i] is not double n) { previous = null; continue; }
                    PointF point = new(px, line.Bottom - (float)Math.Clamp(n / peak, 0, 1) * line.Height);
                    surface.DrawLine(pen, previous ?? new(px - 1, point.Y), point);
                    previous = point;
                }
            }
            if (!roomy) { band.Render(g); continue; }
            string info = i switch
            {
                0 => Environment.ProcessorCount + " 逻辑处理器",
                1 => SizeText(sys?.MemoryUsed) + " / " + SizeText(sys?.MemoryTotal),
                2 => "温度  " + (hw?.GpuTemperature is double t ? t.ToString("0") + " °C" : "—"),
                3 => "读写  " + SizeText(hw?.DiskRead + hw?.DiskWrite, true),
                _ => "下载  " + SizeText(hw?.Download, true)
            };
            Label(surface, info, new(x + pad, bottom + U(4), inner, U(24)), Quiet, small);
            band.Render(g);
        }
    }

    private void DrawRow(Graphics g, Rectangle line, int index)
    {
        if (index >= rows.Count) return;
        var row = rows[index];
        if (selected == index || hover == index || row.Child != null)
            Fill(g, selected == index ? Color.FromArgb(32, 61, 63) : hover == index ? Panel
                : Color.FromArgb(21, 26, 35), line);
        Fill(g, Panel, new(line.X, line.Bottom - 1, line.Width, 1));
        int pad = U(8), x = line.X + pad;
        bool child = row.Child != null;
        bool open = !child && index + 1 < rows.Count && rows[index + 1].Child != null;
        string prefix = child ? "└" : open ? "⌄" : "›";
        Label(g, prefix, new(x, line.Y, U(18), line.Height), open ? Accent : Quiet, child ? small : title);
        x += U(child ? 24 : 18);
        int right = headers[0].Right - pad;
        if (child && right - x < U(218))
        {
            int half = line.Height / 2;
            Label(g, row.Name, new(x, line.Y, right - x, half), Ink, small);
            Label(g, "PID " + row.Child!.Pid, new(x, line.Y + half, right - x, half), Quiet, small);
        }
        else
        {
            string suffix = child ? "PID " + row.Child!.Pid : row.App.Processes.Length + (row.App.Partial ? " *" : "");
            int n = U(child ? 91 : 45);
            Label(g, row.Name, new(x, line.Y, right - x - n, line.Height),
                row.App.Id == "desk" && !child ? Accent : child ? Quiet : Ink, child ? small : body);
            Label(g, suffix, new(right - n, line.Y, n, line.Height), Quiet, small, true);
        }
        for (int i = 1; i < headers.Length; i++)
        {
            var col = headers[i];
            double? metric = row.Metric(i);
            string value = i is 1 or 3 ? Percent(metric) : SizeText(metric, i > 3);
            Label(g, value, new(col.Left, line.Y, col.Width - pad, line.Height),
                metric == null ? Quiet : i == sort ? Accent : Ink, child || i > 3 ? small : body, true);
        }
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        if (stopped || body == null || cards.Width <= 0 || grid.Width <= 0) return;
        var g = e.Graphics;
        var clip = e.ClipRectangle;
        using (var area = new Region(clip))
        using (var brush = new SolidBrush(Base))
        {
            area.Exclude(cards);
            area.Exclude(grid);
            g.FillRegion(brush, area);
        }
        g.SmoothingMode = SmoothingMode.AntiAlias;
        var data = sample?.Apps;
        string status = userPaused || hostPaused ? "已暂停" :
            sample == null ? "正在采样" : sample.At.ToString("HH:mm:ss");
        Label(g, "资源监控", new(back.Right + U(14), back.Top, U(105), back.Height), Ink, title);
        Label(g, status, new(pause.Left - U(100), pause.Top, U(84), pause.Height), Quiet, small, true);
        if (clip.IntersectsWith(cards)) DrawCards(g, clip);
        using (var brush = new SolidBrush(Panel))
            g.FillRoundedRectangle(brush, searchBox, new Size(U(7), U(7)));
        Label(g, "搜索", new(searchBox.X + U(11), searchBox.Y, U(39), searchBox.Height), Quiet, small);
        Label(g, "应用与进程  " + (data == null ? "—" : apps.ToString()),
            new(toolbar.X, toolbar.Y, U(138), toolbar.Height), Ink);
        Label(g, "汐屿桌面  " + SizeText(data?.Desk.Memory),
            new(toolbar.X + U(140), toolbar.Y, searchBox.Left - toolbar.Left - U(155), toolbar.Height), Accent);

        if (rows.Count == 0)
        {
            Fill(g, Base, grid);
            string empty = sample == null ? "正在读取当前会话…" :
                data == null ? "进程读数暂不可用，稍后自动重试" : "没有匹配的应用或进程";
            TextRenderer.DrawText(g, empty, body, grid, Quiet, Flags | TextFormatFlags.HorizontalCenter);
        }
        else
        {
            Rectangle line = new(grid.X, grid.Y, grid.Width, rowHeight);
            for (int i = 0; i < visibleRows; i++, line.Y += rowHeight)
            {
                if (!line.IntersectsWith(clip)) continue;
                using var band = bands.Allocate(g, line);
                Fill(band.Graphics, Base, line);
                DrawRow(band.Graphics, line, first + i);
                band.Render(g);
            }
        }
        if (!thumb.IsEmpty) Fill(g, Border, Rectangle.Inflate(thumb, -U(2), 0));
        string message = data?.MemoryKind == "privateWorkingSet" ? "专用工作集" : "工作集";
        message += "  ·  I/O 含全部读写  ·  — 暂无读数  ·  * 部分读数";
        string hidden = (data?.Truncated == true ? "达到采集上限  " : "") +
            (data is { Unavailable: > 0 } ? data.Unavailable + " 个进程不可读" : "每 2 秒更新");
        Label(g, message, new(footer.X, footer.Y, footer.Width - U(210), footer.Height), Quiet, small);
        Label(g, hidden, new(footer.Right - U(210), footer.Y, U(210), footer.Height), Quiet, small, true);
        base.OnPaint(e);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !stopped)
        {
            stopped = true;
            StopSampling();
            timer.Dispose();
            hint.Dispose();
            bands.Dispose();
            charts.Dispose();
            title?.Dispose();
            body?.Dispose();
            small?.Dispose();
            sample = null;
            rows.Clear();
            history.Clear();
        }
        base.Dispose(disposing);
    }
}
