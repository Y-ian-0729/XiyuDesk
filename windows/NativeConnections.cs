using System.Net.Http;
using System.Text.Json;

namespace XiyuDesk;

internal sealed partial class Workbench
{
    private sealed class TutorSetup : UserControl, INativePanel
    {
        private readonly Workbench window;
        private readonly NativeTutor? tutor;
        private readonly TextBox address = Field("API 基址，例如 https://…/v1", 1024);
        private readonly TextBox model = Field("模型 ID", 160);
        private readonly TextBox secret = Field("本次连接的 API 密钥", 1024);
        private readonly Label status = NativeThemeUi.Label();
        private readonly FlowLayoutPanel buttons = NativeThemeUi.Row();
        private string? version;
        private bool busy;
        private static TextBox Field(string hint, int max) => new()
        { PlaceholderText = hint, MaxLength = max, Dock = DockStyle.Top, Margin = new(0,6,0,6) };
        public bool CanLeave => !busy && secret.TextLength == 0;
        public void SetPaused(bool value) { if (value) secret.Clear(); }

        internal TutorSetup(Workbench window, NativeTutor? tutor)
        {
            this.window = window;
            this.tutor = tutor;
            Padding = new(24);
            BackColor = NativeThemeUi.Base;
            AutoScroll = true;
            secret.UseSystemPasswordChar = true;
            var note = NativeThemeUi.Label("独立讲解与翻译    /    密钥仅保存在本次本地服务中。更换服务商请先清除连接。关闭最后一个使用服务的面板后，临时配置会释放。");
            note.Height = 64;
            note.Dock = DockStyle.Top;
            status.Height = 66;
            status.Dock = DockStyle.Top;
            buttons.Controls.AddRange([NativeThemeUi.Action("查看连接", () => Submit(false, false)),
                NativeThemeUi.Action("保存连接", () => Submit(true, false), true),
                NativeThemeUi.Action("清除连接", () => Submit(true, true)),
                NativeThemeUi.Action("清空输入", () => { address.Clear(); model.Clear(); secret.Clear(); })]);
            Controls.AddRange([status, buttons, secret, model, address, note]);
            Load += (_, _) => Submit(false, false);
        }

        private async void Submit(bool write, bool clear)
        {
            if (busy) return;
            if (clear && version == null) { status.Text = "请先查看当前临时连接。环境变量配置需在启动前更改。"; return; }
            busy = true;
            buttons.Enabled = address.Enabled = model.Enabled = secret.Enabled = false;
            try
            {
                var service = await window.ConnectLocal();
                if (IsDisposed || service.Tutor == null) return;
                window.Backend?.Watch(this);
                using var client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false, UseProxy = false })
                    { BaseAddress = service.Site.Root, MaxResponseContentBufferSize = 8192, Timeout = TimeSpan.FromSeconds(8) };
                client.DefaultRequestHeaders.Add("Origin", service.Site.Root.GetLeftPart(UriPartial.Authority));
                client.DefaultRequestHeaders.Add("X-Xiyu-Tutor", service.Tutor);
                if (write) client.DefaultRequestHeaders.Add("X-Xiyu-Setup", service.Sync);
                object data = !write ? new { action = "info" } :
                    clear ? new { action = "configure", clear, version } :
                    new { action = "configure", baseURL = address.Text.Trim(), model = model.Text.Trim(), apiKey = secret.Text };
                using var body = new ByteArrayContent(JsonSerializer.SerializeToUtf8Bytes(data));
                body.Headers.ContentType = new("application/json");
                secret.Clear();
                using var response = await client.PostAsync("api/tutor", body);
                if (!response.IsSuccessStatusCode)
                {
                    status.Text = "无法更改，请先清除已有临时连接并检查模型、密钥和基址。环境变量配置为只读。";
                    return;
                }
                using var doc = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync());
                if (IsDisposed) return;
                var root = doc.RootElement;
                version = root.TryGetProperty("version", out var v) ? v.GetString() : null;
                status.Text = root.TryGetProperty("host", out var host)
                    ? $"{host.GetString()}    /    {root.GetProperty("model").GetString()}    ·    请返回卡片确认连接。"
                    : "尚未配置独立模型。";
                if (write && tutor != null && !tutor.IsDisposed)
                {
                    window.Backend?.Watch(tutor);
                    tutor.ProviderChanged();
                }
            }
            catch (Exception ex) when (NativeCardStore.DataError(ex) || ex is HttpRequestException or OperationCanceledException or KeyNotFoundException)
            { if (!IsDisposed) status.Text = "本地模型服务未连接。"; }
            finally
            {
                busy = false;
                if (!IsDisposed) buttons.Enabled = address.Enabled = model.Enabled = secret.Enabled = true;
            }
        }
    }
}

internal sealed class NativeLive : UserControl, INativePanel
{
    private readonly HttpClient client;
    private readonly ComboBox model = new() { DropDownStyle = ComboBoxStyle.DropDownList, Width = 180 };
    private readonly TextBox input = new() { Multiline = true, MaxLength = 4000, Height = 80, Dock = DockStyle.Bottom };
    private readonly TextBox transcript = new() { Multiline = true, ReadOnly = true, Dock = DockStyle.Fill, ScrollBars = ScrollBars.Vertical,
        ForeColor = Color.White, BackColor = NativeUi.Top, BorderStyle = BorderStyle.None };
    private readonly Button send;
    private string id = Guid.NewGuid().ToString();
    private int seq;
    private bool running;
    public bool CanLeave => !running && input.TextLength == 0;
    public void SetPaused(bool value) { }
    internal NativeLive(Uri host, string key)
    {
        client = new(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false, UseProxy = false })
            { BaseAddress = host, Timeout = TimeSpan.FromMinutes(10) };
        client.DefaultRequestHeaders.Add("Origin", host.GetLeftPart(UriPartial.Authority));
        client.DefaultRequestHeaders.Add("X-Xiyu-Live", key);
        Padding = new(18);
        BackColor = NativeThemeUi.Base;
        model.Items.AddRange(["deepseek-flash", "deepseek-v4-pro"]);
        model.SelectedIndex = 0;
        send = NativeUi.Button("发送",92,() => Turn(false), true);
        var tools = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 50 };
        tools.Controls.AddRange([model, send, NativeUi.Button("停止并结束",126, () => Turn(true))]);
        transcript.Text = "独立临时会话    /    使用已配置的官方模型，发送后可能计费。\r\n";
        Controls.AddRange([transcript, input, tools]);
    }
    private void Line(string text)
    {
        if (transcript.TextLength > 131072) transcript.Text = transcript.Text[^65536..];
        transcript.AppendText("\r\n" + text + "\r\n");
    }
    private void Reset()
    {
        id = Guid.NewGuid().ToString();
        seq = 0;
        running = false;
        model.Enabled = send.Enabled = input.Enabled = true;
    }
    private async void Turn(bool stop)
    {
        if (stop ? seq == 0 : running || string.IsNullOrWhiteSpace(input.Text)) return;
        string key = id;
        object payload = stop ? new { id } : new { id, seq = ++seq, text = input.Text, model = model.SelectedItem };
        running = true;
        model.Enabled = send.Enabled = input.Enabled = false;
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, stop ? "api/live/stop" : "api/live/turn");
            request.Content = new ByteArrayContent(JsonSerializer.SerializeToUtf8Bytes(payload));
            request.Content.Headers.ContentType = new("application/json");
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead);
            if (IsDisposed || key != id) return;
            response.EnsureSuccessStatusCode();
            if (stop) { Line("会话已结束"); Reset(); return; }
            Line("你    /    " + input.Text);
            input.Clear();
            using var reader = new StreamReader(await response.Content.ReadAsStreamAsync());
            while (await reader.ReadLineAsync() is string line)
            {
                if (IsDisposed || key != id) return;
                using var data = JsonDocument.Parse(line);
                var row = data.RootElement;
                switch (row.GetProperty("type").GetString())
                {
                    case "done": running = false; send.Enabled = input.Enabled = true; return;
                    case "event":
                        var ev = row.GetProperty("event");
                        var type = ev.GetProperty("type").GetString();
                        var detail = ev.GetProperty("data");
                        if (detail.TryGetProperty("message", out var msg) && msg.TryGetProperty("content", out var parts))
                            Line(type + "    /    " + string.Join("\r\n", parts.EnumerateArray()
                                .Select(x => x.TryGetProperty("text", out var t) ? t.GetString() : x.ToString())));
                        else Line(type + "    /    " + detail.ToString());
                        break;
                    case "error": throw new IOException();
                }
            }
            throw new IOException();
        }
        catch (Exception e) when (NativeCardStore.DataError(e) || e is HttpRequestException or OperationCanceledException or KeyNotFoundException)
        {
            if (!IsDisposed && key == id) { Line("会话中断，未重放请求。"); Reset(); }
        }
    }
    protected override void Dispose(bool disposing)
    {
        if (disposing) client.Dispose();
        base.Dispose(disposing);
    }
}
