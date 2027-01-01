using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace XiyuDesk;

// Native, single-purpose client for /api/tutor. No clipboard monitor, DSH
// request path, provider key, persisted conversation or implicit submission.
internal sealed partial class NativeTutor : UserControl
{
    private static readonly Color Ink = Color.FromArgb(235, 244, 250), Quiet = Color.FromArgb(170, 190, 208),
        Panel = Color.FromArgb(27, 44, 60), Mint = Color.FromArgb(115, 228, 199);
    private readonly Label provider = Caption("独立模型", Mint), notice = Caption("", Quiet), status = Caption("", Quiet);
    private readonly TextBox excerpt = Area("选文"), output = Area("回答"), question = Area("追问");
    private readonly Button submit = ButtonFor("发送全文", true), clear = ButtonFor("清空"), setup = ButtonFor("设置");
    private static readonly string[] Modes = ["讲解", "举例", "出题"];
    private readonly Button mode = ButtonFor("讲解  ⇄");
    private int modeIndex;
    private readonly record struct Turn(string question, string answer);
    private readonly List<Turn> history = new(3);
    internal Func<Task<(Uri, string)>>? ConnectService = null;
    private string? token;
    private Uri root;
    private readonly bool translate;
    private HttpClient? client;
    private readonly Font body;
    private string? version;
    private bool connected, checking, paused, sent, disposed, inspected, stale;
    private CancellationTokenSource? pending;

    internal NativeTutor(string id, Uri root, string? token, Action details)
        : this(id, root, token, details, null) { }

    private NativeTutor(string id, Uri root, string? token, Action details, HttpMessageHandler? handler)
    {
        if (id is not ("translation" or "explain")) throw new ArgumentException(nameof(id));
        translate = id == "translation";
        this.root = root;
        this.token = token;
        if (NativeCard.CanRequest(root, token))
            client = new HttpClient(handler ?? new HttpClientHandler
                { AllowAutoRedirect = false, UseProxy = false, UseCookies = false })
                { Timeout = Timeout.InfiniteTimeSpan, MaxResponseContentBufferSize = 8192 };
        body = new Font("Microsoft YaHei UI", 9f);
        Font = body;
        BackColor = Color.FromArgb(14, 24, 36);
        mode.AccessibleDescription = "切换讲解、举例或出题";
        mode.Click += (_, _) =>
        {
            modeIndex = (modeIndex + 1) % Modes.Length;
            mode.Text = Modes[modeIndex] + "  ⇄";
        };
        mode.Visible = !translate;
        question.Visible = false;
        question.ScrollBars = ScrollBars.None;
        question.PlaceholderText = "继续追问…";
        excerpt.PlaceholderText = translate ? "粘贴要翻译的英文段落" : "粘贴要讲解的选文";
        output.ReadOnly = true;
        output.PlaceholderText = translate ? "中文译文" : "回答只在当前窗口保留";
        output.BackColor = BackColor;
        excerpt.TextChanged += (_, _) => { sent = false; RefreshState(); };
        question.TextChanged += (_, _) => RefreshState();
        submit.Click += async (_, _) =>
        {
            if (pending != null) pending.Cancel();
            else if (connected) await Send(false);
            else await Send(true);
        };
        clear.Click += (_, _) => ResetPanel();
        setup.Click += (_, _) =>
        {
            if (CanLeave) details();
            else status.Text = "请先完成发送或清空草稿。";
        };
        Controls.AddRange([provider, setup, notice, excerpt, mode, submit, clear, output, question, status]);
        RefreshState();
        Arrange();
    }

    private static TextBox Area(string name) => new()
    {
        AccessibleName = name, Multiline = true, BorderStyle = BorderStyle.FixedSingle, AcceptsReturn = true,
        ScrollBars = ScrollBars.Vertical, ForeColor = Ink, BackColor = Panel, MaxLength = 65536
    };
    private static Label Caption(string text, Color color) => new()
    {
        Text = text, UseMnemonic = false, ForeColor = color, AutoEllipsis = true, TextAlign = ContentAlignment.MiddleLeft
    };
    private static Button ButtonFor(string text, bool accent = false)
    {
        var button = new Button
        {
            Text = text, FlatStyle = FlatStyle.Flat, Cursor = Cursors.Hand, UseMnemonic = false,
            ForeColor = accent ? Panel : Ink, BackColor = accent ? Mint : Panel
        };
        button.FlatAppearance.BorderSize = 0;
        return button;
    }

    internal bool CanLeave => (pending == null || checking) && (sent || excerpt.TextLength == 0) && question.TextLength == 0;

    internal void SetPaused(bool value)
    {
        paused = value;
        CheckActive();
    }

    protected override void OnVisibleChanged(EventArgs e) { base.OnVisibleChanged(e); CheckActive(); }
    protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); CheckActive(); }
    private void CheckActive()
    {
        if (disposed) return;
        if (paused || !IsHandleCreated || !Visible) { pending?.Cancel(); return; }
        if (inspected) return;
        inspected = true;
        if (client == null) { status.Text = ConnectService == null ? "独立模型未连接，请打开设置。" : "点击连接检查独立模型配置。"; RefreshState(); return; }
        _ = Send(true); // local configuration only, never starts generation
    }

    internal void ProviderChanged()
    {
        connected = false;
        stale = history.Count != 0;
        status.Text = stale ? "配置已变更，请复制追问后清空。" : "配置已变更，请重新连接。";
        RefreshState();
    }

    private void ResetPanel()
    {
        if (pending != null) return;
        history.Clear();
        stale = false;
        excerpt.Clear();
        question.Clear();
        output.Clear();
        status.Text = "";
        sent = false;
        RefreshState();
    }

    private void RefreshState()
    {
        bool follow = history.Count > 0;
        bool busy = pending != null;
        var wasFollowing = question.Visible;
        question.Visible = follow;
        notice.Text = follow ? "追问会附上原文及最近 3 轮独立回答。可能计费。"
            : translate ? "仅发送下方英文全文，最多 3000 字。可能计费。"
            : "仅发送下方选文，最多 6000 字。请移除敏感信息，可能计费。";
        mode.Enabled = !busy && !follow;
        clear.Enabled = !busy;
        setup.Enabled = !busy;
        excerpt.ReadOnly = !connected || busy || follow;
        question.ReadOnly = !connected || busy;
        submit.Enabled = !stale && (client != null || ConnectService != null) && (!connected || busy || (follow ? question : excerpt).TextLength != 0);
        submit.Text = busy ? "停止" : client == null ? "连接" : !connected ? "重新连接" : follow ? "发送追问" : translate ? "发送并翻译" : "发送选文";
        if (wasFollowing != question.Visible) Arrange();
    }

    protected override void OnResize(EventArgs e) { base.OnResize(e); if (body != null) Arrange(); }
    private void Arrange()
    {
        int w = Math.Max(250, ClientSize.Width);
        int h = Math.Max(285, ClientSize.Height);
        int pad = 10, width = w - 2 * pad, row = Math.Max(30, Font.Height + 10);
        int top = row + 6, footer = h - row - 4;
        int excerptY = top + 2 * Font.Height + 6;
        int answerBottom = history.Count == 0 ? footer : footer - row - 8;
        int inputHeight = Math.Clamp((answerBottom - excerptY - row) / 3, 38, 156);
        int toolbar = excerptY + inputHeight + 5;
        provider.SetBounds(pad, 3, width - 65, row);
        setup.SetBounds(w - pad - 56, 3, 56, row);
        notice.SetBounds(pad, top, width, 2 * Font.Height + 4);
        excerpt.SetBounds(pad, excerptY, width, inputHeight);
        mode.SetBounds(pad, toolbar, Math.Min(108, width - 168), row);
        clear.SetBounds(w - pad - 163, toolbar, 60, row);
        submit.SetBounds(w - pad - 98, toolbar, 98, row);
        int answerY = toolbar + row + 6;
        output.SetBounds(pad, answerY, width, Math.Max(35, answerBottom - answerY));
        question.SetBounds(pad, answerBottom + 5, width, row);
        status.SetBounds(pad, footer, width, row);
    }

    // Mirror the complete-input checks in web/tutor-text.js. The server
    // independently revalidates all text before contacting any provider.
    private static readonly Regex Credentials = Pattern(
        """-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-[\w-]{8,}|gh[pousr]_\w{12,}|github_pat_\w+|AKIA[A-Z0-9]{16}|eyJ[\w-]+\.[\w-]+\.[\w-]+)|\bBearer\s+\S+|(?:api[_-]?key|password|passwd|secret|token|authorization|cookie|密码|密钥|令牌)["']?\s*[:=：]\s*\S""");
    private static readonly Regex Technical = Pattern(
        """[\x60{}<>\\]|://|www\.|@|\b[\w.-]+\.(?:com|org|net|cn|io)\b|(?:^|\s)[/$~]|/[\w.-]+/|(?:^|\n)\s*(?:PS |[+>|%-] )|[\w-]{26,}|\d{7}|(?:\d{1,3}\.){3}\d{1,3}""");
    private static readonly Regex English = Pattern("[a-z]{2,}");
    private static Regex Pattern(string value) => new(value, RegexOptions.IgnoreCase | RegexOptions.ECMAScript |
        RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(150));

    private static bool Valid(string text, int limit, bool english = false)
    {
        if (text.Length > limit || string.IsNullOrWhiteSpace(text) || text.Contains('\0')) return false;
        try
        {
            if (Credentials.IsMatch(text)) return false;
            if (!english) return true;
            int han = text.EnumerateRunes().Count(c => c.Value is >= 0x3400 and <= 0x9fff or >= 0xf900 and <= 0xfaff or >= 0x20000 and <= 0x323af);
            return !Technical.IsMatch(text) && English.Count(text) >= Math.Max(2, han + 1);
        }
        catch (RegexMatchTimeoutException) { return false; }
    }

    private byte[]? Payload(bool info)
    {
        if (info) return """{"action":"info"}"""u8.ToArray();
        string text = excerpt.Text.ReplaceLineEndings("\n"), ask = question.Text.ReplaceLineEndings("\n");
        if (!Valid(text, translate ? 3000 : 6000, translate) ||
            (history.Count > 0 && !Valid(ask, 1000)) || history.Any(t => !Valid(t.answer, 3000)))
        {
            status.Text = translate ? "仅支持简短英文，请移除敏感信息、代码或链接。" : "请检查长度和疑似凭证，追问最多 1000 字。";
            return null;
        }
        return translate
            ? JsonSerializer.SerializeToUtf8Bytes(new { action = "translate", text, version })
            : JsonSerializer.SerializeToUtf8Bytes(new { action = "explain", text, version, mode = Modes[modeIndex],
                history, question = history.Count == 0 ? "" : ask });
    }

    private void ReadConnection(JsonElement data)
    {
        if (data.TryGetProperty("setup", out var setupFlag) && setupFlag.GetBoolean())
        {
            provider.Text = "尚未配置独立模型";
            status.Text = "请先在设置中配置独立模型。";
            return;
        }
        string? host = data.GetProperty("host").GetString(), model = data.GetProperty("model").GetString();
        if (host is not { Length: > 0 and <= 300 } || model is not { Length: > 0 and <= 160 } ||
            host.Any(char.IsControl) || model.Any(char.IsControl)) throw new InvalidDataException();
        version = data.TryGetProperty("version", out var v) ? v.GetString() : null;
        if (version != null && !Guid.TryParseExact(version, "D", out _)) throw new InvalidDataException();
        string scope = data.GetProperty("local").GetBoolean() ? "本机" : "云端";
        provider.Text = $"{scope}  ·  {host}  /  {model}";
        connected = true;
        status.Text = "独立运行，不会控制 DSH 会话。";
    }

    private async Task Send(bool info)
    {
        if (disposed || paused || stale || pending != null || client == null && ConnectService == null || !info && !connected) return;
        var bytes = Payload(info);
        if (bytes == null) return;
        using var cts = pending = new CancellationTokenSource(TimeSpan.FromSeconds(info ? 8 : translate ? 50 : 95));
        checking = info;
        if (info) connected = false;
        status.Text = info ? "正在检查本机配置…" : "正在生成…";
        RefreshState();
        string previous = output.Text;
        try
        {
            if (ConnectService != null && info)
            {
                (root, token) = await ConnectService();
                cts.Token.ThrowIfCancellationRequested();
                if (!NativeCard.CanRequest(root, token)) throw new IOException();
                client ??= new HttpClient(new HttpClientHandler
                    { UseCookies = false, UseProxy = false, AllowAutoRedirect = false });
            }
            if (client == null) throw new IOException();
            using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(root, "/api/tutor"));
            request.Headers.Add("Origin", root.GetLeftPart(UriPartial.Authority));
            request.Headers.Add("X-Xiyu-Tutor", token);
            request.Content = new ByteArrayContent(bytes);
            request.Content.Headers.ContentType = new("application/json");
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cts.Token);
            cts.Token.ThrowIfCancellationRequested();
            if (!response.IsSuccessStatusCode)
            {
                if ((int)response.StatusCode is 403 or 409)
                {
                    connected = false;
                    provider.Text = "模型连接已更改";
                    // Leave the draft available to copy, but never replay a
                    // previous provider's context after a configuration change.
                    stale = history.Count > 0;
                }
                status.Text = (int)response.StatusCode switch
                {
                    403 or 409 => stale ? "请复制追问并清空，再重新连接。" : "请重新连接并确认目标模型。",
                    429 => "模型正忙，请稍后再试。",
                    400 => "请检查文本格式、长度或敏感信息。",
                    _ => "独立模型不可用，请检查配置。"
                };
                return;
            }
            if (info)
            {
                await response.Content.LoadIntoBufferAsync(8192, cts.Token);
                using var doc = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(cts.Token));
                cts.Token.ThrowIfCancellationRequested();
                ReadConnection(doc.RootElement);
                return;
            }
            if (response.Content.Headers.ContentType?.MediaType != "application/x-ndjson") throw new InvalidDataException();
            using var stream = await response.Content.ReadAsStreamAsync(cts.Token);
            string answer = await ReadAnswer(stream, text => { if (!disposed) output.Text = text; }, cts.Token);
            cts.Token.ThrowIfCancellationRequested();
            output.Text = answer.ReplaceLineEndings("\r\n");
            if (!translate)
            {
                if (history.Count >= 3) history.RemoveAt(0);
                int n = Math.Min(answer.Length, 3000);
                if (char.IsHighSurrogate(answer[n - 1])) --n;
                history.Add(new(question.Text.ReplaceLineEndings("\n"), answer[..n]));
                question.Clear();
            }
            sent = true;
            status.Text = translate ? "翻译完成。" : "回答只在当前窗口保留。";
        }
        catch (Exception ex) when (NativeCardStore.DataError(ex) || ex is OperationCanceledException or HttpRequestException or KeyNotFoundException)
        {
            if (disposed) return;
            output.Text = previous;
            status.Text = cts.IsCancellationRequested ? "已停止或超时。" : "未收到完整响应，请重试。";
        }
        finally
        {
            pending = null;
            checking = false;
            if (!disposed) RefreshState();
        }
    }

    private static async Task<string> ReadAnswer(Stream stream, Action<string> show, CancellationToken cancel)
    {
        // The service sends UTF-8 JSON lines, potentially split inside a
        // multi-byte character. Bound both raw bytes and retained text.
        byte[] buffer = new byte[4096];
        using var pendingLine = new MemoryStream(1024);
        var text = new StringBuilder();
        long last = 0;
        int total = 0;
        while (true)
        {
            int count = await stream.ReadAsync(buffer, cancel);
            if (count == 0 || (total += count) > 524288) throw new InvalidDataException();
            int offset = 0;
            while (offset < count)
            {
                int end = Array.IndexOf(buffer, (byte)'\n', offset, count - offset);
                pendingLine.Write(buffer, offset, (end < 0 ? count : end) - offset);
                if (pendingLine.Length > 150000) throw new InvalidDataException();
                if (end < 0) break;
                offset = end + 1;
                using var doc = JsonDocument.Parse(pendingLine.GetBuffer().AsMemory(0, (int)pendingLine.Length));
                var item = doc.RootElement;
                if (item.TryGetProperty("error", out _)) throw new InvalidDataException();
                if (item.TryGetProperty("done", out var done) && done.GetBoolean())
                {
                    var answer = text.ToString();
                    return !string.IsNullOrWhiteSpace(answer) ? answer : throw new InvalidDataException();
                }
                string part = item.GetProperty("text").GetString() ?? throw new InvalidDataException();
                if (part.Contains('\0') || text.Length + part.Length > 24000) throw new InvalidDataException();
                text.Append(part);
                pendingLine.SetLength(0);
            }
            long now = Environment.TickCount64;
            if (now - last > 70 && !cancel.IsCancellationRequested) { show(text.ToString().ReplaceLineEndings("\r\n")); last = now; }
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !disposed)
        {
            disposed = true;
            pending?.Cancel();
            history.Clear();
            client?.Dispose();
            body.Dispose();
        }
        base.Dispose(disposing);
    }
}
