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
    internal static bool Native(string id) => Titles.ContainsKey(id);
}

// Only validated geometry, visual metadata and local schedules are serialized.
internal sealed record NativeRule(string When, int Slot, int Start, int End)
{
    internal static readonly string[] Conditions =
        ["time", "workday", "weekend", "focus", "running", "waiting", "wide", "narrow", "night", "day", "idle", "quiet"];
    internal bool Valid => Conditions.Take(9).Contains(When) && Slot is >= 0 and <= 2 &&
        Start is >= 0 and < 1440 && End is >= 0 and < 1440 && Start != End;
}

internal readonly record struct NativeSituation(DateTime Now, int Width, int Height, bool Focus, bool Running, bool Waiting)
{
    internal bool Matches(string? key, int start = 0, int end = 0)
    {
        var minute = Now.Hour * 60 + Now.Minute;
        var weekend = Now.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday;
        return key switch
        {
            null => true,
            "time" => start < end ? minute >= start && minute < end : start > end && (minute >= start || minute < end),
            "workday" => !weekend, "weekend" => weekend,
            "focus" => Focus, "quiet" => !Focus, "running" => Running, "idle" => !Running, "waiting" => Waiting,
            "wide" => Width >= Height * 1.9, "narrow" => Width <= Height * 1.4,
            "day" => minute >= 420 && minute < 1140, "night" => minute < 420 || minute >= 1140,
            _ => false
        };
    }
}

internal sealed record NativeStyle
{
    public string Shape { get; init; } = "auto";
    public string Material { get; init; } = "auto";
    public string Fit { get; init; } = "auto";
    public int? Ratio { get; init; }
    public int Radius { get; init; } = 8;
    public int Zoom { get; init; } = 100;
    public int Rotate { get; init; }
    public int Opacity { get; init; } = 100;
    public int Stroke { get; init; }
    public string StrokeColor { get; init; } = "#71e3d4";
    public int Shadow { get; init; }
    public int Blur { get; init; } = 12;
    public string ShadowColor { get; init; } = "#081325";
    public int OffsetX { get; init; }
    public int OffsetY { get; init; } = 3;
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool Locked { get; init; }
    public int? Group { get; init; }
    public int[]? Parents { get; init; }
    public int? Level { get; init; }
    public string? VisibleWhen { get; init; }
    public int? FromMinute { get; init; }
    public int? ToMinute { get; init; }
    internal static bool ColorValid(string? v) => v is { Length: 7 } && v[0] == '#' && v.Skip(1).All(char.IsAsciiHexDigit);
    internal int[] Groups => Group is int g ? [g, ..Parents ?? []] : [];
    internal static readonly NativeStyle Default = new();
    internal NativeStyle WithGroups(int[] ids) => this with
    {
        Group = ids.Length > 0 ? ids[0] : null, Parents = ids.Length > 1 ? ids[1..] : null
    };
    internal bool Valid =>
        Shape is "auto" or "square" or "round" or "pill" or "circle" or "custom" &&
        Material is "auto" or "glass" or "solid" or "mist" or "ink" or "clear" &&
        Fit is "auto" or "contain" or "flow" && Ratio is null or >= 100 and <= 1000000 &&
        Radius is >= 0 and <= 50 && Zoom is >= 60 and <= 160 && Rotate is >= -180 and <= 180 &&
        Opacity is >= 10 and <= 100 && Stroke is >= 0 and <= 12 && ColorValid(StrokeColor) &&
        Shadow is >= 0 and <= 100 && Blur is >= 0 and <= 96 && ColorValid(ShadowColor) &&
        OffsetX is >= -64 and <= 64 && OffsetY is >= -64 and <= 64 && Level is null or >= 1 and <= 47 &&
        Group is null or >= 1 and <= 47 && (Parents == null || Group != null && Parents.Length is > 0 and <= 7 &&
            Parents.All(v => v is >= 1 and <= 47 && v != Group) && Parents.Distinct().Count() == Parents.Length) &&
        (VisibleWhen == null || NativeRule.Conditions.Contains(VisibleWhen)) &&
        (VisibleWhen == "time" ? FromMinute is >= 0 and < 1440 && ToMinute is >= 0 and < 1440 && FromMinute != ToMinute
                               : FromMinute == null && ToMinute == null);
}

// Only local visual settings. Restoring a screen never runs an action or opens a session.
internal sealed record NativeBox(string Id, int X, int Y, int W, int H)
{
    public NativeStyle? Form { get; init; }
    internal NativeStyle Style => Form ?? NativeStyle.Default;
    [JsonIgnore]
    internal bool Valid => Style.Valid && (Id != "bar" || Form == null) && Id != null && (Id == "bar" || NativeCatalog.Resident(Id)) &&
        X >= 0 && Y >= 0 && W is > 0 and <= 10000 && H is > 0 and <= 10000 &&
        X <= 10000 - W && Y <= 10000 - H;
}

internal sealed record NativeLayout(int Version, bool Active, NativeBox[] Tiles)
{
    public NativeBox[]?[]? Profiles { get; init; }
    public NativeRule[]? Switches { get; init; }
    public int Current { get; init; }
    public int Manual { get; init; }
    internal static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        MaxDepth = 10, DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull, AllowDuplicateProperties = false, UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectRequiredConstructorParameters = true
    };
    internal static bool Valid(byte[] data)
    {
        var value = JsonSerializer.Deserialize<NativeLayout>(data, Options);
        return value is { Version: 1, Current: >= 0 and <= 2, Manual: >= 0 and <= 2 } && Check(value.Tiles) &&
            (value.Profiles == null || value.Profiles.Length == 3 && value.Profiles.All(p => p == null || Check(p))) &&
            (value.Switches == null || value.Switches.Length <= 6 && value.Switches.All(r => r is { Valid: true }));
    }

    internal static bool Check(NativeBox[]? tiles)
    {
        if (tiles is not { Length: <= 24 } || !tiles.All(t => t is { Valid: true }) ||
            tiles.Select(t => t.Id).Distinct().Count() != tiles.Length) return false;
        // A group has one parent everywhere. A repeated ancestor is a cycle.
        Dictionary<int, int> parents = [];
        foreach (var tile in tiles)
        {
            int parent = 0;
            foreach (var group in tile.Style.Groups.Reverse())
            {
                if (parents.TryGetValue(group, out var old) && old != parent) return false;
                parents[group] = parent;
                parent = group;
            }
        }
        return true;
    }
}

internal sealed partial class WindowSettings
{
    internal bool ActiveDesktop(string? display)
    {
        string? text = NativeText(display);
        return text != null && JsonSerializer.Deserialize<NativeLayout>(text, NativeLayout.Options)?.Active == true;
    }

    private string NativePath(string? display)
    {
        if (display != null && !DisplayLayouts.ValidId(display)) throw new InvalidDataException();
        return Path.Combine(directory, "native-" + (display ?? "primary") + "-v1.json");
    }

    internal string? NativeText(string? display) =>
        ReadDocument(NativePath(display), 65536, validate: NativeLayout.Valid);

    internal string StoreNative(string? display, string? original, NativeLayout layout)
    {
        var data = JsonSerializer.SerializeToUtf8Bytes(layout, NativeLayout.Options);
        if (data.Length > 65536 || !NativeLayout.Valid(data) || NativeText(display) != original)
            throw new InvalidDataException();
        SaveDocument(NativePath(display), data, 65536, validate: NativeLayout.Valid);
        return Utf8.GetString(data);
    }
}
