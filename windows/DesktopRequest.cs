using System.Text.Json;

namespace XiyuDesk;

// A small typed protocol on the top-level WebView. No HTTP endpoint exposes shell operations.
internal sealed record DesktopRequest(string Id, string Method, JsonElement Params)
{
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { MaxDepth = 6 };
    public ExportDocument? Export { get; private init; }
    // Assigned only from the native picker after validating the web request.
    internal string? ChosenFolder { get; init; }
    // Populated by the host on the UI thread, never by the WebView.
    internal DisplayLayouts.Info? Display { get; init; }
    internal PageRevision? Page { get; init; }
    internal string? BoundDisplay { get; init; }

    // Only document metadata may cross windows. In particular, don't send
    // the serialized values, any session token or a local path.
    internal string? Notification() => !Method.EndsWith(".save", StringComparison.Ordinal) ? null : Method switch
    {
        "personal.save" => JsonSerializer.Serialize(new { type = "xiyu.updated", method = Method, kind = Params.GetProperty("kind").GetString() }),
        "display.save" => JsonSerializer.Serialize(new { type = "xiyu.updated", method = Method, id = Params.GetProperty("id").GetString() }),
        _ => JsonSerializer.Serialize(new { type = "xiyu.updated", method = Method })
    };

    public static bool Token(string? token) => DockLayout.IsApp(token);

    private static bool Hex(string? id) => id is { Length: 32 } && Guid.TryParseExact(id, "N", out _);

    private static bool Fields(JsonElement value, params string[] names) =>
        value.ValueKind == JsonValueKind.Object &&
        value.EnumerateObject().Count() == names.Length &&
        names.All(name => value.TryGetProperty(name, out _));

    public static DesktopRequest? Read(string input, string source, LocalSite site, string? ticket)
    {
        // The value is an inner JSON string. A single byte can be transported
        // as six characters after WebView escaping. The UTF-8 limits are
        // checked again on the decoded value, independently of the envelope.
        const int regular = 512 * 1024;
        const int large = 6 * WindowSettings.MarketLimit + 4096;
        if (!Token(ticket) || source != site.Root.AbsoluteUri || input.Length > large) return null;
        try
        {
            var data = JsonSerializer.Deserialize<JsonElement>(input, Json);
            if (!Fields(data, "id", "method", "ticket", "params") ||
                data.GetProperty("ticket").GetString() != ticket) return null;
            var id = data.GetProperty("id").GetString();
            var method = data.GetProperty("method").GetString();
            var args = data.GetProperty("params");
            if (id == null || !Guid.TryParseExact(id, "D", out _) || method == null) return null;
            if (input.Length > regular && method is not ("market.save" or "market.export" or
                "personal.save" or "personal.export" or "studio.save" or "workspace.save" or "display.save")) return null;
            if (method == "display.save" && input.Length > DisplayLayouts.Limit * 6 + 4096) return null;
            if (method == "studio.save" && input.Length > WindowSettings.StudioLimit * 6 + 4096) return null;
            if (method == "workspace.save" && input.Length > WindowSettings.LayoutLimit * 6 + 4096) return null;
            ExportDocument? export = null;
            bool valid = method switch
            {
                "sessions.connect" or "apps.list" or "dock.load" or "organize.preview" or "background.load" => Fields(args),
                "workspace.load" or "widgets.load" or "system.sample" or "market.load" or "packs.load" => Fields(args),
                "system.apps" or "system.desk" or "system.hardware" or "surface.ready" => Fields(args),
                "packs.save" => WindowSettings.PackBytes(args) != null,
                "studio.load" or "player.list" or "downloads.pick" or "downloads.list" => Fields(args),
                "display.current" => Fields(args),
                "display.multi" => Fields(args, "enabled") &&
                    args.GetProperty("enabled").ValueKind is JsonValueKind.True or JsonValueKind.False,
                "display.load" => Fields(args, "id") && DisplayLayouts.ValidId(args.GetProperty("id").GetString()),
                "display.save" => DisplayLayouts.Bytes(args) != null,
                "studio.save" => WindowSettings.StudioBytes(args) != null,
                "player.sample" => Fields(args, "id") && SystemPlayers.ValidId(args.GetProperty("id").GetString()),
                "player.control" => Fields(args, "id", "action") && SystemPlayers.ValidId(args.GetProperty("id").GetString()) &&
                    args.GetProperty("action").GetString() is "previous" or "play" or "pause" or "next",
                "downloads.sample" or "downloads.open" or "downloads.forget" => Fields(args, "id") &&
                    Hex(args.GetProperty("id").GetString()),
                "market.save" => WindowSettings.MarketBytes(args) != null,
                "market.export" => Fields(args, "value", "kind") &&
                    (export = ExportDocument.Market(args.GetProperty("kind").GetString(), args.GetProperty("value").GetString())) != null,
                "personal.load" => Fields(args, "kind") && WindowSettings.PersonalFile(args) != null,
                "personal.save" => WindowSettings.PersonalBytes(args) != null,
                "personal.export" => Fields(args, "value", "kind") &&
                    (export = ExportDocument.Personal(args.GetProperty("kind").GetString(), args.GetProperty("value").GetString())) != null,
                "widgets.save" => WindowSettings.WidgetBytes(args) != null,
                "workspace.save" => WindowSettings.WorkspaceBytes(args) != null,
                "background.save" => WindowSettings.BackgroundMode(args) != null,
                "ports.sample" => WidgetPorts.Valid(args, false),
                "ports.send" => WidgetPorts.Valid(args, true),
                "apps.icon" or "apps.launch" => Fields(args, "id") &&
                    DockLayout.IsApp(args.GetProperty("id").GetString()),
                "dock.save" => (Fields(args, "order", "groups") || Fields(args, "order", "groups", "magnify")) &&
                    args.Deserialize<DockLayout>(Json)?.Valid() == true,
                "organize.apply" => Fields(args, "token", "ids") && Hex(args.GetProperty("token").GetString()) &&
                    args.GetProperty("ids").Deserialize<string[]>() is { Length: > 0 and <= 1000 } ids &&
                    ids.All(Hex) && ids.Distinct(StringComparer.OrdinalIgnoreCase).Count() == ids.Length,
                "organize.undo" => Fields(args, "token") && Hex(args.GetProperty("token").GetString()),
                _ => false,
            };
            return valid ? new DesktopRequest(id, method, args) { Export = export } : null;
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException)
        {
            return null;
        }
    }
}
