using System.ComponentModel;
using System.Runtime.InteropServices;

namespace XiyuDesk;

// All HWNDs in this test belong to the test thread. Never attach to Explorer.
internal static class LayerChecks
{
    private const uint Child = 0x40000000, Visible = 0x10000000, Frame = 0x00CF0000;
    private const int Style = -16;

    public static void Run()
    {
        int count = 0;
        void Check(bool condition, string label)
        {
            if (!condition) throw new InvalidOperationException(label);
            count++;
        }

        var primary = new Rectangle(0, 0, 1280, 680);
        var oldArea = new Rectangle(-2560, 0, 2200, 1200);
        Check(DesktopLayer.Fit(oldArea, primary) == primary, "restore after larger display removed");
        var small = new Rectangle(-2300, 160, 900, 580);
        Check(DesktopLayer.Fit(small, oldArea) == small, "negative monitor coordinates preserved");
        Check(DesktopLayer.Fit(small, primary) == new Rectangle(0, 100, 900, 580), "visible title and footer");

        var view = Create(0, 0x80000000, new(-6400, -4700, 1400, 900));
        nint surface = 0;
        try
        {
            var icons = Create(view, Child | Visible, new(0, 0, 1400, 900));
            var original = new Rectangle(-7800, -5800, 900, 650);
            surface = Create(0, Frame, original);
            var originalStyle = GetWindowLongW(surface, Style);
            var initial = Bounds(surface);
            var area = new Rectangle(-6250, -4600, 1060, 690);
            var layer = DesktopLayer.AttachTo(surface, view, area);
            Check(GetParent(surface) == view && GetParent(icons) == view, "only workbench reparented");
            Check(GetTopWindow(view) == surface, "workbench is above icons");
            Check((GetWindowLongW(surface, Style) & (Child | Frame | Visible)) == (Child | Visible),
                "borderless visible desktop child");
            Check(Bounds(surface) == area, "work area offsets");
            Check(At(view, 20, 30) == icons, "outside work area remains accessible");
            Check(At(view, 280, 220) == surface, "clicks go to pinned surface");
            layer.SetPaused(true);
            Check(layer.Paused && At(view, 280, 220) == icons, "reveal icons");
            Check(GetParent(surface) == view, "still attached while hidden");
            layer.SetPaused(false);
            Check(!layer.Paused && At(view, 280, 220) == surface, "resume interactive desktop");
            var resized = new Rectangle(-6110, -4450, 920, 610);
            layer.Refresh(resized);
            Check(Bounds(surface) == resized, "display work area change");
            Check(SetWindowPos(view, 0, -6600, -4700, 0, 0, 0x15) && Bounds(surface) != resized,
                "simulated virtual desktop origin shift");
            layer.Refresh(resized);
            Check(Bounds(surface) == resized, "restore target after origin shift");
            layer.SetPaused(true);
            layer.Refresh(area);
            Check(layer.Paused && (GetWindowLongW(surface, Style) & Visible) == 0,
                "hidden during display change");
            layer.SetPaused(false);
            Check(Bounds(surface) == area, "resume on changed area");
            layer.SetPaused(true);
            layer.Restore();
            Check(GetParent(surface) == 0 && GetTopWindow(view) == icons, "parent restored");
            Check(GetWindowLongW(surface, Style) == originalStyle, "window style restored");
            Check(Bounds(surface) == initial, "window geometry restored");
            try
            {
                DesktopLayer.AttachTo(surface, view, Rectangle.Empty);
                throw new InvalidOperationException("invalid work area accepted");
            }
            catch (Win32Exception)
            {
                Check(GetParent(surface) == 0 && GetWindowLongW(surface, Style) == originalStyle &&
                    Bounds(surface) == initial, "failed placement rolls back");
            }
            layer = DesktopLayer.AttachTo(surface, view, area);
            Check(SetParent(surface, 0) == view, "simulate desktop parent loss");
            try
            {
                layer.Refresh();
                throw new InvalidOperationException("lost parent ignored");
            }
            catch (Win32Exception)
            {
                layer.Restore();
                Check(GetParent(surface) == 0 && Bounds(surface) == initial, "recover orphaned window");
            }
            // Two simultaneous interactive clients share one private view.
            // Neither this view nor the icon proxy belongs to the shell.
            var second = Create(0, Frame, new(-7900, -6150, 680, 480));
            try
            {
                var left = new Rectangle(-6600, -4700, 700, 760);
                var right = new Rectangle(-5900, -4700, 700, 760);
                var one = DesktopLayer.AttachTo(surface, view, left);
                var two = DesktopLayer.AttachTo(second, view, right);
                Check(Bounds(surface) == left && Bounds(second) == right, "two distinct attached work areas");
                Check(At(view, 70, 400) == surface && At(view, 1070, 400) == second, "both receive clicks");
                two.SetPaused(true);
                Check(At(view, 70, 400) == surface && At(view, 1070, 400) == icons, "pause second only");
                two.SetPaused(false);
                one.SetPaused(true);
                Check(At(view, 70, 400) == icons && At(view, 1070, 400) == second, "pause first only");
                one.Restore();
                Check(GetParent(surface) == 0 && GetParent(second) == view, "restore first only");
                two.Refresh(left);
                Check(Bounds(second) == left && At(view, 70, 400) == second, "remaining display changed origin");
                two.Restore();
                Check(GetParent(second) == 0 && GetTopWindow(view) == icons, "no orphaned clients");
            }
            finally { DestroyWindow(second); }
            Console.WriteLine($"Passed {count} interactive desktop checks.");
        }
        finally
        {
            if (surface != 0) DestroyWindow(surface);
            DestroyWindow(view);
        }
    }

    private static nint Create(nint parent, uint style, Rectangle bounds)
    {
        var result = CreateWindowExW(0, "STATIC", "", style, bounds.X, bounds.Y, bounds.Width, bounds.Height,
            parent, 0, 0, 0);
        return result != 0 ? result : throw new Win32Exception();
    }

    private static nint At(nint view, int x, int y) => ChildWindowFromPointEx(view, new Point(x, y), 1);

    private static Rectangle Bounds(nint handle)
    {
        if (!GetWindowRect(handle, out var rect)) throw new Win32Exception();
        return Rectangle.FromLTRB(rect.Left, rect.Top, rect.Right, rect.Bottom);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true, ExactSpelling = true)]
    private static extern nint CreateWindowExW(uint exStyle, string className, string title, uint style,
        int x, int y, int w, int h, nint parent, nint menu, nint instance, nint parameter);
    [DllImport("user32.dll")] private static extern bool DestroyWindow(nint handle);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(nint window, nint after, int x, int y,
        int width, int height, uint flags);
    [DllImport("user32.dll")] private static extern nint GetParent(nint handle);
    [DllImport("user32.dll")] private static extern nint SetParent(nint handle, nint parent);
    [DllImport("user32.dll")] private static extern nint GetTopWindow(nint handle);
    [DllImport("user32.dll")] private static extern nint ChildWindowFromPointEx(nint handle, Point pt, uint flags);
    [DllImport("user32.dll", SetLastError = true)] private static extern bool GetWindowRect(nint handle, out Rect rect);
    [DllImport("user32.dll")] private static extern uint GetWindowLongW(nint handle, int index);
}
