using System.Net.Http;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace XiyuDesk;

// Speak only to the host's configured loopback proxy. Never follow links
// supplied by another theme, embed credentials in addresses, or send files.
internal static class NativeThemeCommunity
{
    internal static bool Available(Uri? root, string? key) =>
        root != null && LocalSite.Parse([root.OriginalString]) != null &&
        key is { Length: 64 } && key.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f');

    private static void Public(JsonObject item)
    {
        NativeWall.Check(item["wallpaper"] == null &&
            JsonSerializer.SerializeToUtf8Bytes(item, NativeLook.Json).Length <= 32768);
        ThemeFormat.Theme(item);
    }

    internal static async Task<JsonArray> Send(Uri? root, string? key, JsonObject? theme, CancellationToken token,
        HttpMessageHandler? handler = null)
    {
        NativeWall.Check(Available(root, key));
        var payload = new JsonObject { ["action"] = "list" };
        if (theme != null)
        {
            Public(theme);
            payload["action"] = "submit";
            payload["theme"] = theme.DeepClone();
        }
        using var client = new HttpClient(handler ?? new HttpClientHandler
        {
            AllowAutoRedirect = false, UseCookies = false, UseProxy = false
        }) { Timeout = TimeSpan.FromSeconds(16), MaxResponseContentBufferSize = (32768 + 256) * 100 };
        using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(root!, "api/community"));
        request.Headers.Add("Origin", root!.GetLeftPart(UriPartial.Authority));
        request.Headers.Add("x-xiyu-community", key);
        request.Headers.Add("Sec-Fetch-Site", "same-origin");
        request.Content = new ByteArrayContent(JsonSerializer.SerializeToUtf8Bytes(payload, NativeLook.Json));
        request.Content.Headers.ContentType = new("application/json");
        using var response = await client.SendAsync(request, token).ConfigureAwait(false);
        response.EnsureSuccessStatusCode();
        NativeWall.Check(response.Content.Headers.ContentType?.MediaType == "application/json");
        var bytes = await response.Content.ReadAsByteArrayAsync(token).ConfigureAwait(false);
        var data = ThemeFormat.ObjectOf(JsonNode.Parse(bytes, documentOptions: ThemeFormat.Limits));
        if (theme != null)
        {
            NativeWall.Check((bool?)data["submitted"] == true && (string?)data["id"] is {Length: 32});
            return new();
        }
        var items = ThemeFormat.ArrayOf(data["themes"]);
        NativeWall.Check(items.Count <= 100);
        foreach (var item in items) Public(ThemeFormat.ObjectOf(item));
        return items;
    }
}
