using System.Text.Json;
using System.Text.Json.Nodes;

namespace XiyuDesk;

internal sealed partial class Workbench
{
    private NativeBoard? board;
    internal string? MarketToken, TutorKey;
    private bool mountingBoard, warnedLayout, changingMount;
    private bool Background => motion.Hint(Visible, WindowState == FormWindowState.Minimized, layer?.Paused == true).paused;

    private bool solidBoard;
    private bool ShowBackdrop => board?.Islands == true && (layer == null || (solidBoard && backdrop != null));
    private long navigation;

    private void ClipDesktop()
    {
        if (IsDisposed || Disposing) return;
        board?.SetPinned(layer != null);
        // SetWindowRgn limits both drawing and input. The desktop owns every
        // hole, including the initial mouse-down of an icon selection rectangle.
        if (layer != null && board is { Islands: true } && !ShowBackdrop) Region = board.IslandsRegion();
        else if (Region != null) Region = null;
        SendMotionHint();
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
                    if (CurrentScreen is { } observed && observed.Id == overview.DisplayId)
                        preferences.ObserveDisplay(observed);
                    text = preferences.NativeText(overview.DisplayId);
                    saved = text != null ? JsonSerializer.Deserialize<NativeLayout>(text, NativeLayout.Options) :
                        preferences.LegacyBoard(overview.DisplayId, overview.Installed);
                }
                catch (Exception ex) when (SettingError(ex)) { LayoutWarning(); }
                if (restoreOnly && saved is not { Active: true }) return;
            }
            var view = new NativeBoard(preferences, overview.DisplayId, NativeRoute, ClipDesktop, LayoutWarning, islands, text);
            board = view;
            if (islands)
            {
                backdrop?.Attach(view);
                view.SceneChanged += _ => { backdrop?.Reload(); ReloadModel(); };
                view.Paint += (_, e) =>
                {
                    if (ShowBackdrop) backdrop?.Draw(e.Graphics, view.ClientRectangle, e.ClipRectangle);
                };
            }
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
        if (overview != null && !closing) backdrop?.Attach(overview);
        ClipDesktop();
        current.Dispose();
        if (overview == null || closing) return;
        ReloadModel();
        overview.SetCovered(false);
        overview.SetPaused(Background);
        ActiveControl = overview;
    }

    private void ReloadModel()
    {
        if (overview == null || preferences == null) return;
        var screen = CurrentScreen;
        if (board != null && board.DisplayId != screen?.Id) return;
        var model = ModelFor(screen, board?.Islands == true);
        if (model == null) return;
        overview.SwitchScreen(model);
        (board?.Item("overview") as OverviewSurface)?.SwitchScreen(model);
    }

    private void InstalledChanged(string[] ids)
    {
        foreach (var w in OwnerWindow.Windows().ToArray()) w.UpdateInstalled(ids);
    }

    private void UpdateInstalled(string[] ids)
    {
        if (overview == null || homeSeed == null || overview.Installed.SetEquals(ids)) return;
        var seed = JsonNode.Parse(homeSeed)!.AsObject();
        seed["components"] = JsonSerializer.SerializeToNode(ids);
        homeSeed = seed.ToJsonString();
        overview.UpdateInstalled(ids);
        (board?.Item("overview") as OverviewSurface)?.UpdateInstalled(ids);
        ReloadModel();
        UpdateRuntime();
        if (board == null) return;
        board.SetInstalled(ids);
        if (board.Islands) backdrop?.Attach(board);
        ClipDesktop();
        foreach (var id in board.Ids.ToArray())
        {
            if (board.Item(id) is NativeApps apps) apps.SetInstalled(ids);
            if (NativeCatalog.Resident(id) && !ids.Contains(id) && board.CanRemove(id)) board.RemoveTile(id);
        }
    }

    private bool NativeBusy()
    {
        if (personalLinks?.Busy != true && studioRuntime?.Busy != true && (board == null || board.CanLeave &&
            board.Item("sessions") is not NativeSessions { Connected: true })) return false;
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
        CloseBoard(true);
    }

    private async Task<JsonElement> LocalRequest(string source, PageRevision page, string method, object args)
    {
        var raw = JsonSerializer.Serialize(new { id = Guid.NewGuid().ToString(), ticket, method, @params = args });
        var request = DesktopRequest.Read(raw, site.Root.AbsoluteUri, site, ticket) ?? throw new InvalidDataException();
        string? directory = null;
        if (method == "downloads.pick")
        {
            if (choosing || closing) throw new InvalidOperationException();
            choosing = true;
            try
            {
                using var detached = DialogOwner();
                directory = DownloadFolders.Choose(detached ?? this);
            }
            finally { choosing = false; }
        }
        using var reply = JsonDocument.Parse(await SharedService.Handle(request with { Page = page, ChosenFolder = directory }));
        if (!reply.RootElement.TryGetProperty("result", out var result))
            throw new InvalidOperationException(reply.RootElement.GetProperty("error").GetString());
        if (method == "dock.save" && board != null)
            foreach (var id in new[] { "apps", "dock" })
                if (source != id && board.Item(id) is NativeApps apps) apps.ReloadDock();
        return result.Clone();
    }

    private bool InUse(string id) => board?.ContainsId(id) == true ||
        id == "resources" && (overview?.Monitoring == true || board?.ContainsId("monitor") == true ||
            board?.Item("overview") is OverviewSurface { Monitoring: true }) ||
        id == "dock" && board?.ContainsId("apps") == true ||
        id == "crossScreen" && OwnerWindow.mode.Enabled ||
        id is "software" or "studio" && studioRuntime?.Busy == true ||
        id is "moyi" or "kmp" && personalLinks?.Busy == true ||
        id == "designer" && board?.Editing == true;

    private async Task<NativeBackend.Endpoint> ConnectLocal()
    {
        if (Backend != null)
        {
            try { return await Backend.Get(); }
            catch (Exception e) when (e is not OutOfMemoryException)
            { throw new IOException("本地服务暂时无法启动。", e); }
        }
        if (sessionKey == null || MarketToken == null) throw new IOException();
        return new(site.Root.AbsoluteUri, sessionKey, MarketToken, TutorKey, CommunityKey, LiveKey);
    }

    private async void ConnectPanel(string action)
    {
        var expected = board;
        long revision = navigation;
        try
        {
            var endpoint = await ConnectLocal();
            if (revision == navigation && board == expected && !parked) OpenNative(action, endpoint);
        }
        catch (IOException)
        {
            if (revision == navigation && !closing && !IsDisposed) Warn("本地服务未连接", "请检查运行库和组件目录后重试。");
        }
    }

    private void NativeRoute(string? action)
    {
        navigation++;
        OpenNative(action, null);
    }

    private void OpenNative(string? action, NativeBackend.Endpoint? endpoint)
    {
        if (overview == null || closing || IsDisposed || preferences == null) return;
        if (action == "pin") { if (layer == null) Pin(); else Unpin(); return; }
        if (action == "home") { ReturnOverview(); return; }
        if (action == "islands")
        {
            if (board is { Islands: true })
            {
                if (board.Item("library") is NativeLibrary { Busy: false }) board.RemoveTile("library");
                board.Raise("bar");
                return;
            }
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
            if (board.Islands || key == "settings" && board.Ids.Count() > 1)
            {
                board.RemoveTile(key);
                CheckOverviewScreen();
            }
            else ReturnOverview();
            return;
        }

        bool sample = action is "project0" or "project1" or "project2" or "project3";
        string id = action switch
        {
            "goSync" => "sessions", "import" => "archive",
            "packs" or "widgets" or "components" => "library",
            "layout" => "designer", "backdrop" => "wallpaper",
            "slot0" or "slot1" or "slot2" => "scenes",
            _ when sample => "sessions",
            "commands" or "search" or "peek" or "rail" or null => "settings",
            _ => action
        };
        if (NativeCatalog.Titles.ContainsKey(id))
        {
            if (!sample && !overview.Installed.Contains(id) && !(id == "apps" && overview.Installed.Contains("dock")))
            { NativeRoute("library"); return; }
        }
        else if (id is not ("library" or "overview" or "monitor" or "live" or "settings")) return;
        bool remote = id is "library" or "live" ||
            id == "market" && !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("XIYU_MARKET_URL"));
        if (remote && endpoint == null) { ConnectPanel(action!); return; }
        var root = endpoint?.Site.Root ?? site.Root;
        if (board?.Item("library") is NativeLibrary { Busy: true } && id != "library") return;
        if (id is "designer" or "scenes" or "market" or "wallpaper" or "studio" or "crossScreen")
        {
            if (board?.Islands != true) NativeRoute("islands");
            if (board?.Islands != true) return;
            if (board.ContainsId("library")) board.RemoveTile("library");
            if (id == "designer") { board.OpenDesigner(); return; }
            if (id == "scenes")
            {
                if (action is "slot0" or "slot1" or "slot2") board.SwitchScene(action[^1] - '0');
                else board.OpenScenes();
                return;
            }
        }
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
        void More() { if (board == owner) ShowOptions(owner, id); }
        Control content;
        string title = NativeCatalog.Titles.GetValueOrDefault(id, "工作台");
        if (id == "library")
        {
            title = "组件库    /    组件市场";
            content = new NativeLibrary(root, endpoint!.Market, Route,
                key => OwnerWindow.Windows().Any(w => w.InUse(key)), InstalledChanged);
        }
        else if (id == "overview")
        {
            title = "项目总览";
            var model = ModelFor(CurrentScreen, true);
            if (model == null) return;
            content = new OverviewSurface(model, command =>
            {
                if (command == "resources") Route("monitor");
                else if (command != null) Route(command);
            });
        }
        else if (id is "sessions" or "archive")
        {
            if (sample) title = "项目工作台    /    示例";
            var panel = new NativeSessions(Close, More, sample ? action![^1] - '0' : id == "archive" ? -2 : -1)
            {
                NativeReads = Backend != null && !sample && id == "sessions"
            };
            if (id == "archive") panel.PickOwner = DialogOwner;
            if (id == "sessions" && !sample) panel.ResolveService = async lease =>
            {
                var ep = await ConnectLocal();
                if (panel.IsDisposed || lease.IsDisposed) throw new OperationCanceledException();
                Backend?.Watch(lease);
                return (ep.Site.Root, ep.Sync);
            };
            content = panel;
        }
        else if (id is "apps" or "organizer" or "dock")
        {
            var page = new PageRevision();
            var apps = new NativeApps(id, (method, args) => LocalRequest(id, page, method, args),
                command => Route(command == "home" && owner.Islands ? "overview" : command));
            apps.SetInstalled(overview.Installed);
            content = apps;
        }
        else if (id == "settings")
        {
            title = "快速访问    /    个性化";
            content = Options(owner, action ?? "commands");
        }
        else if (id == "live")
        {
            if (endpoint?.Live == null) return;
            title = "DSH   /   独立任务";
            content = new NativeLive(root, endpoint.Live);
        }
        else if (id == "crossScreen") content = new ScreenPanel(this);
        else if (id == "wallpaper") content = new NativeWallpaper(preferences, DialogOwner, VisualChanged)
            { DisplayId = overview.DisplayId, ActiveScene = () => owner.ActiveScene };
        else if (id == "market") content = new NativeThemes(preferences, DialogOwner, VisualChanged, overview.DisplayId)
            {
                Capture = owner.Islands ? owner.CaptureTheme : null, Apply = owner.Islands ? owner.ApplyTheme : null, ActiveScene = () => owner.ActiveScene,
                CommunityRoot = endpoint?.Site.Root, CommunityKey = endpoint?.Community
            };
        else if (id == "studio") content = new NativeStudio(studioRuntime!, false);
        else if (id == "extensions") content = new NativeExtensions(preferences, More);
        else if (id == "software")
        {
            var page = new PageRevision();
            content = new NativeSoftware((method, args) => LocalRequest(id, page, method, args), More);
        }
        else if (id is "explain" or "translation")
        {
            var tutor = new NativeTutor(id, site.Root, TutorKey, More);
            if (Backend != null) tutor.ConnectService = async () =>
            {
                var ep = await ConnectLocal();
                if (ep.Tutor == null || tutor.IsDisposed) throw new IOException();
                Backend.Watch(tutor);
                return (ep.Site.Root, ep.Tutor);
            };
            content = tutor;
        }
        else if (id == "music") content = new NativeMusic(preferences, More);
        else if (id == "monitor")
        {
            title = "资源监控";
            content = new NativeMonitor(Close, More);
        }
        else
        {
            var card = new NativeCard(id, preferences, site.Root, sessionKey, id == "resources" ? () => Route("monitor") : More);
            if (id == "weather" && Backend != null) card.WeatherService = async lease =>
            {
                var ep = await ConnectLocal();
                Backend.Watch(lease);
                return (ep.Site.Root, ep.Sync);
            };
            if (id == "focus") card.WorkspaceSaved += ReloadModel;
            content = card;
        }
        if (id != "library" && board.ContainsId("library")) board.RemoveTile("library");
        if (id == "sessions" && board.ContainsId("overview")) board.RemoveTile("overview");
        if (Backend != null)
        {
            if (remote && content is NativeThemes themes) themes.ResolveCommunity = async () =>
            {
                var ep = await ConnectLocal();
                return (ep.Site.Root, ep.Community);
            };
            if (content is NativeLibrary library) library.ResolveService = async () =>
            {
                var ep = await ConnectLocal();
                return (ep.Site.Root, ep.Market);
            };
            if (remote) Backend.Watch(content);
        }
        board.AddTile(id, title, content);
    }
    private void VisualChanged()
    {
        foreach (var w in OwnerWindow.Windows().ToArray())
        {
            w.ReloadModel();
            (w.board?.Item("extensions") as NativeExtensions)?.RegistryChanged();
            w.backdrop?.Reload();
            w.board?.Invalidate();
            w.overview?.Invalidate();
        }
    }
}
