using System.Collections.Concurrent;
using System.Text.Json;

namespace XiyuDesk;

// Created per page navigation by the native host. Used exclusively by the
// shared STA to reject writes based on an out-of-date view of another screen.
internal sealed class PageRevision
{
    private readonly Dictionary<string, long> reads = [];
    private readonly HashSet<string> displays = [];

    internal void Observe(string id) => displays.Add(id);

    internal string? Key(DesktopRequest request)
    {
        if (!request.Method.EndsWith(".load", StringComparison.Ordinal) &&
            !request.Method.EndsWith(".save", StringComparison.Ordinal)) return null;
        var name = request.Method[..^5];
        if (name == "personal") return name + ":" + WindowSettings.PersonalFile(request.Params);
        if (name != "display") return name;
        var id = request.Params.GetProperty("id").GetString();
        if (id == null || !displays.Contains(id) || (request.BoundDisplay != null && id != request.BoundDisplay))
            throw new InvalidDataException();
        return name + ":" + id;
    }

    internal bool Outdated(string key, long current) => reads.GetValueOrDefault(key) != current;
    internal void Seen(string key, long current) => reads[key] = current;
}

// Shell items belong to a single STA. Keep scans and file operations off the UI thread
// and serialize mutations so two clicks cannot consume the same preview simultaneously.
internal sealed class DesktopService : IDisposable
{
    private sealed record Job(DesktopRequest Request, TaskCompletionSource<string> Reply);
    private readonly BlockingCollection<Job> jobs = new(96);
    private readonly Thread worker;
    private int disposed;
    private readonly SystemPlayers players;
    private readonly SemaphoreSlim playerSlots = new(8);
    private readonly Lazy<MetricRequests> metrics = new(() => new());
    private readonly CancellationTokenSource stopping = new();

    private readonly string local;
    private readonly Func<string> desktopPath;
    private readonly Func<AppCatalog> createCatalog;

    public DesktopService() : this(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        () => Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
        () => new AppCatalog()) { }

    // Only native code supplies these dependencies. Web messages never select a directory.
    internal DesktopService(string local, Func<string> desktopPath, Func<AppCatalog> createCatalog,
        SystemPlayers? players = null)
    {
        this.players = players ?? new SystemPlayers();
        this.local = local;
        this.desktopPath = desktopPath;
        this.createCatalog = createCatalog;
        worker = new Thread(Work) { IsBackground = true, Name = "XiyuDesk desktop services" };
        worker.SetApartmentState(ApartmentState.STA);
        worker.Start();
    }

    public Task<string> Handle(DesktopRequest request)
    {
        if (request.Method is "system.apps" or "system.desk" or "system.hardware")
        {
            var sampler = metrics.Value;
            if (Volatile.Read(ref disposed) == 0) return sampler.Handle(request);
            sampler.Dispose();
            return Task.FromResult(Error(request.Id, "监控已停止。"));
        }
        // An unresponsive media session must not block the UI or the desktop
        // queue. WinRT requests run on the MTA pool with a bounded lifetime.
        if (request.Method is "player.list" or "player.sample" or "player.control")
        {
            if (!playerSlots.Wait(0)) return Task.FromResult(Error(request.Id, "播放器繁忙，请稍后重试。"));
            return Task.Run(async () =>
            {
                try
                {
                    using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stopping.Token);
                    timeout.CancelAfter(TimeSpan.FromSeconds(5));
                    timeout.Token.ThrowIfCancellationRequested();
                    var result = await players.Run(request, timeout.Token);
                    return JsonSerializer.Serialize(new { request.Id, result }, DesktopRequest.Json);
                }
                catch (Exception) { return Error(request.Id, Hint(request.Method)); }
                finally { playerSlots.Release(); }
            });
        }
        var reply = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        if (!jobs.TryAdd(new Job(request, reply)))
            reply.SetResult(Error(request.Id, "桌面操作正在排队，请稍后重试。"));
        return reply.Task;
    }

    private const string Stale = "其他窗口已更新此数据。请重新加载后再编辑，已保留磁盘版本。";
    private static string Error(string id, string error) => JsonSerializer.Serialize(new { id, error });
    private static string Hint(string method) => method switch
    {
        "apps.launch" => "启动失败，请刷新应用库后重试。",
        "ports.sample" => "没有可读的状态，请检查组件标识及本地软件是否就绪。",
        "ports.send" => "操作未提交，请检查软件状态。",
        "apps.list" => "无法获取应用列表，请刷新后重试。",
        "apps.icon" => "图标暂不可用。",
        "background.save" => "背景偏好保存失败，请检查本机写入权限。",
        "background.load" => "无法读取背景偏好，请使用自动模式。",
        "widgets.save" => "组件数据保存失败，请检查本机写入权限。",
        "widgets.load" => "无法读取组件数据，已保留原文件。",
        "studio.save" => "自动化配置未保存，请检查版本、写入权限和空间。",
        "studio.load" => "无法读取自动化配置，已保留原文件。",
        "downloads.pick" => "请选本机实体文件夹，最多授权 16 个，不支持磁盘根目录或目录链接。",
        "downloads.list" or "downloads.forget" => "无法更新下载文件夹授权，请检查本机权限。",
        "downloads.sample" or "downloads.open" => "目录不可用或已更换，请重新选择下载文件夹。",
        "player.list" => "无法读取系统媒体会话，请检查 Windows 媒体支持。",
        "player.sample" => "无法唯一识别此播放器，请在系统媒体列表重新选择，或关闭同源的多余播放窗口。",
        "player.control" => "播放器未确认操作，请核对播放状态和所选媒体源。",
        "packs.load" => "无法读取组件安装清单。已保留原文件，请检查版本与读取权限。",
        "packs.save" => "组件安装清单未保存。请检查版本和本机写入权限，稍后再试。",
        "market.save" => "主题与扩展保存失败，请检查本机写入权限及空间。",
        "market.load" => "无法读取主题与扩展，已保留原文件。",
        "personal.save" => "个人组件保存失败，请检查版本、写入权限与空间。",
        "personal.load" => "无法读取个人组件，原有数据已保留。",
        "system.sample" => "系统资源暂不可用。",
        "workspace.save" => "工作台偏好保存失败，请检查本机写入权限。",
        "display.current" => "暂时无法识别当前显示器。",
        "display.load" => "显示器布局不可用，已保留原文件。",
        "display.save" => "显示器布局未保存，请检查显示器、文件版本和写入权限。",
        "workspace.load" => "无法读取工作台偏好，已使用默认设置。",
        "dock.save" => "Dock 设置保存失败，请检查本机写入权限。",
        "dock.load" => "无法读取 Dock 设置，已使用默认布局。",
        _ => "未能完成桌面操作，请检查文件状态并刷新预览。"
    };

    private void Work()
    {
        Dictionary<string, long> revisions = [];
        var settings = new DockSettings(Path.Combine(local, "XiyuDesk"));
        var window = new WindowSettings(Path.Combine(local, "XiyuDesk"));
        var downloads = new DownloadFolders(window);
        using var resources = new SystemResources();
        using var catalog = createCatalog();
        DesktopOrganizer? organizer = null;
        DesktopOrganizer Organizer() => organizer ??= new DesktopOrganizer(
            desktopPath(),
            Path.Combine(local, "XiyuDesk", "Organizer"));
        foreach (var (request, reply) in jobs.GetConsumingEnumerable())
        {
            // Finish queued local saves on shutdown. Never replay shell actions.
            if (jobs.IsAddingCompleted && !request.Method.EndsWith(".save", StringComparison.Ordinal))
            {
                reply.TrySetCanceled();
                continue;
            }
            try
            {
                var p = request.Params;
                var key = request.Page?.Key(request);
                var writing = request.Method.EndsWith(".save", StringComparison.Ordinal);
                if (key != null && writing && request.Page!.Outdated(key, revisions.GetValueOrDefault(key)))
                {
                    reply.SetResult(Error(request.Id, Stale));
                    continue;
                }
                object? result = request.Method switch
                {
                    "ports.sample" => new WidgetPorts(local).Read(p.GetProperty("id").GetString()!),
                    "ports.send" => new WidgetPorts(local).Send(p),
                    "apps.list" => catalog.Scan(),
                    "apps.icon" => catalog.Icon(p.GetProperty("id").GetString()!),
                    "apps.launch" => catalog.Launch(p.GetProperty("id").GetString()!),
                    "background.load" => window.LoadBackground(),
                    "background.save" => window.SaveBackground(p),
                    "system.sample" => resources.Sample(),
                    "widgets.load" when local.Length > 0 => window.LoadWidgets(),
                    "widgets.save" when local.Length > 0 => window.SaveWidgets(p),
                    "studio.load" when local.Length > 0 => window.LoadStudio(),
                    "studio.save" when local.Length > 0 => window.SaveStudio(p),
                    "downloads.pick" when local.Length > 0 => downloads.Pick(request.ChosenFolder),
                    "downloads.list" when local.Length > 0 => downloads.List(),
                    "downloads.sample" when local.Length > 0 => downloads.Sample(p.GetProperty("id").GetString()!),
                    "downloads.open" when local.Length > 0 => downloads.Open(p.GetProperty("id").GetString()!),
                    "downloads.forget" when local.Length > 0 => downloads.Forget(p.GetProperty("id").GetString()!),
                    "packs.load" when local.Length > 0 => window.LoadPacks(),
                    "packs.save" when local.Length > 0 => window.SavePacks(p),
                    "market.load" when local.Length > 0 => window.LoadMarket(),
                    "market.save" when local.Length > 0 => window.SaveMarket(p),
                    "personal.load" when local.Length > 0 => window.LoadPersonal(p),
                    "personal.save" when local.Length > 0 => window.SavePersonal(p),
                    "workspace.load" when local.Length > 0 => window.LoadWorkspace(),
                    "display.current" when local.Length > 0 => window.ObserveDisplay(request.Display),
                    "display.load" when local.Length > 0 => window.LoadDisplay(p),
                    "display.save" when local.Length > 0 => window.SaveDisplay(p),
                    "workspace.save" when local.Length > 0 => window.SaveWorkspace(p),
                    "dock.load" when local.Length > 0 => settings.Load(),
                    "dock.save" when local.Length > 0 => settings.Save(p.Deserialize<DockLayout>(DesktopRequest.Json)!),
                    "organize.preview" when local.Length > 0 => Organizer().Preview(),
                    "organize.apply" when local.Length > 0 => Organizer().Apply(p.GetProperty("token").GetString()!,
                        p.GetProperty("ids").Deserialize<string[]>()!),
                    "organize.undo" when local.Length > 0 => Organizer().Undo(p.GetProperty("token").GetString()!),
                    _ => throw new InvalidDataException()
                };
                if (result is DisplayLayouts.Info info) request.Page?.Observe(info.Id);
                if (key != null)
                {
                    var current = revisions.GetValueOrDefault(key);
                    if (writing) revisions[key] = ++current;
                    request.Page!.Seen(key, current);
                }
                reply.SetResult(JsonSerializer.Serialize(new { request.Id, result }, DesktopRequest.Json));
            }
            catch (WindowSettings.PackConflict)
            {
                reply.SetResult(Error(request.Id, Stale));
            }
            catch (Exception)
            {
                // Never forward file paths, command lines, COM errors or exception dumps.
                reply.SetResult(Error(request.Id, Hint(request.Method)));
            }
        }
    }

    public void Dispose()
    {
        if (Interlocked.Exchange(ref disposed, 1) != 0) return;
        if (metrics.IsValueCreated) metrics.Value.Dispose();
        stopping.Cancel();
        stopping.Dispose();
        jobs.CompleteAdding();
        if (worker.Join(TimeSpan.FromSeconds(2))) jobs.Dispose();
    }
}
