using System.ComponentModel;
using System.Runtime.InteropServices;

namespace XiyuDesk;

// The DefView parent approach is inspired by wellorbetter/dsh-desktop-mode (MIT).
// Only the handle of our own workbench is ever written to.
internal sealed class DesktopLayer
{
    private const int StyleIndex = -16;
    private const uint Child = 0x40000000;
    private const uint Popup = 0x80000000;
    private const uint Visible = 0x10000000;
    private const uint OverlappedWindow = 0x00CF0000;
    private const uint FrameChanged = 0x0020;
    private const uint NoActivate = 0x0010;
    private const uint NoZOrder = 0x0004;
    private const uint NoMoveOrSize = 0x0003;
    private const uint Show = 0x0040;
    private const uint Hide = 0x0080;
    private static readonly nint Top = 0;
    private readonly nint window, view;
    private readonly string? monitor;
    private readonly uint originalStyle;
    private readonly Rect originalBounds;
    private Rectangle lastArea;

    public bool Paused { get; private set; }

    private DesktopLayer(nint window, nint view, string? monitor)
    {
        this.monitor = monitor;
        this.window = window;
        this.view = view;
        originalStyle = GetWindowLongW(window, StyleIndex);
        if (originalStyle == 0 || !GetWindowRect(window, out originalBounds))
            throw new Win32Exception();
        if ((originalStyle & Child) != 0)
            throw new Win32Exception("工作台已挂载，请先还原窗口。");
    }

    public static DesktopLayer Attach(nint window)
    {
        var view = FindDesktopView();
        if (view == 0) throw new Win32Exception("未找到 Explorer 的桌面视图。");
        var screen = Screen.FromHandle(window);
        return AttachTo(window, view, screen.WorkingArea, screen.DeviceName);
    }

    internal static DesktopLayer AttachTo(nint window, nint view, Rectangle area, string? monitor = null)
    {
        if (view == 0 || window == 0 || window == view ||
            !AreDpiAwarenessContextsEqual(GetWindowDpiAwarenessContext(view), GetWindowDpiAwarenessContext(window)))
            throw new Win32Exception("桌面与窗口的 DPI 模式不同，已取消固定。");

        var saved = new DesktopLayer(window, view, monitor);
        try
        {
            saved.SetStyle((saved.originalStyle & ~(OverlappedWindow | Popup)) | Child);
            saved.Reparent(view);
            saved.Place(area, FrameChanged | Show);
            return saved;
        }
        catch (Win32Exception)
        {
            saved.Restore();
            throw;
        }
    }

    // HWND_TOP is scoped to the desktop's children: above the icon list but
    // below ordinary app windows. No system-wide hooks or input forwarding.
    private void Place(Rectangle area, uint flags)
    {
        var point = area.Location;
        if (area.Width <= 0 || area.Height <= 0 || GetParent(window) != view ||
            !ScreenToClient(view, ref point) ||
            !SetWindowPos(window, Top, point.X, point.Y, area.Width, area.Height, NoActivate | flags))
            throw new Win32Exception("无法调整桌面工作台的位置。");
        lastArea = area;
    }

    public void Refresh()
    {
        // A monitor to the left can change the virtual desktop origin without
        // changing the target screen's work area. Retain the selected monitor.
        var area = monitor == null ? lastArea :
            (Screen.AllScreens.FirstOrDefault(s => s.DeviceName == monitor) ?? Screen.FromHandle(window)).WorkingArea;
        Refresh(area);
    }

    internal void Refresh(Rectangle area)
    {
        if (GetParent(window) != view) throw new Win32Exception("桌面视图已更改。");
        if (Paused) return;
        if (!GetWindowRect(window, out var actual)) throw new Win32Exception();
        if (area != lastArea || area != Rectangle.FromLTRB(actual.Left, actual.Top, actual.Right, actual.Bottom))
            Place(area, 0);
        else
        {
            // Explorer may recreate its icon list after a display change.
            var icons = FindWindowExW(view, 0, "SysListView32", null);
            if (icons != 0 && GetTopWindow(view) == icons) Place(area, NoMoveOrSize);
        }
    }

    public void SetPaused(bool paused)
    {
        if (Paused == paused) return;
        if (paused)
        {
            if (!SetWindowPos(window, Top, 0, 0, 0, 0, NoMoveOrSize | NoZOrder | NoActivate | Hide))
                throw new Win32Exception();
        }
        else Place(lastArea, Show);
        Paused = paused;
    }

    public void Restore()
    {
        Reparent(0);
        // SetParent(NULL) leaves WS_CHILD in place. GetParent can still return
        // the desktop HWND until this style change has completed.
        SetStyle(originalStyle & ~Visible);
        if (GetParent(window) != 0) throw new Win32Exception("未能还原普通窗口。");
        var b = originalBounds;
        var visibility = (originalStyle & Visible) != 0 ? Show : Hide;
        if (!SetWindowPos(window, Top, b.Left, b.Top, b.Right - b.Left, b.Bottom - b.Top,
                FrameChanged | NoActivate | NoZOrder | visibility)) throw new Win32Exception();
    }

    private void Reparent(nint parent)
    {
        // A null return can also mean that the old window was top-level.
        var previous = SetParent(window, parent);
        var error = Marshal.GetLastPInvokeError();
        if (previous == 0 && error != 0) throw new Win32Exception(error);
        if (parent != 0 && GetParent(window) != parent) throw new Win32Exception("未能切换窗口的桌面层级。");
    }

    private void SetStyle(uint style)
    {
        if (SetWindowLongW(window, StyleIndex, style) == 0 && Marshal.GetLastPInvokeError() != 0)
            throw new Win32Exception();
    }

    private static nint FindDesktopView()
    {
        var shell = GetShellWindow();
        if (shell == 0 || GetWindowThreadProcessId(shell, out var shellPid) == 0) return 0;
        nint DefView(nint parent)
        {
            var view = FindWindowExW(parent, 0, "SHELLDLL_DefView", null);
            return view != 0 && GetWindowThreadProcessId(view, out var pid) != 0 && pid == shellPid
                ? view : 0;
        }

        var desktop = DefView(shell);
        nint worker = 0;
        while (desktop == 0)
        {
            worker = FindWindowExW(0, worker, "WorkerW", null);
            if (worker == 0) break;
            desktop = DefView(worker);
        }
        return desktop;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Rect
    {
        public int Left, Top, Right, Bottom;
    }

    [DllImport("user32.dll")] private static extern nint GetShellWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(nint window, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern nint FindWindowExW(nint parent, nint after, string className, string? title);
    [DllImport("user32.dll")] private static extern nint GetWindowDpiAwarenessContext(nint window);
    [DllImport("user32.dll")] private static extern bool AreDpiAwarenessContextsEqual(nint left, nint right);
    [DllImport("user32.dll", SetLastError = true)] private static extern bool ScreenToClient(nint window, ref Point point);
    [DllImport("user32.dll", SetLastError = true)] private static extern bool GetWindowRect(nint window, out Rect rect);
    [DllImport("user32.dll", SetLastError = true)] private static extern uint GetWindowLongW(nint window, int index);
    [DllImport("user32.dll", SetLastError = true)] private static extern uint SetWindowLongW(nint window, int index, uint style);
    [DllImport("user32.dll", SetLastError = true)] private static extern nint SetParent(nint window, nint parent);
    [DllImport("user32.dll")] private static extern nint GetParent(nint window);
    [DllImport("user32.dll")] private static extern nint GetTopWindow(nint window);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetWindowPos(nint window, nint after, int x, int y, int width, int height, uint flags);
}
