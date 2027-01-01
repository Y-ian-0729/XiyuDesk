using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace XiyuDesk;

internal sealed partial class WindowSettings
{
    internal string? LookText(string? display)
    {
        if (DisplayLayouts.ValidId(display) && displays.Contains(display!))
            return LoadDisplay(JsonSerializer.SerializeToElement(new { id = display }));
        return FallbackAppearance();
    }
    internal void SaveLook(string? display, string? before, JsonObject value)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(value, NativeLook.Json);
        NativeWall.Check(DisplayLayouts.ValidDocument(bytes));
        if (!string.Equals(LookText(display), before, StringComparison.Ordinal))
            throw new IOException("显示器设置已经更改。");
        if (DisplayLayouts.ValidId(display) && displays.Contains(display!))
            SaveDisplay(JsonSerializer.SerializeToElement(new { id = display, value = Utf8.GetString(bytes) }));
        else SaveFallbackAppearance(Utf8.GetString(bytes));
    }
}

internal sealed record NativeLook(string? Display, int Slot, int[] Values, string? Original)
{
    internal static readonly JsonSerializerOptions Json = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
    internal static string[] Keys => OverviewModel.Fields;
    internal static string[][] Enums => OverviewModel.Choices;
    internal static int[] Standard => OverviewModel.Standard;
    private static readonly int[] Colors = [0x65efd3, 0x7dccff, 0xc1a7ff, 0xffa7c6, 0xffd08c, 0xb1ee97];
    internal static Color ColorAt(int index) => Color.FromArgb(Colors[index] | unchecked((int)0xff000000));
    internal Color Accent => ColorAt(Values[0]);

    internal static JsonObject Options(int[] values)
    {
        NativeWall.Check(values.Length == Keys.Length);
        var doc = new JsonObject();
        for (var i = 0; i < values.Length; i++)
        {
            var n = values[i];
            NativeWall.Check(n >= 0 && n <= (i == 2 ? 80 : Math.Max(1, Enums[i].Length - 1)));
            if (i == 2) doc[Keys[i]] = n;
            else if (Enums[i].Length > 0) doc[Keys[i]] = Enums[i][n];
            else doc[Keys[i]] = n == 1;
        }
        return doc;
    }
    internal static int[] Code(JsonObject doc) => OverviewModel.Values(doc,0);

    internal static NativeLook Load(WindowSettings settings, string? display, Func<int>? scene)
    {
        var text = settings.LookText(display);
        var local = text == null ? null : JsonNode.Parse(text);
        int slot = scene?.Invoke() ?? -1;
        if (slot < 0 && local?["active"] != null) slot = (int)local["active"]!;
        if (slot is >= 0 and <= 2 && local?["looks"]?[slot] is JsonArray own)
        {
            var localValues = own.Deserialize<int[]>()!;
            _ = Options(localValues);
            return new(display,slot,localValues,text);
        }
        var workspace = settings.OverviewWorkspace();
        var global = workspace == null ? null : JsonNode.Parse(workspace, documentOptions:
            new() { AllowDuplicateProperties = false, MaxDepth = 24 });
        if (slot < 0) slot = (int?)local?["active"] ?? (int?)global?["active"] ?? 0;
        NativeWall.Check(slot is >= 0 and <= 2);
        int[] values;
        if (local?["looks"]?[slot] is JsonArray look) values = look.Deserialize<int[]>()!;
        else
        {
            var source = global?["profiles"] is JsonArray profiles && profiles.Count > slot
                ? profiles[slot]?.AsObject() : null;
            values = OverviewModel.Values(source ?? new JsonObject(),slot);
        }
        _ = Options(values);
        return new(display, slot, values, text);
    }

    internal NativeLook Save(WindowSettings settings, int[] values)
    {
        _ = Options(values);
        var doc = Original == null ? new JsonObject { ["version"] = 1,
            ["profiles"] = new JsonArray(null, null, null) } : JsonNode.Parse(Original)!.AsObject();
        doc["looks"] ??= new JsonArray(null, null, null);
        doc["looks"]![Slot] = JsonSerializer.SerializeToNode(values);
        settings.SaveLook(Display, Original, doc);
        return this with { Values = [..values], Original = doc.ToJsonString(Json) };
    }
}
