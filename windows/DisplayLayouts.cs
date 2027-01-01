using System.Text;
using System.Text.Json;

namespace XiyuDesk;

// Neither Windows device names nor the native monitor interface path leave the
// host. A monitor number is only a label, never the identity of a saved layout.
internal static class DisplayLayouts
{
    internal const int Limit = 256 * 1024;
    private static readonly UTF8Encoding Utf8 = new(false, true);
    internal sealed record Candidate(string Device, string? Key, Size Size, bool Primary);
    internal sealed record Info(string Id, string Name, int Width, int Height, bool Primary,
        bool Multi = false, bool Leader = true);
    internal sealed record Target(Info Info, Rectangle WorkArea);

    // Pair only distinct physical displays with addressable work areas. The
    // first item becomes the fallback leader on a fresh start.
    internal static Target[] Targets(Candidate[] candidates, Rectangle[] areas)
    {
        if (candidates.Length != areas.Length) return [];
        List<Target> screens = [];
        for (var i = 0; i < candidates.Length; i++)
        {
            var area = areas[i];
            if (area.Width <= 0 || area.Height <= 0 || areas.Count(a => a == area) != 1 ||
                candidates.Count(s => s.Device == candidates[i].Device) != 1 ||
                Select(candidates, candidates[i].Device, null) is not { } info) continue;
            screens.Add(new(info, area));
        }
        return screens.OrderByDescending(t => t.Info.Primary).ThenBy(t => t.WorkArea.X)
            .ThenBy(t => t.WorkArea.Y).ToArray();
    }

    // A running window never borrows a different screen's slot. Only a
    // freshly opened leader can fall back to an available monitor.
    internal static Target? Anchor(Target[] targets, string? running, string? preferred) =>
        running != null ? targets.FirstOrDefault(t => t.Info.Id == running) :
            targets.FirstOrDefault(t => t.Info.Id == preferred) ?? targets.FirstOrDefault();

    internal static bool ValidId(string? id) => id is { Length: 64 } && id.All(char.IsAsciiHexDigitLower);

    internal static Info? Select(Candidate[] screens, string device, string? pinnedKey)
    {
        var match = Array.FindIndex(screens, s => s.Device == device);
        if (match < 0) return null;
        var current = screens[match];
        if (current.Key is not { } key || current.Size.Width < 1 || current.Size.Height < 1 ||
            (pinnedKey != null && !string.Equals(key, pinnedKey, StringComparison.OrdinalIgnoreCase)) ||
            screens.Count(s => string.Equals(s.Key, key, StringComparison.OrdinalIgnoreCase)) != 1) return null;
        var id = key.ToLowerInvariant();
        if (!ValidId(id)) return null;
        const string prefix = @"\\.\DISPLAY";
        var number = device.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) &&
            int.TryParse(device.AsSpan(prefix.Length), out var index) && index > 0 ? index : match + 1;
        return new(id, $"显示器 {number}", current.Size.Width, current.Size.Height, current.Primary);
    }

    // Validate the schema both before writing and when checking an existing
    // file. The widget and page vocabulary can grow without a host upgrade.
    internal static byte[]? Bytes(JsonElement args)
    {
        if (args.ValueKind != JsonValueKind.Object || args.EnumerateObject().Count() != 2 ||
            !args.TryGetProperty("id", out var id) || id.ValueKind != JsonValueKind.String || !ValidId(id.GetString()) ||
            !args.TryGetProperty("value", out var value) || value.ValueKind != JsonValueKind.String ||
            value.GetString() is not { Length: > 0 and <= Limit } text || Utf8.GetByteCount(text) > Limit)
            return null;
        var bytes = Utf8.GetBytes(text);
        return ValidDocument(bytes) ? bytes : null;
    }

    internal static bool ValidDocument(byte[] bytes)
    {
        if (bytes.Length is 0 or > Limit) return false;
        using var doc = JsonDocument.Parse(bytes, new JsonDocumentOptions { AllowDuplicateProperties = false, MaxDepth = 8 });
        var root = doc.RootElement;
        return root.ValueKind == JsonValueKind.Object && root.EnumerateObject().All(DocumentField) &&
            root.TryGetProperty("version", out var version) && Number(version, 1, 1) &&
            root.TryGetProperty("profiles", out var profiles) && profiles.ValueKind == JsonValueKind.Array &&
            profiles.GetArrayLength() == 3 && profiles.EnumerateArray().All(Profile);
    }

    private static bool DocumentField(JsonProperty field)
    {
        var value = field.Value;
        return field.Name switch
        {
            "version" or "profiles" => true, // required and checked separately
            "active" => Number(value, 0, 2),
            "switches" => value.ValueKind == JsonValueKind.Array && value.GetArrayLength() <= 6 &&
                value.EnumerateArray().All(Rule),
            "looks" => value.ValueKind == JsonValueKind.Array && value.GetArrayLength() == 3 &&
                value.EnumerateArray().All(entry => entry.ValueKind == JsonValueKind.Null ||
                    entry.ValueKind == JsonValueKind.Array && entry.GetArrayLength() == 15 &&
                    entry.EnumerateArray().All(v => Number(v, 0, 100))),
            _ => false
        };
    }

    private static bool Trigger(string? value) => value is "time" or "workday" or "weekend" or
        "focus" or "running" or "waiting" or "wide" or "narrow" or "night";

    private static bool Rule(JsonElement value) =>
        value.ValueKind == JsonValueKind.Object && value.EnumerateObject().Count() == 4 &&
        value.TryGetProperty("when", out var when) && when.ValueKind == JsonValueKind.String && Trigger(when.GetString()) &&
        value.TryGetProperty("slot", out var slot) && Number(slot, 0, 2) &&
        value.TryGetProperty("start", out var start) && Number(start, 0, 1439) &&
        value.TryGetProperty("end", out var end) && Number(end, 0, 1439);

    private static bool Identifier(string key) =>
        key is { Length: > 0 and <= 64 } && char.IsAsciiLetter(key[0]) &&
        key is not ("constructor" or "prototype") &&
        key.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-');

    private static bool Profile(JsonElement profile)
    {
        if (profile.ValueKind == JsonValueKind.Null) return true;
        if (profile.ValueKind != JsonValueKind.Object || profile.EnumerateObject().Count() != 2 ||
            !profile.TryGetProperty("frames", out var frames) || frames.ValueKind != JsonValueKind.Object ||
            !profile.TryGetProperty("forms", out var forms) || forms.ValueKind != JsonValueKind.Object)
            return false;
        foreach (var page in frames.EnumerateObject())
        {
            if (!Identifier(page.Name) || page.Value.ValueKind != JsonValueKind.Object) return false;
            foreach (var entry in page.Value.EnumerateObject())
            {
                var rect = entry.Value;
                if (!Identifier(entry.Name)) return false;
                if (Number(rect, 0, 0)) continue;
                if (rect.ValueKind != JsonValueKind.Array || rect.GetArrayLength() != 4 ||
                    !Number(rect[0], 0, 10000) || !Number(rect[1], 0, 10000) ||
                    !Number(rect[2], 100, 10000 - rect[0].GetInt32()) ||
                    !Number(rect[3], 100, 10000 - rect[1].GetInt32())) return false;
            }
        }
        foreach (var page in forms.EnumerateObject())
        {
            if (!Identifier(page.Name) || page.Value.ValueKind != JsonValueKind.Object) return false;
            foreach (var entry in page.Value.EnumerateObject())
            {
                if (!Identifier(entry.Name) || entry.Value.ValueKind != JsonValueKind.Object ||
                    !frames.TryGetProperty(page.Name, out var boxes) ||
                    !boxes.TryGetProperty(entry.Name, out var box) || box.ValueKind != JsonValueKind.Array ||
                    !entry.Value.EnumerateObject().All(Style)) return false;
            }
        }
        return true;
    }

    private static bool Number(JsonElement value, int min, int max) =>
        value.ValueKind == JsonValueKind.Number && value.TryGetInt32(out var v) && min <= v && v <= max;

    private static bool Style(JsonProperty field)
    {
        var value = field.Value;
        var text = value.ValueKind == JsonValueKind.String ? value.GetString() : null;
        return field.Name switch
        {
            "shape" => text is "auto" or "square" or "round" or "pill" or "circle" or "custom",
            "fit" => text is "auto" or "contain" or "flow",
            "material" => text is "auto" or "glass" or "solid" or "mist" or "ink" or "clear",
            "ratio" => Number(value, 100, 1000000),
            "radius" => Number(value, 0, 50),
            "zoom" => Number(value, 60, 160),
            "locked" => value.ValueKind == JsonValueKind.True,
            "group" or "level" => Number(value, 1, 47),
            "opacity" => Number(value, 10, 100),
            "rotate" => Number(value, -180, 180),
            "stroke" => Number(value, 0, 12),
            "strokeColor" or "shadowColor" => text is { Length: 7 } && text[0] == '#' && text.Skip(1).All(char.IsAsciiHexDigit),
            "shadow" => Number(value, 0, 100),
            "blur" => Number(value, 0, 96),
            "offsetX" or "offsetY" => Number(value, -64, 64),
            "parents" => value.ValueKind == JsonValueKind.Array && value.GetArrayLength() is > 0 and <= 7 &&
                value.EnumerateArray().All(v => Number(v, 1, 47)) &&
                value.EnumerateArray().Select(v => v.GetInt32()).Distinct().Count() == value.GetArrayLength(),
            "visibleWhen" => Trigger(text) || text is "day" or "idle" or "quiet",
            "fromMinute" or "toMinute" => Number(value, 0, 1439),
            _ => false
        };
    }
}
