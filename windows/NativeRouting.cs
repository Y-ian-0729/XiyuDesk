using System.Text.Json;
using System.Text.Json.Nodes;

namespace XiyuDesk;

internal sealed partial class Workbench
{
    private NativeBoard? board;
    internal string? MarketToken, TutorKey;
    private bool mountingBoard, warnedLayout, changingMount;
    private bool Background => motion.Hint(Visible, WindowState == FormWindowState.Minimized, layer?.Paused == true).paused;

    private void ClipDesktop()
    {
        if (IsDisposed || Disposing) return;
        board?.SetPinned(layer != null);
        // SetWindowRgn limits both drawing and input. The desktop owns every
        // hole, including the initial mouse-down of an icon selection rectangle.
        if (layer != null && board is { Islands: true }) Region = board.IslandsRegion();
        else if (Region != null) Region = null;
    }

    private void LayoutWarning()
    {
        if (warnedLayout) return;
        warnedLayout = true;
        Warn("系统桌面布局未保存", "文件已更改、版本不支持或无法写入。此次编辑只在当前窗口生效。");
    }

    private void OpenBoard(bool islands, bool restoreOnly = false)
    {
        if (overview == null || board != null || preferences == null || mountingBoard) return;
        mountingBoard = true;
        try
        {
            string? text = null;
            NativeLayout? saved = null;
            if (islands)
            {
                try
                {
                    text = preferences.NativeText(overview.DisplayId);
                    if (text != null) saved = JsonSerializer.Deserialize<NativeLayout>(text, NativeLayout.Options);
                }
                catch (Exception ex) when (SettingError(ex)) { LayoutWarning(); }
                if (restoreOnly && saved is not { Active: true }) return;
            }
            var view = new NativeBoard(preferences, overview.DisplayId, NativeRoute, ClipDesktop, LayoutWarning, islands, text);
            board = view;
            overview.SetCovered(true);
            Controls.Add(view);
            view.BringToFront();
            view.Start(saved, overview.Installed);
            view.SetPaused(Background);
            ClipDesktop();
        }
        finally { mountingBoard = false; }
    }

    private void CloseBoard(bool deactivate)
    {
        if (board == null) return;
        var current = board;
        if (deactivate && current.Islands) current.Save(false);
        board = null;
        ClipDesktop();
        current.Dispose();
        if (overview == null || closing) return;
        ReloadModel();
        overview.SetCovered(false);
        overview.SetPaused(Background);
        overview.Focus();
    }

    private void ReloadModel()
    {
        if (overview == null || preferences == null) return;
        var screen = DesktopLayer.CurrentDisplay(Handle, layer);
        if (board != null && board.DisplayId != screen?.Id) return;
        var model = ModelFor(screen, board?.Islands == true);
        if (model == null) return;
        overview.SwitchScreen(model);
        (board?.Item("overview") as OverviewSurface)?.SwitchScreen(model);
    }

    private void InstalledChanged(string[] ids)
    {
        if (overview == null || homeSeed == null || board == null) return;
        var seed = JsonNode.Parse(homeSeed)!.AsObject();
        seed["components"] = JsonSerializer.SerializeToNode(ids);
        homeSeed = seed.ToJsonString();
        overview.UpdateInstalled(ids);
        (board.Item("overview") as OverviewSurface)?.UpdateInstalled(ids);
        ReloadModel();
        foreach (var id in board.Ids.ToArray())
        {
            if (board.Item(id) is NativeApps apps) apps.SetInstalled(ids);
            if (NativeCatalog.Resident(id) && !ids.Contains(id) && board.CanRemove(id)) board.RemoveTile(id);
        }
    }

    private bool NativeBusy()
    {
        if (board == null || board.CanLeave) return false;
        Warn("已保留当前界面", "请先处理草稿、正在进行的操作或播放，再离开当前组件。");
        return true;
    }

    private bool LeaveMount()
    {
        if (board is not { Islands: true } || layer == null) return true;
        changingMount = true;
        try { Unpin(); return layer == null; }
        finally { changingMount = false; }
    }

    private void ReturnOverview()
    {
        if (board == null) return;
        if (board.Item("sessions") is NativeSessions session && (session.Connected || !session.CanLeave))
        {
            session.RequestLeave(ReturnOverview);
            return;
        }
        if (board.Item("archive") is NativeSessions { CanLeave: false } archive)
        {
            archive.RequestLeave(ReturnOverview);
            return;
        }
        if (NativeBusy()) return;
        if (!LeaveMount()) return;
        bool detached = overview?.Detached == true;
        CloseBoard(true);
        if (detached) ActivateWeb(null);
    }

    private async Task<JsonElement> LocalRequest(string source, PageRevision page, string method, object args)
    {
        var raw = JsonSerializer.Serialize(new { id = Guid.NewGuid().ToString(), ticket, method, @params = args });
        var request = DesktopRequest.Read(raw, site.Root.AbsoluteUri, site, ticket) ?? throw new InvalidDataException();
        using var reply = JsonDocument.Parse(await SharedService.Handle(request with { Page = page }));
        if (!reply.RootElement.TryGetProperty("result", out var result))
            throw new InvalidOperationException(reply.RootElement.GetProperty("error").GetString());
        if (method == "dock.save" && board != null)
            foreach (var id in new[] { "apps", "dock" })
                if (source != id && board.Item(id) is NativeApps apps) apps.ReloadDock();
        return result.Clone();
    }

    private void NativeRoute(string? action)
    {
        if (overview == null || closing || activating || IsDisposed || preferences == null) return;
        if (action == "pin") { if (layer == null) Pin(); else Unpin(); return; }
        if (action == "home") { ReturnOverview(); return; }
        if (action == "islands")
        {
            if (board is { Islands: true }) return;
            if (NativeBusy()) return;
            CloseBoard(false);
            OpenBoard(true);
            return;
        }
        if (action != null && action.StartsWith("close:", StringComparison.Ordinal) && board != null)
        {
            string key = action[6..];
            if (board.Item(key) is NativeSessions view && (view.Connected || !view.CanLeave))
            {
                view.RequestLeave(() => NativeRoute(action));
                return;
            }
            if (!board.CanRemove(key)) { NativeBusy(); return; }
            if (board.Islands)
            {
                board.RemoveTile(key);
                CheckOverviewScreen();
            }
            else ReturnOverview();
            return;
        }

        bool sample = action is "project0" or "project1" or "project2" or "project3";
        string? id = action switch
        {
            "goSync" => "sessions",
            "import" => "archive",
            "packs" or "widgets" or "components" => "library",
            _ when sample => "sessions",
            _ => action
        };
        if (id == null) { ActivateWeb(null); return; }
        if (id.StartsWith("web:", StringComparison.Ordinal))
        {
            string web = id[4..];
            ActivateWeb(NativeCatalog.Titles.ContainsKey(web) && web != "resources" ? "component:" + web : web);
            return;
        }
        if (id == "library" && !DesktopRequest.Token(MarketToken) || id is ("sessions" or "archive") && sessionKey == null)
        {
            ActivateWeb(action); return;
        }
        if (NativeCatalog.Titles.ContainsKey(id))
        {
            if (!sample && !overview.Installed.Contains(id) && !(id == "apps" && overview.Installed.Contains("dock"))) return;
            if (!NativeCatalog.Native(id)) { ActivateWeb("component:" + id); return; }
        }
        else if (id is not ("library" or "overview" or "monitor")) { ActivateWeb(action); return; }

        if (board?.Item("library") is NativeLibrary { Busy: true } && id != "library") return;
        if (board?.ContainsId(id) == true)
        {
            if (id != "sessions")
            {
                if (id != "library" && board.ContainsId("library")) board.RemoveTile("library");
                board.Raise(id);
                return;
            }
            if (board.Item(id) is NativeSessions existing && (existing.Connected || !existing.CanLeave))
            {
                board.Raise(id);
                Warn("会话仍在使用", "请先从当前会话返回，再切换项目。");
                return;
            }
            board.RemoveTile(id);
        }
        if (board is { Islands: false })
        {
            if (NativeBusy()) return;
            CloseBoard(false);
        }
        if (board == null) OpenBoard(false);
        if (board == null) return;
        var owner = board;
        void Route(string command) { if (board == owner) NativeRoute(command); }
        void Close() => Route("close:" + id);
        void More() => Route("web:" + (sample ? action : id));
        Control content;
        string title = NativeCatalog.Titles.GetValueOrDefault(id, "工作台");
        if (id == "library")
        {
            title = "组件库    /    组件市场";
            content = new NativeLibrary(site.Root, MarketToken!, Route,
                key => board?.ContainsId(key) == true || (key == "resources" && (overview.Monitoring || board?.ContainsId("monitor") == true ||
                    board?.Item("overview") is OverviewSurface { Monitoring: true })) ||
                    (key == "dock" && board?.ContainsId("apps") == true), InstalledChanged);
        }
        else if (id == "overview")
        {
            title = "项目总览";
            var model = ModelFor(DesktopLayer.CurrentDisplay(Handle, layer), true);
            if (model == null) { ActivateWeb(null); return; }
            content = new OverviewSurface(model, command =>
            {
                if (command == "resources") Route("web:resources");
                else if (command != null) Route(command);
            });
        }
        else if (id == "archive") content = new NativeSessions(site.Root, sessionKey!, Close, More, -2) { PickOwner = DialogOwner };
        else if (id == "sessions")
        {
            if (sample) title = "项目工作台    /    示例";
            content = sample ? new NativeSessions(site.Root, sessionKey!, Close, More, action![^1] - '0') :
                new NativeSessions(site.Root, sessionKey!, Close, More);
        }
        else if (id is "apps" or "organizer" or "dock")
        {
            var page = new PageRevision();
            var apps = new NativeApps(id, (method, args) => LocalRequest(id, page, method, args),
                command => Route(command == "home" && owner.Islands ? "overview" : command));
            apps.SetInstalled(overview.Installed);
            content = apps;
        }
        else if (id == "extensions") content = new NativeExtensions(preferences, More);
        else if (id == "software")
        {
            var page = new PageRevision();
            content = new NativeSoftware((method, args) => LocalRequest(id, page, method, args), More);
        }
        else if (id is "explain" or "translation") content = new NativeTutor(id, site.Root, TutorKey, More);
        else if (id == "music") content = new NativeMusic(preferences, More);
        else if (id == "monitor")
        {
            title = "资源监控";
            content = new NativeMonitor(Close, () => Route("web:resources"));
        }
        else
        {
            var card = new NativeCard(id, preferences, site.Root, sessionKey, id == "resources" ? () => Route("monitor") : More);
            if (id == "focus") card.WorkspaceSaved += ReloadModel;
            content = card;
        }
        if (id != "library" && board.ContainsId("library")) board.RemoveTile("library");
        if (id == "sessions" && board.ContainsId("overview")) board.RemoveTile("overview");
        board.AddTile(id, title, content);
    }
}
