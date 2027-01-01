using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace XiyuDesk;

// v1 is shared with web/studio-state.js and the legacy software component.
// A rejected document remains read-only. Never discard an unrecognized field.
internal sealed record StudioBinding(string Name, string Kind, string? App = null, string? Source = null,
    string? Folder = null, string? FolderName = null, string? Port = null)
{
    private static bool Hex(string? value, int n) => value?.Length == n && value.All(char.IsAsciiHexDigitLower);
    internal static bool PortId(string? value) => value is { Length: > 0 and <= 48 } && char.IsAsciiLetterLower(value[0])
        && value.All(c => char.IsAsciiLetterLower(c) || char.IsAsciiDigit(c) || c is '-' or '_');

    internal bool Valid(string id)
    {
        if (!StudioState.Text(Name, 24) || App != null && !Hex(App, 64) ||
            !StudioState.Kinds.ContainsKey(Kind) ||
            (!StudioState.AppSlot(id) && StudioState.Templates.GetValueOrDefault(id)?.Kind != Kind) ||
            (Kind != "player" && Source != null) || Kind != "downloads" && (Folder != null || FolderName != null) ||
            Kind != "port" && Port != null) return false;
        return Kind switch
        {
            "player" => Hex(Source, 64) || Source == id && id is "qq" or "netease",
            "downloads" => Folder == null ? FolderName == null : Hex(Folder, 32) && StudioState.Text(FolderName, 260),
            "launcher" => App != null,
            "port" => PortId(Port),
            _ => false
        };
    }
}

internal sealed record StudioRule(string Id, bool Enabled, string Trigger, string Action, string? Value = null, string? At = null)
{
    internal bool Same(StudioRule other) =>
        Trigger == other.Trigger && Action == other.Action && Value == other.Value && At == other.At;

    internal bool Valid()
    {
        if (!StudioState.Text(Id, 80) || !Id.All(c => char.IsAsciiDigit(c) || char.IsAsciiLetterLower(c) || c == '-') ||
            Trigger == null || !StudioState.Triggers.ContainsKey(Trigger) || (Trigger == "daily" ?
                !TimeOnly.TryParseExact(At, "HH:mm", System.Globalization.CultureInfo.InvariantCulture,
                    System.Globalization.DateTimeStyles.None, out _) : At != null)) return false;
        return Action switch
        {
            "notify" => StudioState.Text(Value, 160),
            "task" => Trigger != "task.add" && StudioState.Text(Value, 100),
            "note" => StudioState.Text(Value, 500),
            "play" or "pause" => Value == null,
            "preset" => Value is "0" or "1" or "2",
            "open" => Value != null && StudioState.Utility(Value),
            _ => false
        };
    }
    internal string Summary => StudioState.Triggers[Trigger] + (At == null ? "" : " " + At) + "  →  " + StudioState.Actions[Action];
}

internal sealed record StudioState(int Version, bool Paused, StudioRule[] Rules, Dictionary<string, StudioBinding> Bindings)
{
    internal static readonly Dictionary<string, string> Triggers = new()
    {
        ["focus.start"] = "开始专注", ["focus.end"] = "完成一轮专注", ["daily"] = "每天定时",
        ["calendar.select"] = "选择日历日期", ["task.add"] = "新增待办", ["task.done"] = "完成待办",
        ["diary.saved"] = "保存日记", ["card.saved"] = "保存知识卡", ["music.end"] = "本地歌曲播放结束",
        ["download.new"] = "下载目录出现新文件", ["project.done"] = "DSH 项目完成", ["project.approval"] = "DSH 项目待审批"
    };
    internal static readonly Dictionary<string, string> Actions = new()
    {
        ["notify"] = "显示提醒", ["task"] = "添加待办", ["note"] = "追加便签", ["open"] = "打开组件速览",
        ["preset"] = "切换桌面方案", ["play"] = "播放本地音乐", ["pause"] = "暂停本地音乐"
    };
    internal static readonly Dictionary<string, StudioBinding> Templates = new()
    {
        ["netease"] = new("网易云音乐", "player", Source: "netease"),
        ["qq"] = new("QQ 音乐", "player", Source: "qq"), ["baidu"] = new("百度网盘", "downloads")
    };
    internal static readonly Dictionary<string, string> Kinds = new()
    {
        ["player"] = "媒体遥控", ["downloads"] = "下载文件夹", ["launcher"] = "应用快捷入口", ["port"] = "自研软件接口"
    };
    internal static readonly Dictionary<string, string> Utilities = new()
    {
        ["notes"] = "便签", ["tasks"] = "待办", ["countdown"] = "倒数日", ["resources"] = "系统资源",
        ["calendar"] = "日历", ["weather"] = "天气", ["moyiWrite"] = "墨忆速记", ["moyiMood"] = "心情月历",
        ["moyiReview"] = "时光回顾", ["kmpCards"] = "知识卡盒", ["kmpReview"] = "今日自测", ["kmpAsk"] = "独立讲解",
        ["netease"] = "网易云音乐", ["qq"] = "QQ 音乐", ["baidu"] = "百度网盘"
    };
    internal static readonly string[] Scenes = ["日常", "专注", "项目"];
    internal static string[] Slots => [..Templates.Keys, "app0", "app1", "app2", "app3", "app4"];
    internal static bool AppSlot(string id) => id.Length == 4 && id.StartsWith("app", StringComparison.Ordinal) && id[3] is >= '0' and <= '4';
    internal static bool Extension(string id) => id.Length == 4 && id.StartsWith("ext", StringComparison.Ordinal) && id[3] is >= '0' and <= '5';
    internal static bool Utility(string id) => Utilities.ContainsKey(id) || AppSlot(id) || Extension(id);
    internal static string Pack(string id) => id switch
    {
        "moyiWrite" or "moyiReview" or "moyiMood" => "moyi",
        "kmpCards" or "kmpReview" => "kmp", "kmpAsk" => "explain",
        _ when AppSlot(id) || Templates.ContainsKey(id) => "software",
        _ when Extension(id) => "extensions",
        _ => id
    };
    internal static bool Text(string? value, int limit) => !string.IsNullOrWhiteSpace(value) && value.Length <= limit &&
        value.Trim() == value && !value.Any(c => c < 32 || c == 127);

    private static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        MaxDepth = 6, AllowDuplicateProperties = false, RespectNullableAnnotations = true,
        RespectRequiredConstructorParameters = true, UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };
    internal static StudioState Empty() => new(1, false, [], new());
    internal static StudioState Parse(string? text)
    {
        if (text == null) return Empty();
        using var doc = JsonDocument.Parse(text, new() { AllowDuplicateProperties = false, MaxDepth = 6 });
        // Explicit nulls would be silently dropped by WhenWritingNull.
        static bool HasNull(JsonElement e) => e.ValueKind switch
        {
            JsonValueKind.Object => e.EnumerateObject().Any(x => HasNull(x.Value)),
            JsonValueKind.Array => e.EnumerateArray().Any(HasNull),
            _ => e.ValueKind == JsonValueKind.Null
        };
        if (HasNull(doc.RootElement)) throw new InvalidDataException();
        var result = doc.RootElement.Deserialize<StudioState>(Options) ?? throw new InvalidDataException();
        result.Validate();
        return result;
    }
    internal void Validate()
    {
        if (Version != 1 || Rules.Length > 64 || Bindings.Count > 8 ||
            Rules.Any(r => r == null || !r.Valid()) || Rules.Select(r => r.Id).Distinct().Count() != Rules.Length ||
            Bindings.Any(pair => pair.Value == null || !pair.Value.Valid(pair.Key))) throw new InvalidDataException();
    }
    internal string Encode()
    {
        Validate();
        var bytes = JsonSerializer.SerializeToUtf8Bytes(this, Options);
        if (bytes.Length > 262144) throw new InvalidDataException();
        return System.Text.Encoding.UTF8.GetString(bytes);
    }
}

internal sealed record StudioWidget(string Id, string? Size = null, string? Position = null, string? Shape = null,
    string? Fit = null, int? Scale = null, string? Aspect = null, string? Text = null, string? Date = null, string? Priority = null);
internal sealed record StudioPlan(StudioWidget[] Widgets, StudioRule[] Rules);
internal sealed class StudioError(string message) : Exception(message);

// Reuse the active downloads component's bounded, read-only samples.
// Existing files form a silent baseline. New files must settle across two reads.
internal sealed class StudioDownloads(int epoch)
{
    internal int Epoch => epoch;
    private sealed record Sampled(long Bytes, long Modified, bool Settled);
    private Dictionary<string, Sampled>? previous;
    private long since;
    internal void Sample(JsonElement data, string id, long now, Action<string, string> emit)
    {
        Dictionary<string, Sampled> next = new(StringComparer.OrdinalIgnoreCase);
        if (previous == null) since = now - 1500;
        foreach (var file in data.GetProperty("files").EnumerateArray().Take(12))
        {
            if (file.GetProperty("partial").GetBoolean()) continue;
            string name = file.GetProperty("name").GetString()!;
            long size = file.GetProperty("bytes").GetInt64(), modified = file.GetProperty("modified").GetInt64();
            bool settled = previous == null || modified < since;
            if (!settled && previous!.TryGetValue(name, out var prior))
            {
                settled = prior.Settled;
                if (!settled && prior.Bytes == size && prior.Modified == modified)
                {
                    settled = true;
                    emit(name, id + "|" + modified + "|" + name);
                }
            }
            next[name] = new(size, modified, settled);
        }
        previous = next;
    }
}
