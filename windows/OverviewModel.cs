using System.Text.Json;
using System.Text.Json.Nodes;

namespace XiyuDesk;

// Only the standard sample overview has a native representation. A saved
// custom scene, active service, unknown format or malformed document must
// always go through the normal renderer. No user document is migrated here.
internal sealed class OverviewModel
{
    internal sealed record Project(string Name, int State, int Done, int Max, int Day, int Days, string Color, string Task);
    private sealed record Seed(string[] Components, Project[] Projects);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        MaxDepth = 8,
        AllowDuplicateProperties = false
    };
    // The 15 positions and enum orders match encodeLook in web/workspace.js.
    private static readonly string[] Palettes = ["tide", "blue", "iris", "rose", "gold", "leaf"];
    private static readonly int[] Standard = [0, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 1, 0, 0];
    private static readonly int[] Limits = [5, 3, 80, 2, 1, 1, 1, 1, 2, 1, 1, 1, 1, 1, 2];
    private readonly WindowSettings settings;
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
        string? displayId, string? local, int[] look)
    {
        this.settings = settings;
        Projects = seed.Projects;
        Installed = [..seed.Components];
        original = text;
        document = doc;
        DisplayId = displayId;
        displayOriginal = local;
        this.look = look;
        if (doc["bookmarks"] is JsonArray ids)
            foreach (var key in ids) Bookmarks.Add(key!.GetValue<string>());
    }

    private static bool EmptyLayout(JsonObject o) =>
        o["frames"] is null or JsonObject { Count: 0 } && o["forms"] is null or JsonObject { Count: 0 };

    private static int[]? SharedLook(JsonObject visual)
    {
        var palette = Array.IndexOf(Palettes, (string?)visual["palette"] ?? "tide");
        if (palette < 0 || !EmptyLayout(visual) ||
            visual.Any(p => p.Key is not ("frames" or "forms" or "palette" or "scene" or "shade" or "layout" or
                "compact" or "player" or "timer" or "cost" or "dockSize" or "dense" or "largeText" or
                "period" or "chart" or "order" or "opening")) ||
            (string?)visual["scene"] is not (null or "planet") ||
            (string?)visual["layout"] is not (null or "overview") || (bool?)visual["compact"] == true ||
            (bool?)visual["cost"] == false || (bool?)visual["dense"] == true || (bool?)visual["largeText"] == true ||
            (bool?)visual["player"] == false || (bool?)visual["timer"] == false || ((int?)visual["shade"] ?? 0) != 0 ||
            (string?)visual["dockSize"] is not (null or "normal") || (string?)visual["opening"] is not (null or "last") ||
            (string?)visual["period"] is not (null or "day" or "week") || (string?)visual["chart"] is not (null or "line" or "bars") ||
            (string?)visual["order"] is not (null or "state" or "usage")) return null;
        int[] look = [..Standard];
        look[0] = palette;
        look[11] = (string?)visual["period"] == "week" ? 1 : 0;
        look[12] = (string?)visual["chart"] == "bars" ? 0 : 1;
        look[13] = (string?)visual["order"] == "usage" ? 1 : 0;
        return look;
    }

    private static string? ReadDisplay(WindowSettings settings, string id) =>
        settings.LoadDisplay(JsonSerializer.SerializeToElement(new { id }));

    // LoadDisplay already verifies all profile shapes and the document version.
    // The renderer supports a strict subset of the first slot. Other slots are
    // validated for compatibility but are never rendered or rewritten here.
    private static bool ApplyDisplay(string text, int[] look)
    {
        var data = JsonNode.Parse(text)!.AsObject();
        if (data.ContainsKey("switches") || ((int?)data["active"] ?? 0) != 0 ||
            data["profiles"]![0] is JsonObject layout && !EmptyLayout(layout)) return false;
        if (data["looks"] is not JsonArray looks) return true;
        for (var slot = 0; slot < looks.Count; slot++)
        {
            if (looks[slot] is not JsonArray values) continue;
            for (var i = 0; i < values.Count; i++)
            {
                var value = values[i]!.GetValue<int>();
                if (value > Limits[i]) return false;
                if (slot != 0) continue;
                if (i is not (0 or 11 or 12 or 13) && value != Standard[i]) return false;
                look[i] = value;
            }
        }
        return true;
    }

    internal static OverviewModel? Open(string? text, WindowSettings settings, DisplayLayouts.Info? screen = null, bool detached = false)
    {
        if (string.IsNullOrEmpty(text) || text.Length > 8192) return null;
        try
        {
            var seed = JsonSerializer.Deserialize<Seed>(text, Json);
            if (seed?.Projects is not { Length: 4 } || seed.Components is not { Length: <= 32 } ||
                seed.Components.Distinct().Count() != seed.Components.Length ||
                seed.Components.Any(id => id == null || !NativeCatalog.Titles.ContainsKey(id)) ||
                settings.NeedsFullRenderer(seed.Components, detached) ||
                seed.Projects.Any(p => p == null || p.Max is <= 0 or > 1000 || p.Done < 0 || p.Done > p.Max ||
                    p.State is < 0 or > 2 || p.Day is <= 0 or > 10000000 || p.Days is <= 0 or > 10000000 ||
                    p.Name is not { Length: > 0 and <= 24 } || p.Task is not { Length: > 0 and <= 64 } ||
                    p.Color is not { Length: 7 } || p.Color[0] != '#' || !p.Color.Skip(1).All(char.IsAsciiHexDigit))) return null;

            // Explicit system-desktop mode may coexist with a styled web
            // workspace. Never deserialize it as a default layout or write
            // temporary project filters back over that workspace.
            if (detached)
                return new(settings, seed, null, new JsonObject(), screen?.Id, null, [..Standard]) { Detached = true };
            var stored = settings.ReadForOverview();
            var doc = stored == null
                ? new JsonObject { ["version"] = 1, ["active"] = 0, ["profiles"] = new JsonArray(new JsonObject()) }
                : JsonNode.Parse(stored, documentOptions: new() { MaxDepth = 16, AllowDuplicateProperties = false }) as JsonObject;
            if (doc == null || (int?)doc["version"] != 1 || (int?)doc["active"] != 0 ||
                doc["profiles"] is not JsonArray profiles || profiles.Count < 1 || profiles[0] is not JsonObject visual ||
                doc.ContainsKey("bookmarks64") || doc["bookmarks"] is not (null or JsonArray) ||
                doc["bookmarks"] is JsonArray marks && (marks.Count > 64 || marks.Any(id => id == null || id.GetValue<string>().Length > 64)) ||
                doc.ContainsKey("switches") || SharedLook(visual) is not { } look) return null;
            string? local = null;
            if (screen != null)
            {
                if (settings.ObserveDisplay(screen) == null) return null;
                local = ReadDisplay(settings, screen.Id);
                if (local != null && !ApplyDisplay(local, look)) return null;
            }
            return new(settings, seed, stored, doc, screen?.Id, local, look);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidOperationException or
            InvalidDataException or JsonException or ArgumentException or FormatException or System.Security.SecurityException)
        { return null; }
    }

    internal bool Edit(string action)
    {
        try
        {
            var star = action is "star0" or "star1" or "star2" or "star3";
            int[] updated = [..look];
            switch (action)
            {
                case "day": case "week": updated[11] = action == "week" ? 1 : 0; break;
                case "bars": case "line": updated[12] = action == "bars" ? 0 : 1; break;
                case "order": updated[13] = ByUsage ? 0 : 1; break;
                default: if (!star) return false; break;
            }
            if (Detached)
            {
                look = updated;
                var key = "sample-" + action[^1];
                if (star && !Bookmarks.Remove(key)) Bookmarks.Add(key);
                return true;
            }
            if (!star && DisplayId != null)
            {
                var local = displayOriginal == null
                    ? new JsonObject { ["version"] = 1, ["profiles"] = new JsonArray(null, null, null) }
                    : JsonNode.Parse(displayOriginal)!.AsObject();
                local["looks"] ??= new JsonArray(null, null, null);
                local["looks"]![0] = JsonSerializer.SerializeToNode(updated);
                var value = local.ToJsonString(Json);
                if (ReadDisplay(settings, DisplayId) != displayOriginal ||
                    !settings.SaveDisplay(JsonSerializer.SerializeToElement(new { id = DisplayId, value }))) return false;
                displayOriginal = value;
                look = updated;
                return true;
            }
            var next = document.DeepClone().AsObject();
            var visual = next["profiles"]![0]!;
            if (star)
            {
                var id = "sample-" + action[^1];
                var list = Bookmarks.Where(s => s != id).ToList();
                if (!Bookmarks.Contains(id)) list.Insert(0, id);
                if (list.Count > 64) return false;
                next["bookmarks"] = JsonSerializer.SerializeToNode(list);
            }
            else if (action == "order") visual["order"] = ByUsage ? "state" : "usage";
            else if (action is "bars" or "line") visual["chart"] = action;
            else visual["period"] = action;
            var encoded = next.ToJsonString(Json);
            if (settings.ReadForOverview() != original ||
                !settings.SaveWorkspace(JsonSerializer.SerializeToElement(new { value = encoded }))) return false;
            original = encoded;
            document = next;
            look = updated;
            if (star)
            {
                var key = "sample-" + action[^1];
                if (!Bookmarks.Remove(key)) Bookmarks.Add(key);
            }
            return true;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidOperationException or
            InvalidDataException or JsonException or ArgumentException or System.Security.SecurityException) { return false; }
    }
}
