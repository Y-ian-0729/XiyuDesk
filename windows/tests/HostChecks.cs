using System.Diagnostics;
using System.Text.Json;

namespace XiyuDesk;

internal static class HostChecks
{
    public static void Run()
    {
        int count = 0;
        void Check(bool condition, string label)
        {
            if (!condition) throw new InvalidOperationException(label);
            count++;
        }
        void Reject(Action operation, string label)
        {
            try { operation(); throw new InvalidOperationException(label); }
            catch (Exception e) when (e is InvalidDataException or JsonException) { count++; }
        }

        // Synthetic flags only. Never lock, suspend or alter the test machine's power state.
        var motion = new MotionPolicy();
        (bool paused, bool saver) Current() => motion.Hint(true, false, false);
        Check(Current() == (false, false), "visible initial motion");
        Check(motion.Hint(true, true, false).paused, "minimized");
        Check(motion.Hint(false, false, false).paused, "hidden");
        Check(motion.Hint(true, false, true).paused, "pinned while revealing icons");
        motion.SessionChanged(7);
        motion.PowerChanged(4, 0, 0, 15, 0);
        Check(Current() == (true, true), "lock, sleep and low battery");
        motion.PowerChanged(18, 1, 8, 15, 0);
        Check(Current() == (true, false), "resume under lock while charging");
        motion.SessionChanged(4);
        motion.SessionChanged(8);
        Check(Current().paused, "unlock while disconnected");
        motion.SessionChanged(3);
        Check(!Current().paused, "remote reconnect");
        motion.PowerChanged(4, 1, 128, 255, 1);
        Check(Current() == (true, true), "suspend and system saver");
        motion.PowerChanged(7, 1, 128, 255, 1);
        Check(Current() == (false, true), "resume with system saver");
        motion.PowerChanged(0, 0, 4, 255, 0);
        Check(Current().saver, "critical battery without estimate");
        motion.PowerChanged(0, 0, 0, 70, 0);
        Check(!Current().saver, "normal battery");
        motion.PowerChanged(0, 0, 255, 255, 0);
        Check(!Current().saver, "unknown battery status");
        motion.PowerChanged(0, 1, 2, 8, 0);
        Check(!Current().saver, "low battery on AC");

        string id = Guid.NewGuid().ToString("N"), name = "Test-" + id;
        using (var primary = new SessionInstance("desktop", false, name))
        {
            Check(primary.Primary && !primary.WakeRequested(), "fresh primary");
            using (var automatic = new SessionInstance("desktop", true, name))
                Check(!automatic.Primary && automatic.SameMode && !primary.WakeRequested(), "quiet login duplicate");
            using (var live = new SessionInstance("live", false, name))
                Check(!live.Primary && !live.SameMode && primary.WakeRequested(), "mode mismatch identified");

            var info = new ProcessStartInfo(Environment.ProcessPath!) { CreateNoWindow = true, UseShellExecute = false };
            if (Path.GetFileNameWithoutExtension(info.FileName).Equals("dotnet", StringComparison.OrdinalIgnoreCase))
                info.ArgumentList.Add(typeof(HostChecks).Assembly.Location);
            info.ArgumentList.Add("--wake-check");
            info.ArgumentList.Add(id);
            using var child = Process.Start(info) ?? throw new InvalidOperationException("test peer");
            Check(child.WaitForExit(10000) && child.ExitCode == 0, "peer started");
            Check(primary.WakeRequested() && !primary.WakeRequested(), "single cross-process wake");
        }
        using (var reopened = new SessionInstance("live", false, name))
            Check(reopened.Primary, "new primary after release");

        var temp = Directory.CreateTempSubdirectory("xiyu-host-");
        try
        {
            var folder = Path.Combine(temp.FullName, "preferences");
            var settings = new WindowSettings(folder);
            Check(settings.Read() == new WindowPreference() && !Directory.Exists(folder), "no preference by default");
            var saved = new WindowPreference(true, new string('A', 64));
            settings.Save(saved);
            Check(new WindowSettings(folder).Read() == saved, "explicit pin remembered");
            settings.Save(new(true));
            Check(settings.Read() == new WindowPreference(true), "explicit unpin");
            settings.Save(new());
            Check(settings.Read() == new WindowPreference(), "opt out clears display");
            Reject(() => settings.Save(saved with { Remember = false }), "monitor without consent");
            Reject(() => settings.Save(new(true, "DISPLAY1")), "unstable monitor identifier");
            var file = Directory.GetFiles(folder).Single();
            foreach (var value in new[] { "{}", "null", "{bad", new string(' ', 2048), "{\"Remember\":true,\"url\":\"file:\"}" })
            {
                File.WriteAllText(file, value);
                if (value == "{}") Check(settings.Read() == new WindowPreference(), "missing data defaults to off");
                else Reject(() => settings.Read(), "invalid preference");
            }

            var store = Path.Combine(temp.FullName, "new");
            var s = new WindowSettings(store);
            var seed = JsonSerializer.Serialize(new {
                components = new[] { "resources" },
                projects = Enumerable.Range(0, 4).Select(i => new {
                    name = $"Project {i}", state = i % 3, done = i, max = 5,
                    day = 100, days = 200, color = "#123abc", task = "Waiting"
                })
            });
            Check(s.LoadSpeed() == "lean" && !Directory.Exists(store), "lean by default without writes");
            foreach (var speed in new[] { "studio", "balanced", "smooth", "lean" })
            {
                s.SaveSpeed(speed);
                Check(new WindowSettings(store).LoadSpeed() == speed, "saved performance level");
            }
            Reject(() => s.SaveSpeed("unknown"), "unknown speed");
            var preferencePath = Path.Combine(store, "performance-v1.json");
            const string invalid = """{"version":1,"mode":"lean","mode":"smooth"}""";
            File.WriteAllText(preferencePath, invalid);
            Reject(() => s.LoadSpeed(), "duplicate performance mode");
            Reject(() => s.SaveSpeed("lean"), "corrupt preference preserved");
            Check(File.ReadAllText(preferencePath) == invalid, "invalid preference intact");
            Check(OverviewModel.Open(null, s) == null && OverviewModel.Open("{}", s) == null &&
                OverviewModel.Open(seed.Replace("resources", "music"),s) != null &&
                OverviewModel.Open(seed.Replace("resources", "unknown"),s) == null &&
                OverviewModel.Open(seed.Replace("#123abc","#12ZZZZ"), s) == null, "reject unsafe overview data");
            var displayKey = new string('a', 64);
            var rect = new NativeBox("notes", 500, 700, 3100, 3100);
            var layout = new NativeLayout(1, true, [rect]);
            var storedBoard = s.StoreNative(displayKey, null, layout);
            Check(new WindowSettings(store).NativeText(displayKey) == storedBoard &&
                s.NativeText(null) == null, "separate native geometry per screen");
            Reject(() => s.StoreNative(displayKey, null, layout), "stale card placement");
            Reject(() => s.NativeText("../profile"), "untrusted screen id");
            Reject(() => s.StoreNative(displayKey, storedBoard, layout with { Tiles = [rect, rect] }), "duplicate resident");
            Reject(() => s.StoreNative(displayKey, storedBoard, layout with { Tiles = [rect with { X = int.MaxValue }] }), "overflow");
            Reject(() => s.StoreNative(displayKey, storedBoard, layout with { Tiles = [rect with { Id = "sessions" }] }), "no saved DSH connections");
            var boardPath = Path.Combine(store, "native-" + displayKey + "-v1.json");
            File.WriteAllText(boardPath, """{"version":2,"tiles":[]}""");
            Reject(() => s.StoreNative(displayKey, storedBoard, layout), "keep unsupported board intact");
            Check(File.ReadAllText(boardPath).Contains("version\":2"), "unknown board preserved");
            var model = OverviewModel.Open(seed, s)!;
            Check(model.Edit("week") && model.Edit("bars") && model.Edit("order") &&
                  model.Edit("star1") && model.IsStar(1), "edit directly in native overview");
            var again = OverviewModel.Open(seed, s)!;
            Check(again.Week && again.ByUsage && again.Bars && again.IsStar(1), "restore native selections");
            Check(again.Edit("star1") && !again.IsStar(1) && !model.Edit("line"), "stale editor cannot overwrite");
            var v1 = Path.Combine(store, "workspace-v1.json");
            var a = new DisplayLayouts.Info(new string('a', 64), "A", 1920, 1080, true);
            var b = new DisplayLayouts.Info(new string('b', 64), "B", 1600, 900, false);
            var pathA = Path.Combine(store, $"display-{a.Id}-v1.json");
            var pathB = Path.Combine(store, $"display-{b.Id}-v1.json");
            const string shared = """{"version":1,"active":0,"profiles":[{"palette":"blue","chart":"bars"}],"minutes":30}""";
            File.WriteAllText(v1, shared);
            Check(OverviewModel.Open(seed, s, a with { Id = "DISPLAY1" }) == null, "unstable display rejected");
            var screenA = OverviewModel.Open(seed, s, a)!;
            var screenB = OverviewModel.Open(seed, s, b)!;
            Check(screenA.DisplayId == a.Id && screenB.DisplayId == b.Id && screenA.Palette == "blue" &&
                screenA.Bars && !screenA.Week && !File.Exists(pathA) && !File.Exists(pathB), "inherit shared look without writing");
            Check(screenA.Edit("week") && screenA.Edit("line") && screenA.Edit("order") &&
                !File.Exists(pathB) && File.ReadAllText(v1) == shared, "target display fixed after another is observed");
            var currentA = File.ReadAllText(pathA);
            Check(currentA.Contains("[1,0,0,0,0,1,1,1,0,0,0,1,1,1,0]") &&
                screenA.Edit("star2") && screenA.Week && screenA.ByUsage && !screenA.Bars &&
                File.ReadAllText(pathA) == currentA && File.ReadAllText(v1).Contains("\"minutes\":30"),
                "native edits match encodeLook and stars only write the shared file");
            Check(!screenB.Edit("star3") && screenB.Edit("order"), "external star update blocks only stale shared writes");
            var restoredA = OverviewModel.Open(seed, new WindowSettings(store), a)!;
            var restoredB = OverviewModel.Open(seed, new WindowSettings(store), b)!;
            Check(restoredA.Week && !restoredA.Bars && restoredA.ByUsage && restoredA.Palette == "blue" &&
                !restoredB.Week && restoredB.Bars && restoredB.ByUsage && restoredA.IsStar(2) && restoredB.IsStar(2),
                "restart preserves per-screen charts and shared bookmarks");
            const string first = "[5,0,0,0,0,1,1,1,0,0,0,0,0,1,0]";
            const string second = "[2,1,20,1,1,0,1,0,0,0,1,1,1,0,2]";
            const string extra = """{"frames":{"home":{"tasks":[0,0,800,600]}},"forms":{}}""";
            const string localLook = """{"version":1,"active":0,"profiles":[null,""" + extra +
                """,null],"looks":[""" + first + "," + second + ",null]}";
            File.WriteAllText(pathA, localLook);
            Check(!restoredA.Edit("day") && restoredA.Week && File.ReadAllText(pathA) == localLook,
                "stale display editor cannot overwrite an external update");
            var customA = OverviewModel.Open(seed, s, a)!;
            Check(customA.Palette == "leaf" && customA.Bars && customA.ByUsage && !customA.Week &&
                customA.Edit("week") && File.ReadAllText(pathA) ==
                localLook.Replace(first, "[5,0,0,0,0,1,1,1,0,0,0,1,0,1,0]"), "other slots and fields remain intact");
            var alternate = localLook.Replace("\"active\":0", "\"active\":1");
            File.WriteAllText(pathA, alternate);
            var slotOne = OverviewModel.Open(seed, s, a)!;
            Check(slotOne.Week && !slotOne.Bars && slotOne.Palette == "iris" && slotOne.Compact && !slotOne.ShowCost &&
                slotOne.Edit("bars") && File.ReadAllText(pathA) ==
                    alternate.Replace(second,"[2,1,20,1,1,0,1,0,0,0,1,1,0,0,2]"),
                "chart edit preserves all unrelated active slot settings");
            Check(OverviewModel.Open(seed,s,a,scene:0) is { Palette: "leaf", Week: false }, "native scene overrides display");
            foreach (var custom in new[] {
                localLook.Replace("\"active\":0", "\"switches\":[]"),
                localLook.Replace("null," + extra, extra + ",null"),
                localLook.Replace(first, second) })
            {
                File.WriteAllText(pathA, custom);
                Check(OverviewModel.Open(seed, s, a) != null && File.ReadAllText(pathA) == custom,
                    "valid styled display can be read without rewriting it");
            }
            foreach (var custom in new[] {
                localLook.Replace(first, first.Replace("[5", "[6")),
                localLook.Replace(second, second.Replace("[2", "[99")), "{}" })
            {
                File.WriteAllText(pathA, custom);
                Check(OverviewModel.Open(seed, s, a) == null && File.ReadAllText(pathA) == custom,
                    "unsupported display content remains untouched");
            }
            File.WriteAllText(v1, shared.Replace("\"active\":0", "\"active\":0,\"switches\":[]"));
            Check(OverviewModel.Open(seed, s) != null && OverviewModel.Open(seed, s, b) != null, "shared scene rules");
            foreach (var appearance in new[] { """{"layout":"projects"}""", """{"dockSize":"small"}""",
                """{"opening":"flow"}""", """{"cost":false}""" })
            {
                File.WriteAllText(v1, """{"version":1,"active":0,"profiles":[""" + appearance + "]}");
                Check(OverviewModel.Open(seed,s) != null,"custom appearance");
            }
            foreach (var appearance in new[] { """{"palette":"unknown"}""", """{"chart":"future"}""",
                """{"frames":{"home":{"tasks":[1,1,10,10]}}}""" })
            {
                File.WriteAllText(v1, """{"version":1,"active":0,"profiles":[""" + appearance + "]}");
                Check(OverviewModel.Open(seed, s) == null, "invalid profile");
            }
            const string compact = """{"version":1,"active":0,"profiles":[{"frames64":{},"options":["rose","ink",35,"reverse",false,true,true,true,"small",true,false,"day","line","state","last"]}],"bookmarks64":["AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="],"snippetPairs":[["title","memo"]]}""";
            File.WriteAllText(v1,compact);
            var packed = OverviewModel.Open(seed,s)!;
            Check(packed.Palette == "rose" && packed.Edit("bars") && packed.Edit("star1") &&
                File.ReadAllText(v1) == compact.Replace("\"line\"","\"bars\"").Replace("\"bookmarks64\":[","\"bookmarks64\":[\"sample-1\","),
                "preserve compact options, encoded session IDs and snippets");
            var v2 = Path.Combine(store,"workspace-v2.json");
            const string styled = """{"version":2,"active":2,"profiles":[{"frames":{},"forms":{}},{"frames":{},"forms":{}},{"frames":{"home":{"notes":[0,0,260,500]}},"forms":{"home":{"notes":{"opacity":30}}},"palette":"gold","chart":"line"}],"switches":[],"snippets":[{"title":"name","text":"memo"}]}""";
            File.WriteAllText(v2, styled);
            var advanced = OverviewModel.Open(seed,s)!;
            var untouched = File.ReadAllText(v1);
            Check(advanced.Palette == "gold" && !advanced.Bars && advanced.Edit("bars") && advanced.Edit("star2") &&
                File.ReadAllText(v1) == untouched && File.ReadAllText(v2) ==
                styled.Replace("\"line\"","\"bars\"")[..^1] + ",\"bookmarks\":[\"sample-2\"]}",
                "v2 chart/bookmark edits preserve styles, switches, snippets and the previous version");
            File.Delete(v2);
            File.WriteAllText(v1, "{}");
            Check(OverviewModel.Open(seed,s) == null, "damaged document cannot be used as a blank profile");
            File.Delete(v1);
            File.WriteAllText(Path.Combine(store,"workspace-v2.json"), "{}");
            Check(OverviewModel.Open(seed,s) == null, "invalid styled workspace cannot replace existing data");
            var detached = OverviewModel.Open(seed, s, detached: true);
            var existing = Path.Combine(store, "workspace-v2.json");
            var before = File.ReadAllText(existing);
            Check(detached is { Detached: true } && detached.Edit("week") && detached.Edit("star0") &&
                before == File.ReadAllText(existing), "opt-in system desktop preserves designer documents");

            var local = Path.Combine(temp.FullName, "User Profile");
            var root = Path.Combine(local, "Programs", "XiyuDesk");
            var exe = Path.Combine(root, "XiyuDesk.exe");
            var host = Path.Combine(root, "windows", "XiyuDesk.exe");
            Check(LoginStartup.Command(local, host) == null, "not installed");
            foreach (var path in new[] { exe, host, Path.Combine(root, "server", "start.js") })
            {
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                File.WriteAllText(path, "fixture");
            }
            Check(LoginStartup.Command(local, exe) == null, "portable path rejected");
            var command = LoginStartup.Command(local, host);
            Check(command == "\"" + exe + "\" --autostart", "fixed quoted installed launcher");

            // In-memory substitute. These tests never open a Windows registry key.
            int writes = 0;
            string? valueInStore = null;
            var entry = new LoginStartup(command!, () => valueInStore, text => { writes++; valueInStore = text; });
            Check(!entry.Enabled() && writes == 0, "no registry write on read");
            entry.Set(true);
            entry.Set(true);
            Check(entry.Enabled() && writes == 1 && valueInStore == command, "opt-in and idempotent");
            entry.Set(false);
            Check(!entry.Enabled() && writes == 2, "opt out");
            valueInStore = "other app";
            Reject(() => entry.Set(true), "don't overwrite unrelated command");
            Reject(() => entry.Set(false), "don't delete unrelated command");
            Check(valueInStore == "other app" && writes == 2, "foreign entry intact");
        }
        finally
        {
            if (temp.Parent?.FullName == Path.TrimEndingDirectorySeparator(Path.GetTempPath()) &&
                temp.Name.StartsWith("xiyu-host-") && !temp.Attributes.HasFlag(FileAttributes.ReparsePoint))
                temp.Delete(true);
        }
        Console.WriteLine($"Passed {count} host and preference checks.");
    }
}
