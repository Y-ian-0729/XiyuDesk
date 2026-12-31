using System.Text;
using System.Text.Json;

namespace XiyuDesk;

internal static class StudioChecks
{
    public static void Run(LocalSite site)
    {
        int count = 0;
        void Check(bool ok, string name)
        {
            if (!ok) throw new InvalidOperationException(name);
            count++;
        }
        void Reject(Action action, string name)
        {
            try { action(); throw new InvalidOperationException(name); }
            catch (Exception e) when (e is IOException or InvalidDataException or KeyNotFoundException) { count++; }
        }
        var ticket = new string('a', 64);
        var id = Guid.NewGuid().ToString();
        var hex = Guid.NewGuid().ToString("N");
        var root = site.Root.AbsoluteUri;
        var empty = new { };
        const string prefs = """{"version":1,"rules":[{"label":"下班后暂停音乐"}]}""";
        string Frame(string method, object args) =>
            JsonSerializer.Serialize(new { id, ticket, method, @params = args });
        DesktopRequest? Read(string method, object args) =>
            DesktopRequest.Read(Frame(method, args), root, site, ticket);

        foreach (var (method, args) in new (string, object)[]
        {
            ("studio.load", empty), ("studio.save", new { value = prefs }),
            ("player.list", empty), ("player.sample", new { id = "qq" }),
            ("player.control", new { id = "netease", action = "play" }),
            ("downloads.pick", empty), ("downloads.list", empty),
            ("downloads.sample", new { id = hex }), ("downloads.open", new { id = hex }),
            ("downloads.forget", new { id = hex })
        })
        {
            var frame = Frame(method, args);
            Check(Read(method, args) != null, method);
            Check(DesktopRequest.Read(frame, root + "preview", site, ticket) == null, "origin " + method);
            Check(DesktopRequest.Read(frame, root, site, new string('b', 64)) == null, "token " + method);
        }
        foreach (var method in new[] { "downloads.pick", "downloads.list", "downloads.open", "downloads.read",
            "downloads.forget", "player.list", "studio.load", "player.sample" })
            Check(Read(method, new { path = @"C:\Data" }) == null, "no user path " + method);
        foreach (var player in new[] { "unknown", "other", "current", "QQMusic.exe", "any", "qq*", "../", "" })
            Check(Read("player.control", new { id = player, action = "next" }) == null, "reject non-identity");
        foreach (var action in new[] { "toggle", "start", "skip", "seek", "play ", "" })
            Check(Read("player.control", new { id = "qq", action }) == null, "invalid command");
        Check(Read("player.control", new { id = "qq", action = "play", args = "test" }) == null, "no arguments");
        Check(Read("downloads.pick", new { chosenFolder = "C:\\" }) == null, "no picker override");
        Check(Read("downloads.open", new { id = hex, file = "unsafe.exe" }) == null, "folder only");
        Check(Read("downloads.sample", new { id = "../" }) == null, "opaque grant");
        const string head = """{"version":1,"data":""";
        var large = head + "\"" + new string('汐', 80000) + "\"}";
        large += new string(' ', WindowSettings.StudioLimit - Encoding.UTF8.GetByteCount(large));
        Check(Read("studio.save", new { value = large }) != null, "full UTF8 allocation");
        foreach (string value in new[] { "", "[]", "{}", "null", """{"version":2}""",
            """{"version":1,"version":1}""", large + " " })
            Check(Read("studio.save", new { value }) == null, "invalid studio object");

        var temp = Directory.CreateTempSubdirectory("xiyu-studio-");
        try
        {
            var storage = Path.Combine(temp.FullName, "XiyuDesk");
            var settings = new WindowSettings(storage);
            var commands = new List<string>();
            var queries = new List<string>();
            SystemPlayers.Session Fake(string name, string[] allowed) => new(name,
                () => new SystemPlayers.Playback(name == "QQMusic.exe", allowed),
                _ =>
                {
                    queries.Add(name);
                    return Task.FromResult(new SystemPlayers.Track("测试\n示例", "示例作者"));
                },
                (action, _) =>
                {
                    commands.Add(name + "/" + action);
                    return Task.FromResult(true);
                });
            var other = Fake(@"C:\private\browser.exe", ["play", "pause", "next"]);
            var qq = Fake("QQMusic.exe", ["pause", "previous", "next"]);
            var cloud = Fake(@"C:\private\cloudmusic.exe", ["play"]);
            SystemPlayers.Session[] sessions = [other, qq, cloud, Fake("fake-QQMusic.exe", ["pause"])];
            var players = new SystemPlayers(_ => Task.FromResult(sessions));
            using var service = new DesktopService(temp.FullName, () => throw new InvalidOperationException(),
                () => new AppCatalog(() => []), players);
            JsonElement Call(string method, object args, bool error = false, string? chosen = null)
            {
                var request = Read(method, args) ?? throw new InvalidOperationException(method);
                var reply = service.Handle(request with { ChosenFolder = chosen })
                    .WaitAsync(TimeSpan.FromSeconds(8)).GetAwaiter().GetResult();
                var result = JsonSerializer.Deserialize<JsonElement>(reply);
                Check(result.GetProperty("id").GetString() == id && !reply.Contains("private") &&
                    !reply.Contains(temp.Name) && result.TryGetProperty(error ? "error" : "result", out _), method);
                return result.GetProperty(error ? "error" : "result");
            }

            Check(Call("studio.load", empty).ValueKind == JsonValueKind.Null, "no document");
            Check(Call("studio.save", new { value = prefs }).GetBoolean(), "stored studio");
            Check(new WindowSettings(storage).LoadStudio() == prefs, "restart");
            File.WriteAllText(Path.Combine(storage, "studio-v1.json"), """{"version":2}""");
            Call("studio.load", empty, error: true);
            Call("studio.save", new { value = prefs }, error: true);
            Check(File.ReadAllText(Path.Combine(storage, "studio-v1.json")) == """{"version":2}""", "keep newer document");

            var list = Call("player.list", empty);
            Check(list.GetArrayLength() == 4 && queries.Count == 0 && commands.Count == 0, "list no playback data");
            Check(list[1].GetProperty("provider").GetString() == "qq" &&
                list[2].GetProperty("provider").GetString() == "netease" &&
                list[3].GetProperty("provider").GetString() == "other", "exact aliases");
            var qqId = list[1].GetProperty("id").GetString();
            var browser = list[0].GetProperty("id").GetString();
            Check(DockLayout.IsApp(browser) && DockLayout.IsApp(qqId), "opaque sources");
            var result = Call("player.sample", new { id = "qq" });
            Check(result.GetProperty("playing").GetBoolean() && result.GetProperty("title").GetString() == "测试示例" &&
                result.GetProperty("controls").GetArrayLength() == 3 && result.GetProperty("id").GetString() == qqId,
                "playing state and available controls");
            Check(queries.SequenceEqual(["QQMusic.exe"]), "other metadata not read");
            foreach (var action in new[] { "pause", "previous", "next" })
                Check(Call("player.control", new { id = qqId, action }).GetBoolean(), "permitted control");
            Call("player.control", new { id = qqId, action = "play" }, error: true);
            Call("player.control", new { id = "netease", action = "play" });
            Call("player.control", new { id = browser, action = "pause" });
            Check(commands.SequenceEqual(["QQMusic.exe/pause", "QQMusic.exe/previous", "QQMusic.exe/next",
                cloud.Source + "/play", other.Source + "/pause"]), "controls delivered only to requested source");

            sessions = [other, qq, qq];
            Call("player.control", new { id = "qq", action = "pause" }, error: true);
            Call("player.sample", new { id = qqId }, error: true);
            sessions = [other];
            Check(Call("player.sample", new { id = "qq" }).ValueKind == JsonValueKind.Null, "missing");
            Call("player.control", new { id = qqId, action = "pause" }, error: true);
            Check(commands.Count == 5 && queries.Count == 1, "never alter another player's state");
            var toggle = "pause";
            sessions = [other, qq with { Status = () => new(toggle == "pause", [toggle], toggle) }];
            Call("player.sample", new { id = qqId });
            toggle = "play";
            Call("player.control", new { id = qqId, action = "pause" }, error: true);
            Check(commands.Count == 5, "stale pause cannot resume a toggle-only session");
            Call("player.control", new { id = qqId, action = "play" });
            Check(commands.Count == 6 && commands.Last() == "QQMusic.exe/toggle", "supported toggle-only session");

            Check(Call("downloads.pick", empty).ValueKind == JsonValueKind.Null, "cancel picker");
            Check(Call("downloads.list", empty).GetArrayLength() == 0 && !File.Exists(
                Path.Combine(storage, "download-folders-v1.json")), "no default scan or access grant");
            var folder = Directory.CreateDirectory(Path.Combine(temp.FullName, "授权 下载")).FullName;
            var unrelated = Directory.CreateDirectory(Path.Combine(folder, "nested")).FullName;
            File.WriteAllText(Path.Combine(unrelated, "secret.txt"), "test");
            File.WriteAllBytes(Path.Combine(folder, "done.txt"), [0]);
            var file = Path.Combine(folder, "测试.baiduyun.downloading");
            File.WriteAllBytes(file, [1, 2]);
            var picked = Call("downloads.pick", empty, chosen: folder);
            var key = picked.GetProperty("id").GetString()!;
            Check(Guid.TryParseExact(key, "N", out _) && picked.GetProperty("name").GetString() == "授权 下载",
                "picker returns id and leaf only");
            var access = new { id = key };
            var snapshot = Call("downloads.sample", access);
            Check(snapshot.GetProperty("files").GetArrayLength() == 2 && !snapshot.GetProperty("truncated").GetBoolean(),
                "top level only");
            using (File.Open(file, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
            {
                var partial = Call("downloads.sample", access).GetProperty("files").EnumerateArray()
                    .Single(e => e.GetProperty("partial").GetBoolean());
                Check(partial.GetProperty("bytes").GetInt64() == 2 && partial.GetProperty("growth").GetInt64() == 0,
                    "sample metadata without opening locked file");
            }
            File.AppendAllText(file, "abc");
            var growing = Call("downloads.sample", access).GetProperty("files").EnumerateArray()
                .Single(e => e.GetProperty("partial").GetBoolean());
            Check(growing.GetProperty("growth").GetInt64() == 3, "observed size increase");
            var shown = "";
            var reopened = new DownloadFolders(new WindowSettings(storage), path => shown = path);
            Check(reopened.List().Single().Id == key && reopened.Sample(key).Files.All(e => e.Growth == 0),
                "restored authorization, new measurement baseline");
            Check(reopened.Open(key) && shown == folder, "open selected folder only");
            var staged = Path.Combine(folder, "partial.TMP");
            File.WriteAllBytes(staged, [1]);
            Check(reopened.Sample(key).Files.Single(f => f.Name == "partial.TMP").Partial, "temporary file");
            File.Move(staged, Path.Combine(unrelated, "partial.TMP"));
            Reject(() => reopened.Pick(Path.GetPathRoot(folder)!), "no disk root");
            Reject(() => reopened.Pick(@"\\host\files"), "no UNC");
            Reject(() => reopened.Pick(folder + @"\..\other"), "no parent segments");
            Reject(() => reopened.Pick(folder + ":data"), "no streams");
            var yesterday = DateTime.UtcNow.AddDays(-1);
            for (int i = 0; i < 24; i++)
            {
                var child = Path.Combine(folder, i + ".bin");
                File.WriteAllBytes(child, []);
                File.SetLastWriteTimeUtc(child, yesterday.AddMinutes(i));
            }
            var many = reopened.Sample(key);
            Check(many.Files.Length == 12 && many.Truncated && many.Files[^1].Name == "14.bin", "bounded latest files");
            Directory.Move(folder, folder + "-old");
            Directory.CreateDirectory(folder);
            shown = "";
            Reject(() => reopened.Open(key), "do not open replacement directory");
            Reject(() => reopened.Sample(key), "do not scan replacement directory");
            Check(shown.Length == 0 && reopened.List().Length == 1, "manage stale grant without access");
            Check(Call("downloads.forget", access).GetBoolean() && reopened.List().Length == 0, "persistent revocation");
            Call("downloads.sample", access, error: true);
            Call("downloads.open", access, error: true);

            // The player subsystem and config work operate on distinct workers.
            var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var held = new TaskCompletionSource<SystemPlayers.Session[]>(TaskCreationOptions.RunContinuationsAsynchronously);
            using var delayed = new DesktopService(temp.FullName, () => throw new InvalidOperationException(),
                () => new AppCatalog(() => []), new SystemPlayers(ct =>
                {
                    entered.TrySetResult();
                    return held.Task.WaitAsync(ct);
                }));
            var player = delayed.Handle(Read("player.list", empty)!);
            Check(entered.Task.Wait(3000), "delayed player entered");
            var independent = delayed.Handle(Read("downloads.list", empty)!);
            Check(independent.Wait(3000) && !player.IsCompleted, "media cannot block workspace");
            held.SetResult([]);
            Check(player.Wait(3000), "clean media completion");
        }
        finally
        {
            if (temp.Parent?.FullName == Path.TrimEndingDirectorySeparator(Path.GetTempPath()) &&
                temp.Name.StartsWith("xiyu-studio-") && !temp.Attributes.HasFlag(FileAttributes.ReparsePoint))
                temp.Delete(true);
        }
        Console.WriteLine($"Passed {count} studio, player and download checks.");
    }
}
