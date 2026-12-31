using System.ComponentModel;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace XiyuDesk;

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        if (LocalSite.Parse(args) is not { } site)
        {
            MessageBox.Show("请传入本地服务地址，格式为 http://127.0.0.1:端口/", "汐屿桌面",
                MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 2;
        }

        var token = Environment.GetEnvironmentVariable("XIYU_DESKTOP_TOKEN");
        Environment.SetEnvironmentVariable("XIYU_DESKTOP_TOKEN", null);
        using var window = new Workbench(site, token);
        Application.Run(window);
        return 0;
    }
}

internal sealed class Workbench : Form
{
    private readonly WebView2 browser = new() { Dock = DockStyle.Fill, AllowExternalDrop = false };
    private readonly ToolStripMenuItem attach = new("固定到桌面（实验）") { Enabled = false };
    private readonly ToolStripMenuItem detach = new("还原普通窗口") { Enabled = false };
    private readonly ContextMenuStrip menu = new();
    private readonly NotifyIcon tray;
    private DesktopLayer? layer;
    private readonly LocalSite site;

    private readonly string? ticket;
    private DesktopService? desktop;
    private ulong navigation;

    public Workbench(LocalSite site, string? token)
    {
        this.site = site;
        ticket = DesktopRequest.Token(token) ? token : null;
        Text = "汐屿桌面";
        BackColor = Color.FromArgb(10, 23, 43);
        StartPosition = FormStartPosition.CenterScreen;
        var area = Screen.PrimaryScreen?.WorkingArea.Size ?? new Size(1280, 800);
        ClientSize = new Size(Math.Min(1440, area.Width * 9 / 10), Math.Min(900, area.Height * 9 / 10));
        MinimumSize = new Size(640, 420);
        Controls.Add(browser);

        attach.Click += (_, _) => Pin();
        detach.Click += (_, _) => Unpin();
        menu.Items.Add(attach);
        menu.Items.Add(detach);
        menu.Items.Add("重新加载", null, (_, _) => browser.CoreWebView2?.Navigate(site.Root.AbsoluteUri));
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("退出汐屿", null, (_, _) => Close());
        tray = new NotifyIcon
        {
            Icon = SystemIcons.Application,
            ContextMenuStrip = menu,
            Text = "汐屿桌面 · 右键切换桌面层或普通窗口",
            Visible = true
        };
        tray.DoubleClick += (_, _) => Unpin();
        Shown += InitializeBrowser;
    }

    private async void InitializeBrowser(object? sender, EventArgs e)
    {
        try
        {
            var profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "XiyuDesk", "WebView2");
            var env = await CoreWebView2Environment.CreateAsync(userDataFolder: profile);
            if (IsDisposed) return;
            await browser.EnsureCoreWebView2Async(env);
            if (IsDisposed) return;
            var web = browser.CoreWebView2;
            web.Settings.AreHostObjectsAllowed = false;
            web.Settings.IsWebMessageEnabled = ticket != null;
            if (ticket != null) web.WebMessageReceived += OnRequest;
            web.Settings.AreDevToolsEnabled = false;
            web.Settings.AreDefaultContextMenusEnabled = false;
            web.Settings.IsPasswordAutosaveEnabled = false;
            web.Settings.IsGeneralAutofillEnabled = false;
            web.NavigationStarting += (_, args) =>
            {
                args.Cancel = args.Uri != site.Root.AbsoluteUri;
                if (!args.Cancel) navigation = args.NavigationId;
            };
            web.FrameNavigationStarting += (_, args) => args.Cancel = true;
            web.NewWindowRequested += (_, args) => args.Handled = true;
            web.LaunchingExternalUriScheme += (_, args) => args.Cancel = true;
            web.DownloadStarting += (_, args) => args.Cancel = true;
            web.PermissionRequested += (_, args) => args.State = CoreWebView2PermissionState.Deny;
            web.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All,
                CoreWebView2WebResourceRequestSourceKinds.All);
            web.WebResourceRequested += (_, args) =>
            {
                if (!site.AllowsResource(args.Request.Uri, args.ResourceContext == CoreWebView2WebResourceContext.Media))
                    args.Response = env.CreateWebResourceResponse(null, 403, "Forbidden", "");
            };
            web.NavigationCompleted += (_, args) =>
            {
                if (IsDisposed) return;
                attach.Enabled = args.IsSuccess && layer is null;
                Text = args.IsSuccess ? "汐屿桌面" : "本地服务未连接 · 请在托盘菜单重新加载";
            };
            web.Navigate(site.Root.AbsoluteUri);
        }
        catch (Exception) when (IsDisposed || Disposing) { }
        catch (Exception ex)
        {
            MessageBox.Show(this, "无法初始化工作台。请检查 WebView2 运行时。\n" + ex.Message,
                Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }

    private async void OnRequest(object? sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        if (IsDisposed || Disposing) return;
        var page = navigation;
        try
        {
            var request = DesktopRequest.Read(args.WebMessageAsJson, args.Source, site, ticket);
            if (request == null) return;
            if (layer != null && request.Method is not ("dock.load" or "apps.list" or "apps.icon")) return;
            desktop ??= new DesktopService();
            var reply = await desktop.Handle(request);
            if (!IsDisposed && !Disposing && navigation == page && browser.CoreWebView2?.Source == site.Root.AbsoluteUri)
                browser.CoreWebView2.PostWebMessageAsJson(reply);
        }
        catch (Exception ex) when (ex is OperationCanceledException or InvalidOperationException or
            System.Runtime.InteropServices.COMException) { }
    }

    private void Pin()
    {
        if (layer != null) return;
        if (MessageBox.Show(this, "是否把工作台放在桌面图标下方？此模式用于查看。双击托盘图标还原窗口后即可输入。",
                Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2)
            != DialogResult.Yes) return;
        try
        {
            WindowState = FormWindowState.Normal;
            layer = DesktopLayer.Attach(Handle);
            attach.Enabled = false;
            detach.Enabled = true;
        }
        catch (Win32Exception ex)
        {
            tray.ShowBalloonTip(4000, "固定失败，请使用普通窗口", ex.Message, ToolTipIcon.Warning);
        }
    }

    private void Unpin()
    {
        if (layer == null) return;
        try
        {
            layer.Restore();
            layer = null;
            attach.Enabled = true;
            detach.Enabled = false;
        }
        catch (Win32Exception ex)
        {
            tray.ShowBalloonTip(4000, "还原失败，可重试或退出汐屿", ex.Message, ToolTipIcon.Warning);
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            desktop?.Dispose();
            tray.Dispose();
            menu.Dispose();
        }
        base.Dispose(disposing);
    }
}
