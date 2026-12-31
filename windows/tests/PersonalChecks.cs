using System.Text;
using System.Text.Json;

namespace XiyuDesk;

internal static class PersonalChecks
{
    public static void Run(LocalSite site)
    {
        int count = 0;
        void Check(bool passed, string name)
        {
            if (!passed) throw new InvalidOperationException(name);
            count++;
        }
        var ticket = new string('b', 64);
        var id = Guid.NewGuid().ToString();
        var source = site.Root.AbsoluteUri;
        string Frame(string method, object args) =>
            JsonSerializer.Serialize(new { id, ticket, method = "personal." + method, @params = args });
        DesktopRequest? Read(string method, object args) => DesktopRequest.Read(Frame(method, args), source, site, ticket);
        const string diary = """{"version":1,"entries":[{"text":"木窗与海 🌊"}]}""";
        const string cards = """{"version":1,"cards":[{"question":"为什么？"}]}""";
        const string transfer = """{"version":2,"data":{"diaries":[{"content":"今天天晴"}],"users":[],"tasks":[]}}""";
        const string markdown = "# 测试\n\n## 答案\n\n第一行\n第二行\n";
        var moyi = new { kind = "moyi" };
        var kmp = new { kind = "kmp" };
        var saveDiary = new { kind = moyi.kind, value = diary };
        var saveCards = new { kind = kmp.kind, value = cards };
        var jsonExport = new { kind = moyi.kind, value = transfer };
        var mdExport = new { kind = "markdown", value = markdown };
        foreach (var (method, args) in new (string, object)[]
        {
            ("load", moyi), ("load", kmp), ("save", saveDiary), ("save", saveCards),
            ("export", jsonExport), ("export", mdExport)
        })
        {
            var frame = Frame(method, args);
            Check(Read(method, args) != null, "permitted personal operation");
            Check(DesktopRequest.Read(frame, source + "other", site, ticket) == null, "personal checks origin");
            Check(DesktopRequest.Read(frame, source, site, new string('a', 64)) == null, "personal checks ticket");
        }
        Check(Read("load", new { }) == null && Read("save", new { value = diary }) == null, "kind is required");
        Check(Read("load", new { kind = "../moyi" }) == null, "personal store allowlist");
        Check(Read("load", new { kind = "kmp", path = "file" }) == null, "no source path");
        Check(Read("save", new { kind = "kmp", value = cards, path = "file" }) == null, "no storage path");
        Check(Read("save", new { kind = "markdown", value = cards }) == null, "no arbitrary stores");
        Check(Read("export", new { kind = "markdown", value = markdown, path = "file" }) == null, "no export path");
        Check(Read("export", new { kind = "kmp", value = markdown }) == null, "no unknown export type");
        Check(Read("export", new { kind = "markdown", value = "a\0b" }) == null, "no binary Markdown");
        Check(Read("export", saveDiary) == null && Read("save", jsonExport) == null, "different internal and external versions");
        foreach (var invalid in new[] { """{"version":2}""", """{"version":2,"data":{"diaries":{}}}""",
            transfer.Replace("\"version\":2", "\"version\":1"), "[]", "{" })
            Check(Read("export", new { kind = "moyi", value = invalid }) == null, "reject malformed Moyi exports");
        const int limit = 2 * 1024 * 1024;
        string Full(string text) => text + new string(' ', limit - Encoding.UTF8.GetByteCount(text));
        foreach (var (method, kind, text) in new[]
        {
            ("save", "kmp", cards), ("export", "markdown", markdown), ("export", "moyi", transfer)
        })
        {
            Check(Read(method, new { kind, value = Full(text) }) != null, "accept exact 2 MiB UTF-8");
            Check(Read(method, new { kind, value = Full(text) + " " }) == null, "reject 2 MiB UTF-8 overflow");
        }

        var temp = Directory.CreateTempSubdirectory("xiyu-personal-");
        try
        {
            var folder = Path.Combine(temp.FullName, "XiyuDesk");
            var path = Path.Combine(folder, "moyi-v1.json");
            using var service = new DesktopService(temp.FullName, () => throw new InvalidOperationException(),
                () => new AppCatalog(() => []));
            JsonElement Request(string method, object args, bool error = false)
            {
                var job = Read(method, args) ?? throw new InvalidOperationException(method);
                var reply = service.Handle(job).WaitAsync(TimeSpan.FromSeconds(10)).GetAwaiter().GetResult();
                var data = JsonSerializer.Deserialize<JsonElement>(reply);
                if (data.GetProperty("id").GetString() != id) throw new InvalidOperationException("personal request id");
                var value = data.GetProperty(error ? "error" : "result");
                if (error)
                {
                    var text = value.GetString()!;
                    Check(text.Contains("个人组件") && !text.Contains(temp.Name), "generic storage error");
                }
                return value;
            }
            Check(Request("load", moyi).ValueKind == JsonValueKind.Null && !Directory.Exists(folder),
                "missing store does not create files");
            Check(Request("save", saveDiary).GetBoolean(), "first diary write");
            Check(Request("load", kmp).ValueKind == JsonValueKind.Null, "first diary write does not populate cards");
            Check(Request("save", new { kind = "kmp", value = Full(cards) }).GetBoolean(), "full collection write");
            Check(Request("load", kmp).GetString() == Full(cards), "full collection round trip");
            Check(Request("save", saveCards).GetBoolean(), "replace collection");
            var restarted = new WindowSettings(folder);
            Check(restarted.LoadPersonal(JsonSerializer.SerializeToElement(moyi)) == diary &&
                restarted.LoadPersonal(JsonSerializer.SerializeToElement(kmp)) == cards, "both persisted across restart");
            using (File.OpenRead(path)) Request("save", new { kind = "moyi", value = """{"version":1}""" }, true);
            Check(Request("load", moyi).GetString() == diary && Directory.GetFiles(folder).Length == 2,
                "failed replacement preserves original and leaves no temp files");
            foreach (var invalid in new[] { "", "{", "[]", "{}", """{"version":"1"}""",
                """{"version":1,"version":1}""", """{"version":3}""", Full(diary) + " " })
            {
                Check(Read("save", new { kind = "moyi", value = invalid }) == null, "reject invalid incoming store");
                File.WriteAllText(path, invalid);
                Request("load", moyi, true);
                Request("save", saveDiary, true);
                Check(File.ReadAllText(path) == invalid, "cannot replace malformed, oversized or future stores");
            }
            File.WriteAllBytes(path, [0xff, 0xff]);
            Request("load", moyi, true);
            Request("save", saveDiary, true);
            Check(Request("load", kmp).GetString() == cards, "damaged diary leaves other collection available");

            // Simulate the output of Save As using only temporary destinations.
            var md = Read("export", mdExport)!.Export!;
            var json = Read("export", jsonExport)!.Export!;
            var mdPath = Path.Combine(temp.FullName, "知识卡.md");
            var jsonPath = Path.Combine(temp.FullName, "墨忆.json");
            Check(!md.Write(null) && !json.Write(null) && temp.GetFiles().Length == 0, "cancel without writing");
            Check(md.Write(mdPath) && File.ReadAllText(mdPath) == markdown, "Markdown write");
            Check(json.Write(jsonPath) && File.ReadAllText(jsonPath) == transfer, "Moyi v2 write");
            foreach (var (doc, destination) in new[] { (md, jsonPath), (json, mdPath), (md, mdPath + ".exe"),
                (json, jsonPath + ":x.json"), (md, Path.Combine(temp.FullName, "NUL.md")) })
            {
                bool rejected = false;
                try { doc.Write(destination); }
                catch (InvalidDataException) { rejected = true; }
                Check(rejected, "only the requested document extension and a valid local name");
            }
            Check(temp.GetFiles().Length == 2 && File.ReadAllText(mdPath) == markdown &&
                File.ReadAllText(jsonPath) == transfer, "no unintended file writes");
        }
        finally
        {
            if (temp.Parent?.FullName == Path.TrimEndingDirectorySeparator(Path.GetTempPath()) &&
                temp.Name.StartsWith("xiyu-personal-", StringComparison.Ordinal) && temp.LinkTarget == null)
                Directory.Delete(temp.FullName, recursive: true);
        }
        Console.WriteLine($"Passed {count} personal document checks.");
    }
}
