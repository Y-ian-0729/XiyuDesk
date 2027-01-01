using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

namespace XiyuDesk;

internal sealed record AppEntry(string Id, string Name, string Category);

// All calls, including Dispose, belong on the same STA thread. The web UI gets
// opaque IDs only. Neither a shell path nor an action is accepted from the UI.
internal sealed class AppCatalog : IDisposable
{
    internal sealed record Source(string Key, string Name, Action Open, Func<string?> Icon, Action Release);
    private readonly Func<IEnumerable<Source>> enumerate;
    private Dictionary<string, Source> apps = new(StringComparer.Ordinal);
    // UTF-16 data URLs can be larger than the PNG itself. Bound both the
    // retained payload and the number of entries (including failed lookups).
    private const int IconBytes = 768 * 1024, IconCount = 96;
    private readonly Dictionary<string, (string? Image, LinkedListNode<string> Node)> icons = new(StringComparer.Ordinal);
    private readonly LinkedList<string> usage = new();
    private int retained;
    private bool disposed;

    public AppCatalog() : this(EnumerateShell) { }
    internal AppCatalog(Func<IEnumerable<Source>> enumerate) => this.enumerate = enumerate;

    public AppEntry[] Scan()
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        var next = new Dictionary<string, Source>(StringComparer.Ordinal);
        var entries = new List<AppEntry>();
        try
        {
            foreach (var app in enumerate())
            {
                var name = app.Name.Trim();
                if (name.Length is 0 or > 256 || name.Any(char.IsControl) || string.IsNullOrWhiteSpace(app.Key))
                {
                    app.Release();
                    continue;
                }
                var id = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(app.Key))).ToLowerInvariant();
                if (!next.TryAdd(id, app))
                {
                    app.Release();
                    continue;
                }
                entries.Add(new(id, name, Category(name)));
            }
        }
        catch
        {
            foreach (var source in next.Values) source.Release();
            throw;
        }

        foreach (var source in apps.Values) source.Release();
        apps = next;
        ClearIcons();
        return entries.OrderBy(a => a.Name, StringComparer.CurrentCultureIgnoreCase)
            .ThenBy(a => a.Id, StringComparer.Ordinal).ToArray();
    }

    public string? Icon(string id)
    {
        if (string.IsNullOrEmpty(id) || !apps.TryGetValue(id, out var app)) return null;
        if (icons.TryGetValue(id, out var cached))
        {
            usage.Remove(cached.Node);
            usage.AddLast(cached.Node);
            return cached.Image;
        }
        string? image;
        try { image = app.Icon(); }
        catch (Exception ex) when (ex is ExternalException or ArgumentException or InvalidCastException)
        {
            image = null;
        }
        int length = image?.Length ?? 0;
        if (length > IconBytes / sizeof(char)) return image;
        int bytes = length * sizeof(char);
        while ((icons.Count >= IconCount || retained + bytes > IconBytes) && usage.First is { } oldest)
        {
            usage.RemoveFirst();
            if (icons.Remove(oldest.Value, out var prior)) retained -= (prior.Image?.Length ?? 0) * sizeof(char);
        }
        icons.Add(id, (image, usage.AddLast(id)));
        retained += bytes;
        return image;
    }

    private void ClearIcons()
    {
        icons.Clear();
        usage.Clear();
        retained = 0;
    }

    public bool Launch(string id)
    {
        if (string.IsNullOrEmpty(id) || !apps.TryGetValue(id, out var app)) return false;
        try
        {
            app.Open();
            return true; // The shell accepted the request. The app may still fail to start.
        }
        catch (Exception ex) when (ex is ExternalException or InvalidOperationException or UnauthorizedAccessException)
        {
            return false;
        }
    }

    public void Dispose()
    {
        disposed = true;
        foreach (var source in apps.Values) source.Release();
        apps.Clear();
        ClearIcons();
    }

    private static string Category(string name)
    {
        bool Has(params string[] words) => words.Any(word => name.Contains(word, StringComparison.OrdinalIgnoreCase));
        if (Has("开发", "编程", "终端", "代码", "编译", "Visual Studio", "DevTools", "Docker", "GitHub", "Git Bash", "JetBrains",
            "PyCharm", "Python", "Android Studio", "Codex", "Eclipse", "IntelliJ", "Postman", "Terminal", "PowerShell", "Node.js"))
            return "开发工具";
        if (Has("浏览器", "网盘", "下载", "Browser", "Chrome", "Safari", "Firefox", "Edge", "Opera", "OneDrive", "Dropbox", "VPN"))
            return "浏览网络";
        if (Has("影音", "影视", "剪辑", "剪映", "视频", "电影", "音乐", "照片", "相机", "绘图", "画图", "图片", "播放器",
            "音频", "录音", "直播", "摄影", "Photos", "Media", "Video", "Music", "Spotify", "Adobe", "Photoshop", "Illustrator",
            "Blender", "Premiere", "CapCut", "OBS Studio", "DaVinci", "VLC", "Figma", "Camera", "Paint"))
            return "影音创作";
        if (Has("游戏", "娱乐", "掌机", "Game", "Steam", "Xbox", "Battle.net", "Ubisoft", "Minecraft"))
            return "游戏娱乐";
        if (Has("聊天", "微信", "钉钉", "飞书", "会议", "通讯", "邮件", "邮箱", "WeChat", "QQ", "DingTalk", "Zoom", "Slack",
            "Teams", "Skype", "Discord", "Telegram", "WhatsApp", "Outlook", "Mail"))
            return "社交通讯";
        if (Has("办公", "学习", "文档", "日历", "阅读", "笔记", "便笺", "记事本", "词典", "翻译", "教育", "课程", "日程",
            "Office", "Word", "Excel", "PowerPoint", "OneNote", "Notepad", "WPS", "Notion", "Obsidian", "PDF", "DeepSeek", "ChatGPT"))
            return "办公学习";
        if (Has("系统", "设置", "计算器", "管理器", "任务管理", "控制面板", "资源管理", "安全", "驱动", "截图", "工具",
            "压缩", "更新", "命令提示符", "时钟", "Windows", "Settings", "Utility", "Tools", "Calculator", "Manager",
            "Explorer", "Security", "Update", "7-Zip", "WinRAR"))
            return "系统工具";
        return "其他应用";
    }

    private static IEnumerable<Source> EnumerateShell()
    {
        object? shell = null, folder = null, items = null;
        try
        {
            var type = Type.GetTypeFromProgID("Shell.Application", throwOnError: true)!;
            shell = Activator.CreateInstance(type)!;
            folder = ((dynamic)shell).NameSpace("shell:AppsFolder");
            if (folder == null) throw new InvalidOperationException("无法访问 Windows 应用列表。");
            items = ((dynamic)folder).Items();
            int count = ((dynamic)items).Count;
            for (var i = 0; i < count; i++)
            {
                Source? source;
                try { source = ReadItem(items, i); }
                catch (COMException) { continue; } // One stale shortcut must not break the scan.
                if (source != null) yield return source;
            }
        }
        finally
        {
            Release(items);
            Release(folder);
            Release(shell);
        }
    }

    private static Source? ReadItem(object items, int index)
    {
        object? raw = ((dynamic)items).Item(index);
        if (raw == null) return null;
        bool retained = false;
        try
        {
            dynamic item = raw;
            if ((bool)item.IsFolder) return null;
            string? key = item.Path, name = item.Name;
            if (key == null || name == null) return null;
            var source = new Source(key, name, () => item.InvokeVerb(), () => ReadIcon(raw), () => Release(raw));
            retained = true;
            return source;
        }
        finally
        {
            if (!retained) Release(raw);
        }
    }

    private static void Release(object? value)
    {
        if (value != null && Marshal.IsComObject(value)) Marshal.ReleaseComObject(value);
    }

    // Ask Explorer for an icon, never a document thumbnail. A packaged app can
    // have no executable path available to the current user.
    private static string? ReadIcon(object item)
    {
        const uint iconOnly = 0x04;
        nint pidl = 0, handle = 0;
        IShellItemImageFactory? factory = null;
        try
        {
            var iid = typeof(IShellItemImageFactory).GUID;
            if (SHGetIDListFromObject(item, out pidl) < 0 || pidl == 0 ||
                SHCreateItemFromIDList(pidl, in iid, out factory) < 0 || factory == null ||
                factory.GetImage(new Size(64, 64), iconOnly, out handle) < 0 || handle == 0)
                return null;
            using var bitmap = Image.FromHbitmap(handle);
            using var stream = new MemoryStream();
            if (bitmap.PixelFormat == PixelFormat.Format32bppRgb)
            {
                // FromHbitmap marks the shell's premultiplied BGRA data as RGB.
                var area = new Rectangle(Point.Empty, bitmap.Size);
                var bits = bitmap.LockBits(area, ImageLockMode.ReadOnly, bitmap.PixelFormat);
                try
                {
                    using var alpha = new Bitmap(area.Width, area.Height, bits.Stride,
                        PixelFormat.Format32bppPArgb, bits.Scan0);
                    alpha.Save(stream, ImageFormat.Png);
                }
                finally { bitmap.UnlockBits(bits); }
            }
            else bitmap.Save(stream, ImageFormat.Png);
            return "data:image/png;base64," + Convert.ToBase64String(stream.GetBuffer(), 0, checked((int)stream.Length));
        }
        finally
        {
            if (handle != 0) DeleteObject(handle);
            Release(factory);
            if (pidl != 0) Marshal.FreeCoTaskMem(pidl);
        }
    }

    [ComImport, Guid("BCC18B79-BA16-442F-80C4-8A59C30C463B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItemImageFactory
    {
        [PreserveSig] int GetImage(Size size, uint flags, out nint bitmap);
    }

    [DllImport("shell32.dll", ExactSpelling = true)]
    private static extern int SHGetIDListFromObject([MarshalAs(UnmanagedType.IUnknown)] object item, out nint pidl);

    [DllImport("shell32.dll", ExactSpelling = true)]
    private static extern int SHCreateItemFromIDList(nint pidl, in Guid iid,
        [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory? factory);

    [DllImport("gdi32.dll", ExactSpelling = true)]
    private static extern bool DeleteObject(nint handle);
}
