using System.Net.Http;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace XiyuDesk;

// The same public projection, capability negotiation and per-selection grant as
// the web client. No log paths, plugin files or physical session IDs here.
internal sealed partial class NativeSessions
{
    private sealed record Project(string Id, string Bookmark, string Version, string Name, string Model,
        int Done, int Max, int State, string Status, int Calls, Usage? Usage, bool Pinned, bool Busy,
        bool Partial, bool Truncated, double Modified, string? Title, string? Mode, long Day, long Days)
    {
        internal long? Tokens => Usage is null ? null : Usage.Input + Usage.Output;
    }
    private sealed record Usage(long Input, long Output);
    private sealed record Round(long? Tokens);
    private sealed record History(string Id, string Version, Row[] Events, Step[] Nodes, Round[] Rounds, string Summary);
    private sealed record Snapshot(Project[] Items, History? Detail, Channel? Control, int Remaining, int Skipped, string Source);
    private sealed record Approval(string Id, string Title, string Detail);
    private sealed record Features(bool Prompt, bool Continue, bool ResumeQueue, bool Approval, bool Stop);
    private sealed record Host(Features? Features);
    private sealed record Channel(bool Online, string? Code, string? Selected, string? Grant, Host? Info,
        bool Running, string? RunId, bool CanContinue, bool PendingInput, int Queued, string? QueueId, Approval[]? Approvals)
    {
        internal Features? Supports => Info?.Features;
        internal bool Stop => Running && ValidId(RunId) && Supports?.Stop == true;
        internal bool Resume => !Running && Queued > 0 && ValidId(QueueId) && Supports?.ResumeQueue == true;
        internal bool Continue => !Running && Queued == 0 && (CanContinue ? Supports?.Continue : Supports?.Prompt) == true;
        internal Approval? First => Supports?.Approval == true && Approvals is [var a, ..] && ValidId(a.Id) ? a : null;
    }
    private sealed record Reply(bool Accepted, string? Code);
    private sealed record Example(string Summary, string[][] Files, [property: JsonPropertyName("example")] string ExampleText, string Answer, string[] Result);
    private sealed record Samples(Project[] Projects, Example[] Content, Row[][] Sessions, Step[][] Graphs,
        Step[][] Revised, Row[][] Turns);

    // Only the active history remains resident. Consume the compact row arrays
    // directly from the JSON reader without keeping a second copy of the log.
    [JsonConverter(typeof(RowReader))]
    private sealed record Row(string Time, string Kind, int Node, string Body, string Hint = "",
        string Output = "", int[]? Files = null, string Model = "")
    {
        public int Node { get; private set; } = Node;
        internal void Rebase(int offset) => Node = Math.Max(-1, Node - offset);

        internal bool Matches(string term) => term.Length == 0 ||
            Time.Contains(term, StringComparison.OrdinalIgnoreCase) ||
            NativeSessions.Kind(Kind).Contains(term, StringComparison.OrdinalIgnoreCase) ||
            (Kind == "me" && "用户".Contains(term, StringComparison.OrdinalIgnoreCase)) ||
            Body.Contains(term, StringComparison.OrdinalIgnoreCase) ||
            Hint.Contains(term, StringComparison.OrdinalIgnoreCase) ||
            Output.Contains(term, StringComparison.OrdinalIgnoreCase) ||
            Model.Contains(term, StringComparison.OrdinalIgnoreCase);
    }

    [JsonConverter(typeof(StepReader))]
    private sealed record Step(string Title, string Icon, int State, string Status, string Body);

    private sealed class StepReader : JsonConverter<Step>
    {
        public override Step Read(ref Utf8JsonReader reader, Type type, JsonSerializerOptions options)
        {
            using var row = JsonDocument.ParseValue(ref reader);
            var a = row.RootElement;
            return new(a[0].GetString()!, a[1].GetString()!, a[2].GetInt32(), a[3].GetString()!, a[4].GetString()!);
        }
        public override void Write(Utf8JsonWriter writer, Step value, JsonSerializerOptions options) =>
            throw new NotSupportedException();
    }

    private sealed class RowReader : JsonConverter<Row>
    {
        // Reuse only short labels already seen in this read context. Never intern
        // transcripts or hold onto user content via a static string dictionary.
        private static string Label(ref Utf8JsonReader r)
        {
            if (r.TokenType != JsonTokenType.String) return r.GetString() ?? "";
            if (r.ValueTextEquals(""u8)) return "";
            if (r.ValueTextEquals("plan"u8)) return "plan";
            if (r.ValueTextEquals("read"u8)) return "read";
            if (r.ValueTextEquals("ok"u8)) return "ok";
            if (r.ValueTextEquals("me"u8)) return "me";
            if (r.ValueTextEquals("ai"u8)) return "ai";
            if (r.ValueTextEquals("end"u8)) return "end";
            if (r.ValueTextEquals("info"u8)) return "info";
            return r.GetString() ?? "";
        }
        private static readonly string?[] Times = new string[1440];
        private static string Clock(ref Utf8JsonReader r)
        {
            var b = r.ValueSpan;
            if (r.TokenType == JsonTokenType.String && !r.HasValueSequence && b.Length == 5 && b[2] == ':' &&
                (uint)(b[0]-48) < 3 && (uint)(b[1]-48) < 10 && (uint)(b[3]-48) < 6 && (uint)(b[4]-48) < 10)
            {
                int minute = ((b[0]-48)*10+b[1]-48)*60+(b[3]-48)*10+b[4]-48;
                if (minute < Times.Length) return Times[minute] ??= r.GetString()!;
            }
            return r.GetString() ?? "";
        }
        public override Row Read(ref Utf8JsonReader reader, Type type, JsonSerializerOptions options)
        {
            if (reader.TokenType != JsonTokenType.StartArray) throw new JsonException();
            string time = "", kind = "", body = "", hint = "", output = "", model = "";
            int node = -1, column = 0;
            int[]? files = null;
            while (reader.Read() && reader.TokenType != JsonTokenType.EndArray)
            {
                switch (column++)
                {
                    case 0: time = Clock(ref reader); break;
                    case 1: kind = Label(ref reader); break;
                    case 2: node = reader.GetInt32(); break;
                    case 3: body = reader.GetString() ?? ""; break;
                    case 4: hint = reader.GetString() ?? ""; break;
                    case 5: output = reader.GetString() ?? ""; break;
                    case 6:
                        if (reader.TokenType == JsonTokenType.Number) files = [reader.GetInt32()];
                        else if (reader.TokenType == JsonTokenType.StartArray)
                            files = JsonSerializer.Deserialize<int[]>(ref reader, options);
                        else if (reader.TokenType != JsonTokenType.Null) throw new JsonException();
                        break;
                    case 7: model = reader.GetString() ?? ""; break;
                    default: reader.Skip(); break;
                }
            }
            if (column < 4 || reader.TokenType != JsonTokenType.EndArray) throw new JsonException();
            return new(time, kind, node, body, hint, output, files, model);
        }
        public override void Write(Utf8JsonWriter writer, Row value, JsonSerializerOptions options) =>
            throw new NotSupportedException();
    }

    private static bool ValidId(string? value) =>
        value is { Length: 36 } && value[14] == '4' && value[19] is '8' or '9' or 'a' or 'b'
        && Guid.TryParseExact(value, "D", out var id) && id.ToString() == value;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        MaxDepth = 24, AllowDuplicateProperties = false
    };
    private readonly CancellationTokenSource lifetime = new();
    private HttpClient? client;
    private string? key;
    internal Func<Control, Task<(Uri, string)>>? ResolveService = null;

    private void DropClient()
    {
        client?.Dispose();
        client = null;
        key = null;
    }

    // Only a fresh read can rebind. A write always uses its original grant and
    // never gets repeated, including on connection loss after an approval.
    private async Task EnsureReadEndpoint(Control lease)
    {
        if (ResolveService == null) throw new IOException();
        var (root, token) = await ResolveService(lease);
        if (IsDisposed || leaving || lease.IsDisposed) throw new OperationCanceledException();
        if (key == token && client?.BaseAddress == root) return;
        channel = null;
        CheckDecision();
        var fresh = LocalClient(root, token);
        DropClient();
        client = fresh;
        key = token;
    }

    private sealed class ChannelException(string? code) : Exception
    {
        internal string? Code => code;
    }

    private static HttpClient LocalClient(Uri root, string key)
    {
        var site = LocalSite.Parse([root.OriginalString]);
        if (site is null || key.Length != 64 || !key.All(char.IsAsciiHexDigitLower))
            throw new ArgumentException("无效的本地会话通道。");
        var client = new HttpClient(new SocketsHttpHandler
        {
            AllowAutoRedirect = false, UseCookies = false, UseProxy = false
        }) { BaseAddress = site.Root };
        client.DefaultRequestHeaders.Add("Origin", site.Root.GetLeftPart(UriPartial.Authority));
        client.DefaultRequestHeaders.Add("X-Xiyu-Panel", Guid.NewGuid().ToString("N"));
        client.DefaultRequestHeaders.Add("Sec-Fetch-Site", "same-origin");
        return client;
    }

    private async Task<T> Request<T>(string path, object body)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        timeout.CancelAfter(TimeSpan.FromSeconds(30));
        using var request = new HttpRequestMessage(HttpMethod.Post, path);
        var active = client ?? throw new IOException();
        request.Headers.Add("x-xiyu-sessions", key);
        request.Content = new ByteArrayContent(JsonSerializer.SerializeToUtf8Bytes(body, Json));
        request.Content.Headers.ContentType = new("application/json");
        using var response = await active.SendAsync(request, HttpCompletionOption.ResponseHeadersRead,
            timeout.Token).ConfigureAwait(false);
        await using var stream = await response.Content.ReadAsStreamAsync(timeout.Token).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode)
            throw new ChannelException((await JsonSerializer.DeserializeAsync<Reply>(stream, Json,
                timeout.Token).ConfigureAwait(false))?.Code);
        return await JsonSerializer.DeserializeAsync<T>(stream, Json, timeout.Token).ConfigureAwait(false)
               ?? throw new JsonException();
    }

    private static string Failure(string? code) => code switch
    {
        "MISSING" => "未找到 DSH 会话目录",
        "OFFLINE" => "DSH 插件离线",
        "BUSY" => "通道繁忙",
        "STALE" or "NOT_FOUND" => "会话或授权已变化",
        "DENIED" => "连接被拒绝",
        "UNSUPPORTED" or "MISMATCH" or "INCOMPATIBLE" => "当前插件不支持此操作",
        _ => "无法确认连接状态"
    };
}
