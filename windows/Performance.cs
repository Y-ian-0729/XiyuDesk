using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;

namespace XiyuDesk;

internal sealed partial class Workbench
{
    private readonly ToolStripMenuItem performanceMenu = new("性能模式");
    private readonly ToolStripMenuItem systemDesktop = new("系统桌面 · 保留 Windows 图标");
    private readonly ToolStripMenuItem backToNative = new("返回轻量主页");
    private string speed = "lean";
    private string? homeSeed, startAction;
    private OverviewSurface? overview;
    private Task<CoreWebView2Environment>? environment;
    private bool activating, minimizedMemory, tryingReturn;

    private async Task<CoreWebView2Environment> BrowserEnvironment(string profile)
    {
        var existing = environment ??= CoreWebView2Environment.CreateAsync(userDataFolder: profile);
        try { return await existing; }
        catch
        {
            if (environment == existing) environment = null;
            throw;
        }
    }

    internal void ConfigurePerformance(string? seed)
    {
        if (preferences == null || ticket == null)
        {
            performanceMenu.Visible = false;
            return;
        }
        homeSeed = seed;
        try { speed = preferences.LoadSpeed(); }
        catch (Exception ex) when (SettingError(ex))
        {
            Warn("性能配置不可用", "已保留原文件，使用均衡模式。");
            speed = "balanced";
        }
        void Add(string id, string title, string note)
        {
            var item = new ToolStripMenuItem(title) { Tag = id, ToolTipText = note };
            item.Click += (_, _) => ChooseSpeed(id);
            performanceMenu.DropDownItems.Add(item);
        }
        Add("lean", "极致轻量", "标准主页优先原生绘制，按需加载完整界面，隐藏窗口降低内存占用。");
        Add("balanced", "均衡", "保持完整界面，减少全屏模糊，隐藏时释放浏览器缓存。");
        Add("smooth", "高帧率", "保留材质，动态壁纸最高 90 帧，常用图标可多留在缓存中。");
        Add("studio", "高性能", "保留材质和热缓存，动态壁纸最高 120 帧，尊重省电和减少动态效果。");
        performanceMenu.DropDownItems.Add(new ToolStripSeparator());
        performanceMenu.DropDownItems.Add(systemDesktop);
        systemDesktop.Click += async (_, _) =>
        {
            if (overview == null) await ReturnHome(system: true);
            else NativeRoute("islands");
        };
        performanceMenu.DropDownItems.Add(backToNative);
        backToNative.Click += async (_, _) => await ReturnHome();
        menu.Opening += (_, _) =>
        {
            foreach (ToolStripItem item in performanceMenu.DropDownItems)
                if (item is ToolStripMenuItem child && child.Tag is string key) child.Checked = key == speed;
            backToNative.Visible = speed == "lean" && !mode.Enabled && !string.IsNullOrEmpty(homeSeed);
            systemDesktop.Visible = backToNative.Visible;
            systemDesktop.Enabled = !tryingReturn && !activating && !failed && board == null && overview?.Monitoring != true;
            systemDesktop.Checked = board?.Islands == true;
            backToNative.Enabled = activeWeb != null && !activating && !tryingReturn && !failed;
            backToNative.Text = overview != null ? "轻量主页运行中" : "返回轻量主页";
        };
    }

    private void ChooseSpeed(string value)
    {
        if (closing || preferences == null || value == speed || NativeBusy()) return;
        if (board?.Item("sessions") is NativeSessions { Connected: true } session)
        {
            session.RequestLeave(() => ChooseSpeed(value));
            return;
        }
        try { preferences.SaveSpeed(value); }
        catch (Exception ex) when (SettingError(ex))
        {
            Warn("未更改性能模式", "无法安全保存设置，原有配置已保留。");
            return;
        }
        speed = value;
        foreach (var window in Windows().ToArray())
        {
            if (value != "lean" && window.overview != null) window.ActivateWeb(window.overview.Monitoring ? "resources" : null);
            window.SendMotionHint();
        }
        NotifyScreens(JsonSerializer.Serialize(new { type = "xiyu.performance", speed }));
        if (speed == "lean" && activeWeb != null && !mode.Enabled) _ = ReturnHome();
    }

    private void ApplyVisibility(bool background)
    {
        overview?.SetPaused(background || board != null);
        board?.SetPaused(background);
        if (activeWeb is not { } web) { minimizedMemory = false; return; }
        bool low = background && OwnerWindow.speed is "lean" or "balanced";
        if (minimizedMemory == low) return;
        try
        {
            // Suspend would stop music, sync and approvals. Allow the runtime
            // to evict inactive caches instead and always restore on activation.
            web.MemoryUsageTargetLevel = low ? CoreWebView2MemoryUsageTargetLevel.Low :
                CoreWebView2MemoryUsageTargetLevel.Normal;
            minimizedMemory = low;
        }
        catch (Exception ex) when (ex is COMException or InvalidOperationException or NotImplementedException or NotSupportedException) { }
    }

    [DllImport("user32.dll", EntryPoint = "SystemParametersInfoW", ExactSpelling = true)]
    private static extern bool SystemScreenReader(uint code, uint size, out int enabled, uint flags);

    private OverviewModel? ModelFor(DisplayLayouts.Info? screen, bool system)
    {
        if (preferences == null) return null;
        var model = OverviewModel.Open(homeSeed, preferences, screen);
        if (model != null) return model;
        try { return system || preferences.ActiveDesktop(screen?.Id)
            ? OverviewModel.Open(homeSeed, preferences, screen, detached: true) : null; }
        catch (Exception ex) when (SettingError(ex)) { LayoutWarning(); return null; }
    }

    private bool StartOverview(bool system = false)
    {
        if (OwnerWindow.speed != "lean" || ticket == null || preferences == null || leader != null ||
            mode.Enabled || failed || recoverOnLaunch || SystemInformation.HighContrast || !SystemScreenReader(0x0046, 0, out int reader, 0) || reader != 0)
            return false;
        var model = ModelFor(DesktopLayer.CurrentDisplay(Handle, layer), system);
        if (model == null) return false;
        var panel = new OverviewSurface(model, action =>
        {
            if (action == "resources") ActivateWeb("resources");
            else NativeRoute(action);
        });
        overview = panel;
        Controls.Add(panel);
        panel.BringToFront();
        if (webControl != null) webControl.Visible = false;
        panel.Focus();
        OpenBoard(true, restoreOnly: !system);
        attach.Enabled = layer == null;
        reload.Enabled = true;
        SendMotionHint();
        if (restoreDisplay is { } display)
        {
            restoreDisplay = null;
            BeginInvoke(() => { if (overview == panel && layer == null && !closing) Mount(display); });
        }
        return true;
    }

    private void CheckOverviewScreen()
    {
        if (changingMount || mountingBoard || closing || moving || activating || overview == null || preferences == null || !IsHandleCreated ||
            IsDisposed || Disposing || WindowState == FormWindowState.Minimized) return;
        var screen = DesktopLayer.CurrentDisplay(Handle, layer);
        if (screen?.Id == overview.DisplayId) return;
        bool islands = board is { Islands: true };
        if (board != null && (!islands || !board.CanLeave || board.Item("sessions") is NativeSessions { Connected: true })) return;
        var next = ModelFor(screen, islands);
        if (next == null) ActivateWeb(overview.Monitoring ? "resources" : null);
        else
        {
            if (islands) CloseBoard(false);
            overview.SwitchScreen(next);
            OpenBoard(true, restoreOnly: !islands);
        }
    }

    private void ActivateWeb(string? action)
    {
        if (activating || overview == null || closing || IsDisposed || Disposing) return;
        if (board?.Item("sessions") is NativeSessions { Connected: true } session)
        {
            session.RequestLeave(() => ActivateWeb(action));
            return;
        }
        if (NativeBusy()) return;
        if (!LeaveMount()) return;
        CloseBoard(false);
        activating = true;
        startAction = action;
        overview.BeginActivation();
        browser.Visible = true;
        InitializeBrowser(this, EventArgs.Empty);
    }

    private void DropOverview()
    {
        activating = false;
        startAction = null;
        board?.Dispose();
        board = null;
        ClipDesktop();
        overview?.Dispose();
        overview = null;
    }

    private void FinishActivation()
    {
        if (!activating) return;
        loading.Stop();
        DropOverview();
        browser.BringToFront();
        browser.Focus();
    }

    private async Task ReturnHome(bool system = false)
    {
        if (activeWeb is not { } web || mode.Enabled || tryingReturn || activating || choosing ||
            speed != "lean" || string.IsNullOrEmpty(homeSeed) || closing || failed) return;
        tryingReturn = true;
        var page = navigation;
        try
        {
            if (web.Source != site.Root.AbsoluteUri) return;
            // Explicit tray action only. Guard before and after awaiting the
            // renderer. No disposal on live/dirty/unsupported workspaces.
            // Keep the page unchanged while it votes on disposal. Otherwise
            // an edit arriving between the reply and Dispose could be lost.
            var view = browser;
            view.Enabled = false;
            string raw;
            try { raw = await web.ExecuteScriptAsync("window.xiyuReturnHome?.() ?? null"); }
            finally { if (!view.IsDisposed) view.Enabled = true; }
            if (IsDisposed || Disposing || closing || page != navigation || activeWeb != web ||
                web.Source != site.Root.AbsoluteUri || choosing || failed || mode.Enabled || speed != "lean") return;
            if (raw != "null") homeSeed = raw;
            if (raw == "null" || !StartOverview(system))
            {
                Warn("已保留完整工作台", "自定义布局、活动组件或草稿需要完整界面。可在标准项目总览返回轻量主页。");
                return;
            }
            activeWeb = null;
            environment = null;
            minimizedMemory = false;
            webControl?.Dispose();
            webControl = null;
            navigation = 0;
            loading.Stop();
        }
        catch (Exception ex) when (ex is COMException or InvalidOperationException or NotSupportedException)
        {
            Warn("未切换工作台", "原有窗口已保留。");
        }
        finally { tryingReturn = false; }
    }
}
