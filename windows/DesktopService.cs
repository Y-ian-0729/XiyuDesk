using System.Collections.Concurrent;
using System.Text.Json;

namespace XiyuDesk;

// Shell items belong to a single STA. Keep scans and file operations off the UI thread
// and serialize mutations so two clicks cannot consume the same preview simultaneously.
internal sealed class DesktopService : IDisposable
{
    private sealed record Job(DesktopRequest Request, TaskCompletionSource<string> Reply);
    private readonly BlockingCollection<Job> jobs = new(32);
    private readonly Thread worker;
    private int disposed;

    private readonly string local;
    private readonly Func<string> desktopPath;
    private readonly Func<AppCatalog> createCatalog;

    public DesktopService() : this(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        () => Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
        () => new AppCatalog()) { }

    // Only native code supplies these dependencies. Web messages never select a directory.
    internal DesktopService(string local, Func<string> desktopPath, Func<AppCatalog> createCatalog)
    {
        this.local = local;
        this.desktopPath = desktopPath;
        this.createCatalog = createCatalog;
        worker = new Thread(Work) { IsBackground = true, Name = "XiyuDesk desktop services" };
        worker.SetApartmentState(ApartmentState.STA);
        worker.Start();
    }

    public Task<string> Handle(DesktopRequest request)
    {
        var reply = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        if (!jobs.TryAdd(new Job(request, reply)))
            reply.SetResult(Error(request.Id, "桌面操作正在排队，请稍后重试。"));
        return reply.Task;
    }

    private static string Error(string id, string error) => JsonSerializer.Serialize(new { id, error });
    private static string Hint(string method) => method switch
    {
        "apps.launch" => "启动失败，请刷新应用库后重试。",
        "apps.list" => "无法获取应用列表，请刷新后重试。",
        "apps.icon" => "图标暂不可用。",
        "background.save" => "背景偏好保存失败，请检查本机写入权限。",
        "background.load" => "无法读取背景偏好，请使用自动模式。",
        "widgets.save" => "组件数据保存失败，请检查本机写入权限。",
        "widgets.load" => "无法读取组件数据，已保留原文件。",
        "market.save" => "主题与扩展保存失败，请检查本机写入权限及空间。",
        "market.load" => "无法读取主题与扩展，已保留原文件。",
        "personal.save" => "个人组件保存失败，请检查版本、写入权限与空间。",
        "personal.load" => "无法读取个人组件，原有数据已保留。",
        "system.sample" => "系统资源暂不可用。",
        "workspace.save" => "工作台偏好保存失败，请检查本机写入权限。",
        "workspace.load" => "无法读取工作台偏好，已使用默认设置。",
        "dock.save" => "Dock 设置保存失败，请检查本机写入权限。",
        "dock.load" => "无法读取 Dock 设置，已使用默认布局。",
        _ => "未能完成桌面操作，请检查文件状态并刷新预览。"
    };

    private void Work()
    {
        var settings = new DockSettings(Path.Combine(local, "XiyuDesk"));
        var window = new WindowSettings(Path.Combine(local, "XiyuDesk"));
        using var resources = new SystemResources();
        using var catalog = createCatalog();
        DesktopOrganizer? organizer = null;
        DesktopOrganizer Organizer() => organizer ??= new DesktopOrganizer(
            desktopPath(),
            Path.Combine(local, "XiyuDesk", "Organizer"));
        foreach (var (request, reply) in jobs.GetConsumingEnumerable())
        {
            if (jobs.IsAddingCompleted)
            {
                reply.TrySetCanceled();
                continue;
            }
            try
            {
                var p = request.Params;
                object? result = request.Method switch
                {
                    "apps.list" => catalog.Scan(),
                    "apps.icon" => catalog.Icon(p.GetProperty("id").GetString()!),
                    "apps.launch" => catalog.Launch(p.GetProperty("id").GetString()!),
                    "background.load" => window.LoadBackground(),
                    "background.save" => window.SaveBackground(p),
                    "system.sample" => resources.Sample(),
                    "widgets.load" when local.Length > 0 => window.LoadWidgets(),
                    "widgets.save" when local.Length > 0 => window.SaveWidgets(p),
                    "market.load" when local.Length > 0 => window.LoadMarket(),
                    "market.save" when local.Length > 0 => window.SaveMarket(p),
                    "personal.load" when local.Length > 0 => window.LoadPersonal(p),
                    "personal.save" when local.Length > 0 => window.SavePersonal(p),
                    "workspace.load" when local.Length > 0 => window.LoadWorkspace(),
                    "workspace.save" when local.Length > 0 => window.SaveWorkspace(p),
                    "dock.load" when local.Length > 0 => settings.Load(),
                    "dock.save" when local.Length > 0 => settings.Save(p.Deserialize<DockLayout>(DesktopRequest.Json)!),
                    "organize.preview" when local.Length > 0 => Organizer().Preview(),
                    "organize.apply" when local.Length > 0 => Organizer().Apply(p.GetProperty("token").GetString()!,
                        p.GetProperty("ids").Deserialize<string[]>()!),
                    "organize.undo" when local.Length > 0 => Organizer().Undo(p.GetProperty("token").GetString()!),
                    _ => throw new InvalidDataException()
                };
                reply.SetResult(JsonSerializer.Serialize(new { request.Id, result }, DesktopRequest.Json));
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
        jobs.CompleteAdding();
        if (worker.Join(TimeSpan.FromSeconds(2))) jobs.Dispose();
    }
}
