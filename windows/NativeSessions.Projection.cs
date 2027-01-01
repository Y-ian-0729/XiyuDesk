using System.Globalization;
using System.Text;
using System.Text.Json;

namespace XiyuDesk;

internal sealed partial class NativeSessions
{
    // Direct construction of the same public rows consumed by the WinForms list.
    // Never retain the JSON document, log path or a provider object in a row.
    private sealed partial class LocalIndex
    {
        private static JsonElement Field(JsonElement value, string key) =>
            value.ValueKind == JsonValueKind.Object && value.TryGetProperty(key, out var x) ? x : default;
        private static string Text(JsonElement value, string key) =>
            Field(value, key) is { ValueKind: JsonValueKind.String } x ? x.GetString()! : "";
        private static long? Natural(JsonElement value, string key)
        {
            var x = Field(value, key);
            if (x.ValueKind != JsonValueKind.Number) return null;
            const long ceiling = 9007199254740991L;
            if (x.TryGetInt64(out var n)) return n is >= 0 and <= ceiling ? n : null;
            return x.TryGetDouble(out var f) && f is >= 0 and <= ceiling && Math.Truncate(f) == f ? (long)f : null;
        }
        private static bool Yes(JsonElement x, string key) => Field(x, key).ValueKind == JsonValueKind.True;
        private static bool Hidden(JsonElement x) => Yes(x, "private") || Yes(x, "hidden") ||
            Text(x, "role") is "private" or "developer" or "reasoning" or "system" ||
            Field(x, "visibility").ValueKind != JsonValueKind.Undefined && Text(x, "visibility") != "public";
        private static bool PrivateContent(JsonElement value) =>
            Field(value, "content") is { ValueKind: JsonValueKind.Array } blocks && blocks.EnumerateArray().Any(Hidden);
        private static string Limit(string text, int max) => text.Length <= max ? text : text[..max] + "…[已截断]";
        private static string Prefix(string text, int max) => text.Length <= max ? text : text[..max];

        private static string Message(JsonElement item, bool export = false)
        {
            var blocks = Field(item, "content");
            if (blocks.ValueKind != JsonValueKind.Array) return "";
            string? first = null;
            StringBuilder? many = null;
            int left = 8000, count = 0;
            foreach (var block in blocks.EnumerateArray())
            {
                if (Text(block, "type") != "text" || Text(block, "text") is not { Length: > 0 } value) continue;
                var text = export ? value : Limit(value, left);
                if (first == null) first = text;
                else (many ??= new StringBuilder(first)).Append('\n').Append(text);
                left -= text.Length;
                if (!export && (left <= 0 || ++count >= 128)) break;
            }
            return (many?.ToString() ?? first ?? "").Trim();
        }

        private static bool Sensitive(string key)
        {
            var normalized = new string(key.Where(char.IsAsciiLetterOrDigit).ToArray()).ToLowerInvariant();
            return normalized is "auth" or "pwd" || normalized.Contains("password") || normalized.Contains("passwd") ||
                normalized.Contains("passphrase") || normalized.Contains("token") || normalized.Contains("apikey") ||
                normalized.Contains("authorization") || normalized.Contains("authkey") || normalized.Contains("credential") ||
                normalized.Contains("privatekey") || normalized.Contains("cookie") || normalized.Contains("secret") ||
                normalized.Contains("accesskey");
        }

        private static string Arguments(JsonElement value)
        {
            const string redacted = "[已隐藏]";
            if (value.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined) return "{}";
            int budget = 256;
            string FormatValue(JsonElement input, int depth)
            {
                using var bytes = new MemoryStream();
                using (var writer = new Utf8JsonWriter(bytes, new JsonWriterOptions
                    { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping }))
                    Walk(input, writer, depth);
                return (depth > 0 || bytes.Length <= 16000) ? Encoding.UTF8.GetString(bytes.GetBuffer(), 0, (int)bytes.Length) : "…[已截断]";
            }
            void Walk(JsonElement input, Utf8JsonWriter writer, int depth)
            {
                Require(--budget >= 0 && depth <= 8);
                switch (input.ValueKind)
                {
                    case JsonValueKind.Object:
                        var keys = new HashSet<string>(StringComparer.Ordinal);
                        writer.WriteStartObject();
                        foreach (var pair in input.EnumerateObject())
                        {
                            Require(--budget >= 0);
                            string key = pair.Name;
                            string label = Limit(key, 128);
                            Require(keys.Add(label));
                            writer.WritePropertyName(label);
                            if (Sensitive(key)) writer.WriteStringValue(redacted);
                            else Walk(pair.Value, writer, depth + 1);
                        }
                        writer.WriteEndObject();
                        break;
                    case JsonValueKind.Array:
                        writer.WriteStartArray();
                        foreach (var child in input.EnumerateArray()) Walk(child, writer, depth + 1);
                        writer.WriteEndArray();
                        break;
                    case JsonValueKind.String:
                        string s = input.GetString()!;
                        if (s.FirstOrDefault(c => !char.IsWhiteSpace(c) && c != '\uFEFF') is '[' or '{')
                        {
                            using var sub = JsonDocument.Parse(s, Strict);
                            writer.WriteStringValue(FormatValue(sub.RootElement, depth + 1));
                        }
                        else writer.WriteStringValue(Limit(s, 2048));
                        break;
                    case JsonValueKind.Number: writer.WriteNumberValue(input.GetDouble()); break;
                    default: input.WriteTo(writer); break;
                }
            }
            try
            {
                using var decoded = value.ValueKind == JsonValueKind.String ? JsonDocument.Parse(value.GetString()!, Strict) : null;
                var input = decoded?.RootElement ?? value;
                return input.ValueKind == JsonValueKind.Object ? FormatValue(input, 0) : redacted;
            }
            catch (Exception e) when (Unsupported(e)) { return redacted; }
        }

        private sealed class Projection(bool detail, bool export = false)
        {
            private sealed class Turn(int number)
            {
                internal readonly int Number = number;
                internal int Tools;
                internal string Prompt = "", Last = "", Reason = "";
                internal long? Tokens;
            }
            private static string End(string reason) => reason switch
            {
                "completed" => "已完成", "aborted" => "已中止", "blocked" => "受阻", "error" => "执行失败",
                "max-tokens" => "达到上限", "interrupted" => "已中断", "forked" => "已分支", _ => ""
            };
            private static string Model(JsonElement data)
            {
                var name = Text(data, "model");
                return name.Length is >= 1 and <= 64 && name.All(c => char.IsAsciiLetterOrDigit(c) ||
                    c is '.' or '_' or '-') ? name : "";
            }
            private static string? CallId(JsonElement data, string key) =>
                Field(data, key).ValueKind == JsonValueKind.String ? Limit(Text(data, key), 256) :
                Natural(data, key)?.ToString(CultureInfo.InvariantCulture);
            private bool hidden, content;
            private readonly List<Row> rows = [];
            private readonly Queue<Turn> graph = new(4);
            private readonly Dictionary<string, string> tools = new(StringComparer.Ordinal);
            private string model = "", title = "", prompt = "", answer = "";
            private Turn? turn;
            private int total, done, calls, visible;
            private long? input, output;
            private long? time, lastTime;
            private string clock = "—";

            internal void Header(JsonElement data, string key)
            {
                Require(Text(data, "type") == "session" && Natural(data, "version") == 4 &&
                    key.Length > 0 && Text(data, "id") == key);
                var depth = Field(data, "delegationDepth");
                Require(depth.ValueKind is JsonValueKind.Number or JsonValueKind.Undefined or JsonValueKind.Null);
                hidden = Hidden(data) || Text(data, "origin") is "subagent" or "side" ||
                    depth.ValueKind == JsonValueKind.Number && depth.GetDouble() > 0;
                model = Model(data);
            }
            private void Start()
            {
                turn = new(++total);
                if (!detail) return;
                if (graph.Count == 4) graph.Dequeue();
                graph.Enqueue(turn);
            }
            private void Emit(string kind, string body, string hint = "", string result = "")
            {
                if (turn == null) Start();
                if (!detail) return;
                if (time != lastTime)
                {
                    clock = time is long ms && ms <= 253402300799999L
                        ? DateTimeOffset.FromUnixTimeMilliseconds(ms).ToLocalTime().ToString("HH:mm", CultureInfo.InvariantCulture) : "—";
                    lastTime = time;
                }
                if (export) Require(rows.Count < 5000);
                rows.Add(new(clock, kind, total - 1, body, hint, result));
            }
            internal void Add(JsonElement item)
            {
                var type = Text(item, "type");
                if (!export) Require(type.Length != 0 && type != "session");
                if (hidden || Hidden(item)) return;
                var data = Field(item, "data");
                var message = Field(data, "message");
                var source = Field(data, "source");
                if (data.ValueKind != JsonValueKind.Object || Hidden(data) || Hidden(message) ||
                    Hidden(source) || PrivateContent(message) || PrivateContent(data)) return;
                if (type == "request/context")
                {
                    if (Model(data) is { Length: > 0 } value) model = value;
                    return;
                }
                string op = Text(item, "surfaceOp");
                if (op == "stream") return;
                time = Natural(item, "time");
                switch (type)
                {
                    case "session/title":
                        if (Field(data, "title").ValueKind == JsonValueKind.String && Text(data, "title") is { } name &&
                            (export || name.Trim().Length > 0))
                            title = Prefix((export ? name : Limit(name, 120)).Trim(), 120);
                        break;
                    case "turn/start": Start(); Emit("plan", "开始第 " + total + " 轮", "", "收到新一轮任务。"); break;
                    case "step/start": Emit("plan", "开始模型步骤", "执行记录", "模型调用与工具执行已开始。"); break;
                    case "step/end": Emit("ok", "模型步骤结束", "执行记录", "已收到步骤结束事件。"); break;
                    case "assistant/attempt": Emit("info", "模型调用未生成消息", "执行记录", "本次尝试没有产生可见回复。"); break;
                    case "user/message" when op == "append" && Text(source, "kind") == "user":
                    {
                        var body = Message(data, export);
                        if (body.Length == 0) break;
                        if (turn == null || turn.Reason != "") Start();
                        if (prompt == "") prompt = Prefix(body, 48);
                        if (detail && turn!.Prompt == "") turn.Prompt = body;
                        Emit("me", body);
                        content = true; visible++;
                        break;
                    }
                    case "assistant/message" when op == "append" && message.ValueKind == JsonValueKind.Object:
                    {
                        var body = Message(message, export);
                        if (body.Length > 0)
                        {
                            Emit("ai", body);
                            if (detail) answer = turn!.Last = body;
                            content = true; visible++;
                        }
                        var usage = Field(data, "usage");
                        if (Natural(usage, "inputTokens") is long i && Natural(usage, "outputTokens") is long o)
                        {
                            checked
                            {
                                input = (input ?? 0) + i; output = (output ?? 0) + o;
                                if (turn != null) turn.Tokens = (turn.Tokens ?? 0) + i + o;
                            }
                            content = true;
                        }
                        break;
                    }
                    case "approval/asked" when Text(data, "toolName") is { Length: > 0 } tool:
                        Emit("info", "申请使用 " + Prefix(tool, 100), "权限审批", "DSH 已发起权限请求。只有仍有效的实时请求可以处理。");
                        break;
                    case "approval/decided":
                        Emit("info", Text(data, "outcome") switch
                        {
                            "allowed-once" => "已允许本次操作", "rejected" => "已拒绝", "unavailable" => "未能获取审批",
                            "cancelled" => "已取消", _ => "审批已结束"
                        }, "审批结果", "DSH 已记录本次审批结果。");
                        break;
                    case "tool/call" when export || Text(data, "name").Length > 0:
                    {
                        string shortName = Field(data, "name").ValueKind == JsonValueKind.String ?
                            Prefix(Text(data, "name"), 100) : "未命名工具";
                        if (detail && CallId(data, "callId") is string call) tools[call] = shortName;
                        Emit("read", "调用 " + shortName, "工具请求", detail ? Arguments(Field(data, "arguments")) : "");
                        calls++; turn!.Tools++; visible++; content = true;
                        break;
                    }
                    case "tool/result" when op == "append" && message.ValueKind == JsonValueKind.Object:
                    {
                        var nameOfTool = tools.GetValueOrDefault(CallId(message, "toolCallId") ?? "undefined", "工具");
                        bool error = Yes(message, "isError");
                        string body = Message(message, export);
                        Emit(error ? "err" : "ok", nameOfTool + " 返回", error ? "执行失败" : "已返回",
                            body.Length > 0 ? body : "没有文本输出。");
                        visible++;
                        break;
                    }
                    case "turn/end":
                    {
                        var reason = Text(Field(data, "reason"), "kind");
                        string label = End(reason);
                        if (label.Length == 0) { label = "状态未知"; reason = ""; }
                        Emit(reason == "completed" ? "end" : "info", "本轮结束", label, "本轮状态为「" + label + "」。");
                        if (turn!.Reason == "completed") done--;
                        turn.Reason = reason;
                        if (reason == "completed") done++;
                        break;
                    }
                }
            }

            internal (Project? Meta, History? Detail) Finish(string id, string revision, string bookmark, double modified, bool partial)
            {
                if ((!content && !export) || visible == 0 || turn == null) return (null, null);
                var name = title != "" ? title : prompt != "" ? prompt : "未命名会话";
                int state = turn.Reason switch { "completed" => 2, "" => 1, _ => 0 };
                var project = new Project(id, bookmark, revision, name, model, done, total, state,
                    state == 1 ? (export ? "未记录结束" : "未结束") : End(turn.Reason), calls,
                    input == null ? null : new Usage(input.Value, output!.Value), false, false, partial, false, modified, null, null, 0, 0);
                if (!detail) return (project, null);
                var steps = graph.Select(t => new Step("第 " + t.Number + " 轮", t.Tools > 0 ? "term" : "chat",
                    t.Reason switch { "completed" => 2, "" => 3, _ => 0 }, t.Reason == "" ? "未记录结束" : End(t.Reason),
                    string.Join('\n', new[] { t.Prompt, t.Last, "工具调用 " + t.Tools + " 次" }.Where(x => x != "")))).ToArray();
                int offset = total - steps.Length;
                if (offset > 0)
                    foreach (var row in rows) row.Rebase(offset);
                return (project, new(id, revision, rows.ToArray(), steps, graph.Select(t => new Round(t.Tokens)).ToArray(),
                    answer == "" ? "尚未收到可展示的助手回复。" : answer));
            }
        }
    }
}
