using System.Drawing.Drawing2D;

namespace XiyuDesk;

// One animation clock per visible target. Use the caller's paint band and
// update only a small strip of water, never a desktop-sized backing image.
internal sealed class NativeBackdrop : IDisposable
{
    private readonly WindowSettings settings;
    private Control target;
    private string speed = "lean";
    private bool saver;
    private readonly System.Windows.Forms.Timer timer = new();
    private bool paused, disposed, loaded;
    private int epoch;
    private string? photoRevision;
    private static readonly SemaphoreSlim LoadGate = new(1, 1);
    private int[] look = NativeLook.Standard;
    private Bitmap? photo;
    private string mode = "still";
    private long animation;
    internal string? DisplayId { get; set; }
    internal Func<int>? ActiveScene { get; set; }

    internal NativeBackdrop(WindowSettings settings, Control target)
    {
        this.settings = settings;
        this.target = target;
        timer.Tick += Tick;
        target.VisibleChanged += Changed;
        target.HandleCreated += Changed;
        target.HandleDestroyed += Changed;
        target.Disposed += Shutdown;
        if (target.IsHandleCreated) target.BeginInvoke(() => { if (!loaded && !disposed) Reload(); });
    }
    internal void Attach(Control newTarget)
    {
        if (target == newTarget || disposed) return;
        target.VisibleChanged -= Changed;
        target.HandleCreated -= Changed;
        target.HandleDestroyed -= Changed;
        target.Disposed -= Shutdown;
        target = newTarget;
        target.VisibleChanged += Changed;
        target.HandleCreated += Changed;
        target.HandleDestroyed += Changed;
        target.Disposed += Shutdown;
        Reload();
    }
    internal void SetPerformance(string speed, bool saver)
    {
        if (this.speed == speed && this.saver == saver) return;
        this.speed = speed;
        this.saver = saver;
        Sync();
    }
    private void Shutdown(object? sender, EventArgs e) => Dispose();
    private bool Active => !disposed && !paused && target.IsHandleCreated && target.Visible &&
        !target.IsDisposed && !target.Disposing;
    private void Changed(object? sender, EventArgs e) => Sync();

    private void Sync()
    {
        if (disposed) return;
        if (!Active)
        {
            ++epoch;
            timer.Stop();
            photo?.Dispose();
            photo = null;
            photoRevision = null;
            loaded = false;
            return;
        }
        if (!loaded) { Reload(); return; }
        timer.Interval = mode == "eco" || saver || SystemInformation.PowerStatus.PowerLineStatus == PowerLineStatus.Offline ? 125 :
            speed switch { "studio" => 9, "smooth" => 12, "balanced" => 20, _ => 40 };
        timer.Enabled = mode != "still" && photo == null && !SystemInformation.HighContrast && SystemInformation.IsMenuAnimationEnabled;
    }

    internal void SetPaused(bool value)
    {
        paused = value;
        Sync();
    }

    internal async void Reload()
    {
        if (disposed) return;
        int generation = ++epoch;
        timer.Stop();
        loaded = false;
        if (!Active) { Sync(); return; }
        loaded = true;
        try
        {
            var source = NativeLook.Load(settings, DisplayId, ActiveScene);
            look = source.Values;
            mode = settings.LoadBackground() ?? "auto";
            var file = settings.Wallpaper(source.Slot, false);
            if (file.File == null || file.Revision != photoRevision)
            {
                photo?.Dispose();
                photo = null;
                photoRevision = null;
            }
            if (file.File != null && photo == null)
            {
                // A scene change may arrive before a previous decode finishes.
                // Serialize large reads across monitors, skipping stale jobs
                // BEFORE allocating the compressed image or its pixel buffer.
                await LoadGate.WaitAsync();
                try
                {
                    if (!Active || generation != epoch) return;
                    var decoded = await Task.Run(async () =>
                    {
                        var input = settings.Wallpaper(source.Slot);
                        if (input.Data == null || input.Revision != file.Revision) throw new IOException();
                        return await NativeWall.Decode(input.Data);
                    });
                    if (!Active || generation != epoch)
                    {
                        decoded.Dispose();
                        return;
                    }
                    photo = decoded;
                    photoRevision = file.Revision;
                }
                finally { LoadGate.Release(); }
            }
        }
        catch (Exception)
        {
            if (disposed || generation != epoch) return;
            mode = "still";
            photo?.Dispose();
            photo = null;
            photoRevision = null;
            look = NativeLook.Standard;
        }
        if (disposed || generation != epoch) return;
        target.Invalidate();
        Sync();
    }

    private void Tick(object? sender, EventArgs e)
    {
        if (!Active) { Sync(); return; }
        animation = Environment.TickCount64;
        var area = Waterline(target.ClientRectangle);
        if (area.Width > 0 && area.Height > 0) target.Invalidate(area);
    }
    private static Rectangle Waterline(Rectangle view)
    {
        int height = Math.Clamp(view.Height / 20, 14, 56);
        int width = Math.Min(960, view.Width);
        return new(view.X + (view.Width - width) / 2, view.Bottom - height, width, height);
    }
    internal void Draw(Graphics g, Rectangle view, Rectangle band)
    {
        if (!disposed) Paint(g, view, band, look, photo, animation);
    }

    internal static void Paint(Graphics g, Rectangle view, Rectangle band, int[] values, Bitmap? picture, long clock = 0)
    {
        if (view.Width <= 1 || view.Height <= 1 || band.IsEmpty) return;
        var clip = g.Save();
        try
        {
            g.SetClip(band, CombineMode.Intersect);
            var color = NativeLook.ColorAt(values[0]);
            var surface = Color.FromArgb(8, 19, 32);
            var ocean = Color.FromArgb(color.R / 7, color.G / 5, color.B / 4);
            using var sky = new LinearGradientBrush(view, values[1] == 3 ? Color.FromArgb(15, 22, 31) : ocean, surface, 62f);
            g.FillRectangle(sky, band);
            if (picture != null)
            {
                var r = Math.Min(picture.Width / (double)view.Width, picture.Height / (double)view.Height);
                float w = (float)(view.Width * r), h = (float)(view.Height * r);
                g.InterpolationMode = InterpolationMode.Bilinear;
                g.DrawImage(picture, view, new RectangleF((picture.Width - w) / 2, (picture.Height - h) / 2, w, h), GraphicsUnit.Pixel);
            }
            else
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                int width = view.Width, height = view.Height, l = view.Left, t = view.Top;
                int unit = Math.Min(width, height);
                if (values[1] == 0)
                {
                    int diameter = Math.Max(24, unit * 5 / 6);
                    var planet = new Rectangle(l + width * 3 / 4 - diameter / 2, t + height / 2 - diameter / 2, diameter, diameter);
                    if (Rectangle.Inflate(planet, unit * 3 / 19, unit * 3 / 19).IntersectsWith(band))
                    {
                        using var ring = new Pen(Color.FromArgb(58, color), 1.25f);
                        using var glow = new LinearGradientBrush(planet, Color.FromArgb(36, color), Color.FromArgb(90, surface), 61f);
                        g.FillEllipse(glow, planet);
                        g.DrawEllipse(ring, planet);
                        for (int i = 1; i <= 3; i++)
                        {
                            var outer = Rectangle.Inflate(planet, unit * i / 19, unit * i / 19);
                            using var rim = new Pen(Color.FromArgb(24 / i, color));
                            g.DrawArc(rim, outer, 164, 125);
                        }
                    }
                }
                else if (values[1] == 1)
                {
                    for (int i = 0; i < 6; i++)
                    {
                        using var ribbon = new Pen(Color.FromArgb(8 + 2 * i, i < 3 ? color : Color.CornflowerBlue), 1 + unit / 18f);
                        g.DrawBezier(ribbon, l - 20, t + height / 2 + i * unit / 24, l + width / 3, t - height / 3,
                            l + width / 2, t + height, view.Right + 40, t + height / 8 + i * unit / 14);
                    }
                }
                else if (values[1] == 2)
                {
                    using var pen = new Pen(Color.FromArgb(21, color));
                    int gap = Math.Clamp(unit / 18, 12, 72);
                    for (int x = l; x < view.Right; x += gap) g.DrawLine(pen, x, band.Top, x, band.Bottom);
                    for (int y = t; y < view.Bottom; y += gap) g.DrawLine(pen, band.Left, y, band.Right, y);
                }
                if (values[1] != 3)
                {
                    using var dust = new SolidBrush(Color.FromArgb(120, color));
                    for (int i = 0; i < 59; ++i)
                    {
                        int x = l + (i * 2773 % 997) * width / 997, y = t + (i * i * 131 % 1493) * height / 1493;
                        if (y >= band.Top - 2 && y < band.Bottom) g.FillEllipse(dust, x, y, 1.3f, 1.3f);
                    }
                }
                var line = Waterline(view);
                if (line.IntersectsWith(band))
                {
                    var marker = g.Save();
                    g.SetClip(line, CombineMode.Intersect);
                    for (int i = 0; i < 3; i++)
                    {
                        var sway = (float)Math.Sin(clock * .00078 + i * .65);
                        using var thread = new Pen(Color.FromArgb(116 - i * 29, color), 1.2f);
                        int top = line.Top + line.Height / 2, amp = line.Height / 2 - 1;
                        g.DrawBezier(thread, line.Left, top + amp, line.Left + line.Width / 3, top - sway * amp,
                            line.Left + line.Width * 2 / 3, top + sway * amp, line.Right, top + amp);
                    }
                    g.Restore(marker);
                }
            }
            if (picture != null || values[2] > 0)
            {
                using var veil = new SolidBrush(Color.FromArgb(Math.Min(238, (picture == null ? 0 : 54) + values[2] * 2), surface));
                g.FillRectangle(veil, band);
            }
        }
        finally { g.Restore(clip); }
    }

    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        ++epoch;
        target.VisibleChanged -= Changed;
        target.HandleCreated -= Changed;
        target.HandleDestroyed -= Changed;
        target.Disposed -= Shutdown;
        timer.Dispose();
        photo?.Dispose();
        photo = null;
    }
}
