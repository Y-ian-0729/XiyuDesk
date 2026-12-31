using System.Text.Json;

namespace XiyuDesk;

// A small typed protocol on the top-level WebView. No HTTP endpoint exposes shell operations.
internal sealed record DesktopRequest(string Id, string Method, JsonElement Params)
{
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { MaxDepth = 6 };

    public static bool Token(string? token) => DockLayout.IsApp(token);

    private static bool Hex(string? id) => id is { Length: 32 } && Guid.TryParseExact(id, "N", out _);

    private static bool Fields(JsonElement value, params string[] names) =>
        value.ValueKind == JsonValueKind.Object &&
        value.EnumerateObject().Count() == names.Length &&
        names.All(name => value.TryGetProperty(name, out _));

    public static DesktopRequest? Read(string input, string source, LocalSite site, string? ticket)
    {
        if (!Token(ticket) || source != site.Root.AbsoluteUri || input.Length > 512 * 1024) return null;
        try
        {
            var data = JsonSerializer.Deserialize<JsonElement>(input, Json);
            if (!Fields(data, "id", "method", "ticket", "params") ||
                data.GetProperty("ticket").GetString() != ticket) return null;
            var id = data.GetProperty("id").GetString();
            var method = data.GetProperty("method").GetString();
            var args = data.GetProperty("params");
            if (id == null || !Guid.TryParseExact(id, "D", out _) || method == null) return null;
            bool valid = method switch
            {
                "sessions.connect" or "apps.list" or "dock.load" or "organize.preview" or "background.load" => Fields(args),
                "workspace.load" or "widgets.load" or "system.sample" => Fields(args),
                "widgets.save" => WindowSettings.WidgetBytes(args) != null,
                "workspace.save" => WindowSettings.WorkspaceBytes(args) != null,
                "background.save" => WindowSettings.BackgroundMode(args) != null,
                "apps.icon" or "apps.launch" => Fields(args, "id") &&
                    DockLayout.IsApp(args.GetProperty("id").GetString()),
                "dock.save" => Fields(args, "order", "groups") &&
                    args.Deserialize<DockLayout>(Json)?.Valid() == true,
                "organize.apply" => Fields(args, "token", "ids") && Hex(args.GetProperty("token").GetString()) &&
                    args.GetProperty("ids").Deserialize<string[]>() is { Length: > 0 and <= 1000 } ids &&
                    ids.All(Hex) && ids.Distinct(StringComparer.OrdinalIgnoreCase).Count() == ids.Length,
                "organize.undo" => Fields(args, "token") && Hex(args.GetProperty("token").GetString()),
                _ => false,
            };
            return valid ? new DesktopRequest(id, method, args) : null;
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException)
        {
            return null;
        }
    }
}
