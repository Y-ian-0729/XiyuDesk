using System.Globalization;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace XiyuDesk;

internal sealed class PersonalIssue(string message) : Exception(message);

// The personal v1 stores are distinct from workspace, themes and component metadata.
// A malformed, oversized or externally replaced store must never become an empty save.
internal sealed class PersonalLibrary(WindowSettings settings, string kind)
{
    internal bool Diary => kind == "moyi";
    internal string Field => Diary ? "entries" : "cards";
    private readonly JsonElement key = JsonSerializer.SerializeToElement(new { kind });
    internal JsonArray Rows { get; private set; } = [];
    internal bool Missing { get; private set; }
    private byte[]? baseline;
    internal static readonly JsonSerializerOptions Json = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
    internal static readonly Dictionary<string, string> Moods = new()
    {
        ["happy"] = "开心", ["calm"] = "平静", ["excited"] = "兴奋", ["tired"] = "疲惫", ["sad"] = "难过", ["angry"] = "生气"
    };
    internal static readonly Dictionary<string, string> Weather = new()
    {
        ["sunny"] = "晴天", ["cloudy"] = "多云", ["rainy"] = "雨天", ["windy"] = "有风", ["snowy"] = "雪天"
    };
    internal static string Iso(DateTime day) => day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    internal static string Stamp() => DateTime.Now.ToString("yyyy-MM-dd'T'HH:mm:ss.fff", CultureInfo.InvariantCulture);
    internal static string S(JsonNode row, string key) => (string?)row[key] ?? "";
    internal static bool Id(string? id) => id is { Length: > 0 and <= 160 } && !id.Any(c => char.IsControl(c) || char.IsWhiteSpace(c));
    private static bool Day(string value) => DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture,
        DateTimeStyles.None, out _);
    private static bool Timestamp(string value) => value.Length is >= 10 and <= 40 && Day(value[..10]) &&
        (value.Length == 10 || value[10] == 'T' && DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture,
            DateTimeStyles.None, out _));
    private static bool Text(JsonNode? node, int limit, bool required = false) =>
        (string?)node is { } s && s.Length <= limit && (!required || !string.IsNullOrWhiteSpace(s)) && !s.Contains('\0');
    private static bool Category(JsonObject row, string key, Dictionary<string, string> options) =>
        row.ContainsKey(key) && (row[key] == null || options.ContainsKey(S(row, key)));
    private static bool ValidDiary(JsonObject row) => Id(S(row, "id")) &&
        Text(row["title"], 160) && Text(row["text"], 20000) &&
        (!string.IsNullOrWhiteSpace(S(row, "text")) || !string.IsNullOrWhiteSpace(S(row, "title"))) &&
        Timestamp(S(row, "at")) && Timestamp(S(row, "updated")) &&
        Category(row, "mood", Moods) && Category(row, "weather", Weather) &&
        row["tags"] is JsonArray { Count: <= 20 } tags && tags.All(t => Text(t, 48, true));
    private static bool ValidCard(JsonObject row) => Text(row["question"], 512, true) && Text(row["answer"], 32000, true) &&
        Text(row["source"], 4000) && (int?)row["interval"] is >= 0 and <= 90 &&
        (string?)row["last"] is { } last && (last == "" || Day(last)) &&
        (string?)row["due"] is { } due && (due == "" || Day(due));
    internal static void Validate(JsonArray rows, bool diary)
    {
        if (rows.Count > (diary ? 1000 : 240)) throw new PersonalIssue(diary ? "日记已达到 1000 篇上限。" : "知识卡已达到 240 张上限。");
        HashSet<string> ids = [];
        foreach (var item in rows)
        {
            if (item is not JsonObject row || !(diary ? ValidDiary(row) : ValidCard(row)) ||
                row.ContainsKey("id") && (!Id(S(row, "id")) || !ids.Add(S(row, "id"))))
                throw new PersonalIssue("记录格式无效或标识重复，请检查日期、长度和必填内容。");
        }
    }
    private static byte[] Fingerprint(string? text) => SHA256.HashData(MemoryMarshal.AsBytes(text.AsSpan()));
    internal bool Current() => baseline != null && baseline.AsSpan().SequenceEqual(Fingerprint(settings.LoadPersonal(key)));

    internal void Read()
    {
        baseline = null;
        var text = settings.LoadPersonal(key);
        JsonArray entries = [];
        if (text != null)
        {
            var root = JsonNode.Parse(text, documentOptions: new() { AllowDuplicateProperties = false, MaxDepth = 16 })?.AsObject();
            if (root?.Count != 2 || (int?)root["version"] != 1 || root[Field] is not JsonArray list)
                throw new PersonalIssue("当前版本无法读取此记录，已保留原文件。");
            Validate(list, Diary);
            entries = list;
        }
        Rows = entries;
        Missing = text == null;
        baseline = Fingerprint(text);
    }

    internal void Save(JsonArray next)
    {
        Validate(next, Diary);
        string value = "{\"version\":1,\"" + Field + "\":" + next.ToJsonString(Json) + "}";
        if (Encoding.UTF8.GetByteCount(value) > 2 * 1024 * 1024) throw new PersonalIssue("记录超过 2 MiB，请先导出或减少内容。");
        lock (settings)
        {
            if (!Current()) throw new PersonalIssue("本机数据已变化。请复制草稿后重新读取。");
            if (!settings.SavePersonal(JsonSerializer.SerializeToElement(new { kind, value }, Json)))
                throw new PersonalIssue("保存失败。请检查空间与写入权限。");
            baseline = Fingerprint(value);
            Missing = false;
            Rows = next;
        }
    }

    internal static JsonObject Grade(JsonObject card, int grade, DateTime today)
    {
        if (grade is not (1 or 3 or 7)) throw new ArgumentOutOfRangeException(nameof(grade));
        var next = card.DeepClone().AsObject();
        int interval = grade == 1 ? 1 : Math.Min(90, Math.Max(grade, (grade == 3 ? 2 : 3) * (int)card["interval"]!));
        next["interval"] = interval;
        next["last"] = Iso(today);
        next["due"] = Iso(today.AddDays(interval));
        return next;
    }

    internal static bool SameCard(JsonNode a, JsonNode b) =>
        S(a, "question") == S(b, "question") && S(a, "answer") == S(b, "answer") && S(a, "source") == S(b, "source");
    internal static string Markdown(JsonNode card)
    {
        string source = S(card, "source");
        return "# " + S(card, "question") + "\n\n" + S(card, "answer") +
            (source.Length == 0 ? "" : "\n\n---\n\n来源 · " + source) + "\n";
    }
    internal static JsonObject ParseMarkdown(string text)
    {
        if (text.Length > 160 * 1024 || text.Contains('\0') || text.Contains('\uFFFD')) throw new InvalidDataException();
        text = text.ReplaceLineEndings("\n").Trim();
        var meta = new Dictionary<string, string>();
        if (text.StartsWith("---\n", StringComparison.Ordinal))
        {
            int end = text.IndexOf("\n---\n", 4, StringComparison.Ordinal);
            if (end < 0) throw new InvalidDataException();
            foreach (string line in text[4..end].Split('\n'))
            {
                var pair = line.Split(':', 2, StringSplitOptions.TrimEntries);
                if (pair.Length != 2 || pair[0] is not ("title" or "source" or "due")) continue;
                string value = pair[1];
                if (value.StartsWith('"') && value.EndsWith('"'))
                {
                    try { value = JsonSerializer.Deserialize<string>(value) ?? ""; }
                    catch (JsonException) { value = value.Trim('"'); }
                }
                meta.TryAdd(pair[0], value.Trim('\''));
            }
            text = text[(end + 5)..].Trim();
        }
        var trace = Regex.Match(text, @"\n---\n+<details>\n+<summary>机器信息");
        if (trace.Success) text = text[..trace.Index];
        var heading = Regex.Match(text, @"^#[ \t]+([^\n]+)\n");
        string question = heading.Success ? heading.Groups[1].Value.Trim() : meta.GetValueOrDefault("title", "");
        string source = meta.GetValueOrDefault("source", "");
        var answer = text[heading.Length..].Trim();
        const string marker = "\n\n---\n\n来源 · ";
        int index = answer.LastIndexOf(marker, StringComparison.Ordinal);
        if (index >= 0)
        {
            source = answer[(index + marker.Length)..].Trim();
            answer = answer[..index].Trim();
        }
        var due = meta.GetValueOrDefault("due", "");
        JsonObject card = new()
        {
            ["id"] = Guid.NewGuid().ToString(), ["question"] = question.ReplaceLineEndings(" "),
            ["answer"] = answer, ["source"] = source, ["last"] = "", ["due"] = Day(due) ? due : "", ["interval"] = 0
        };
        return ValidCard(card) ? card : throw new InvalidDataException();
    }

    internal static string DiaryCopy(IEnumerable<JsonObject> list, string userId)
    {
        if (!Id(userId)) throw new PersonalIssue("请填写墨忆目标账号 ID。");
        return JsonSerializer.Serialize(new
        {
            version = 2, app_version = "0.3.0", exported_at = Stamp(), media = Array.Empty<int>(),
            data = new
            {
                diaries = list.Select(row => new
                {
                    id = Guid.NewGuid().ToString(), userId, type = "text", title = S(row, "title"),
                    content = JsonSerializer.Serialize(new[] { new { insert = S(row, "text") + "\n" } }, Json),
                    mood = row["mood"], weather = row["weather"], tags = row["tags"],
                    createdAt = S(row, "at"), updatedAt = S(row, "updated")
                }),
                tasks = Array.Empty<int>(), users = Array.Empty<int>()
            }
        }, Json);
    }
    private static string Plain(string content)
    {
        if (!content.TrimStart().StartsWith('[') && !content.TrimStart().StartsWith('{')) return content;
        try
        {
            using var doc = JsonDocument.Parse(content);
            var ops = doc.RootElement;
            if (ops.ValueKind == JsonValueKind.Object && !ops.TryGetProperty("ops", out ops)) return content;
            if (ops.ValueKind != JsonValueKind.Array) return content;
            StringBuilder b = new();
            bool rich = doc.RootElement.ValueKind == JsonValueKind.Object;
            foreach (var op in ops.EnumerateArray())
            {
                if (op.ValueKind != JsonValueKind.Object) continue;
                if (op.TryGetProperty("insert", out var insert))
                {
                    rich = true;
                    if (insert.ValueKind == JsonValueKind.String) b.Append(insert.GetString());
                }
                if (op.TryGetProperty("retain", out _) || op.TryGetProperty("delete", out _)) rich = true;
            }
            if (!rich) return content;
            if (b.Length > 0 && b[^1] == '\n') b.Length--;
            return b.ToString();
        }
        catch (JsonException) { return content; }
    }

    // Extract the explicitly allowed projection; never hold on to the parsed
    // backup or follow an embed, attachment path or Markdown URL.
    internal static Dictionary<string, List<JsonObject>> ParseBackup(string text)
    {
        using var doc = JsonDocument.Parse(text.TrimStart('\uFEFF'), new() { AllowDuplicateProperties = false });
        var root = doc.RootElement;
        if (root.GetProperty("version").GetInt32() != 2 || root.GetProperty("data").GetProperty("diaries") is not
            { ValueKind: JsonValueKind.Array } diaries) throw new InvalidDataException();
        Dictionary<string, List<JsonObject>> groups = [];
        HashSet<string> ids = [];
        foreach (var d in diaries.EnumerateArray())
        {
            string Read(string field) => d.TryGetProperty(field, out var property) && property.ValueKind == JsonValueKind.String ?
                property.GetString()! : "";
            if (d.ValueKind != JsonValueKind.Object || Read("type") != "text" || !Id(Read("id")) || !Id(Read("userId")) ||
                d.TryGetProperty("content", out var body) && body.ValueKind is not (JsonValueKind.String or JsonValueKind.Null)) continue;
            var tags = new JsonArray();
            if (d.TryGetProperty("tags", out var labels) && labels.ValueKind == JsonValueKind.Array)
                foreach (var tag in labels.EnumerateArray())
                    if (tag.ValueKind == JsonValueKind.String && tag.GetString()?.Trim() is { Length: > 0 and <= 48 } label &&
                        tags.Count < 20 && !tags.Any(t => (string?)t == label)) tags.Add(label);
            var row = new JsonObject
            {
                ["id"] = Read("id"), ["title"] = Read("title"), ["text"] = Plain(Read("content")),
                ["at"] = Read("createdAt"), ["updated"] = Timestamp(Read("updatedAt")) ? Read("updatedAt") : Read("createdAt"),
                ["mood"] = Moods.ContainsKey(Read("mood")) ? Read("mood") : null,
                ["weather"] = Weather.ContainsKey(Read("weather")) ? Read("weather") : null, ["tags"] = tags
            };
            if (!ValidDiary(row) || !ids.Add(Read("id"))) continue;
            if (!groups.TryGetValue(Read("userId"), out var list)) groups[Read("userId")] = list = [];
            list.Add(row);
        }
        return groups;
    }
}
