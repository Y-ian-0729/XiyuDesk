using System.ComponentModel;
using System.Text.Json;

namespace XiyuDesk;

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        if (args is ["--check"])
        {
            // The installation check never opens a profile, window or live service.
            try
            {
                // Verify both redistributable projections without requesting
                // access to real player sessions during installation checks.
                System.Reflection.Assembly.Load("Microsoft.Windows.SDK.NET");
                System.Reflection.Assembly.Load("WinRT.Runtime");
                return 0;
            }
            catch (Exception) { return 5; }
        }
        ApplicationConfiguration.Initialize();
        bool direct = args is ["--native"] or ["--native", "--autostart"];
        if (LocalSite.Parse(direct ? ["http://127.0.0.1:1/"] : args) is not { } site)
        {
            MessageBox.Show("请传入本地服务地址，格式为 http://127.0.0.1:端口/", "汐屿桌面",
                MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 2;
        }

        var token = direct ? Convert.ToHexStringLower(System.Security.Cryptography.RandomNumberGenerator.GetBytes(32))
            : Environment.GetEnvironmentVariable("XIYU_DESKTOP_TOKEN");
        var syncToken = direct ? null : Environment.GetEnvironmentVariable("XIYU_SYNC_TOKEN");
        Environment.SetEnvironmentVariable("XIYU_DESKTOP_TOKEN", null);
        Environment.SetEnvironmentVariable("XIYU_SYNC_TOKEN", null);
        var live = !direct && Environment.GetEnvironmentVariable("XIYU_DESKTOP_MODE") == "live";
        var liveKey = Environment.GetEnvironmentVariable("XIYU_LIVE_TICKET");
        var communityKey = Environment.GetEnvironmentVariable("XIYU_COMMUNITY_TICKET");
        Environment.SetEnvironmentVariable("XIYU_LIVE_TICKET", null);
        Environment.SetEnvironmentVariable("XIYU_COMMUNITY_TICKET", null);
        var automatic = direct ? args.Length == 2 : Environment.GetEnvironmentVariable("XIYU_AUTOSTART") == "1";
        Environment.SetEnvironmentVariable("XIYU_DESKTOP_MODE", null);
        Environment.SetEnvironmentVariable("XIYU_AUTOSTART", null);
        var tutorKey = Environment.GetEnvironmentVariable("XIYU_TUTOR_TICKET");
        Environment.SetEnvironmentVariable("XIYU_TUTOR_TICKET", null);
        var marketToken = Environment.GetEnvironmentVariable("XIYU_COMPONENT_TICKET");
        Environment.SetEnvironmentVariable("XIYU_COMPONENT_TICKET", null);
        var overview = Environment.GetEnvironmentVariable("XIYU_NATIVE_HOME");
        Environment.SetEnvironmentVariable("XIYU_NATIVE_HOME", null);
        var mode = !DesktopRequest.Token(token) ? "preview" : live ? "live" : "desktop";
        SessionInstance instance;
        try { instance = new SessionInstance(mode, automatic); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or WaitHandleCannotBeOpenedException)
        {
            MessageBox.Show("无法确认当前登录会话是否已打开工作台。请检查用户权限后重试。", "汐屿桌面",
                MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 1;
        }
        using (instance)
        {
            if (!instance.Primary)
            {
                bool mismatch = !instance.SameMode && !automatic;
                instance.Dispose();
                if (mismatch) MessageBox.Show("已有工作台正在运行，仍使用原来的模式。若要切换模式，请从托盘退出后再启动。",
                    "汐屿桌面 · 模式未切换", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return 0;
            }

            using var service = direct ? NativeBackend.Packaged() : null;
            if (service != null)
                overview = service.Bootstrap(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "XiyuDesk", "components-v1"));
            // A dying Explorer may destroy the child HWND itself. Fall back once,
            // never loop, never replay a click or reconnect an existing session.
            for (int attempt = 0; attempt < 2; attempt++)
            {
                using var window = new Workbench(site, token, syncToken) {
                    MarketToken = marketToken, TutorKey = tutorKey, CommunityKey = communityKey,
                    LiveKey = live ? liveKey : null, Backend = service
                };
                window.ConfigureHost(instance, attempt != 0);
                window.ConfigurePerformance(overview);
                Application.Run(window);
                if (!window.DesktopWindowLost) break;
            }
            return 0;
        }
    }
}

internal sealed partial class Workbench : Form
{
    private static Icon LoadIcon(Size size)
    {
        using var data = typeof(Workbench).Assembly.GetManifestResourceStream("XiyuDesk.ico");
        return data == null ? new Icon(SystemIcons.Application, size) : new Icon(data, size);
    }

    private readonly Icon windowIcon = LoadIcon(SystemInformation.IconSize);
    private readonly Icon trayIcon = LoadIcon(SystemInformation.SmallIconSize);
    private readonly ToolStripMenuItem attach = new("固定到桌面并交互") { Enabled = false };
    private readonly ToolStripMenuItem pause = new("暂时显示桌面图标") { Visible = false };
    private readonly System.Windows.Forms.Timer layoutTimer = new() { Interval = 2000 };
    private readonly ToolStripMenuItem detach = new("还原普通窗口") { Enabled = false };
    private readonly ContextMenuStrip menu = new();
    private readonly NotifyIcon tray;
    private DesktopLayer? layer;
    private readonly LocalSite site;
    internal NativeBackend? Backend;
    internal string? CommunityKey, LiveKey;

    private readonly string? ticket;
    private readonly string? sessionKey;
    private DesktopService? desktop;
    private bool choosing;

    public Workbench(LocalSite site, string? token, string? syncToken = null)
        : this(site, token, syncToken, null) { }

    private Workbench(LocalSite site, string? token, string? syncToken, Workbench? leader)
    {
        this.leader = leader;
        this.site = site;
        ticket = DesktopRequest.Token(token) ? token : null;
        sessionKey = DesktopRequest.Token(syncToken) ? syncToken : null;
        Text = "汐屿桌面";
        Icon = windowIcon;
        BackColor = Color.FromArgb(10, 23, 43);
        StartPosition = FormStartPosition.CenterScreen;
        var area = Screen.PrimaryScreen?.WorkingArea.Size ?? new Size(1280, 800);
        ClientSize = new Size(Math.Min(1440, area.Width * 9 / 10), Math.Min(900, area.Height * 9 / 10));
        MinimumSize = new Size(640, 420);

        attach.Click += (_, _) => Pin();
        detach.Click += (_, _) => Unpin();
        pause.Click += (_, _) => ToggleIcons();
        layoutTimer.Tick += (_, _) => RefreshLayer();
        menu.Items.Add(attach);
        menu.Items.Add(pause);
        menu.Items.Add(detach);
        menu.Items.Add(remember);
        menu.Items.Add(multiMenu);
        menu.Items.Add(startAtLogin);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(performanceMenu);
        menu.Items.Add(reload);
        remember.Click += (_, _) => ToggleRemember();
        startAtLogin.Click += (_, _) => ToggleLogin();
        reload.Click += (_, _) => Reload();
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("退出汐屿", null, (_, _) => { quitting = true; Close(); });
        tray = new NotifyIcon
        {
            Icon = trayIcon,
            ContextMenuStrip = menu,
            Text = "汐屿桌面 · 右键管理桌面，双击还原窗口",
            Visible = leader == null
        };
        tray.DoubleClick += (_, _) => AccessibleWindow().Unpin();
        Shown += (_, _) =>
        {
            if (leader == null && mode.Enabled) ReconcileScreens();
            if (!StartOverview()) Warn("未能恢复工作台", "布局或组件清单无法读取，已保留源文件。");
            if (recoverOnLaunch) Warn("已还原普通窗口", "桌面进程已中断，没有重放操作。");
        };
    }

    // Explorer is the native parent of pinned workbenches. It must never
    // become a modal dialog owner or lose input to a file picker.
    private Form? DialogOwner() => layer == null && Visible && WindowState != FormWindowState.Minimized ? null :
        new Form
        {
            ShowInTaskbar = false,
            StartPosition = FormStartPosition.Manual,
            Bounds = Screen.FromHandle(Handle).WorkingArea
        };

    protected override void WndProc(ref Message m)
    {
        const int MouseActivate = 0x0021, ActivateAndDeliverClick = 1;
        if (m.Msg == MouseActivate && layer is { Paused: false })
        {
            // Do not delegate activation to Explorer or eat the user's first click.
            // WinForms handles hit testing, IME composition and drag/drop itself.
            m.Result = ActivateAndDeliverClick;
            return;
        }
        base.WndProc(ref m);
        const int SizeChangedMessage = 0x0005, ShowWindowMessage = 0x0018, PowerBroadcast = 0x0218, SessionChange = 0x02B1;
        if (ticket != null && m.Msg is SizeChangedMessage or ShowWindowMessage or PowerBroadcast or SessionChange)
        {
            if (m.Msg == SessionChange) motion.SessionChanged((int)m.WParam);
            if (m.Msg == PowerBroadcast) UpdatePower((int)m.WParam);
            SendMotionHint();
        }
        const int DisplayChanged = 0x007E, DpiChanged = 0x02E0, SettingChanged = 0x001A;
        const int WindowMoved = 0x0003;
        if (m.Msg is DisplayChanged or DpiChanged or SettingChanged or WindowMoved &&
            (layer != null && m.Msg != WindowMoved || overview != null && !moving) && !layoutQueued &&
            IsHandleCreated && !Disposing)
        {
            layoutQueued = true;
            BeginInvoke(() => { layoutQueued = false; RefreshLayer(); CheckOverviewScreen(); });
        }
    }

    protected override void OnGotFocus(EventArgs e)
    {
        base.OnGotFocus(e);
        if (overview != null && overview.CanFocus) overview.Focus();
    }

    private void RefreshLayer()
    {
        try { layer?.Refresh(); }
        catch (Win32Exception)
        {
            layoutTimer.Stop();
            if (bound != null)
            {
                OwnerWindow.ReconcileScreens();
                if (layer == null || parked) return;
            }
            if (RestoreWindow())
                Warn("桌面布局已变化", "已还原普通窗口，可重新固定。");
        }
    }

    private void ToggleIcons()
    {
        if (layer == null) return;
        try
        {
            layer.Refresh();
            layer.SetPaused(!layer.Paused);
            SendMotionHint();
            pause.Text = layer.Paused ? "显示固定工作台" : "暂时显示桌面图标";
            if (!layer.Paused) RefreshLayer();
        }
        catch (Win32Exception ex)
        {
            if (RestoreWindow()) Warn("已还原普通窗口", ex.Message);
        }
    }

    private void Pin()
    {
        if (layer != null || parked) return;
        if (bound != null) RestoreWindow();
        var text = board is { Islands: true }
            ? "只把组件固定到系统桌面？空白区域保留 Windows 壁纸和图标，可在组件标题栏拖动，或从托盘还原。"
            : bound == null
            ? "固定后可直接点击、拖动和输入，当前显示器的桌面图标会被工作台遮住。\n\n右键托盘图标可暂时显示桌面图标，双击可还原普通窗口。要固定吗？"
            : $"将工作台固定到{bound.Info.Name}并记住此屏幕的固定状态？\n\n桌面图标会被遮住，可在托盘「跨屏工作台」中分别显示图标或还原窗口。";
        if (MessageBox.Show(this, text,
                Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2)
            != DialogResult.Yes) return;
        Mount(null);
    }

    private void Mount(string? display)
    {
        if (!attach.Enabled || layer != null || IsDisposed || Disposing || parked) return;
        wasMaximized = WindowState == FormWindowState.Maximized;
        try
        {
            WindowState = FormWindowState.Normal;
            layer = DesktopLayer.Attach(Handle, bound?.Info.Id.ToUpperInvariant() ?? display);
            CheckOverviewScreen();
            ClipDesktop();
            attach.Enabled = false;
            detach.Enabled = true;
            pause.Text = "暂时显示桌面图标";
            pause.Visible = true;
            layoutTimer.Start();
            if (display == null)
            {
                if (bound != null) OwnerWindow.RememberPin(bound.Info.Id, true);
                else if (remember.Checked) SavePreference(true);
            }
        }
        catch (Win32Exception ex)
        {
            if (wasMaximized) WindowState = FormWindowState.Maximized;
            Warn("固定失败，请使用普通窗口", ex.Message);
        }
    }

    private void Unpin()
    {
        if (parked || !RestoreWindow()) return;
        if (bound != null) OwnerWindow.RememberPin(bound.Info.Id, false);
        else if (remember.Checked) SavePreference(true);
    }

    private bool RestoreWindow(bool activate = true)
    {
        restoreDisplay = null;
        if (layer == null)
        {
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            if (activate) { Show(); Activate(); }
            return true;
        }
        try
        {
            layer.Restore();
            layer = null;
            ClipDesktop();
            CheckOverviewScreen();
            SendMotionHint();
            layoutTimer.Stop();
            attach.Enabled = !failed && overview != null;
            detach.Enabled = false;
            pause.Visible = false;
            if (wasMaximized) WindowState = FormWindowState.Maximized;
            if (activate) { Show(); Activate(); }
            return true;
        }
        catch (Win32Exception ex)
        {
            layoutTimer.Stop();
            Warn("还原失败，可从托盘重试", ex.Message);
            return false;
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            DisposeRuntime();
            board?.Dispose();
            overview?.Dispose();
            wakeTimer.Dispose();
            layoutTimer.Dispose();
            DisposeScreens();
            desktop?.Dispose();
            tray.Dispose();
            trayIcon.Dispose();
            windowIcon.Dispose();
            menu.Dispose();
        }
        base.Dispose(disposing);
    }
}
