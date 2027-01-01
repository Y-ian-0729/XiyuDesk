using System.Text.Json;
using System.Text.Json.Nodes;

namespace XiyuDesk;

internal sealed partial class WindowSettings
{
    // An unreadable existing v1 document cannot be treated as a new workspace.
    internal string? OverviewWorkspace() =>
        ReadDocument(layout, LayoutLimit, requiredVersion: 2) ??
        ReadDocument(workspace, WorkspaceLimit, requiredVersion: 1);
    internal string? FallbackAppearance() =>
        ReadDocument(Path.Combine(directory, "native-look-v1.json"), DisplayLayouts.Limit, validate: DisplayLayouts.ValidDocument);
    internal bool SaveFallbackAppearance(string value) =>
        SaveDocument(Path.Combine(directory, "native-look-v1.json"), Utf8.GetBytes(value),
            DisplayLayouts.Limit, validate: DisplayLayouts.ValidDocument);
}

// A native view onto existing workspace and display documents. Editing a
// chart never rebuilds a layout or converts a compressed workspace.
internal sealed class OverviewModel
{
    internal sealed record Project(string Name, int State, int Done, int Max, int Day, int Days, string Color, string Task);
    private sealed record Seed(string[] Components, Project[] Projects);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        MaxDepth = 24,
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        AllowDuplicateProperties = false
    };
    // The 15 positions and enum orders match encodeLook in web/workspace.js.
    private static readonly string[] Palettes = ["tide", "blue", "iris", "rose", "gold", "leaf"];
    internal static readonly int[] Standard = [0, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 1, 0, 0];
    private static readonly int[] Limits = [5, 3, 80, 2, 1, 1, 1, 1, 2, 1, 1, 1, 1, 1, 2];
    internal static readonly string[] Fields = ["palette","scene","shade","layout","compact","player","timer","cost",
        "dockSize","dense","largeText","period","chart","order","opening"];
    internal static readonly string[][] Choices =
    [
        Palettes, ["planet","aurora","grid","ink"], [], ["overview","reverse","projects"], [], [], [], [],
        ["normal","small","large"], [], [], ["day","week"], ["bars","line"], ["state","usage"], ["last","flow","detail"]
    ];
    private readonly WindowSettings settings;
    private readonly int slot;
    internal bool ShowCost => look[7] == 1;
    internal bool Compact => look[4] == 1;
    private string? original, displayOriginal;
    private JsonObject document;
    private int[] look;
    internal string? DisplayId { get; }
    internal bool Detached { get; private init; }
    internal string Palette => Palettes[look[0]];
    internal Project[] Projects { get; }
    internal HashSet<string> Installed { get; }
    internal bool Bars => look[12] == 0;
    internal bool Week => look[11] == 1;
    internal bool ByUsage => look[13] == 1;
    internal HashSet<string> Bookmarks { get; } = [];
    internal int Filter { get; set; } = -1;
    internal bool StarsOnly { get; set; }
    internal bool IsStar(int index) => Bookmarks.Contains("sample-" + index);

    private OverviewModel(WindowSettings settings, Seed seed, string? text, JsonObject doc,
        string? displayId, string? local, int[] look, int slot = 0)
    {
        this.settings = settings;
        this.slot = slot;
        Projects = seed.Projects;
        Installed = [..seed.Components];
        original = text;
        document = doc;
        DisplayId = displayId;
        displayOriginal = local;
        this.look = look;
        if ((doc["bookmarks"] ?? doc["bookmarks64"]) is JsonArray ids)
            foreach (var key in ids) Bookmarks.Add(key!.GetValue<string>());
    }

    internal static int[] Values(JsonObject profile, int slot)
    {
        int[] values = slot switch
        {
            1 => [1,3,20,0,1,0,1,0,1,0,1,0,1,0,2],
            2 => [2,1,0,2,0,1,1,1,0,1,0,0,0,0,1],
            _ => [..Standard]
        };
        if (profile["options"] != null && (profile["options"] is not JsonArray { Count: 15 } ||
            profile["frames64"] is not JsonObject)) throw new InvalidDataException();
        var compact = profile["options"] as JsonArray;
        for (int i = 0; i < Fields.Length; i++)
        {
            if (compact == null && !profile.ContainsKey(Fields[i])) continue;
            var v = (compact == null ? profile[Fields[i]] : compact[i]) ?? throw new InvalidDataException();
            values[i] = i == 2 ? v.GetValue<int>() : Choices[i].Length > 0
                ? Array.IndexOf(Choices[i], v.GetValue<string>()) : v.GetValue<bool>() ? 1 : 0;
            if (values[i] < 0 || values[i] > Limits[i]) throw new InvalidDataException();
        }
        return values;
    }

    private static bool ValidLayout(JsonObject profile, int version)
    {
        if (version == 2 && (profile["forms"] is not JsonObject || profile["frames"] is not JsonObject))
            return false;
        if (profile["frames"] == null && profile["forms"] == null) return true;
        var shape = new
        {
            frames = profile["frames"] ?? new JsonObject(),
            forms = profile["forms"] ?? new JsonObject()
        };
        return DisplayLayouts.ValidDocument(JsonSerializer.SerializeToUtf8Bytes(
            new { version = 1, profiles = new object?[] { shape, null, null } }, Json));
    }

    private static string? ReadDisplay(WindowSettings settings, string? id) =>
        id == null ? settings.FallbackAppearance() : settings.LoadDisplay(JsonSerializer.SerializeToElement(new { id }));

    private static bool DataError(Exception e) => e is IOException or UnauthorizedAccessException or
        InvalidOperationException or InvalidDataException or JsonException or ArgumentException or
        FormatException or OverflowException or System.Security.SecurityException;

    internal static OverviewModel? Open(string? text, WindowSettings settings, DisplayLayouts.Info? screen = null,
        bool detached = false, int? scene = null)
    {
        if (string.IsNullOrEmpty(text) || text.Length > 8192) return null;
        try
        {
            var seed = JsonSerializer.Deserialize<Seed>(text, Json);
            if (seed?.Projects is not { Length: 4 } || seed.Components is not { Length: <= 32 } ||
                seed.Components.Distinct().Count() != seed.Components.Length ||
                seed.Components.Any(id => id == null || !NativeCatalog.Titles.ContainsKey(id)) ||
                seed.Projects.Any(p => p == null || p.Max is <= 0 or > 1000 || p.Done < 0 || p.Done > p.Max ||
                    p.State is < 0 or > 2 || p.Day is <= 0 or > 10000000 || p.Days is <= 0 or > 10000000 ||
                    p.Name is not { Length: > 0 and <= 24 } || p.Task is not { Length: > 0 and <= 64 } ||
                    p.Color is not { Length: 7 } || p.Color[0] != '#' || !p.Color.Skip(1).All(char.IsAsciiHexDigit))) return null;

            if (detached)
                return new(settings, seed, null, new JsonObject(), screen?.Id, null, [..Standard]) { Detached = true };

            if (screen != null && settings.ObserveDisplay(screen) == null) return null;
            var stored = settings.OverviewWorkspace();
            var doc = stored == null
                ? new JsonObject { ["version"] = 1, ["active"] = 0, ["profiles"] = new JsonArray(new JsonObject()) }
                : JsonNode.Parse(stored, documentOptions: new() { MaxDepth = 24, AllowDuplicateProperties = false })!.AsObject();
            int version = (int)doc["version"]!;
            if (version is not (1 or 2) || (int?)doc["active"] is not (>= 0 and <= 2) ||
                doc["profiles"] is not JsonArray { Count: >= 1 and <= 3 } profiles ||
                version == 2 && profiles.Count != 3 || profiles.Any(p => p is not JsonObject o || !ValidLayout(o,version)) ||
                doc.ContainsKey("bookmarks") && doc.ContainsKey("bookmarks64") ||
                (doc["bookmarks"] ?? doc["bookmarks64"]) is not (null or JsonArray) ||
                (doc["bookmarks"] ?? doc["bookmarks64"]) is JsonArray marks &&
                (marks.Count > 64 || marks.Any(id => id == null || id.GetValue<string>().Length > 64))) return null;

            var local = ReadDisplay(settings,screen?.Id);
            var display = local == null ? null : JsonNode.Parse(local)!.AsObject();
            int slot = scene ?? (int?)display?["active"] ?? (int)doc["active"]!;
            if (slot is < 0 or > 2) return null;
            var visual = slot < profiles.Count ? profiles[slot]!.AsObject() : new JsonObject();
            var look = Values(visual,slot);
            if (display?["looks"] is JsonArray looks)
            {
                for (var index = 0; index < looks.Count; index++)
                {
                    if (looks[index] is not JsonArray values) continue;
                    for (var i = 0; i < values.Count; i++)
                    {
                        int v = values[i]!.GetValue<int>();
                        if (v < 0 || v > Limits[i]) return null;
                        if (index == slot) look[i] = v;
                    }
                }
            }
            return new(settings, seed, stored, doc, screen?.Id, local, look, slot);
        }
        catch (Exception e) when (DataError(e)) { return null; }
    }

    internal bool Edit(string action)
    {
        lock (settings)
        {
            try { return Commit(action); }
            catch (Exception e) when (DataError(e)) { return false; }
        }
    }

    private bool Commit(string action)
    {
        var star = action is "star0" or "star1" or "star2" or "star3";
        int[] updated = [..look];
        int field = action switch
        {
            "day" or "week" => 11, "bars" or "line" => 12, "order" => 13, _ => -1
        };
        if (!star && field < 0) return false;
        if (!star) updated[field] = action == "order" ? 1 - look[field] : Array.IndexOf(Choices[field],action);
        var id = "sample-" + action[^1];

        if (!Detached && !star && (DisplayId != null || displayOriginal != null))
        {
            var local = displayOriginal == null
                ? new JsonObject { ["version"] = 1, ["profiles"] = new JsonArray(null, null, null) }
                : JsonNode.Parse(displayOriginal)!.AsObject();
            local["looks"] ??= new JsonArray(null, null, null);
            local["looks"]![slot] = JsonSerializer.SerializeToNode(updated);
            var value = local.ToJsonString(Json);
            if (ReadDisplay(settings, DisplayId) != displayOriginal) return false;
            if (DisplayId == null ? !settings.SaveFallbackAppearance(value) :
                !settings.SaveDisplay(JsonSerializer.SerializeToElement(new { id = DisplayId, value }))) return false;
            displayOriginal = value;
        }
        else if (!Detached)
        {
            var next = document.DeepClone().AsObject();
            if (star)
            {
                // Keep every existing opaque bookmark byte-for-byte, including
                // compact session IDs. Only add/remove the selected sample ID.
                string key = next.ContainsKey("bookmarks64") ? "bookmarks64" : "bookmarks";
                next[key] ??= new JsonArray();
                var list = next[key]!.AsArray();
                if (Bookmarks.Contains(id))
                {
                    for (int i = list.Count - 1; i >= 0; i--)
                        if (list[i]?.GetValue<string>() == id) list.RemoveAt(i);
                }
                else if (list.Count < 64) list.Insert(0,id);
                else return false;
            }
            else
            {
                var profiles = next["profiles"]!.AsArray();
                while (profiles.Count <= slot) profiles.Add(new JsonObject());
                var visual = profiles[slot]!.AsObject();
                string value = Choices[field][updated[field]];
                if (visual["options"] is JsonArray packed) packed[field] = value;
                else visual[Fields[field]] = value;
            }
            var encoded = next.ToJsonString(Json);
            var args = (int?)next["version"] == 2
                ? JsonSerializer.SerializeToElement(new { version = 2, value = encoded })
                : JsonSerializer.SerializeToElement(new { value = encoded });
            if (settings.OverviewWorkspace() != original || !settings.SaveWorkspace(args)) return false;
            original = encoded;
            document = next;
        }
        look = updated;
        if (star && !Bookmarks.Remove(id)) Bookmarks.Add(id);
        return true;
    }
}
