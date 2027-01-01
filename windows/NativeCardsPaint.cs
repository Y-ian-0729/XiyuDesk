using System.Drawing.Drawing2D;

namespace XiyuDesk;

internal sealed partial class NativeCard
{
    private static readonly Color Base = Color.FromArgb(16, 20, 27), Panel = Color.FromArgb(26, 32, 42),
        Hover = Color.FromArgb(43, 55, 72), Ink = Color.FromArgb(236, 241, 249), Quiet = Color.FromArgb(165, 178, 199),
        Mint = Color.FromArgb(115, 228, 199), Blue = Color.FromArgb(132, 190, 255), Amber = Color.FromArgb(255, 199, 135),
        Lilac = Color.FromArgb(192, 165, 255);
    private const TextFormatFlags Align = TextFormatFlags.SingleLine | TextFormatFlags.VerticalCenter |
        TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding | TextFormatFlags.EndEllipsis;
    private Font body = null!, small = null!, strong = null!, figure = null!;
    private float scale;
    private int W, H;
    private int V(int logical) => (int)MathF.Round(scale * logical);
    private Rectangle Box(int x, int y, int w, int h) => new(V(x), V(y), V(Math.Max(1, w)), V(Math.Max(1, h)));

    private readonly record struct Hit(Rectangle Area, string Command, int Value);
    private readonly List<Hit> hits = new(8);
    private int hover = -1, position = -1;

    private void DisposeFonts()
    {
        body?.Dispose();
        strong?.Dispose();
        small?.Dispose();
        figure?.Dispose();
    }

    private void ResizeCard()
    {
        if (disposed) return;
        float fit = Math.Min(ClientSize.Width / 210f, ClientSize.Height / 100f);
        float scaleByArea = Math.Min(ClientSize.Width / 360f, ClientSize.Height / 240f);
        float next = Math.Clamp(MathF.Floor(Math.Min(fit, Math.Max(DeviceDpi / 96f, scaleByArea)) * 8) / 8, .75f, 4f);
        W = Math.Max(200, (int)(ClientSize.Width / next));
        H = Math.Max(95, (int)(ClientSize.Height / next));
        if (scale != next)
        {
            scale = next;
            DisposeFonts();
            body = new Font("Microsoft YaHei UI", 13f * scale, GraphicsUnit.Pixel);
            strong = new Font("Microsoft YaHei UI", 14f * scale, FontStyle.Bold, GraphicsUnit.Pixel);
            small = new Font("Microsoft YaHei UI", 12f * scale, GraphicsUnit.Pixel);
            figure = new Font("Segoe UI", 32f * scale, FontStyle.Bold, GraphicsUnit.Pixel);
        }
        PositionEditor();
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        DoubleBuffered = (long)Width * Height <= 900_000;
        ResizeCard();
    }
    protected override void OnDpiChangedAfterParent(EventArgs e) { base.OnDpiChangedAfterParent(e); ResizeCard(); }

    private void TextAt(Graphics g, string text, int x, int y, int w, int h, Color color, Font? font = null,
        TextFormatFlags align = TextFormatFlags.Left) =>
        TextRenderer.DrawText(g, text, font ?? body, Box(x, y, w, h), color, Align | align);

    private void Center(Graphics g, string text, int x, int y, int w, int h, Color color, Font? font = null) =>
        TextAt(g, text, x, y, w, h, color, font, TextFormatFlags.HorizontalCenter);

    private void Fill(Graphics g, int x, int y, int width, int height, Color color, int radius = 6)
    {
        if (width < 1 || height < 1) return;
        using var brush = new SolidBrush(color);
        int r = Math.Min(V(radius), V(Math.Min(width, height)) / 2);
        if (r < 2) g.FillRectangle(brush, Box(x, y, width, height));
        else g.FillRoundedRectangle(brush, Box(x, y, width, height), new Size(r, r));
    }

    private void Bar(Graphics g, int y, double fraction, Color accent)
    {
        Fill(g, 12, y, W - 24, 5, Hover);
        Fill(g, 12, y, (int)Math.Round((W - 24) * Math.Clamp(fraction, 0, 1)), 5, accent);
    }

    private bool Target(Graphics g, int x, int y, int w, int h, string action, int index = 0)
    {
        var area = Box(x, y, w, h);
        int i = hits.Count;
        hits.Add(new(area, action, index));
        if (i == position && Focused) ControlPaint.DrawFocusRectangle(g, area, Ink, Base);
        return i == hover || i == position && Focused;
    }

    private void Chip(Graphics g, string text, int x, int y, int w, string action,
        int index = 0, bool selected = false, int h = 24)
    {
        var active = Target(g, x, y, w, h, action, index);
        Fill(g, x + 1, y + 1, w - 2, h - 2, selected ? Mint : active ? Hover : Panel);
        Center(g, text, x + 2, y, w - 4, h, selected ? Base : Ink, small);
    }

    private void Message(Graphics g, string text, string caption, string action = "details")
    {
        Center(g, text, 8, H / 2 - 35, W - 16, 32, Quiet);
        Chip(g, caption, (W - 116) / 2, H / 2 + 6, 116, action, selected: true, h: 28);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        if (disposed || W < 1 || H < 1) return;
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        hits.Clear();
        if (unreadable) { Message(g, "本机数据不可用，原文件已保留", "重新读取", "reload"); return; }
        switch (id)
        {
            case "notes": DrawNotes(g); break;
            case "tasks": DrawTasks(g); break;
            case "calendar": DrawCalendar(g); break;
            case "countdown": DrawGoal(g); break;
            case "focus": DrawFocus(g); break;
            case "resources": DrawResources(g); break;
            case "weather": DrawWeather(g); break;
            case "clock":
                Center(g, DateTime.Now.ToString("HH:mm"), 0, H / 2 - 36, W, 44, Ink, figure);
                Center(g, DateTime.Now.ToString("M 月 d 日  dddd"), 0, H / 2 + 10, W, 24, Mint);
                break;
            case "moyi": case "moyiWrite": case "moyiMood": case "moyiReview":
            case "kmp": case "kmpCards": case "kmpReview": DrawPersonal(g); break;
            default: Message(g, "在完整工作台中使用", "打开组件"); break;
        }
    }

    private int HitAt(Point point)
    {
        for (int i = hits.Count - 1; i >= 0; --i)
            if (hits[i].Area.Contains(point)) return i;
        return -1;
    }

    private void HoverAt(int index)
    {
        if (hover == index) return;
        hover = index;
        Cursor = index < 0 ? Cursors.Default : Cursors.Hand;
        Invalidate();
    }

    protected override void OnMouseMove(MouseEventArgs e) { base.OnMouseMove(e); HoverAt(HitAt(e.Location)); }
    protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); HoverAt(-1); }
    protected override void OnMouseClick(MouseEventArgs e)
    {
        base.OnMouseClick(e);
        if (e.Button == MouseButtons.Left && HitAt(e.Location) is int i and >= 0)
        {
            position = -1;
            Command(hits[i].Command, hits[i].Value);
        }
    }

    protected override void OnMouseWheel(MouseEventArgs e)
    {
        base.OnMouseWheel(e);
        if (id == "tasks") Command("scroll", -Math.Sign(e.Delta));
        if (id == "calendar") Command("month", -Math.Sign(e.Delta));
    }

    protected override bool IsInputKey(Keys keyData) => keyData is Keys.Left or Keys.Up or Keys.Right or Keys.Down ||
        base.IsInputKey(keyData);

    protected override void OnKeyDown(KeyEventArgs e)
    {
        if (hits.Count > 0 && e.KeyCode is Keys.Left or Keys.Up or Keys.Right or Keys.Down)
        {
            int step = e.KeyCode is Keys.Left or Keys.Up ? -1 : 1;
            if (id == "calendar" && e.KeyCode is Keys.Up or Keys.Down) step *= 7;
            position = position < 0 ? 0 : (position + step + hits.Count) % hits.Count;
            e.Handled = true;
            Invalidate();
        }
        else if (position >= 0 && position < hits.Count && e.KeyCode is Keys.Enter or Keys.Space)
        {
            e.Handled = true;
            Command(hits[position].Command, hits[position].Value);
        }
        base.OnKeyDown(e);
    }
}
