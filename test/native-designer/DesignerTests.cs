using System.Text.Json;
namespace XiyuDesk;

// No real DSH, media player, network, monitor or user profile is opened.
internal sealed class OverviewSurface : Control { internal void SetPaused(bool v) { } }

internal static class DesignerTests
{
    private static void CheckPlaylist(WindowSettings settings, string root)
    {
        var a = Path.Combine(root, "a.wav");
        var b = Path.Combine(root, "b.wav");
        // Dummy bytes. Exercise storage only, never open an audio device.
        File.WriteAllBytes(a, new byte[131073]);
        File.WriteAllBytes(b, new byte[999]);
        var bytes = settings.UpdatePlaylist(null, [], [a,b], default);
        var before = LocalQueue.Read(bytes);
        if (before.Files.Length != 2 || before.Files[0].Size != 131073) throw new Exception("import");
        bytes = settings.Playlist(bytes, before with { Position = 9 })!;
        var first = before.Files[0].Id;
        var second = before.Files[1].Id;
        bytes = settings.UpdatePlaylist(bytes, [second,first], [], default);
        if (LocalQueue.Read(bytes) is not { Position:9, Index:1 }) throw new Exception("seek");
        var stale = bytes;
        bytes = settings.UpdatePlaylist(bytes, [second], [], default);
        if (LocalQueue.Read(bytes) is not { Position:0, Index:0 } || !File.Exists(a)) throw new Exception("remove");
        using (var track = settings.OpenTrack(before.Files[1]))
            if (track.Length != 999) throw new Exception("blob");
        try { settings.UpdatePlaylist(stale, [], [b], default); throw new Exception("stale queue"); }
        catch (IOException) { }
        try { settings.UpdatePlaylist(bytes, [], [a,Path.Combine(root,"missing.mp3")], default); throw new Exception("missing"); }
        catch (IOException) { }
        try { settings.UpdatePlaylist(bytes, ["../a.wav"], [], default); throw new Exception("invented id"); }
        catch (InvalidDataException) { }
        try { settings.UpdatePlaylist(bytes, [], [], new CancellationToken(true)); throw new Exception("cancel"); }
        catch (OperationCanceledException) { }
        if (Directory.GetFiles(Path.Combine(root,"media-v1"),"music-*.bin").Length != 1 ||
            !settings.Playlist().AsSpan().SequenceEqual(bytes)) throw new Exception("queue rollback");
    }

    private static void CheckMigration(string root)
    {
        var dir = Directory.CreateDirectory(Path.Combine(root, "legacy")).FullName;
        var settings = new WindowSettings(dir);
        var installed = new HashSet<string> { "notes", "calendar", "focus", "scenes", "designer" };
        var key = new string('e', 64);
        settings.ObserveDisplay(new(key, "test", 1920, 1080, true));
        var shared = Path.Combine(dir, "workspace-v2.json");
        var local = Path.Combine(dir, $"display-{key}-v1.json");
        string prior = """{"version":2,"active":0,"profiles":[{"frames":{"home":{"notes":[10,12,3000,4000],"tasks":[10,10,2000,3200]}},"forms":{"home":{"notes":{"rotate":45}}}},{"frames":{},"forms":{}},{"frames":{},"forms":{}}],"switches":[{"when":"focus","slot":2,"start":1,"end":2}]}""";
        string own = """{"version":1,"active":1,"profiles":[null,{"frames":{"home":{"calendar":[100,400,4500,6000]}},"forms":{}},null]}""";
        File.WriteAllText(shared, prior);
        File.WriteAllText(local, own);
        var imported = settings.LegacyBoard(key, installed)!;
        if (imported.Current != 1 || imported.Tiles.Single().Id != "calendar" || imported.Switches!.Single().Slot != 2 ||
            imported.Profiles![0]!.Single().Style.Rotate != 45 || settings.NativeText(key) != null)
            throw new Exception("import screen");
        var stored = settings.StoreNative(key, null, imported);
        if (settings.NativeText(key) != stored || File.ReadAllText(local) != own || File.ReadAllText(shared) != prior)
            throw new Exception("source changed");
        using (var unloaded = new NativeBoard(settings, key, _ => throw new Exception("unauthorized mount"),
            () => { }, () => throw new Exception("layout save"), true, stored))
        {
            unloaded.Start(imported, new HashSet<string>());
            unloaded.Save(false);
            var value = JsonSerializer.Deserialize<NativeLayout>(settings.NativeText(key)!, NativeLayout.Options)!;
            if (!value.Tiles.Contains(imported.Tiles[0])) throw new Exception("unverified component geometry lost");
        }
        File.WriteAllText(shared, prior.Replace("[10,12,3000,4000]", "[false,12,3000,4000]"));
        try { settings.LegacyBoard(key,installed); throw new Exception("bad frame"); }
        catch (InvalidDataException) { }
        var data = new byte[39*7];
        int pos = 220 | (2300 << 14), size = 2814 | (5400 << 14), i = 24*7;
        for (int j=0; j<3; j++)
        {
            data[i+j] = (byte)(pos >> (j*8));
            data[i+3+j] = (byte)(size >> (j*8));
        }
        data[i+6] = (byte)((pos >> 24) | ((size >> 24) << 4));
        var compact = JsonSerializer.SerializeToElement(new { active=0, profiles=new object[] {
            new { frames36 = new { home = ".00100a100200" } },
            new { frames64 = new { home = Convert.ToBase64String(data) } }
        } });
        var converted = NativeMigration.Import(compact,default,installed)!;
        if (converted.Tiles.Single() != new NativeBox("focus",1,10,1296,2592) ||
            converted.Profiles![1]!.Single() != new NativeBox("notes",220,2300,2814,5400))
            throw new Exception("compact migration");
    }

    [STAThread] static void Main()
    {
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
        using var host = new Form { StartPosition = FormStartPosition.Manual, Location = new(-20000,-20000),
            ClientSize = new(1580,960), ShowInTaskbar = false };
        var root = Directory.CreateTempSubdirectory("xiyu-designer-test-");
        try
        {
            var settings = new WindowSettings(root.FullName);
            int failures = 0;
            var installed = NativeCatalog.Titles.Keys.ToHashSet();
            NativeBoard board = null!;
            void Route(string key)
            {
                if (key.StartsWith("close:")) board.RemoveTile(key[6..]);
                else if (!board.ContainsId(key)) board.AddTile(key, key, new Label { Text = key });
            }
            board = new(settings, null, Route, () => {}, () => failures++, true, null);
            host.Controls.Add(board);
            host.Show();
            board.Start(null, installed);
            foreach (var id in new [] { "notes","tasks","calendar" }) Route(id);
            board.TestEditing();
            var text = settings.NativeText(null)!;
            var state = JsonSerializer.Deserialize<NativeLayout>(text,NativeLayout.Options)!;
            board.Dispose();
            board = new(settings, null, Route, () => {}, () => failures++, true, text);
            host.Controls.Add(board);
            board.Start(state,installed);
            var note = board.Placement("notes")!;
            if (note.Style.Rotate != 22 || note.Style.Parents?.Length != 1 || failures != 0)
                throw new Exception("restart");
            if (!board.PlaceCopy(note) || board.Placement("notes")!.Style.Group != null) throw new Exception("copy");
            if (failures != 0) throw new Exception("write error");
            var current = settings.NativeText(null)!;
            settings.StoreNative(null,current, state with { Active = false });
            if (board.PlaceCopy(note) || failures != 1 || board.Placement("notes")!.Style.Group != null)
                throw new Exception("stale write");
            CheckPlaylist(settings, root.FullName);
            CheckMigration(root.FullName);
            Console.WriteLine("Native designer / scenes / migration / playlist passed.");
        }
        finally { host.Dispose(); root.Delete(true); }
    }
}

internal sealed partial class NativeBoard
{
    internal void TestEditing()
    {
        static void Require(bool condition, string test)
        {
            if (!condition) throw new Exception(test);
        }
        Require(NativeCatalog.Titles.Keys.Count(NativeCatalog.Resident)==17 && NativeCatalog.Titles.Keys.All(NativeCatalog.Native), "catalog");
        Require(!new NativeStyle { Parents = [1] }.Valid, "malformed group");
        Require(!NativeLayout.Check([new("notes",0,0,1,1){Form=new(){Group=1,Parents=[2]}},
            new("tasks",0,0,1,1){Form=new(){Group=2,Parents=[1]}}]),"cycle");
        Require(new NativeSituation(new DateTime(2027,1,1,0,1,0),1920,1080,false,false,false).Matches("time",1380,60), "overnight");
        Require(ConfigureTile("notes","standard","tl","round","auto",100,"free"),"config");
        OpenDesigner();
        Require(Editing && !CanLeave,"editor");
        SelectAllCards();
        Alter(() => ArrangeSelection("size"));
        Alter(() => ArrangeSelection("dx"));
        var ordered = Chosen.OrderBy(t=>t.Left).ToArray();
        Require(ordered.Select(t=>t.Width).Distinct().Count()==1 &&
            Math.Abs(ordered[1].Left - ordered[0].Right - (ordered[2].Left - ordered[1].Right))<=1,"spread");
        Pick("notes",false); Pick("tasks",true); Alter(()=>Combine(false));
        Pick("calendar",true); Alter(()=>Combine(false));
        Require(tiles["tasks"].Geometry.Style.Groups.Length==2, "nesting");
        InspectGroup("notes");
        Require(selection.Count==2,"drill");
        Ascend();
        Alter(()=>Combine(true));
        Require(tiles["tasks"].Geometry.Style.Groups.Length==1, "release");
        Undo(false);
        Alter(ToggleLock);
        Require(!StartDrag("notes",false),"locked");
        Alter(ToggleLock);
        var n = tiles["notes"];
        Alter(()=>n.UpdateStyle(n.Geometry.Style with { Rotate=22, Shadow=70, Stroke=2, Zoom=116, Opacity=93, Shape="circle" }));
        using (var image = new Bitmap(n.Width,n.Height)) n.DrawToBitmap(image, n.ClientRectangle);
        CompleteDesign(false);
        var before = Placement("notes")!;
        OpenDesigner(); SelectAllCards();
        Alter(()=>Combine(true)); CompleteDesign(true);
        Require(Placement("notes")!.Style.Groups.SequenceEqual(before.Style.Groups),"cancel");
        Require(ApplyTheme(CaptureTheme()), "theme");
        OpenScenes(); RemoveTile("scenes");
        Require(SwitchScene(1),"switcher");
        Require(ConfigureTile("notes","standard","br",null,null,null,null),"modify");
        Require(SwitchScene(0) && Placement("notes")!.X==before.X,"independent positions");
        switches = [new("wide",1,0,60),new("narrow",1,0,60),new("workday",1,0,60),new("weekend",1,0,60)];
        ScheduleScenes();
        Require(current==1,"automatic");
        Require(SwitchScene(0) && current==0,"manual override");
        switches = [];
        ScheduleScenes();
        Save(true);
    }
}
