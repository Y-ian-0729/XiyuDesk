using System.Text;
using System.Text.Json;

namespace XiyuDesk;

internal static class MarketChecks
{
    public static void Run(LocalSite site)
    {
        int count = 0;
        void Check(bool passed, string name)
        {
            if (!passed) throw new InvalidOperationException(name);
            count++;
        }
        var ticket = new string('d', 64);
        var id = Guid.NewGuid().ToString();
        var source = site.Root.AbsoluteUri;
        string Frame(string method, object args) =>
            JsonSerializer.Serialize(new { id, ticket, method, @params = args });
        DesktopRequest? Read(string method, object args) =>
            DesktopRequest.Read(Frame(method, args), source, site, ticket);
        const string theme = """
            {"format":"xiyu-theme","version":1,"name":"春山","author":"本地测试","description":"",
              "profile":{"frames":{"home":{"dial":[1200,2000,3300,1600]}}},"extensions":{},"wallpaper":null}
            """;
        const string widget = """
            {"version":1,"id":"test-clock","name":"双城","author":"测试","description":"时区",
              "type":"world-clock","accent":"blue","config":{"zones":[{"label":"北京","timeZone":"Asia/Shanghai"}]}}
            """;
        const string preferences = """{"version":1,"themes":[],"extensions":{}}""";
        foreach (var (method, args) in new (string, object)[]
        {
            ("market.load", new { }),
            ("market.save", new { value = preferences }),
            ("market.export", new { value = theme, kind = "theme" }),
            ("market.export", new { value = widget, kind = "widget" })
        })
        {
            var frame = Frame(method, args);
            Check(Read(method, args) != null, "permitted market operation");
            Check(DesktopRequest.Read(frame, source, site, new string('a', 64)) == null, "market checks ticket");
            Check(DesktopRequest.Read(frame, source + "other", site, ticket) == null, "market checks origin");
        }
        Check(Read("market.load", new { file = "local" }) == null, "no selected source");
        Check(Read("market.save", new { value = preferences, path = "any" }) == null, "no storage paths");
        Check(Read("market.export", new { value = theme, kind = "theme", path = "any" }) == null, "no export paths");
        Check(Read("market.export", new { value = widget, kind = "theme" }) == null, "no type mismatch");
        Check(Read("market.export", new { value = theme, kind = "widget" }) == null, "no type mismatch");
        Check(Read("market.export", new { value = theme, kind = "other" }) == null, "no arbitrary type");
        Check(Read("market.export", new { value = widget.Replace("world-clock", "javascript"), kind = "widget" }) == null,
            "no arbitrary widget type");
        foreach (var invalid in new[] { "null", "[]", "{", "", "{\"a\":1,\"a\":2}" })
        {
            Check(Read("market.save", new { value = invalid }) == null, "invalid market store");
            Check(Read("market.export", new { value = invalid, kind = "theme" }) == null, "invalid export JSON");
        }
        foreach (var invalid in new[]
        {
            theme.Replace("xiyu-theme", "invalid"), theme.Replace("\"version\":1", "\"version\":2"),
            theme.Replace("\"wallpaper\":null", "\"wallpaper\":\"file:///test\""),
            theme.Replace("\"extensions\":{}", "\"extensions\":[]"), theme.Replace("\"name\"", "\"path\""),
            theme.Replace("\"profile\":", "\"extra\":true,\"profile\":")
        })
            Check(Read("market.export", new { value = invalid, kind = "theme" }) == null, "invalid package envelope");
        var full = "{\"a\":\"" + new string('a', WindowSettings.MarketLimit - 11) + "汐\"}";
        var maxTheme = theme + new string(' ', 2 * 1024 * 1024 - Encoding.UTF8.GetByteCount(theme));
        Check(Read("market.save", new { value = full + " " }) == null, "UTF-8 market byte bound");
        Check(Read("market.export", new { value = maxTheme, kind = "theme" }) != null, "2 MiB export limit");
        Check(Read("market.export", new { value = maxTheme + " ", kind = "theme" }) == null, "export byte overflow");
        Check(Read("market.save", new { value = "{\"a\":\"" + new string('月', 98000) + "\"}" }) != null,
            "escaped Unicode expands in the wire envelope");
        Check(DesktopRequest.Read(Frame("apps.list", new { }) + new string(' ', 512 * 1024), source, site, ticket) == null,
            "regular calls retain small frame limit");

        var temp = Directory.CreateTempSubdirectory("xiyu-market-");
        try
        {
            var path = Path.Combine(temp.FullName, "XiyuDesk", "market-v1.json");
            using var service = new DesktopService(temp.FullName, () => throw new InvalidOperationException(),
                () => new AppCatalog(() => []));
            JsonElement Request(string method, object args, bool error = false)
            {
                var job = Read(method, args) ?? throw new InvalidOperationException(method);
                var reply = service.Handle(job).WaitAsync(TimeSpan.FromSeconds(10)).GetAwaiter().GetResult();
                var data = JsonSerializer.Deserialize<JsonElement>(reply);
                Check(data.GetProperty("id").GetString() == id, "request response correlation");
                var value = data.GetProperty(error ? "error" : "result");
                if (error)
                {
                    var text = value.GetString()!;
                    Check(text.Contains("主题") && !text.Contains(temp.Name), "generic market error");
                }
                return value;
            }
            Check(Request("market.load", new { }).ValueKind == JsonValueKind.Null && !File.Exists(path),
                "read does not create a new file");
            Check(Request("market.save", new { value = full }).GetBoolean(), "save full market collection");
            Check(new FileInfo(path).Length == 8 * 1024 * 1024, "8 MiB exact UTF-8 size");
            Check(Request("market.load", new { }).GetString() == full, "full market round trip");
            Check(Request("market.save", new { value = preferences }).GetBoolean(), "replace collection");
            using (File.OpenRead(path)) Request("market.save", new { value = "{}" }, error: true);
            Check(new WindowSettings(Path.GetDirectoryName(path)!).LoadMarket() == preferences,
                "failed save preserves previous version across restart");
            Check(Directory.GetFiles(Path.GetDirectoryName(path)!).Length == 1, "no stale temp files");
            foreach (var invalid in new[] { "[]", "{\"v\":1,\"v\":1}", "{", full + " " })
            {
                File.WriteAllText(path, invalid);
                Request("market.load", new { }, error: true);
            }
            File.WriteAllBytes(path, [123, 34, 97, 34, 58, 34, 255, 34, 125]);
            Request("market.load", new { }, error: true);

            // Supply a test-only local selection. No native UI or actual user data.
            var design = Read("market.export", new { value = theme, kind = "theme" })!.Export!;
            var item = Read("market.export", new { value = widget, kind = "widget" })!.Export!;
            var target = Path.Combine(temp.FullName, "春山.xiyu.json");
            var other = Path.Combine(temp.FullName, "双城.widget.json");
            Check(!design.Write(null), "cancel export");
            Check(design.Write(target) && File.ReadAllText(target) == theme, "export theme");
            Check(item.Write(other) && File.ReadAllText(other) == widget, "export widget");
            File.WriteAllText(target, "placeholder");
            Check(design.Write(target) && File.ReadAllText(target) == theme, "confirmed overwrite");
            foreach (var invalid in new[] { other, target + ".exe", target + ":a.xiyu.json",
                Path.Combine(temp.FullName, "NUL.xiyu.json"), Path.Combine(temp.FullName, "COM1.xiyu.json") })
            {
                bool rejected = false;
                try { design.Write(invalid); }
                catch (InvalidDataException) { rejected = true; }
                Check(rejected, "fixed export extension and valid local destination only");
            }
            Check(temp.GetFiles().Length == 2 && File.ReadAllText(other) == widget, "no unintended file writes");
        }
        finally
        {
            if (temp.Parent?.FullName == Path.TrimEndingDirectorySeparator(Path.GetTempPath()) &&
                temp.Name.StartsWith("xiyu-market-", StringComparison.Ordinal) && temp.LinkTarget == null)
                Directory.Delete(temp.FullName, recursive: true);
        }
        Console.WriteLine($"Passed {count} market and sharing checks.");
    }
}
