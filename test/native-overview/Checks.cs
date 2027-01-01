using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace XiyuDesk;

// Use the production paint and hit-test paths without ever showing a form,
// sampling desktop pixels, reading a user profile or keeping image files.
internal sealed partial class OverviewSurface
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();
        CheckSize(new(1440, 900));
        CheckSize(new(3840, 2160));
    }

    private static void Require(bool ok, string step)
    {
        if (!ok) throw new InvalidOperationException(step);
    }

    private static void CheckSize(Size size)
    {
        var tmp = Directory.CreateTempSubdirectory("XiyuOverview-");
        try
        {
            var settings = new WindowSettings(tmp.FullName);
            OverviewModel Read() => OverviewModel.Open(NativeBackend.DefaultHome(), settings)
                ?? throw new InvalidDataException("Expected the built-in overview");
            using var surface = new OverviewSurface(Read(), _ => throw new InvalidOperationException("External action"))
                { Size = size };
            surface.minute.Stop();
            surface.tick = new DateTime(2026, 10, 6, 12, 34, 0);
            surface.Exercise(Read);
        }
        finally { tmp.Delete(recursive: true); }
    }

    private void Exercise(Func<OverviewModel> read)
    {
        using var initial = new Bitmap(Width, Height, PixelFormat.Format32bppRgb);
        using var current = new Bitmap(Width, Height, PixelFormat.Format32bppRgb);
        void Draw(Bitmap image, Rectangle clip, OverviewSurface? renderer = null)
        {
            using var dc = Graphics.FromImage(image);
            using var args = new PaintEventArgs(dc, clip);
            (renderer ?? this).OnPaint(args);
        }
        int Locate(string command)
        {
            int i = targets.FindIndex(t => t.Command == command);
            Require(i >= 0, "Missing target " + command);
            var box = targets[i].Box;
            var center = Point.Round(new PointF(LeftGap + (box.X + box.Width / 2) * Ratio,
                TopGap + (box.Y + box.Height / 2) * Ratio));
            Require(Hit(center) == i, "Wrong hit area for " + command);
            return i;
        }

        Draw(initial, ClientRectangle);
        var baseline = targets.ToArray();
        foreach (string key in new[] { "packs", "rail", "star0", "plot", "backdrop", "order", "islands" })
            Locate(key);

        foreach (string key in new[] { "week", "bars", "star0", "filter0", "order", "rail" }) InvokeCommand(key);
        UpdateInstalled(NativeCatalog.Titles.Keys);
        Draw(current, ClientRectangle);
        Require(Collapsed && model.Week && model.Bars && model.ByUsage && model.IsStar(0),
            "Expected compact weekly chart");
        foreach (string key in new[] { "market", "goSync", "import", "monitor", "project0", "star0" })
            Locate(key);
        Require(!targets.Any(t => t.Command == "project2"), "Filter retained a stale target");
        Require(!baseline.SequenceEqual(targets), "Target map never changed");

        foreach (string key in new[] { "rail", "all", "day", "line", "order", "star0" }) InvokeCommand(key);
        SwitchScreen(read());
        Draw(current, ClientRectangle);
        Require(baseline.SequenceEqual(targets), "Restored targets or tab order changed");
        SameImage(initial, current, "restore");

        // GDI+ can round a gradient by one level at a different clip origin.
        // Use an independent cold renderer at the *same* clip origin, so
        // every RGB value must match without a pixel or colour tolerance.
        using var fresh = new OverviewSurface(read(), _ => throw new InvalidOperationException("External action"))
            { Size = Size, tick = tick };
        fresh.minute.Stop();
        foreach (string key in new[] { "packs", "star0", "plot", "backdrop", "order", "islands" })
        {
            int index = Locate(key);
            var b = targets[index].Box;
            var clip = Rectangle.Ceiling(new RectangleF(LeftGap + Ratio * b.X - 3, TopGap + Ratio * b.Y - 3,
                Ratio * b.Width + 6, Ratio * b.Height + 6));
            fresh.targets.Clear();
            Draw(initial, clip, fresh);
            hover = index;
            if (key == "plot") point = Count / 2;
            Draw(current, clip);
            Require(!Identical(initial, current, out _), "Hover did not render " + key);
            hover = point = -1;
            Draw(current, clip);
            SameImage(initial, current, "hover leave " + key);
            using (var dc = Graphics.FromImage(current)) dc.FillRectangle(Brushes.Magenta, clip);
            Draw(current, clip);
            SameImage(initial, current, "dirty " + key);
            Require(baseline.SequenceEqual(targets), "Partial paint changed targets " + key);
        }
        Console.WriteLine($"Overview {Width}x{Height}: restore, 6 dirty rectangles and {baseline.Length} targets passed");
    }

    private static void SameImage(Bitmap expected, Bitmap actual, string step)
    {
        if (!Identical(expected, actual, out var point))
            throw new InvalidDataException($"{step} differs at {point}");
    }

    private static bool Identical(Bitmap expected, Bitmap actual, out Point point)
    {
        point = Point.Empty;
        var area = new Rectangle(Point.Empty, expected.Size);
        var a = expected.LockBits(area, ImageLockMode.ReadOnly, expected.PixelFormat);
        try
        {
            var b = actual.LockBits(area, ImageLockMode.ReadOnly, actual.PixelFormat);
            try
            {
                int[] left = new int[area.Width], right = new int[area.Width];
                for (int y = 0; y < area.Height; y++)
                {
                    Marshal.Copy(a.Scan0 + a.Stride * y, left, 0, left.Length);
                    Marshal.Copy(b.Scan0 + b.Stride * y, right, 0, right.Length);
                    for (int x = 0; x < area.Width; x++)
                        if (((left[x] ^ right[x]) & 0xffffff) != 0)
                        {
                            point = new(x, y);
                            return false;
                        }
                }
                return true;
            }
            finally { actual.UnlockBits(b); }
        }
        finally { expected.UnlockBits(a); }
    }
}
