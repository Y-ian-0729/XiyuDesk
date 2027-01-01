using System.Drawing.Drawing2D;
using System.Globalization;

namespace XiyuDesk;

internal sealed partial class NativeApps
{
    // With shell icons at 64×64, keep at most 896 KiB of uncompressed pixels.
    // Only visible apps are requested, one at a time. Never prefetch the catalog.
    private const int MaxIcons = 56;
    private readonly Dictionary<string, Bitmap?> icons = [];
    private string[] wanted = [];
    private bool pumping;
    private int generation;

    private void ClearIcons()
    {
        ++generation;
        foreach (var bitmap in icons.Values) bitmap?.Dispose();
        icons.Clear();
        wanted = [];
    }

    private void VisibleIcons()
    {
        if (!Active || Organizer) return;
        IEnumerable<string> ids = WithDock ? pins : [];
        if (list != null) ids = ids.Concat(list.VisibleApps());
        wanted = ids.Where(catalog.ContainsKey).Distinct().Take(MaxIcons).ToArray();
        if (!pumping && wanted.Any(id => !icons.ContainsKey(id)))
        {
            pumping = true;
            BeginInvoke(FetchIcons);
        }
    }

    private async void FetchIcons()
    {
        try
        {
            while (Active && wanted.FirstOrDefault(id => !icons.ContainsKey(id)) is { } key)
            {
                int stamp = generation;
                Bitmap? bitmap = null;
                try
                {
                    var value = await request("apps.icon", new { id = key });
                    if (!Active || stamp != generation || !wanted.Contains(key)) continue;
                    const string png = "data:image/png;base64,";
                    if (value.GetString() is { Length: <= 131072 } text && text.StartsWith(png, StringComparison.Ordinal))
                    {
                        using var stream = new MemoryStream(Convert.FromBase64String(text[png.Length..]));
                        using var source = Image.FromStream(stream);
                        if (source.Width <= 64 && source.Height <= 64) bitmap = new Bitmap(source);
                    }
                }
                catch (Exception) { /* Retain a negative lookup, fall back to the monogram. */ }
                if (!Active || stamp != generation || !wanted.Contains(key)) { bitmap?.Dispose(); continue; }
                if (icons.Count == MaxIcons)
                {
                    string old = icons.Keys.First(id => !wanted.Contains(id));
                    icons.Remove(old, out var dead);
                    dead?.Dispose();
                }
                icons[key] = bitmap;
                if (bitmap == null) continue;
                if (pins.Contains(key)) tray?.Invalidate();
                list?.RefreshIcon(key);
            }
        }
        finally { pumping = false; }
    }

    private void DrawIcon(Graphics g, string id, Rectangle box)
    {
        if (box.Width < 3) return;
        if (icons.TryGetValue(id, out var image) && image != null)
        {
            g.DrawImage(image, box);
            return;
        }
        int argb = id switch
        {
            "0" => 0x54769c, "1" => 0x547ee0, "2" => 0xea9b34, "3" => 0x23b48a,
            "7" => 0x2686ca, "8" => 0xe95083, _ => 0x3b5972
        };
        Color color = Color.FromArgb(argb | unchecked((int)0xff000000));
        if (id.Length > 1)
        {
            Rect(g, color, box, box.Width / 4);
            LabelText(g, StringInfo.GetNextTextElement(AppName(id)), box, Ink, title, TextFormatFlags.HorizontalCenter);
            return;
        }

        var state = g.Save();
        g.TranslateTransform(box.X, box.Y);
        g.ScaleTransform(box.Width / 48f, box.Height / 48f);
        using var background = new LinearGradientBrush(new Rectangle(0, 0, 48, 48),
            ControlPaint.Light(color, .32f), ControlPaint.Dark(color, .08f), 70f);
        g.FillRoundedRectangle(background, new Rectangle(0, 0, 48, 48), new Size(12, 12));
        using var pen = new Pen(Color.White, 2.5f)
            { LineJoin = LineJoin.Round, StartCap = LineCap.Round, EndCap = LineCap.Round };
        switch (id)
        {
            case "0":
                for (int i = 0; i < 4; i++)
                    g.FillRoundedRectangle(Brushes.White, new Rectangle(11 + i % 2 * 15, 11 + i / 2 * 15, 11, 11), new Size(3,3));
                break;
            case "1":
                g.DrawRoundedRectangle(pen, new Rectangle(10, 11, 28, 26), new Size(5,5));
                g.DrawLine(pen, 18, 12, 18, 36);
                g.DrawLine(pen, 19, 22, 37, 22);
                break;
            case "2":
                g.DrawLines(pen, new Point[] { new(10,17), new(10,12), new(20,12), new(24,17), new(38,17),
                    new(38,35), new(10,35), new(10,17), new(24,17) });
                g.DrawLine(pen, 24, 21, 24, 30);
                g.DrawLines(pen, new Point[] { new(19,25), new(24,30), new(29,25) });
                break;
            case "3":
                g.DrawRoundedRectangle(pen, new Rectangle(10, 11, 28, 22), new Size(6,6));
                g.DrawLine(pen, 16, 37, 23, 33);
                for (int i = 0; i < 3; i++) g.FillEllipse(Brushes.White, 15 + i * 7, 20, 4, 4);
                break;
            case "7":
                g.DrawPolygon(pen, new Point[] { new(24,9), new(39,17), new(24,25), new(9,17) });
                foreach (int y in new[] { 24, 31 }) g.DrawLines(pen, new Point[] { new(9,y), new(24,y+8), new(39,y) });
                break;
            case "8":
                g.DrawLines(pen, new Point[] { new(19,33), new(19,15), new(35,11), new(35,29) });
                g.DrawLine(pen, 19, 20, 35, 16);
                g.FillEllipse(Brushes.White, 10, 28, 10, 9);
                g.FillEllipse(Brushes.White, 26, 24, 10, 9);
                break;
        }
        g.Restore(state);
    }
}
