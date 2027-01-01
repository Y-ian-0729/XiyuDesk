using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using static XiyuDesk.NativeWall;

namespace XiyuDesk;

internal sealed partial class WindowSettings
{
    internal byte[]? ReadThemeBytes()
    {
        Validate(market);
        if (!ExistsForDocument(directory)) return null;
        using var home = DesktopOrganizer.PinLocalData(directory, true);
        if (!ExistsForDocument(market)) return null;
        return CheckedBytes(market, MarketLimit, 1, null);
    }

    internal void WriteThemeBytes(byte[]? previous, byte[] updated)
    {
        var current = ReadThemeBytes();
        if (previous == null ? current != null : current == null || !previous.AsSpan().SequenceEqual(current))
            throw new IOException("主题库已经在其他窗口发生更改。");
        if (updated.Length > MarketLimit || !IsDocument(updated, 1)) throw new InvalidDataException();
        SaveDocument(market, updated, MarketLimit, requiredVersion: 1);
    }
}

// Validate both directions. Only visual fields, declared template configs and
// an explicitly included, re-encoded JPEG can cross a local/online share.
internal static class ThemeFormat
{
    internal const int MaxPackage = 2 * 1024 * 1024;
    internal const string Prefix = "XIYU-DESK-1 ";
    internal static readonly string[] Slots = ["ext0","ext1","ext2","ext3","ext4","ext5"];
    private static readonly string[] Local = ["netease","qq","baidu","app0","app1","app2","app3","app4"];
    private static readonly HashSet<string> Names =
    [
        "side","focus","status","dock","music","usage","dial","cards","header","graph","summary",
        "composer","thread","index","welcome","footer","search","brand","clock","tools","controls",
        "weather","calendar","tasks","notes","resources","countdown","moyiWrite","moyiMood","moyiReview",
        "kmpCards","kmpReview","kmpAsk",.. Slots
    ];
    internal static readonly JsonDocumentOptions Limits = new() { AllowDuplicateProperties = false, MaxDepth = 18 };
    internal static readonly UTF8Encoding Utf8 = new(false, true);
    private static bool Keys(JsonObject record, params string[] keys) =>
        record.Count == keys.Length && keys.All(record.ContainsKey);
    private static bool Label(string? text, int max, bool empty = false) => text != null && text.Length <= max &&
        (empty || !string.IsNullOrWhiteSpace(text)) && !text.Any(c => c is '<' or '>' or < ' ' or '\x7f' or
            >= '\u202a' and <= '\u202e' or >= '\u2066' and <= '\u2069');

    private static void Title(string? text, int max)
    {
        Check(Label(text, max) && text == text!.Trim() &&
            Regex.IsMatch(text!, @"[\p{L}\p{N}]") &&
            Regex.IsMatch(text!, @"\A[\p{L}\p{M}\p{N} .,·_+!?，。、：；？！—…「」【】（）()％%\-]+\z"));
    }

    internal static JsonObject Extension(JsonObject entry)
    {
        Check(Keys(entry,"version","id","name","description","author","type","accent","config") &&
            (int?)entry["version"] == 1 && entry["id"]?.GetValue<string>() is { Length: <= 32 } id &&
            id is not ("constructor" or "prototype") && Regex.IsMatch(id, @"\A[a-z][a-z0-9-]{2,31}\z") &&
            NativeLook.Enums[0].Contains((string?)entry["accent"]) && JsonSerializer.SerializeToUtf8Bytes(entry,NativeLook.Json).Length <= 2048);
        Title((string?)entry["name"],16);
        Title((string?)entry["author"],18);
        Title((string?)entry["description"],48);
        var config = ObjectOf(entry["config"]);
        var type = (string?)entry["type"];
        if (type == "timer")
            Check(Keys(config,"minutes","breakMinutes") && (int?)config["minutes"] is >= 1 and <= 180 &&
                (int?)config["breakMinutes"] is >= 0 and <= 60);
        else
        {
            var clock = type == "world-clock";
            string field = clock ? "zones" : "items";
            Check((clock || type == "checklist") && Keys(config,field));
            var list = ArrayOf(config[field]);
            Check(list.Count >= 1 && list.Count <= (clock ? 3 : 12));
            var seen = new HashSet<string>();
            foreach (var value in list)
            {
                if (!clock) { Title((string?)value,40); Check(seen.Add((string)value!)); continue; }
                var item = ObjectOf(value);
                Check(Keys(item,"label","timeZone"));
                Title((string?)item["label"],12);
                Check(seen.Add((string)item["label"]!));
                string zone = (string?)item["timeZone"] ?? "";
                Check(zone.Length <= 64 && Regex.IsMatch(zone, @"\A(?:UTC|[A-Za-z][A-Za-z_-]*(?:/[A-Za-z0-9_+-]+){1,2})\z"));
                _ = TimeZoneInfo.FindSystemTimeZoneById(zone);
            }
        }
        return entry;
    }

    internal static JsonObject ObjectOf(JsonNode? n) => n as JsonObject ?? throw new InvalidDataException();
    internal static JsonArray ArrayOf(JsonNode? n) => n as JsonArray ?? throw new InvalidDataException();
    internal static void Registry(JsonObject registry)
    {
        var ids = new HashSet<string>();
        foreach (var (key, value) in registry)
            Check(Slots.Contains(key) && ids.Add((string)Extension(ObjectOf(value))["id"]!));
    }

    private static HashSet<string> Profile(JsonObject profile)
    {
        Check(NativeLook.Keys.All(profile.ContainsKey) &&
            profile.All(x => NativeLook.Keys.Contains(x.Key) || x.Key is "frames" or "forms"));
        _ = NativeLook.Code(profile);
        var frames = profile.ContainsKey("frames") ? ObjectOf(profile["frames"]) : new JsonObject();
        var forms = profile.ContainsKey("forms") ? ObjectOf(profile["forms"]) : new JsonObject();
        var layout = new { frames, forms };
        Check(DisplayLayouts.ValidDocument(JsonSerializer.SerializeToUtf8Bytes(
            new { version = 1, profiles = new object?[] { layout, null, null } }, NativeLook.Json)));
        var refs = new HashSet<string>();
        foreach (var pages in new[] { frames, forms })
        foreach (var (page, group) in pages)
        {
            Check(page is "home" or "live" or "welcome" or "flow" or "detail");
            var parents = new Dictionary<int, int>();
            foreach (var (key, value) in ObjectOf(group))
            {
                Check(Names.Contains(key));
                if (pages == frames && Slots.Contains(key) && value is JsonArray) refs.Add(key);
                if (pages != forms) continue;
                var style = ObjectOf(value);
                bool time = (string?)style["visibleWhen"] == "time";
                Check(time ? (int?)style["fromMinute"] is int start && (int?)style["toMinute"] is int end && start != end :
                    !style.ContainsKey("fromMinute") && !style.ContainsKey("toMinute"));
                if (style["parents"] != null) Check(style["group"] != null);
                if ((int?)style["group"] is not int leaf) continue;
                var path = new List<int> { leaf };
                if (style["parents"] is JsonArray rest) path.AddRange(rest.Select(v => (int)v!));
                Check(path.Count == path.Distinct().Count());
                for (int i = 0; i < path.Count; ++i)
                {
                    var next = i + 1 == path.Count ? 0 : path[i + 1];
                    Check(!parents.TryGetValue(path[i], out var existing) || existing == next);
                    parents[path[i]] = next;
                }
            }
        }
        return refs;
    }

    internal static JsonObject Theme(JsonObject value)
    {
        Check(Keys(value,"format","version","name","author","description","profile","extensions","wallpaper") &&
            (string?)value["format"] == "xiyu-theme" && (int?)value["version"] == 1 &&
            Label((string?)value["name"],30) && Label((string?)value["author"],22) &&
            Label((string?)value["description"],100,true));
        var refs = Profile(ObjectOf(value["profile"]));
        var registry = ObjectOf(value["extensions"]);
        Registry(registry);
        Check(refs.SetEquals(registry.Select(p => p.Key)));
        if (value["wallpaper"] != null) _ = Unpack((string)value["wallpaper"]!);
        return value;
    }

    internal static JsonObject Make(JsonObject profile, JsonObject extensions, string name, string author,
        string description, string? image)
    {
        var safe = profile.DeepClone().AsObject();
        foreach (string field in new[] { "frames", "forms" })
            if (safe[field] is JsonObject pages)
                foreach (var (_, entries) in pages)
                    foreach (var key in Local) ObjectOf(entries).Remove(key);
        var used = new JsonObject();
        foreach (var slot in Profile(safe)) used[slot] = extensions[slot]?.DeepClone();
        var value = new JsonObject
        {
            ["format"] = "xiyu-theme", ["version"] = 1, ["name"] = name.Trim(), ["author"] = author.Trim(),
            ["description"] = description.Trim(), ["profile"] = safe, ["extensions"] = used, ["wallpaper"] = image
        };
        return Theme(value);
    }

    internal static JsonObject Decode(string text)
    {
        Check(text.Length <= MaxPackage && Utf8.GetByteCount(text) <= MaxPackage);
        string data = text.Trim();
        if (data.StartsWith(Prefix, StringComparison.Ordinal)) data = data[Prefix.Length..];
        if (data.StartsWith("XIYU-1 ", StringComparison.Ordinal))
        {
            Check(data.Length <= 32768);
            var legacy = ObjectOf(JsonNode.Parse(data[7..], documentOptions: Limits));
            return Make(legacy, new(), "导入的旧版方案", "本地创作", "", null);
        }
        var package = ObjectOf(JsonNode.Parse(data, documentOptions: Limits));
        if (package.ContainsKey("format")) return Theme(package);
        Check(Utf8.GetByteCount(data) <= 4096);
        return Extension(package);
    }

    internal static string Install(JsonObject registry, JsonObject manifest)
    {
        _ = Extension(manifest);
        foreach (var (slot, value) in registry)
        {
            if (!JsonNode.DeepEquals(value!["id"], manifest["id"])) continue;
            if (JsonNode.DeepEquals(value, manifest)) return slot;
            throw new InvalidDataException("扩展 ID 与已安装的其他版本冲突。");
        }
        string free = Slots.FirstOrDefault(s => !registry.ContainsKey(s)) ??
            throw new InvalidDataException("最多安装六个扩展。");
        registry[free] = manifest.DeepClone();
        return free;
    }

    internal static JsonObject Resolve(JsonObject registry, JsonObject theme)
    {
        _ = Theme(theme);
        var profile = ObjectOf(theme["profile"]).DeepClone().AsObject();
        var mapping = ObjectOf(theme["extensions"]).ToDictionary(e => e.Key, e => Install(registry,ObjectOf(e.Value)));
        foreach (string field in new[] { "frames", "forms" })
        {
            if (profile[field] is not JsonObject pages) continue;
            foreach (var (_, node) in pages)
            {
                var page = ObjectOf(node);
                var swaps = new JsonObject();
                foreach (var id in Slots)
                    if (page.Remove(id, out var old) && old != null && mapping.TryGetValue(id, out var key))
                        swaps[key] = old;
                foreach (var (id, value) in swaps) page[id] = value!.DeepClone();
            }
        }
        _ = Profile(profile);
        return profile;
    }
}

internal sealed class NativeThemeStore(WindowSettings settings)
{
    private byte[]? before;
    private JsonObject document = new();
    internal JsonArray Favorites => ThemeFormat.ArrayOf(document["themes"]);
    internal JsonObject Registry => ThemeFormat.ObjectOf(document["extensions"]);
    internal void Read()
    {
        var bytes = settings.ReadThemeBytes();
        var next = bytes == null ? new JsonObject
            { ["version"] = 1, ["themes"] = new JsonArray(), ["extensions"] = new JsonObject() }
            : ThemeFormat.ObjectOf(JsonNode.Parse(bytes, documentOptions: ThemeFormat.Limits));
        Check(next.Count == 3 && (int?)next["version"] == 1 && ThemeFormat.ArrayOf(next["themes"]).Count <= 32);
        ThemeFormat.Registry(ThemeFormat.ObjectOf(next["extensions"]));
        foreach (var t in ThemeFormat.ArrayOf(next["themes"])) _ = ThemeFormat.Theme(ThemeFormat.ObjectOf(t));
        document = next;
        before = bytes;
    }

    internal void Store(JsonObject? registry = null, JsonObject? add = null, int remove = -1)
    {
        if (registry != null) ThemeFormat.Registry(registry);
        if (add != null) { Check(Favorites.Count < 32); _ = ThemeFormat.Theme(add); }
        var next = document.DeepClone().AsObject();
        if (registry != null) next["extensions"] = registry.DeepClone();
        if (add != null) next["themes"]!.AsArray().Insert(0, add.DeepClone());
        if (remove >= 0) next["themes"]!.AsArray().RemoveAt(remove);
        var updated = JsonSerializer.SerializeToUtf8Bytes(next, NativeLook.Json);
        settings.WriteThemeBytes(before, updated);
        before = updated;
        document = next;
    }
}
