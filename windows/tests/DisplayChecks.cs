using System.Text.Json;

namespace XiyuDesk;

// Synthetic monitors and an isolated profile. No user desktop, installed
// application, Explorer window, hardware identity or account data is needed.
internal static class DisplayChecks
{
    public static void Run(LocalSite site)
    {
        int count = 0;
        void Check(bool ok, string name)
        {
            if (!ok) throw new InvalidOperationException(name);
            count++;
        }

        var a = new string('a', 64);
        var b = new string('b', 64);
        var primary = new DisplayLayouts.Candidate(@"\\.\DISPLAY1", a.ToUpperInvariant(), new(1920, 1080), true);
        var second = new DisplayLayouts.Candidate(@"\\.\DISPLAY3", b.ToUpperInvariant(), primary.Size, false);
        var first = DisplayLayouts.Select([primary, second], primary.Device, null)!;
        var other = DisplayLayouts.Select([primary, second], second.Device, null)!;
        Check(first == new DisplayLayouts.Info(a, "显示器 1", 1920, 1080, true), "primary monitor");
        Check(other == new DisplayLayouts.Info(b, "显示器 3", 1920, 1080, false), "identical resolution, different key");
        var changed = second with { Device = @"\\.\DISPLAY2", Primary = true, Size = new(1080, 1920) };
        Check(DisplayLayouts.Select([changed], changed.Device, null) ==
            new DisplayLayouts.Info(b, "显示器 2", 1080, 1920, true), "rotation and numbering preserve identity");
        Check(DisplayLayouts.Select([primary, second], primary.Device, primary.Key) == first, "pinned target");
        Check(DisplayLayouts.Select([primary, second], primary.Device, b) == null, "pinned monitor replaced");
        Check(DisplayLayouts.Select([second], primary.Device, a) == null, "unplugged monitor");
        Check(DisplayLayouts.Select([primary, second with { Key = a }], primary.Device, null) == null, "ambiguous key");
        Check(DisplayLayouts.Select([primary with { Key = null }], primary.Device, null) == null, "missing identity");
        Check(DisplayLayouts.Select([primary with { Size = Size.Empty }], primary.Device, null) == null, "invalid bounds");
        Check(DesktopLayer.CurrentDisplay(0, null) == null, "no window");

        var ticket = new string('d', 64);
        var source = site.Root.AbsoluteUri;
        var empty = new { };
        string Frame(string method, object args) =>
            JsonSerializer.Serialize(new { ticket, id = Guid.NewGuid().ToString(), method, @params = args });
        DesktopRequest? Read(string method, object args) =>
            DesktopRequest.Read(Frame(method, args), source, site, ticket);
        const string reset = """{"version":1,"profiles":[null,null,null]}""";
        const string appearance = """
            {"version":1,"profiles":[null,{
              "frames":{"home":{"newWidget":[0,800,8900,9200],"tasks":0}},
              "forms":{"home":{"newWidget":{"shape":"custom","radius":45,"ratio":17778,"fit":"flow",
                "zoom":120,"opacity":92,"material":"glass","level":47,"group":1,"locked":true}}}
            },{"frames":{},"forms":{}}]}
            """;
        foreach (var (method, args) in new (string, object)[] {
            ("display.current", empty), ("display.load", new { id = a }), ("display.save", new { id = a, value = appearance }) })
        {
            Check(Read(method, args) != null, "valid " + method);
            Check(DesktopRequest.Read(Frame(method, args), source + "foreign", site, ticket) == null, "origin");
            Check(DesktopRequest.Read(Frame(method, args), source, site, a) == null, "ticket");
        }
        Check(Read("display.current", new { id = a }) == null, "no monitor override");
        Check(Read("display.load", new { id = a, path = "other" }) == null, "no read paths");
        Check(Read("display.save", new { id = a, value = appearance, path = "other" }) == null, "no write paths");
        foreach (var invalid in new object?[] { null, 1, a.ToUpperInvariant(), a + "0", a[1..], a[1..] + "g", "../", "" })
        {
            Check(Read("display.load", new { id = invalid }) == null, "reject invalid read id");
            Check(Read("display.save", new { id = invalid, value = reset }) == null, "reject invalid write id");
        }
        var full = appearance.PadRight(DisplayLayouts.Limit);
        var escaped = Frame("display.save", new { id = a, value = full }).Replace(" ", "\\u0020");
        Check(escaped.Length > 512 * 1024 && DesktopRequest.Read(escaped, source, site, ticket) != null, "escaped full document");
        foreach (var invalid in new object?[] {
            null, 1, "{}", "null", "[", full + " ", reset.Replace("1", "2"),
            reset.Replace("1", "1,\"version\":1"), reset.Replace("null,null", "null"),
            reset.Replace("null", "{}"), reset.Replace("1", "1,\"session\":\"hidden\""),
            appearance.Replace("forms", "other"), appearance.Replace("home", "__proto__"),
            appearance.Replace("newWidget", "a/b"), appearance.Replace("8900", "99"),
            appearance.Replace("9200", "9201"), appearance.Replace("8900", "123.5"),
            appearance.Replace("120,", "161,"), appearance.Replace("45,", "51,"),
            appearance.Replace("17778", "99"), appearance.Replace("flow", "script"), appearance.Replace("custom", "bad"),
            appearance.Replace("glass", "url"), appearance.Replace("47,", "48,"),
            appearance.Replace("92,", "9,"), appearance.Replace("true", "false"),
            appearance.Replace("group", "unknown"), appearance.Replace("group\":1", "group\":0"),
            appearance.Replace("locked", "session"), appearance.Replace("opacity", "opacity2")
        })
            Check(Read("display.save", new { id = a, value = invalid }) == null, "reject invalid layout");
        foreach (var material in new[] { "auto", "solid", "mist", "ink", "clear" })
            Check(Read("display.save", new { id = b, value = appearance.Replace("glass", material) }) != null, material);

        var temp = Directory.CreateTempSubdirectory("xiyu-displays-");
        try
        {
            using var service = new DesktopService(temp.FullName, () => throw new InvalidOperationException(), () => new AppCatalog(() => []));
            DesktopRequest Request(string method, object args, DisplayLayouts.Info? screen = null) =>
                (Read(method, args) ?? throw new InvalidOperationException(method)) with { Display = screen };
            JsonElement Call(string method, object args, DisplayLayouts.Info? screen = null, bool error = false)
            {
                var request = Request(method, args, screen);
                var reply = service.Handle(request).WaitAsync(TimeSpan.FromSeconds(6)).GetAwaiter().GetResult();
                var result = JsonSerializer.Deserialize<JsonElement>(reply);
                Check(result.GetProperty("id").GetString() == request.Id && !reply.Contains(temp.Name) &&
                    !reply.Contains("DISPLAY") && result.TryGetProperty(error ? "error" : "result", out _), method);
                return result.GetProperty(error ? "error" : "result");
            }
            var root = Path.Combine(temp.FullName, "XiyuDesk");
            var original = Path.Combine(root, $"display-{a}-v1.json");
            var secondFile = Path.Combine(root, $"display-{b}-v1.json");
            Check(Call("display.current", empty).ValueKind == JsonValueKind.Null, "shared fallback");
            Call("display.load", new { id = a }, error: true);
            Call("display.save", new { id = a, value = appearance }, error: true);
            Check(!Directory.Exists(root), "unknown monitor never writes");
            var info = Call("display.current", empty, first);
            Check(info.EnumerateObject().Count() == 7 && !info.GetProperty("multi").GetBoolean() &&
                info.GetProperty("leader").GetBoolean() && info.GetProperty("id").GetString() == a &&
                info.GetProperty("name").GetString() == first.Name && info.GetProperty("width").GetInt32() == 1920 &&
                info.GetProperty("height").GetInt32() == 1080 && info.GetProperty("primary").GetBoolean(), "public metadata");
            Check(Call("display.load", new { id = a }).ValueKind == JsonValueKind.Null, "new screen");
            Check(Call("display.save", new { id = a, value = full }).GetBoolean() &&
                new FileInfo(original).Length == DisplayLayouts.Limit, "full allocation");
            Check(Call("display.current", empty, other).GetProperty("id").GetString() == b, "changed screens");
            Check(Call("display.load", new { id = b }).ValueKind == JsonValueKind.Null, "secondary independent");
            // Submit A and B without waiting between calls, including a late save for A while viewing B.
            var one = service.Handle(Request("display.save", new { id = b, value = reset }));
            var two = service.Handle(Request("display.save", new { id = a, value = appearance }));
            Check(Task.WaitAll([one, two], TimeSpan.FromSeconds(8)), "queued saves");
            Check(File.ReadAllText(original) == appearance && File.ReadAllText(secondFile) == reset, "no cross-screen writes");
            Check(Call("display.load", new { id = a }).GetString() == appearance, "read A after moving");
            Check(Call("display.load", new { id = b }).GetString() == reset, "read B after moving");
            var restart = new WindowSettings(root);
            restart.ObserveDisplay(first);
            Check(restart.LoadDisplay(JsonSerializer.SerializeToElement(new { id = a })) == appearance, "desktop restart");
            foreach (var bad in new[] { reset.Replace("1", "2"), "{}", "[", appearance.Replace("47,", "100,"), full + " " })
            {
                File.WriteAllText(original, bad);
                Call("display.load", new { id = a }, error: true);
                Call("display.save", new { id = a, value = reset }, error: true);
                Check(File.ReadAllText(original) == bad, "do not replace damaged or newer documents");
            }
            Check(Directory.GetFiles(root).Length == 2 && File.ReadAllText(secondFile) == reset,
                "no other files or settings changed");
        }
        finally
        {
            if (temp.Parent?.FullName == Path.TrimEndingDirectorySeparator(Path.GetTempPath()) &&
                temp.Name.StartsWith("xiyu-displays-") && !temp.Attributes.HasFlag(FileAttributes.ReparsePoint))
                temp.Delete(true);
        }
        Console.WriteLine($"Passed {count} display identity and isolated layout checks.");
    }
}
