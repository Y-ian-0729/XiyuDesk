using System.Net.Http;
using System.Text.Json;

namespace XiyuDesk;

// Both frontends use the same versioned, signed package store and revision checks.
internal sealed class NativeLibrary : UserControl
{
    private sealed record Package(string Version, int Size);
    private sealed record Status(Dictionary<string, Package> Installed, Dictionary<string, Package> Available,
        string Revision, string? Error);
    private HttpClient client;
    internal Func<Task<(Uri,string)>>? ResolveService = null;
    private readonly Action<string> open;
    private readonly Func<string, bool> active;
    private readonly Action<string[]> changed;
    private string? pendingRemoval;
    private readonly Label feedback;
    private readonly ListBox list;
    private readonly TextBox filter = new() { Dock = DockStyle.Top, MaxLength = 64, PlaceholderText = "查找组件" };
    private readonly Button launch, install, remove, refresh, full;
    private Status? status;
    internal bool Busy { get; private set; }
    internal bool Loaded => status != null && !Busy;
    private string? Selected => list.SelectedItem as string;

    internal NativeLibrary(Uri root, string token, Action<string> open, Func<string, bool> active, Action<string[]> changed)
    {
        this.open = open;
        this.active = active;
        this.changed = changed;
        client = Client(root, token);
        BackColor = Color.FromArgb(11, 26, 41);
        Padding = new(22, 12, 22, 14);
        list = new ListBox
        {
            Dock = DockStyle.Fill, DrawMode = DrawMode.OwnerDrawFixed, IntegralHeight = false,
            ItemHeight = 48, BackColor = BackColor, ForeColor = Color.White, BorderStyle = BorderStyle.None,
            AccessibleName = "桌面组件"
        };
        list.DrawItem += Row;
        list.SelectedIndexChanged += (_, _) => { pendingRemoval = null; Buttons(); };
        list.DoubleClick += (_, e) => Launch();
        list.KeyDown += (_, e) => { if (e.KeyCode == Keys.Enter) Launch(); };
        feedback = new Label { Dock = DockStyle.Top, Height = 52, ForeColor = NativeUi.Accent, TextAlign = ContentAlignment.MiddleLeft };
        var tools = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 46, Padding = new(0, 5, 0, 0) };
        launch = NativeUi.Button("打开组件", 108, Launch, true);
        install = NativeUi.Button("安装", 78, () => Change(false));
        remove = NativeUi.Button("卸载", 78, () => Change(true));
        refresh = NativeUi.Button("检查组件源", 115, () => _ = Run("refresh"));
        full = NativeUi.Button("系统桌面", 110, () => open("islands"));
        tools.Controls.AddRange([launch, install, remove, refresh, full]);
        filter.TextChanged += (_, _) => RefreshRows(Selected);
        Controls.AddRange([list, filter, feedback, tools]);
        Load += async (_, _) => await Run("status");
    }

    private static HttpClient Client(Uri root, string token)
    {
        var client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseProxy = false, UseCookies = false })
        {
            BaseAddress = root, Timeout = TimeSpan.FromSeconds(50), MaxResponseContentBufferSize = 128 * 1024
        };
        client.DefaultRequestHeaders.Add("Origin", root.GetLeftPart(UriPartial.Authority));
        client.DefaultRequestHeaders.Add("Sec-Fetch-Site", "same-origin");
        client.DefaultRequestHeaders.Add("X-Xiyu-Components", token);
        return client;
    }

    private void RefreshRows(string? selected)
    {
        if (status == null) return;
        var term = filter.Text.Trim();
        list.BeginUpdate();
        list.Items.Clear();
        foreach (string key in NativeCatalog.Titles.Keys.OrderByDescending(status.Installed.ContainsKey))
            if (key.Contains(term,StringComparison.OrdinalIgnoreCase) || NativeCatalog.Titles[key].Contains(term))
                list.Items.Add(key);
        list.SelectedIndex = list.Items.Count == 0 ? -1 : Math.Max(0,list.Items.IndexOf(selected ?? ""));
        list.EndUpdate();
        Buttons();
    }
    private void Launch()
    {
        if (launch.Enabled && Selected is string id) open(id);
    }

    private void Buttons()
    {
        var id = Selected ?? "";
        var local = status?.Installed.GetValueOrDefault(id);
        var available = status?.Available.GetValueOrDefault(id);
        launch.Enabled = remove.Enabled = !Busy && local != null;
        remove.Text = pendingRemoval == id ? "确认卸载" : "卸载";
        launch.Text = "打开组件";
        install.Text = local == null ? "安装" : "更新";
        install.Enabled = !Busy && available != null && local?.Version != available.Version;
        refresh.Enabled = full.Enabled = !Busy;
    }

    private void Change(bool uninstall)
    {
        if (Busy || status == null || Selected is not string id) return;
        if (active(id)) { feedback.Text = "请先关闭正在使用的「" + NativeCatalog.Titles[id] + "」再操作。"; return; }
        if (uninstall && pendingRemoval != id)
        {
            pendingRemoval = id;
            feedback.Text = "再次点击确认卸载「" + NativeCatalog.Titles[id] + "」。已保存的数据将保留。";
            Buttons();
            return;
        }
        _ = Run(uninstall ? "remove" : status.Installed.ContainsKey(id) ? "update" : "install", id);
    }

    internal async Task Run(string action, string? id = null)
    {
        if (Busy || IsDisposed || (id != null && active(id))) return;
        pendingRemoval = null;
        Busy = true;
        Buttons();
        feedback.Text = action == "status" ? "正在读取本机组件…" : "正在核对签名和版本…";
        try
        {
            if (ResolveService != null)
            {
                var (root, token) = await ResolveService();
                if (IsDisposed) return;
                if (root != client.BaseAddress || !client.DefaultRequestHeaders.GetValues("X-Xiyu-Components").Contains(token))
                {
                    client.Dispose();
                    client = Client(root,token);
                    if (action is not ("status" or "refresh"))
                    {
                        feedback.Text = "本地服务已重连，请检查组件源后再次确认更改。";
                        return;
                    }
                }
            }
            using var data = new ByteArrayContent(id == null ? JsonSerializer.SerializeToUtf8Bytes(new { action }) :
                JsonSerializer.SerializeToUtf8Bytes(new { action, id, revision = status?.Revision }));
            data.Headers.ContentType = new("application/json");
            using var response = await client.PostAsync("api/components", data);
            bool conflict = (int)response.StatusCode == 409;
            if (conflict) { feedback.Text = "组件状态已更改，请重新打开组件库。"; return; }
            response.EnsureSuccessStatusCode();
            var next = JsonSerializer.Deserialize<Status>(await response.Content.ReadAsByteArrayAsync(),
                JsonSerializerOptions.Web);
            if (IsDisposed) return;
            if (next == null || next.Installed == null || next.Available == null || next.Revision == null)
                throw new InvalidDataException();
            status = next;
            changed(next.Installed.Keys.ToArray());
            RefreshRows(id ?? Selected);
            if (next.Available.Count == 0)
            {
                feedback.Text = "点击「检查组件源」读取相邻的离线市场，或检查已配置的在线来源。";
                return;
            }
            feedback.Text = $"已安装 {next.Installed.Count}  /  {NativeCatalog.Titles.Count}      ·      " +
                (next.Error == null ? "双击打开组件，安装和卸载即时生效。" : "部分来源不可用，请重新检查组件源。");
        }
        catch (Exception ex) when (ex is HttpRequestException or IOException or InvalidDataException or JsonException or
            OperationCanceledException or ObjectDisposedException)
        {
            if (!IsDisposed) feedback.Text = "未能验证组件或完成更改。请检查来源、签名和本地写入权限。";
        }
        finally { Busy = false; if (!IsDisposed) Buttons(); }
    }

    private void Row(object? sender, DrawItemEventArgs e)
    {
        if (e.Index < 0 || list.Items[e.Index] is not string id || status == null) return;
        bool selected = (e.State & DrawItemState.Selected) != 0;
        var r = e.Bounds;
        using var fill = new SolidBrush(selected ? Color.FromArgb(27, 61, 77) :
            e.Index % 2 == 0 ? NativeUi.Top : BackColor);
        e.Graphics.FillRectangle(fill, r);
        var pkg = status.Installed.GetValueOrDefault(id);
        var next = status.Available.GetValueOrDefault(id);
        void TextAt(string text, int start, int end, Color ink) =>
            TextRenderer.DrawText(e.Graphics, text, Font, new Rectangle(r.X + r.Width * start / 100 + 12,
                r.Y, Math.Max(1, r.Width * (end - start) / 100 - 14), r.Height), ink,
                TextFormatFlags.SingleLine | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis);
        TextAt(NativeCatalog.Titles[id], 0, 28, Color.White);
        TextAt((pkg ?? next) is { Size: > 0 } package ? $"原生  ·  {package.Size / 1024d:F1} KiB" : "原生",
            28, 51, NativeUi.Accent);
        TextAt((pkg ?? next)?.Version ?? "—", 51, 74, Color.LightSteelBlue);
        TextAt(pkg == null ? next == null ? "未下载" : "可安装" :
            next != null && next.Version != pkg.Version ? "有更新" : "已安装", 74, 100, pkg != null ? NativeUi.Accent : Color.LightSteelBlue);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) client.Dispose();
        base.Dispose(disposing);
    }
}
