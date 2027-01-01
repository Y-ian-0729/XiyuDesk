using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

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
    private string? monitor;
    private readonly uint originalStyle;
    private readonly Rect originalBounds;
    private Rectangle lastArea;

    public bool Paused { get; private set; }
    public string? DisplayId { get; private set; }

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

    public static DesktopLayer Attach(nint window) => Attach(window, null);

    public static DesktopLayer Attach(nint window, string? restoreDisplay)
    {
        var view = FindDesktopView();
        if (view == 0) throw new Win32Exception("未找到 Explorer 的桌面视图。");
        var screen = Screen.FromHandle(window);
        if (restoreDisplay != null)
        {
            var matches = Screen.AllScreens.Where(s => string.Equals(DisplayKey(s, unique: true), restoreDisplay,
                StringComparison.OrdinalIgnoreCase)).ToArray();
            if (matches.Length != 1) throw new Win32Exception("上次固定的显示器不可用。");
            screen = matches[0];
        }
        var key = DisplayKey(screen, unique: true);
        var layer = AttachTo(window, view, screen.WorkingArea, screen.DeviceName);
        layer.DisplayId = key;
        return layer;
    }

    // DISPLAY1 can refer to a different monitor after reboot. Only remember a
    // digest of the monitor interface path, never default to a different screen.
    private static string? DisplayKey(Screen screen, bool unique = false)
    {
        var device = new DisplayDevice { Size = Marshal.SizeOf<DisplayDevice>() };
        if (!EnumDisplayDevicesW(screen.DeviceName, 0, ref device, 1) ||
            string.IsNullOrWhiteSpace(device.Id)) return null;
        if (unique)
        {
            // A cloned desktop may represent two physical monitors under one
            // device name. Do not assign it either monitor's custom layout.
            var other = new DisplayDevice { Size = Marshal.SizeOf<DisplayDevice>() };
            if (EnumDisplayDevicesW(screen.DeviceName, 1, ref other, 1)) return null;
        }
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(device.Id.ToUpperInvariant())));
    }

    internal static DisplayLayouts.Target[] Connected()
    {
        var screens = Screen.AllScreens;
        return DisplayLayouts.Targets(screens.Select(s => new DisplayLayouts.Candidate(
                s.DeviceName, DisplayKey(s, unique: true), s.Bounds.Size, s.Primary)).ToArray(),
            screens.Select(s => s.WorkingArea).ToArray());
    }

    internal static DisplayLayouts.Info? CurrentDisplay(nint window, DesktopLayer? pinned)
    {
        if (window == 0 || (pinned != null && (pinned.DisplayId == null || pinned.monitor == null))) return null;
        try
        {
            // While pinned use the actual desktop layer's target. Its HWND is
            // an Explorer child and can move transiently during a DPI change.
            var device = pinned?.monitor ?? Screen.FromHandle(window).DeviceName;
            var screens = Screen.AllScreens.Select(s => new DisplayLayouts.Candidate(
                s.DeviceName, DisplayKey(s, unique: true), s.Bounds.Size, s.Primary)).ToArray();
            return DisplayLayouts.Select(screens, device, pinned?.DisplayId);
        }
        catch (Exception ex) when (ex is Win32Exception or InvalidOperationException or ArgumentException)
        {
            return null;
        }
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
        if (monitor == null) { Refresh(lastArea); return; }
        var screen = Screen.AllScreens.FirstOrDefault(s => s.DeviceName == monitor);
        if (screen == null || (DisplayId != null && DisplayKey(screen, unique: true) != DisplayId))
        {
            var matches = DisplayId == null ? [] :
                Screen.AllScreens.Where(s => DisplayKey(s, unique: true) == DisplayId).ToArray();
            if (matches.Length != 1) throw new Win32Exception("目标显示器已断开或更换。");
            screen = matches[0];
            monitor = screen.DeviceName;
        }
        if (FindDesktopView() != view ||
            !AreDpiAwarenessContextsEqual(GetWindowDpiAwarenessContext(view), GetWindowDpiAwarenessContext(window)))
            throw new Win32Exception("桌面视图或 DPI 模式已变化。");
        Refresh(screen.WorkingArea);
    }

    internal void Refresh(Rectangle area)
    {
        if (GetParent(window) != view) throw new Win32Exception("桌面视图已更改。");
        if (area.Width <= 0 || area.Height <= 0) throw new Win32Exception("显示器工作区不可用。");
        if (Paused) { lastArea = area; return; }
        if (!GetWindowRect(window, out var actual)) throw new Win32Exception();
        if (area != lastArea || area != Rectangle.FromLTRB(actual.Left, actual.Top, actual.Right, actual.Bottom))
            Place(area, 0);
        else
        {
            // Explorer may recreate its icon list after a display change.
            var icons = FindWindowExW(view, 0, "SysListView32", null);
            // A sibling workbench may already have been raised above the
            // icon list. Test this window's relative position, not just HWND_TOP.
            if (icons != 0)
            {
                const uint previous = 3;
                var sibling = window;
                for (var i = 0; i < 128 && (sibling = GetWindow(sibling, previous)) != 0; i++)
                    if (sibling == icons) { Place(area, NoMoveOrSize); break; }
            }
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
        var b = Rectangle.FromLTRB(originalBounds.Left, originalBounds.Top, originalBounds.Right, originalBounds.Bottom);
        if (monitor != null) b = Fit(b, Screen.FromRectangle(b).WorkingArea);
        var visibility = (originalStyle & Visible) != 0 ? Show : Hide;
        if (!SetWindowPos(window, Top, b.Left, b.Top, b.Width, b.Height,
                FrameChanged | NoActivate | NoZOrder | visibility)) throw new Win32Exception();
    }

    internal static Rectangle Fit(Rectangle bounds, Rectangle area)
    {
        if (area.Width <= 0 || area.Height <= 0) return bounds;
        int width = Math.Clamp(bounds.Width, 1, area.Width);
        int height = Math.Clamp(bounds.Height, 1, area.Height);
        return new(Math.Clamp(bounds.Left, area.Left, area.Right - width),
            Math.Clamp(bounds.Top, area.Top, area.Bottom - height), width, height);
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

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct DisplayDevice
    {
        public int Size;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Name;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Description;
        public uint State;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Id;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Key;
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern bool EnumDisplayDevicesW(string screen, int index, ref DisplayDevice device, uint flags);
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
    [DllImport("user32.dll")] private static extern nint GetWindow(nint window, uint command);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetWindowPos(nint window, nint after, int x, int y, int width, int height, uint flags);
}
