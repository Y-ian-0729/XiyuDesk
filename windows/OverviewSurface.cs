using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Globalization;

namespace XiyuDesk;

// Rendering, keyboard targets and pointer hit-testing share logical coordinates.
// Graphics, pens, brushes and glyph paths never outlive an individual paint.
internal sealed partial class OverviewSurface : Control
{
    private OverviewModel model;
    internal NativeBackdrop? Backdrop;
    internal string? DisplayId => model.DisplayId;
    internal bool Detached => model.Detached;
    internal IReadOnlySet<string> Installed => model.Installed;
    internal void UpdateInstalled(IEnumerable<string> ids)
    {
        model.Installed.Clear();
        model.Installed.UnionWith(ids);
        targets.Clear();
        Invalidate();
    }
    internal void SetCovered(bool value)
    {
        Visible = !value;
        if (value) bands.Invalidate();
        SetPaused(value);
    }
    internal bool Monitoring => monitor != null;
    internal void SwitchScreen(OverviewModel value)
    {
        if (value.DisplayId != model.DisplayId || value.Compact != model.Compact) railOverride = null;
        model = value;
        targets.Clear();
        point = focus = hover = -1;
        error = null;
        ApplyColors();
        Invalidate();
    }

    private void ApplyColors()
    {
        (mint, blue) = model.Palette switch
        {
            "blue" => (Ink("7DCCFF"), Ink("AF9FFF")),
            "iris" => (Ink("C1A7FF"), Ink("79D6FF")),
            "rose" => (Ink("FFA7C6"), Ink("9DBAFF")),
            "gold" => (Ink("FFD08C"), Ink("7DCDF5")),
            "leaf" => (Ink("B1EE97"), Ink("75C3EC")),
            _ => (Ink("69EDD5"), Ink("91ADFF"))
        };
    }
    private readonly BufferedGraphicsContext bands = new() { MaximumBuffer = new(4097, 385) };
    private long releaseBandsAt;
    private readonly Action<string?> open;
    private readonly Dictionary<(int, bool, bool), Font> fonts = [];
    private readonly List<(RectangleF Box, string Command, string Name)> targets = [];
    private readonly int[] firstTarget = new int[6];
    private int nextTarget;
    private bool recordingTargets;
    private readonly System.Windows.Forms.Timer minute = new() { Interval = 1000 };
    private readonly StringFormat textStyle = new(StringFormat.GenericTypographic)
    {
        LineAlignment = StringAlignment.Center, Trimming = StringTrimming.EllipsisCharacter,
        FormatFlags = StringFormatFlags.NoWrap
    };
    private readonly Color white = Ink("F0F6FF"), muted = Ink("B1C3D3"), line = Ink("263845"), navy = Ink("0D1724");
    private Color mint, blue;
    private readonly Color[] status = [Ink("FFBD78"), Ink("92ADFF"), Ink("5EE4C4")];
    private readonly string[] labels = ["待处理", "执行中", "已完成"];
    private readonly Color[] hues;
    private Graphics g = null!;
    private int hover = -1, focus = -1, point = -1;
    private bool paused;
    private bool? railOverride;
    private bool Collapsed => railOverride ?? model.Compact;
    private int Reclaimed => Collapsed ? 208 : 0;
    private RectangleF ChartBounds => new(427 - Reclaimed,350,635 + Reclaimed,159);
    private RectangleF PlotArea => new(370 - Reclaimed,334,730 + Reclaimed,228);
    private DateTime tick = DateTime.Now;
    private string? error;
    private NativeMonitor? monitor;
    private static Color Ink(string value) => Color.FromArgb(unchecked((int)(0xff000000u | Convert.ToUInt32(value, 16))));
    private float Ratio => Math.Max(.05f, Math.Min(Width / 1600f, Height / 1000f));
    private float LeftGap => (Width - 1600 * Ratio) / 2;
    private float TopGap => (Height - 1000 * Ratio) / 2;
    internal OverviewSurface(OverviewModel model, Action<string?> open)
    {
        this.model = model;
        ApplyColors();
        this.open = open;
        hues = model.Projects.Select(p => Ink(p.Color[1..])).ToArray();
        Name = "OverviewSurface";
        AccessibleName = "汐屿 · 项目总览";
        AccessibleRole = AccessibleRole.Pane;
        Dock = DockStyle.Fill;
        TabStop = true;
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.Opaque |
                 ControlStyles.ResizeRedraw | ControlStyles.Selectable, true);
        minute.Tick += (_, _) =>
        {
            // Keep the buffer during resize and drag bursts. The idle clock and
            // animated waterline need only a small fraction of that surface.
            if (releaseBandsAt != 0 && Environment.TickCount64 >= releaseBandsAt)
            {
                releaseBandsAt = 0;
                bands.Invalidate();
            }
            var now = DateTime.Now;
            if (tick.Minute == now.Minute && tick.Hour == now.Hour && tick.Date == now.Date) return;
            bool midnight = tick.Date != now.Date;
            tick = now;
            if (midnight) Invalidate();
            else Redraw(new(976, 10, 246, 70));
        };
        minute.Start();
    }
    internal void SetPaused(bool value)
    {
        if (paused == value) return;
        paused = value;
        if (value) bands.Invalidate();
        minute.Enabled = !value && monitor == null;
        monitor?.SetPaused(value);
        if (!paused) { tick = DateTime.Now; Invalidate(); }
    }
    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            minute.Dispose();
            bands.Dispose();
            foreach (var f in fonts.Values) f.Dispose();
            fonts.Clear();
            textStyle.Dispose();
        }
        base.Dispose(disposing);
    }

    private void Redraw(RectangleF area)
    {
        var r = Ratio;
        Invalidate(Rectangle.Ceiling(new RectangleF(LeftGap + r * area.Left - 3,
            TopGap + r * area.Top - 3, area.Width * r + 6, area.Height * r + 6)));
    }
    private void RefreshItem(int index)
    {
        if (index >= 0 && index < targets.Count) Redraw(targets[index].Box);
    }
    private PointF Local(Point p) => new((p.X - LeftGap) / Ratio, (p.Y - TopGap) / Ratio);
    private int Hit(Point p)
    {
        var pt = Local(p);
        return targets.FindLastIndex(t => t.Box.Contains(pt));
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        var current = Hit(e.Location);
        if (hover != current)
        {
            RefreshItem(hover);
            hover = current;
            RefreshItem(hover);
            Cursor = hover >= 0 ? Cursors.Hand : Cursors.Default;
        }
        int next = current >= 0 && targets[current].Command == "plot"
            ? Math.Clamp((int)((Local(e.Location).X - ChartBounds.Left) * Count / ChartBounds.Width), 0, Count - 1) : -1;
        if (next != point) { point = next; Redraw(PlotArea); }
    }

    protected override void OnMouseLeave(EventArgs e)
    {
        base.OnMouseLeave(e);
        RefreshItem(hover);
        if (point >= 0) Redraw(PlotArea);
        point = hover = -1;
    }

    protected override void OnMouseClick(MouseEventArgs e)
    {
        base.OnMouseClick(e);
        if (e.Button != MouseButtons.Left) return;
        int i = Hit(e.Location);
        if (i < 0) return;
        Focus();
        RefreshItem(focus);
        focus = -1;
        InvokeCommand(targets[i].Command);
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
    {
        if (monitor != null) return base.ProcessCmdKey(ref msg, keyData);
        var action = keyData switch
        {
            Keys.Control | Keys.Alt | Keys.P => "packs",
            Keys.Control | Keys.Alt | Keys.M => "components",
            Keys.Control | Keys.Shift | Keys.L => "layout",
            Keys.Control | Keys.K => "search",
            Keys.Control | Keys.J => "commands",
            Keys.Control | Keys.Oemcomma => "settings",
            Keys.Alt | Keys.J => "studio",
            Keys.Alt | Keys.Q => "peek",
            Keys.Control | Keys.Alt | Keys.D1 => "slot0",
            Keys.Control | Keys.Alt | Keys.D2 => "slot1",
            Keys.Control | Keys.Alt | Keys.D3 => "slot2",
            Keys.Escape => "home",
            _ => null
        };
        if (action != null) { InvokeCommand(action); return true; }
        if (targets.Count > 0 && keyData is Keys.Tab or (Keys.Shift | Keys.Tab))
        {
            bool reverse = keyData.HasFlag(Keys.Shift);
            focus = (focus + (reverse ? focus < 0 ? 0 : -1 : 1) + targets.Count) % targets.Count;
            if (targets[focus].Command == "plot") point = Count - 1;
            else point = -1;
            AccessibleName = targets[focus].Name;
            AccessibilityNotifyClients(AccessibleEvents.NameChange, -1);
            Invalidate();
            return true;
        }
        if (focus >= 0 && focus < targets.Count)
        {
            if (keyData is Keys.Enter or Keys.Space) { InvokeCommand(targets[focus].Command); return true; }
            if (targets[focus].Command == "plot" && keyData is Keys.Left or Keys.Right or Keys.Up or Keys.Down or Keys.End or Keys.Home)
            {
                point = keyData switch
                {
                    Keys.Home => 0, Keys.End => Count - 1, Keys.Up or Keys.Right => Math.Min(Count - 1, point + 1),
                    _ => Math.Max(0, point - 1)
                };
                RefreshItem(focus);
                return true;
            }
        }
        return base.ProcessCmdKey(ref msg, keyData);
    }

    internal void InvokeCommand(string key)
    {
        if (IsDisposed) return;
        if (error != null) targets.Clear();
        error = null;
        switch (key)
        {
            case "rail":
                railOverride = !Collapsed;
                focus = -1;
                AccessibleName = Collapsed ? "项目栏已收起" : "项目栏已展开";
                AccessibilityNotifyClients(AccessibleEvents.NameChange, -1);
                break;
            case "home": model.Filter = -1; model.StarsOnly = false; break;
            case "starFilter": model.StarsOnly = !model.StarsOnly; break;
            case "plot": return;
            case "filter0": case "filter1": case "filter2": case "all":
                var index = key == "all" ? -1 : key[^1] - '0';
                model.Filter = model.Filter == index ? -1 : index;
                break;
            case "day": case "week": case "bars": case "line": case "order":
            case "star0": case "star1": case "star2": case "star3":
                if (!model.Edit(key)) error = "保存失败。请重新打开总览，检查最新设置或存储空间。";
                else if (model.Detached) error = "原设置暂不可读，此次修改仅在当前页面生效。";
                break;
            case "monitor" when model.Installed.Contains("resources"):
                if (monitor != null) return;
                monitor = new NativeMonitor(() => {
                    var old = monitor;
                    monitor = null;
                    old?.Dispose();
                    minute.Enabled = !paused;
                    tick = DateTime.Now;
                    if (FindForm()?.ContainsFocus == true) Focus();
                    Invalidate();
                }, () => open("resources")) { Dock = DockStyle.Fill };
                bands.Invalidate();
                minute.Stop();
                Controls.Add(monitor);
                monitor.BringToFront();
                monitor.SetPaused(paused);
                if (FindForm()?.ContainsFocus == true) monitor.Focus();
                break;
            default: open(key); return;
        }
        point = hover = -1;
        targets.Clear();
        Invalidate();
    }

    private void TextAt(string value, float x, float y, float w, float h, int pixels, Color color,
        bool bold = false, bool center = false, bool numeric = false)
    {
        if (!g.IsVisible(x, y, w, h)) return;
        var key = (pixels, bold, numeric);
        if (!fonts.TryGetValue(key, out var font))
            fonts.Add(key, font = new Font(numeric ? "Segoe UI" : "Microsoft YaHei UI",
                pixels, bold ? FontStyle.Bold : FontStyle.Regular, GraphicsUnit.Pixel));
        textStyle.Alignment = center ? StringAlignment.Center : StringAlignment.Near;
        using var b = new SolidBrush(color);
        g.DrawString(value, font, b, new RectangleF(x, y, w, h), textStyle);
    }

    private void Stroke(Color c, float width, float x1, float y1, float x2, float y2)
    {
        using var pen = new Pen(c, width) { StartCap = LineCap.Round, EndCap = LineCap.Round };
        g.DrawLine(pen, x1, y1, x2, y2);
    }

    private void Circle(Color c, float x, float y, float radius)
    {
        using var b = new SolidBrush(c);
        g.FillEllipse(b, x - radius, y - radius, 2 * radius, 2 * radius);
    }

    private void Arc(Color c, float width, float x, float y, float radius, float angle, float sweep)
    {
        using var pen = new Pen(c, width) { StartCap = LineCap.Round, EndCap = LineCap.Round };
        g.DrawArc(pen, x - radius, y - radius, radius * 2, radius * 2, angle, sweep);
    }

    private void PanelAt(RectangleF box, float r, Color a, Color b, Color edge)
    {
        if (!g.IsVisible(box)) return;
        using var path = new GraphicsPath();
        var d = r * 2;
        path.AddArc(box.X, box.Y, d, d, 180, 90);
        path.AddArc(box.Right - d, box.Y, d, d, 270, 90);
        path.AddArc(box.Right - d, box.Bottom - d, d, d, 0, 90);
        path.AddArc(box.X, box.Bottom - d, d, d, 90, 90);
        path.CloseFigure();
        using var brush = new LinearGradientBrush(box, a, b, 42);
        g.FillPath(brush, path);
        using var pen = new Pen(edge, 1.2f);
        g.DrawPath(pen, path);
    }

    private bool Target(RectangleF box, string action, string name)
    {
        int i = nextTarget++;
        if (recordingTargets) targets.Add((box, action, name));
        return hover == i || focus == i;
    }

    // Targets use logical coordinates, independent of physical size. Rebuild
    // once when commands or layout change. A clipped band can then skip whole
    // sections without changing the tab order or the hit map.
    private bool Section(int index, RectangleF bounds)
    {
        if (recordingTargets)
        {
            firstTarget[index] = nextTarget;
            return true;
        }
        nextTarget = firstTarget[index];
        return g.IsVisible(bounds);
    }

    private void Chip(string label, string key, float x, float y, float w, bool active = false, int size = 16)
    {
        RectangleF rect = new(x, y, w, 40);
        bool hot = Target(rect, key, label);
        var fill = active || hot ? Ink("14353B") : navy;
        PanelAt(rect, 20, fill, active || hot ? Ink("102830") : navy, hot ? mint : active ? Ink("286366") : line);
        TextAt(label, x, y - 1, w, 40, size, active || hot ? mint : white, false, true);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        if (ClientSize.Width <= 1 || ClientSize.Height <= 1 || monitor is { Visible: true }) return;
        // The shared WinForms double buffer can keep a full 4K bitmap alive
        // even after the overview is closed. Bound the reusable drawing area
        // and redraw only the dirty rectangle. No screen-sized cached image.
        var clip = Rectangle.Intersect(e.ClipRectangle, ClientRectangle);
        if (clip.IsEmpty || clip.Width <= 0 || clip.Height <= 0) return;
        var bandHeight = Math.Min(384, Math.Max(1, (512 * 1024) / clip.Width));
        if ((long)clip.Width * Math.Min(bandHeight, clip.Height) > 64 * 1024)
            releaseBandsAt = Environment.TickCount64 + 350;
        for (var y = clip.Top; y < clip.Bottom; y += bandHeight)
        {
            var band = new Rectangle(clip.Left, y, clip.Width, Math.Min(bandHeight, clip.Bottom - y));
            using var buffer = bands.Allocate(e.Graphics, band);
            PaintArea(buffer.Graphics, band);
            buffer.Render(e.Graphics);
        }
        base.OnPaint(e);
    }

    private void PaintArea(Graphics graphics, Rectangle area)
    {
        g = graphics;
        var old = g.Save();
        try
        {
            g.SetClip(area);
            // NativeBackdrop paints an opaque sky over the whole band.
            if (Backdrop != null) Backdrop.Draw(g, ClientRectangle, area);
            else
            {
                using var background = new LinearGradientBrush(ClientRectangle, Ink("0F242E"), Ink("101B2D"), 47);
                background.InterpolationColors = new ColorBlend
                {
                    Colors = [Ink("0F242E"), Ink("0A1420"), Ink("0B1522"), Ink("121F34")],
                    Positions = [0, .42f, .64f, 1]
                };
                g.FillRectangle(background, area);
            }
            g.TranslateTransform(LeftGap, TopGap);
            g.ScaleTransform(Ratio, Ratio);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
            nextTarget = 0;
            recordingTargets = targets.Count == 0;
            if (Section(0, new(38, 0, 1524, 96))) Header();
            if (Section(1, new(36, 96, 308, 794))) Side();
            if (Section(2, new(150, 110, 958, 456))) Plot();
            if (Section(3, new(1100, 88, 472, 470))) Dial();
            if (Section(4, new(152, 568, 1416, 330))) Cards();
            if (Section(5, new(38, 902, 1526, 92))) Footer();
            if (focus >= targets.Count) focus = -1;
            if (focus >= 0)
            {
                using var ring = new Pen(blue, 2f);
                g.DrawRectangle(ring, targets[focus].Box);
            }
        }
        finally { g.Restore(old); g = null!; }
    }


    private int Count => model.Week ? 7 : 18;
    private int Usage(int i) => model.Week ? model.Projects[i].Days : model.Projects[i].Day;
    private int Total => model.Projects.Sum(p => model.Week ? p.Days : p.Day);
    private string Number(int n) => n.ToString("N0", CultureInfo.InvariantCulture);
    private bool Matches(int i) => (model.Filter < 0 || model.Filter == model.Projects[i].State) &&
        (!model.StarsOnly || model.IsStar(i));

    private void Header()
    {
        Stroke(line, 1, 46, 86, 1554, 86);
        Circle(blue, 67, 44, 16);
        Circle(mint, 66, 41, 15);
        using (var pen = new Pen(navy, 4))
            g.DrawBezier(pen, 48, 49, 67, 56, 69, 31, 86, 39);
        TextAt("汐屿", 94, 16, 64, 54, 27, white, true);
        Chip("◫  组件市场", "packs", 161, 23, 108, true);
        TextAt(Collapsed ? "▷" : "◁", 284, 23, 58, 40, 21,
            Target(new(284, 23, 58, 40), "rail", Collapsed ? "展开项目栏" : "收起项目栏") ? mint : muted, false, true);
        Chip("ϟ  快捷", "commands", 350, 23, 75);
        if (model.Installed.Contains("market")) Chip("主题市场", "market", 440, 23, 98);
        var search = new RectangleF(600, 22, 246, 42);
        bool hot = Target(search, "search", "搜索项目");
        PanelAt(search, 21, Ink("13222D"), Ink("10202D"), hot ? mint : line);
        Arc(muted, 1.5f, 625, 42, 6, 0, 360);
        Stroke(muted, 1.5f, 629, 46, 634, 51);
        TextAt("搜索项目", 646, 22, 121, 42, 16, muted);
        PanelAt(new(781, 31, 52, 24), 6, navy, navy, line);
        TextAt("Ctrl K", 781, 30, 52, 24, 14, muted, false, true, true);
        TextAt(tick.ToString("M月d日   ddd", CultureInfo.GetCultureInfo("zh-CN")), 992, 19, 165, 48, 16, muted, false, true);
        TextAt(tick.ToString("HH:mm", CultureInfo.InvariantCulture), 1157, 19, 70, 48, 24, white, true, false, true);
        Chip("＋ 组件库", "widgets", 1228, 23, 95, true);
        Chip("速览", "peek", 1327, 23, 47);
        Chip("◫  布局", "layout", 1379, 23, 72);
        Chip("☷  个性化", "settings", 1457, 23, 97);
    }

    private void Glyph(int i, float x, float y)
    {
        var c = hues[i];
        void Lines(params PointF[] path) { using var p = new Pen(c, 1.5f); g.DrawLines(p, path); }
        var state = g.Save();
        g.TranslateTransform(x, y);
        switch (i)
        {
            case 0: case 2:
                PanelAt(new(-9, -7, 18, 14), 3, Color.Transparent, Color.Transparent, c);
                if (i == 0) Lines(new(-2,-3), new(3,0), new(-2,3), new(-2,-3));
                else { Lines(new(-6,-3), new(-3,0), new(-6,3)); Stroke(c, 1.4f, -1, 3, 4, 3); }
                break;
            case 1: Lines(new(-9,-7), new(-3,-7), new(0,-4), new(9,-4), new(9,7), new(-9,7), new(-9,-7)); break;
            case 3:
                Lines(new(-7,-9), new(1,-9), new(7,-3), new(7,9), new(-7,9), new(-7,-9));
                Lines(new(1,-9), new(1,-3), new(7,-3));
                Stroke(c, 1.3f, -3, 1, 3, 1);
                Stroke(c, 1.3f, -3, 5, 1, 5);
                break;
        }
        g.Restore(state);
    }

    private void CompactRail()
    {
        Stroke(line,1,125,106,125,873);
        Chip("⌂","home",46,121,64,true,21);
        Chip(model.StarsOnly ? "★" : "☆","starFilter",46,193,64,model.StarsOnly,21);
        float y = 291;
        for (var i = 0; i < model.Projects.Length; i++)
        {
            if (!Matches(i)) continue;
            var p = model.Projects[i];
            var box = new RectangleF(46, y - 38, 64, 76);
            if (Target(box,"project" + i,p.Name)) PanelAt(box, 14, Ink("1C3341"), navy, line);
            Circle(Color.FromArgb(18,hues[i]),78,y,22);
            Arc(line,3,78,y,22,0,360);
            Arc(hues[i],2.2f,78,y,22,-90,360f * p.Done / p.Max);
            Glyph(i,78,y);
            Circle(status[p.State],99,y+20,4);
            y += 96;
        }
        if (model.Installed.Contains("sessions")) Chip("同步","goSync",46,690,64);
        if (model.Installed.Contains("archive")) Chip("导入","import",46,746,64);
        Chip("待办","filter0",46,826,64,model.Filter == 0);
    }

    private void Side()
    {
        if (Collapsed) { CompactRail(); return; }
        Stroke(line, 1, 333, 106, 333, 873);
        var box = new RectangleF(47, 115, 260, 55);
        bool hot = Target(box, "home", "项目总览");
        PanelAt(box, 11, Ink("18393F"), Ink("10212C"), hot ? mint : Ink("24505A"));
        Stroke(mint, 3, 48, 125, 48, 160);
        for (int i = 0; i < 4; i++)
        {
            using var p = new Pen(mint, 1.5f);
            g.DrawRectangle(p, 68 + (i%2)*10, 134 + (i/2)*10, 6, 6);
        }
        TextAt("项目总览", 102, 115, 190, 55, 20, Ink("9CF4E5"), true);
        int count = Enumerable.Range(0,4).Count(Matches);
        TextAt($"我的项目   {count}", 57, 194, 188, 38, 16, muted);
        bool stars = Target(new(266, 193, 42, 40), "starFilter", "只看收藏");
        TextAt(model.StarsOnly ? "★" : "☆", 266, 193, 42, 40, 19, stars || model.StarsOnly ? status[0] : muted, false, true);
        float y = 291;
        for (int i = 0; i < 4; i++)
        {
            if (!Matches(i)) continue;
            var p = model.Projects[i];
            var rect = new RectangleF(46, y - 43, 262, 86);
            if (Target(rect, "project" + i, p.Name)) PanelAt(rect, 14, Ink("1C3341"), navy, line);
            Circle(Color.FromArgb(18, hues[i]), 80, y, 22);
            Arc(line, 3, 80, y, 22, 0, 360);
            Arc(hues[i], 2.2f, 80, y, 22, -90, 360f * p.Done / p.Max);
            Glyph(i, 80, y);
            TextAt(p.Name, 119, y-30, 149, 32, 19, white, true);
            Circle(status[p.State], 122, y+15, 3);
            TextAt(labels[p.State], 131, y, 91, 31, 15, status[p.State]);
            TextAt($"{p.Done} / {p.Max}", 264, y, 57, 31, 16, muted, false, false, true);
            var star = Target(new(267, y-39, 40, 41), "star" + i, "收藏 " + p.Name);
            TextAt(model.IsStar(i) ? "★" : "☆", 267, y-36, 40, 40, 18, star || model.IsStar(i) ? status[0] : Ink("698294"), false, true);
            y += 96;
        }
        if (count == 0) Chip("清除筛选", "home", 78, 285, 182);
        if (model.Installed.Contains("sessions")) Chip("同步 DSH", "goSync", 54, 739, 120);
        if (model.Installed.Contains("archive")) Chip("导入记录", "import", 182, 739, 119);
        Stroke(line, 1, 57, 815, 297, 815);
        bool on = model.Filter == 0;
        var toggle = Target(new(56,822,242,53), "filter0", "只看待处理");
        Arc(muted, 1.4f, 69, 848, 7, 0, 360);
        Stroke(muted, 1.3f, 69, 844, 69, 848);
        Stroke(muted, 1.3f, 69, 848, 72, 850);
        TextAt("仅看待处理", 88, 828, 160, 40, 16, toggle ? mint : muted);
        var fill = on ? mint : Ink("364459");
        PanelAt(new(258, 838, 36, 20), 10, fill, fill, fill);
        Circle(on ? navy : white, on ? 284 : 268, 848, 7);
    }

    private void Footer()
    {
        TextAt("示例项目", 46, 911, 175, 36, 18, white, true);
        Circle(status[0], 50, 957, 3);
        TextAt("模拟交互", 61, 940, 190, 35, 15, muted);
        Chip("系统桌面", "islands", 225, 919, 130, true);
        if (error == null)
        {
            int offset = 389;
            foreach (var id in new[] { "dock", "apps", "organizer", "music", "focus", "tasks", "notes", "calendar" })
                if (model.Installed.Contains(id))
                {
                    Chip(NativeCatalog.Titles[id], id, offset, 919, 114);
                    offset += 126;
                }
        }
        if (model.Installed.Contains("resources")) Chip("资源监控", "monitor", 1434, 919, 120);
        if (error != null) TextAt(error, 398, 919, 803, 42, 16, status[0], false, true);
    }

    private static int[] Split(double[] weights, int total)
    {
        var sum = weights.Sum();
        var values = weights.Select(x => (int)Math.Floor(.5 + x * total / sum)).ToArray();
        values[^1] += total - values.Sum();
        return values;
    }

    private void Plot()
    {
        var week = model.Week;
        var total = Total;
        int input = total * 3 / 4, output = total - input;
        var offset = Reclaimed;
        using (var pulse = new Pen(mint, 1.8f))
            g.DrawLines(pulse, new Point[] { new(376-offset,148),new(383-offset,148),new(386-offset,139),new(391-offset,157),new(394-offset,148),new(399-offset,148) });
        TextAt("Token 消耗", 411-offset, 124, 220, 47, 22, white, true);
        Chip("今日", "day", 810, 128, 73, !week);
        Chip("近 7 天", "week", 888, 128, 89, week);
        Chip("⌁", "line", 989, 128, 46, !model.Bars, 23);
        Chip("▥", "bars", 1040, 128, 46, model.Bars, 18);
        TextAt(Number(total), 375-offset, 169, 304+offset, 108, 77, Ink("F0FDFF"), false, false, true);
        if (model.ShowCost)
        {
            Stroke(line, 1, 668, 203, 668, 256);
            TextAt("预估费用", 701, 198, 79, 38, 16, muted);
            TextAt(week ? "¥ 14.76" : "¥ 2.36", 780, 198, 116, 38, 21, white, true, false, true);
            for (int i=0;i<12;i++) Stroke(i < (week ? 5 : 6) ? mint : line, 3, 702 + 6*i, 245,702 + 6*i,251);
            TextAt(week ? "预算 42%" : "预算 47%", 782, 232, 142, 31, 15, muted);
        }
        for (int i = 0; i < 2; i++)
        {
            int x = 377-offset + (164+offset/4)*i;
            Stroke(i == 0 ? mint : blue, 4, x, 298, x+14, 298);
            TextAt(i == 0 ? "输入" : "输出", x+25, 279, 41, 37, 16, muted);
            TextAt(Number(i == 0 ? input : output), x+70, 279, 97, 37, 19, white, true, false, true);
        }

        var plot = ChartBounds;
        Target(plot, "plot", "分时 Token 消耗");
        if (!g.IsVisible(PlotArea)) return;
        int n = Count, max = week ? 150000 : 15000;
        var a = Split(week ? [51,76,60,114,72,98,96] : [1.5,.9,.8,1.1,1,1.3,3,6,11,8,6,10,7,14,9,6,11,8], input);
        var b = Split(week ? [14,22,17,34,27,43,32] : [.5,.6,.1,.4,.4,.5,1,2,3,2,3.8,2,3.5,4.7,2.3,2.1,3.8,2.4], output);
        float step = plot.Width / n;
        float X(float i) => plot.X + (i+.5f)*step;
        float Y(float v) => plot.Bottom - v / max * plot.Height;
        string DateLabel(int k) => week ? tick.AddDays(k-6).ToString("M/d", CultureInfo.InvariantCulture) : $"{k:00}:00";
        using var grid = new Pen(line,1) { DashPattern = [3,5] };
        for (int i = 0; i <= 3; i++)
        {
            float y = plot.Bottom - i * 53;
            g.DrawLine(grid, plot.Left, y, plot.Right, y);
            TextAt(i == 0 ? "0" : (max/3000*i) + "k", 379-offset, y-15, 46, 30, 15, muted, false, true, true);
        }
        for (int i = 0; i <= (week ? n-1 : n); i += week ? 1 : 3)
            TextAt(DateLabel(i), X(week ? i : i-.5f)-36, 516, 72, 32, 15, muted, false, true, true);
        void Series(int[] data, Color color, int sign)
        {
            if (model.Bars)
            {
                var width = Math.Min(23f, step * .3f);
                for (int i=0; i<n; i++)
                {
                    float x = X(i) + sign*(width/2+1.7f);
                    float y = Y(data[i]);
                    using var bar = new SolidBrush(color);
                    g.FillRectangle(bar, x-width/2, y, width, plot.Bottom-y);
                }
                return;
            }
            using var linePath = new GraphicsPath();
            for (int i = 1; i<n; i++)
            {
                var mid = X(i-.5f);
                linePath.AddBezier(X(i-1), Y(data[i-1]), mid, Y(data[i-1]), mid,Y(data[i]),X(i),Y(data[i]));
            }
            using var fill = (GraphicsPath)linePath.Clone();
            fill.AddLine(X(n-1),Y(data[^1]),X(n-1),plot.Bottom);
            fill.AddLine(X(n-1),plot.Bottom,X(0),plot.Bottom);
            fill.CloseFigure();
            using var tint = new LinearGradientBrush(plot,Color.FromArgb(91,color),Color.FromArgb(8,color),90);
            g.FillPath(tint,fill);
            using var pen = new Pen(color,3) { LineJoin = LineJoin.Round };
            g.DrawPath(pen,linePath);
            int end = point >= 0 && point < n ? point : n-1;
            Circle(Color.FromArgb(45,color),X(end),Y(data[end]),10);
            Circle(color,X(end),Y(data[end]),4);
        }
        Series(a,mint,-1);
        Series(b,blue,1);
        if (point < 0 || point >= n) return;
        Stroke(muted,1,X(point),350,X(point),509);
        float tx = X(point) + (point < n/2 ? 15 : -196);
        PanelAt(new(tx,354,181,114),12,Ink("172936"),navy,line);
        TextAt(DateLabel(point),tx+16,361,151,28,16,white,true);
        TextAt("输入    "+Number(a[point]),tx+16,392,151,28,16,mint);
        TextAt("输出    "+Number(b[point]),tx+16,424,151,28,16,blue);
    }

    private void Dial()
    {
        const int x = 1335, y = 322;
        var rect = new RectangleF(1110,98,445,444);
        bool art = Target(new(x - 119, y - 119, 238, 238), "backdrop", "查看壁纸");
        if (!g.IsVisible(rect)) return;
        int done = model.Projects.Sum(p => p.Done), max = model.Projects.Sum(p => p.Max);
        float fraction = (float)done / max;
        float angle = 138+264*fraction;
        var dim = Ink("314753");
        using var path = new GraphicsPath();
        path.AddEllipse(x-218,y-218,436,436);
        using var field = new PathGradientBrush(path) {
            CenterColor = Ink("369A9D"), SurroundColors = [Color.Transparent], CenterPoint = new(x-26,y-37)
        };
        g.FillPath(field,path);
        Arc(Ink("47606D"),1,x,y,142,0,360);
        Arc(dim,1,x,y,193,138,264);
        Arc(dim,7,x,y,157,138,264);
        Arc(mint,7,x,y,157,138,264*fraction);
        PointF At(float degree, float radius) => new(x+MathF.Cos(degree*MathF.PI/180)*radius,y+MathF.Sin(degree*MathF.PI/180)*radius);
        using var lines = new Pen(mint,1);
        for (int i=0; i<=120; i++)
        {
            float a = 138+i*2.2f;
            lines.Color = a < angle ? mint : Ink("7B9FAA");
            lines.Width = i%10 == 0 ? 2 : .8f;
            g.DrawLine(lines,At(a,181),At(a,i%10 == 0 ? 169 : 175));
        }
        using var dotted = new Pen(Ink("37606F"),.8f) { DashPattern = [2,9] };
        g.DrawEllipse(dotted,x-202,y-202,404,404);
        var end = At(angle,157);
        Circle(Color.FromArgb(97,mint),end.X,end.Y,14);
        Circle(white,end.X,end.Y,5);
        for(int i=0; i<3; i++)
        {
            var p = At(i*90+180,208);
            Stroke(muted,1.5f,p.X,p.Y-7,p.X,p.Y+7);
            if (i != 1) Stroke(muted,1.5f,p.X-6,p.Y,p.X+6,p.Y);
        }
        using var orbit = new Pen(mint,1.2f);
        var state = g.Save();
        g.TranslateTransform(x,y);
        g.RotateTransform(38);
        for (int i=0; i<72; i++)
        {
            float t = i*MathF.PI/36;
            float rx=83+26*MathF.Cos(t), ry=57+28*MathF.Sin(t);
            float k=(1+MathF.Cos(t-.4f))/2;
            orbit.Color=Color.FromArgb(211,139-(int)(53*k),172+(int)(77*k),255-(int)(31*k));
            g.DrawEllipse(orbit,-rx,-ry,2*rx,2*ry);
            g.RotateTransform(2.5f);
        }
        g.Restore(state);
        using var glow = new GraphicsPath();
        glow.AddEllipse(x-55,y-55,110,110);
        using var light = new PathGradientBrush(glow) { CenterColor = Ink("99FFFF"), SurroundColors = [Color.Transparent] };
        g.FillPath(light,glow);
        using var star = new GraphicsPath();
        star.AddBezier(x-37,y,x-11,y-2,x-4,y-9,x,y-30);
        star.AddBezier(x,y-30,x+4,y-9,x+11,y-2,x+37,y);
        star.AddBezier(x+37,y,x+11,y+2,x+4,y+9,x,y+30);
        star.AddBezier(x,y+30,x-4,y+9,x-11,y+2,x-37,y);
        g.FillPath(Brushes.White,star);
        if (art)
        {
            PanelAt(new(x-52,y+55,104,36),18,navy,navy,blue);
            TextAt("查看壁纸",x-52,y+55,104,36,15,white,false,true);
        }
        TextAt($"{Math.Round(100*fraction)}%",x-96,451,192,55,41,white,true,true,true);
        TextAt($"已完成 {done} / {max} 步",x-135,500,270,31,16,white,false,true);
    }

    private void Cards()
    {
        int offset = Reclaimed;
        TextAt("项目动态",375-offset,582,123,42,24,white,true);
        Chip("全部  4","all",503-offset,583,81,model.Filter == -1);
        for (int i=0; i<3; i++)
        {
            float x0=590-offset+119*i;
            var rect=new RectangleF(x0,583,114,40);
            var hot = Target(rect,"filter"+i,labels[i]);
            bool active=model.Filter == i;
            PanelAt(rect,20,navy,navy,hot || active ? status[i] : navy);
            Circle(status[i],x0+17,603,3);
            TextAt(labels[i]+"  "+model.Projects.Count(p=>p.State==i),x0+29,583,84,39,16,active ? status[i] : muted);
        }
        Chip(model.ByUsage ? "≡  按用量排序" : "≡  按状态排序","order",1414,583,140);
        int n = 0;
        var items = Enumerable.Range(0,4).Where(Matches);
        if (model.ByUsage) items = items.OrderByDescending(Usage);
        foreach (int i in items)
        {
            float extra = offset / 4f;
            float x=375-offset+(299+extra)*n++;
            var p=model.Projects[i];
            float ratio = (float)Usage(i) / Total;
            RectangleF box=new(x,644,280+extra,236);
            var hot=Target(box,"project"+i,p.Name);
            bool star = Collapsed && Target(new RectangleF(box.Right-50,665,45,44),"star"+i,"收藏 " + p.Name);
            if (!g.IsVisible(box)) continue;
            var hue=hues[i];
            var tint=Color.FromArgb(hot ? 62 : 32,hue);
            PanelAt(box,20,navy,Ink("0B1621"),hot ? hue : line);
            PanelAt(box,20,tint,Color.Transparent,hot ? hue : line);
            PanelAt(new(x+23,668,40,40),13,Color.FromArgb(23,hue),Color.FromArgb(20,hue),Color.Transparent);
            Glyph(i,x+43,688);
            TextAt(p.Name,x+77,665,160+extra,46,20,white,true);
            if (Collapsed) TextAt(model.IsStar(i) ? "★" : "☆",box.Right-50,665,45,44,20,
                star || model.IsStar(i) ? status[0] : muted,false,true);
            else TextAt("↗",x+237,667,36,41,20,hot ? mint : muted);
            TextAt(p.Task,x+23,718,238+extra,40,17,white);
            Circle(status[p.State],x+27,770,3.5f);
            TextAt(labels[p.State],x+38,755,199,30,15,status[p.State]);
            string value=Number(Usage(i));
            TextAt(value,x+23,806,100,40,20,white,true,false,true);
            TextAt("Token",x+(value.Length>6 ? 110 : 90),808,90,40,15,muted,false,false,true);
            TextAt($"{ratio*100:0.#}%",x+220+extra,806,59,40,16,muted,false,true,true);
            Stroke(line,4,x+25,854,x+255+extra,854);
            Stroke(hue,4,x+25,854,x+25+(230+extra)*ratio,854);
        }
        if (n == 0) Chip("清除筛选","home",825-offset/2,735,180);
    }
}
