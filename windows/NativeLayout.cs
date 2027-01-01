using System.Text.Json;
using System.Text.Json.Serialization;

namespace XiyuDesk;

internal static class NativeCatalog
{
    internal static readonly Dictionary<string, string> Titles = new()
    {
        ["sessions"] = "DSH 会话", ["archive"] = "会话归档", ["calendar"] = "日历",
        ["tasks"] = "待办事项", ["notes"] = "便签", ["countdown"] = "倒数日", ["focus"] = "专注",
        ["moyi"] = "墨忆日记", ["kmp"] = "学习卡片", ["explain"] = "独立讲解", ["translation"] = "实时翻译",
        ["apps"] = "应用库", ["dock"] = "Dock", ["organizer"] = "桌面整理", ["music"] = "音乐",
        ["weather"] = "天气", ["resources"] = "资源监控", ["wallpaper"] = "壁纸", ["designer"] = "布局设计",
        ["scenes"] = "场景", ["studio"] = "自动化", ["software"] = "软件控制", ["market"] = "主题市场",
        ["extensions"] = "扩展", ["crossScreen"] = "跨屏工作台"
    };

    internal static bool Card(string id) => id is "tasks" or "notes" or "calendar" or "countdown" or
        "focus" or "weather" or "resources" or "moyi" or "kmp";
    internal static bool Resident(string id) => Card(id) || id is "music" or "apps" or "dock" or "organizer" or "software" or "explain" or "translation" or "extensions";
    internal static bool Native(string id) => Resident(id) || id is "sessions" or "archive";
}

// Store geometry only. Restoring a screen never runs an action or opens a session.
internal sealed record NativeBox(string Id, int X, int Y, int W, int H)
{
    [JsonIgnore]
    internal bool Valid => Id != null && (Id == "bar" || NativeCatalog.Resident(Id)) &&
        X >= 0 && Y >= 0 && W is > 0 and <= 10000 && H is > 0 and <= 10000 &&
        X <= 10000 - W && Y <= 10000 - H;
}

internal sealed record NativeLayout(int Version, bool Active, NativeBox[] Tiles)
{
    internal static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        MaxDepth = 4, AllowDuplicateProperties = false, UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectRequiredConstructorParameters = true
    };
    internal static bool Valid(byte[] data)
    {
        var value = JsonSerializer.Deserialize<NativeLayout>(data, Options);
        return value is { Version: 1, Tiles.Length: <= 24 } &&
            value.Tiles.All(box => box is { Valid: true }) &&
            value.Tiles.Select(box => box.Id).Distinct().Count() == value.Tiles.Length;
    }
}

internal sealed partial class WindowSettings
{
    internal bool ActiveDesktop(string? display)
    {
        string? text = NativeText(display);
        return text != null && JsonSerializer.Deserialize<NativeLayout>(text, NativeLayout.Options)?.Active == true;
    }

    internal bool NeedsFullRenderer(string[] ids, bool systemDesktop)
    {
        if (ids.Contains("studio") && LoadStudio() is string studio)
        {
            using var state = JsonDocument.Parse(studio);
            if (state.RootElement.TryGetProperty("rules", out var rules) &&
                (rules.ValueKind != JsonValueKind.Array || rules.GetArrayLength() > 0)) return true;
        }
        if (!systemDesktop && ids.Contains("wallpaper") && ExistsForDocument(Path.Combine(directory, "media-v1", "wall0.json"))) return true;
        foreach (var id in new[] { "moyi", "kmp" })
            if (ids.Contains(id) && ExistsForDocument(Path.Combine(directory, "links-v1", id + ".state.json"))) return true;
        return false;
    }

    private string NativePath(string? display)
    {
        if (display != null && !DisplayLayouts.ValidId(display)) throw new InvalidDataException();
        return Path.Combine(directory, "native-" + (display ?? "primary") + "-v1.json");
    }

    internal string? NativeText(string? display) =>
        ReadDocument(NativePath(display), 8192, validate: NativeLayout.Valid);

    internal string StoreNative(string? display, string? original, NativeLayout layout)
    {
        var data = JsonSerializer.SerializeToUtf8Bytes(layout, NativeLayout.Options);
        if (data.Length > 8192 || !NativeLayout.Valid(data) || NativeText(display) != original)
            throw new InvalidDataException();
        SaveDocument(NativePath(display), data, 8192, validate: NativeLayout.Valid);
        return Utf8.GetString(data);
    }
}
