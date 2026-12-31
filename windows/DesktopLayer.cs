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
    private const uint OverlappedWindow = 0x00CF0000;
    private const uint FrameChangedNoActivate = 0x0020 | 0x0010;
    private const uint NoZOrder = 0x0004;
    private static readonly nint Bottom = 1;
    private readonly nint window;
    private readonly uint originalStyle;
    private readonly Rect originalBounds;

    private DesktopLayer(nint window)
    {
        this.window = window;
        originalStyle = GetWindowLongW(window, StyleIndex);
        if (originalStyle == 0 || !GetWindowRect(window, out originalBounds))
            throw new Win32Exception();
    }

    public static DesktopLayer Attach(nint window)
    {
        var view = FindDesktopView();
        if (view == 0)
            throw new Win32Exception("未找到 Explorer 的桌面视图。");
        if (!AreDpiAwarenessContextsEqual(GetWindowDpiAwarenessContext(view), GetWindowDpiAwarenessContext(window)))
            throw new Win32Exception("桌面与窗口的 DPI 模式不同，已取消固定。");

        var area = Screen.FromHandle(window).WorkingArea;
        var point = area.Location;
        if (!ScreenToClient(view, ref point)) throw new Win32Exception();
        var saved = new DesktopLayer(window);
        try
        {
            saved.SetStyle((saved.originalStyle & ~(OverlappedWindow | Popup)) | Child);
            saved.Reparent(view);
            // Stay below the desktop icon list, even if that makes this view non-interactive.
            if (!SetWindowPos(window, Bottom, point.X, point.Y, area.Width, area.Height, FrameChangedNoActivate))
                throw new Win32Exception();
            return saved;
        }
        catch (Win32Exception)
        {
            saved.Restore();
            throw;
        }
    }

    public void Restore()
    {
        Reparent(0);
        SetStyle(originalStyle);
        var b = originalBounds;
        if (!SetWindowPos(window, 0, b.Left, b.Top, b.Right - b.Left, b.Bottom - b.Top,
                FrameChangedNoActivate | NoZOrder)) throw new Win32Exception();
    }

    private void Reparent(nint parent)
    {
        // A null return can also mean that the old window was top-level.
        var previous = SetParent(window, parent);
        var error = Marshal.GetLastPInvokeError();
        if (previous == 0 && error != 0) throw new Win32Exception(error);
        if (GetParent(window) != parent) throw new Win32Exception("未能切换窗口的桌面层级。");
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
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetWindowPos(nint window, nint after, int x, int y, int width, int height, uint flags);
}
