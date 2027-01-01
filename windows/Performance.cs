namespace XiyuDesk;

// The dashboard and all screen roles are native. Performance levels affect
// animation pacing only. Changing levels never recreates a card or a session.
internal sealed partial class Workbench
{
    private readonly ToolStripMenuItem performanceMenu = new("性能模式");
    private readonly ToolStripMenuItem systemDesktop = new("系统桌面 · 保留 Windows 图标");
    private string speed = "lean";
    private string? homeSeed;
    private OverviewSurface? overview;
    private NativeBackdrop? backdrop;
    private NativeStudioService? studioRuntime;
    private NativePersonalLinks? personalLinks;
    private bool failedStart;
    private bool failed => failedStart;
    private DisplayLayouts.Info? CurrentScreen => bound?.Info ?? DesktopLayer.CurrentDisplay(Handle, layer);

    internal void ConfigurePerformance(string? seed)
    {
        homeSeed = string.IsNullOrWhiteSpace(seed) ? NativeBackend.DefaultHome() : seed;
        if (preferences == null || ticket == null) { performanceMenu.Visible = false; return; }
        try { speed = preferences.LoadSpeed(); }
        catch (Exception ex) when (SettingError(ex))
        {
            Warn("性能配置不可用", "已保留原文件，使用极致轻量模式。");
        }
        void Add(string id, string title)
        {
            var item = new ToolStripMenuItem(title) { Tag = id };
            item.Click += (_, _) => ChooseSpeed(id);
            performanceMenu.DropDownItems.Add(item);
        }
        Add("lean", "极致轻量");
        Add("balanced", "均衡");
        Add("smooth", "高帧率");
        Add("studio", "高性能");
        performanceMenu.DropDownItems.Add(new ToolStripSeparator());
        performanceMenu.DropDownItems.Add(systemDesktop);
        var wallpaperMode = new ToolStripMenuItem("固定时显示工作台壁纸 · 覆盖桌面图标");
        performanceMenu.DropDownItems.Add(wallpaperMode);
        wallpaperMode.Click += (_, _) =>
        {
            var current = AccessibleWindow();
            current.solidBoard = !current.solidBoard;
            current.ClipDesktop();
            current.board?.Invalidate();
        };
        systemDesktop.Click += (_, _) => AccessibleWindow().NativeRoute("islands");
        menu.Opening += (_, _) =>
        {
            foreach (ToolStripItem item in performanceMenu.DropDownItems)
                if (item is ToolStripMenuItem child && child.Tag is string key) child.Checked = key == speed;
            var window = AccessibleWindow();
            systemDesktop.Enabled = window.board == null && window.overview?.Monitoring != true;
            systemDesktop.Checked = window.board?.Islands == true;
            wallpaperMode.Visible = window.backdrop != null;
            wallpaperMode.Checked = window.solidBoard;
        };
    }

    private void ChooseSpeed(string value)
    {
        if (closing || preferences == null || value == speed) return;
        try { preferences.SaveSpeed(value); }
        catch (Exception ex) when (SettingError(ex))
        {
            Warn("未更改性能模式", "无法安全保存设置，原有配置已保留。");
            return;
        }
        speed = value;
        foreach (var window in Windows().ToArray())
        {
            window.speed = value;
            window.backdrop?.Reload();
            window.SendMotionHint();
        }
    }

    private void ApplyVisibility(bool background)
    {
        overview?.SetPaused(background || board != null);
        board?.SetPaused(background);
        studioRuntime?.SetPaused(background);
        backdrop?.SetPaused(background || (board != null && !ShowBackdrop));
    }

    private OverviewModel? ModelFor(DisplayLayouts.Info? screen, bool system)
    {
        if (preferences == null) return null;
        return OverviewModel.Open(homeSeed, preferences, screen, scene: board is { Islands: true } && board.DisplayId == screen?.Id ? board.ActiveScene : null) ??
            OverviewModel.Open(homeSeed, preferences, screen, detached: true);
    }

    private bool StartOverview()
    {
        if (closing) return false;
        if (ticket == null)
        {
            // Manual URL preview has neither capabilities nor a user profile.
            var sample = OverviewModel.Open(NativeBackend.DefaultHome(), new WindowSettings(""), detached: true);
            if (sample == null) return false;
            var preview = new OverviewSurface(sample, _ => Warn("只读预览", "请使用根目录的启动器打开工作台。"));
            Controls.Add(preview);
            preview.BringToFront();
            ActiveControl = preview;
            return true;
        }
        if (preferences == null) return false;
        var model = ModelFor(CurrentScreen, true);
        if (model == null) { failedStart = true; return false; }
        var panel = new OverviewSurface(model, NativeRoute);
        overview = panel;
        Controls.Add(panel);
        panel.BringToFront();
        // Select the initial keyboard target without forcing foreground focus.
        ActiveControl = panel;
        UpdateRuntime();
        OpenBoard(true, restoreOnly: true);
        attach.Enabled = layer == null;
        reload.Enabled = true;
        SendMotionHint();
        if (restoreDisplay is { } display)
        {
            restoreDisplay = null;
            BeginInvoke(() => { if (overview == panel && layer == null && !closing) Mount(display); });
        }
        if (LiveKey != null && leader == null) BeginInvoke(() => NativeRoute("live"));
        return true;
    }

    private void UpdateRuntime()
    {
        if (overview == null || preferences == null) return;
        var ids = overview.Installed;
        if (leader == null && (ids.Contains("moyi") || ids.Contains("kmp")))
        {
            personalLinks ??= new NativePersonalLinks(preferences, async lease =>
            {
                var ep = await ConnectLocal();
                Backend?.Watch(lease);
                return (ep.Site.Root, ep.Sync);
            }, () => board);
            personalLinks.SetInstalled(ids);
        }
        else { personalLinks?.Dispose(); personalLinks = null; }
        if (ids.Contains("studio") || ids.Contains("software"))
        {
            if (studioRuntime == null)
            {
                var page = new PageRevision();
                studioRuntime = new NativeStudioService(preferences, (method, args) => LocalRequest("studio", page, method, args),
                    () => board, NativeRoute, message => Warn("联动工作室", message), () => leader == null);
            }
            studioRuntime.SetInstalled(ids);
        }
        else { studioRuntime?.Dispose(); studioRuntime = null; }
        if (ids.Contains("wallpaper"))
        {
            backdrop ??= new NativeBackdrop(preferences, overview);
            backdrop.DisplayId = overview.DisplayId;
            backdrop.ActiveScene = () => board?.ActiveScene ?? -1;
            overview.Backdrop = backdrop;
            backdrop.Reload();
        }
        else
        {
            overview.Backdrop = null;
            backdrop?.Dispose();
            backdrop = null;
        }
        SendMotionHint();
    }

    private void CheckOverviewScreen()
    {
        if (changingMount || mountingBoard || closing || moving || parked || overview == null || preferences == null ||
            !IsHandleCreated || IsDisposed || Disposing || WindowState == FormWindowState.Minimized) return;
        var screen = CurrentScreen;
        if (screen?.Id == overview.DisplayId) return;
        bool islands = board is { Islands: true };
        if (board != null && (!islands || !board.CanLeave || board.Editing ||
            board.Item("sessions") is NativeSessions { Connected: true })) return;
        var next = ModelFor(screen, islands);
        if (next == null) return;
        if (islands) CloseBoard(false);
        overview.SwitchScreen(next);
        UpdateRuntime();
        OpenBoard(true, restoreOnly: !islands);
    }

    private void DisposeRuntime()
    {
        personalLinks?.Dispose();
        personalLinks = null;
        studioRuntime?.Dispose();
        studioRuntime = null;
        backdrop?.Dispose();
        backdrop = null;
    }
}
