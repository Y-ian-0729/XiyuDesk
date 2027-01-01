using System.Text.Json;

namespace XiyuDesk;

internal sealed partial class WindowSettings
{
    // Only called if there is no native layout yet. A display's own slot
    // overrides the corresponding shared slot. Never rewrite either input.
    internal NativeLayout? LegacyBoard(string? display, IReadOnlySet<string> installed)
    {
        string? global = ReadDocument(layout, LayoutLimit, requiredVersion: 2) ??
            ReadDocument(workspace, WorkspaceLimit, requiredVersion: 1);
        string? local = display != null && displays.Contains(display) ?
            LoadDisplay(JsonSerializer.SerializeToElement(new { id = display })) : null;
        if (global == null && local == null) return null;
        var options = new JsonDocumentOptions { AllowDuplicateProperties = false, MaxDepth = 24 };
        using var shared = global == null ? null : JsonDocument.Parse(global, options);
        using var screen = local == null ? null : JsonDocument.Parse(local, options);
        try { return NativeMigration.Import(shared?.RootElement ?? default, screen?.RootElement ?? default, installed); }
        catch (Exception e) when (e is FormatException or InvalidOperationException or OverflowException)
        { throw new InvalidDataException("旧版桌面配置无法转换。", e); }
    }
}

internal static class NativeMigration
{
    // Stable compact indexes from web/workspace.js. Several old subviews
    // share one native card. Keep its first non-hidden frame and leave all
    // other subviews untouched in the original document.
    private static readonly (int Index, string Name, string Card)[] Cards =
    [
        (1, "focus", "focus"), (3, "dock", "dock"), (4, "music", "music"),
        (21, "weather", "weather"), (22, "calendar", "calendar"), (23, "tasks", "tasks"),
        (24, "notes", "notes"), (25, "resources", "resources"), (26, "countdown", "countdown"),
        (27, "ext0", "extensions"), (28, "ext1", "extensions"), (29, "ext2", "extensions"),
        (30, "ext3", "extensions"), (31, "ext4", "extensions"), (32, "ext5", "extensions"),
        (33, "moyiWrite", "moyi"), (34, "moyiMood", "moyi"), (35, "moyiReview", "moyi"),
        (36, "kmpCards", "kmp"), (37, "kmpReview", "kmp"), (38, "kmpAsk", "explain"),
        (39, "netease", "software"), (40, "qq", "software"), (41, "baidu", "software"),
        (42, "app0", "software"), (43, "app1", "software"), (44, "app2", "software"),
        (45, "app3", "software"), (46, "app4", "software")
    ];

    private static JsonElement Field(JsonElement element, string name) =>
        element.ValueKind == JsonValueKind.Object && element.TryGetProperty(name, out var value) ? value : default;
    private static JsonElement Profile(JsonElement element, int index)
    {
        var array = Field(element, "profiles");
        return array.ValueKind == JsonValueKind.Array && array.GetArrayLength() > index ? array[index] : default;
    }

    internal static NativeLayout? Import(JsonElement shared, JsonElement screen, IReadOnlySet<string> installed)
    {
        JsonElement Prefer(string field)
        {
            var value = Field(screen, field);
            return value.ValueKind == JsonValueKind.Undefined ? Field(shared, field) : value;
        }
        var slot = Prefer("active");
        int active = slot.ValueKind == JsonValueKind.Undefined ? 0 : slot.GetInt32();
        if (active is < 0 or > 2) throw new InvalidDataException();
        var rules = Prefer("switches");
        NativeRule[] switches = rules.ValueKind == JsonValueKind.Undefined ? [] :
            rules.Deserialize<NativeRule[]>(NativeLayout.Options) ?? throw new InvalidDataException();
        if (switches.Length > 6 || switches.Any(r => r is not { Valid: true })) throw new InvalidDataException();
        var profiles = new NativeBox[]?[3];
        for (int i = 0; i < 3; i++)
        {
            var p = Profile(screen, i);
            if (p.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined) p = Profile(shared, i);
            profiles[i] = ReadSlot(p, installed);
        }
        if (profiles.All(p => p == null) && switches.Length == 0 && active == 0) return null;
        var tiles = profiles[active] ?? [];
        profiles[active] = null;
        // A legacy overview without pinned cards should still start on the
        // overview. Its additional slots remain available on desktop entry.
        return new(1, tiles.Length > 0, tiles)
        {
            Current = active, Manual = active, Switches = switches, Profiles = profiles
        };
    }

    private static NativeBox[]? ReadSlot(JsonElement profile, IReadOnlySet<string> installed)
    {
        var frames = Field(Field(profile, "frames"), "home");
        var forms = Field(Field(profile, "forms"), "home");
        string? compact = Field(Field(profile, "frames36"), "home").ValueKind == JsonValueKind.String ?
            Field(Field(profile, "frames36"), "home").GetString() : null;
        string? packed = Field(Field(profile, "frames64"), "home").ValueKind == JsonValueKind.String ?
            Field(Field(profile, "frames64"), "home").GetString() : null;
        if (compact?.Length > 47 * 13 || packed?.Length > 470) throw new InvalidDataException();
        var parts = compact?.Split('.');
        var bytes = packed == null ? null : Convert.FromBase64String(packed);
        if (parts is { Length: > 47 } || bytes != null && bytes.Length != 39 * 7 && bytes.Length != 47 * 7)
            throw new InvalidDataException();
        if (frames.ValueKind != JsonValueKind.Object && parts == null && bytes == null) return null;

        var result = new Dictionary<string, NativeBox>();
        bool specified = false;
        foreach (var (index, name, id) in Cards)
        {
            if (!installed.Contains(id) || result.ContainsKey(id)) continue;
            int[]? rect = null;
            if (frames.ValueKind == JsonValueKind.Object)
            {
                var item = Field(frames, name);
                if (item.ValueKind == JsonValueKind.Undefined) continue;
                specified = true;
                if (item.ValueKind == JsonValueKind.Number && item.GetInt32() == 0) continue;
                if (item.ValueKind != JsonValueKind.Array || item.GetArrayLength() != 4) throw new InvalidDataException();
                rect = item.EnumerateArray().Select(v => v.GetInt32()).ToArray();
            }
            else if (parts != null)
            {
                if (index >= parts.Length || parts[index].Length == 0) continue;
                specified = true;
                if (parts[index] == "-") continue;
                var text = parts[index];
                if (text.Length != 12) throw new InvalidDataException();
                rect = new int[4];
                for (int i = 0; i < text.Length; i++)
                {
                    int n = text[i] switch
                    {
                        >= 'a' and <= 'z' => text[i] - 'a' + 10,
                        >= '0' and <= '9' => text[i] - '0',
                        _ => throw new InvalidDataException()
                    };
                    rect[i / 3] = rect[i / 3] * 36 + n;
                }
            }
            else if (bytes != null && index < bytes.Length / 7)
            {
                int i = index * 7;
                int Read(int p) => bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16);
                int pos = Read(i) | ((bytes[i + 6] & 15) << 24);
                int size = Read(i + 3) | ((bytes[i + 6] >> 4) << 24);
                if (size == 0 && pos == 0) continue;
                specified = true;
                if (size == 0 && pos == 1) continue;
                rect = [pos & 16383, pos >> 14, size & 16383, size >> 14];
            }
            if (rect == null) continue;
            var style = Field(forms, name);
            var box = new NativeBox(id, rect[0], rect[1], rect[2], rect[3])
            {
                Form = style.ValueKind == JsonValueKind.Undefined ? null :
                    style.Deserialize<NativeStyle>(NativeLayout.Options) ?? throw new InvalidDataException()
            };
            if (!box.Valid || box.W < 100 || box.H < 100) throw new InvalidDataException();
            result.Add(id, box);
        }
        if (!specified) return null;
        var boxes = result.Values.OrderBy(b => b.Style.Level ?? 0).ToArray();
        return NativeLayout.Check(boxes) ? boxes : throw new InvalidDataException();
    }
}
