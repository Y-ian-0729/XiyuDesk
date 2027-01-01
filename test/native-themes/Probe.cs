using System.Drawing.Imaging;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Text.Json.Nodes;
using static XiyuDesk.ThemeFormat;

namespace XiyuDesk;

internal static class NativeThemesProbe
{
    private sealed class FakeProxy(JsonObject theme) : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Require(request.RequestUri!.OriginalString == "http://127.0.0.1:8012/api/community" &&
                request.Headers.GetValues("Origin").Single() == "http://127.0.0.1:8012" &&
                request.Headers.GetValues("x-xiyu-community").Single() == new string('1',64) &&
                request.Content!.Headers.ContentType!.ToString() == "application/json", "proxy request");
            var payload = JsonNode.Parse(await request.Content!.ReadAsStringAsync(cancellationToken))!;
            var result = payload["action"]!.GetValue<string>() == "list" ?
                JsonSerializer.SerializeToUtf8Bytes(new { themes = new[] { theme } }) :
                JsonSerializer.SerializeToUtf8Bytes(new { submitted = true, id = new string('a',32) });
            var content = new ByteArrayContent(result);
            content.Headers.ContentType = new("application/json");
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = content };
        }
    }
    private static void Require(bool value, string message)
    {
        if (!value) throw new Exception(message);
    }
    private static void Reject(Action action)
    {
        try { action(); }
        catch (Exception error) when (error is InvalidOperationException or IOException or
            InvalidDataException or JsonException or ArgumentException or FormatException) { return; }
        throw new Exception("Accepted invalid input");
    }
    private static IEnumerable<Control> Children(Control control)
    {
        foreach (Control child in control.Controls)
        {
            yield return child;
            foreach (var item in Children(child)) yield return item;
        }
    }
    private static void Click(Control panel, string text)
    {
        var button = Children(panel).OfType<Button>().Single(x => x.Text == text && x.Visible);
        Require(button.Enabled,text);
        button.PerformClick();
    }

    private static async Task Probe(Form form, string root)
    {
        var settings = new WindowSettings(Path.Combine(root,"data"));
        var themes = ArrayOf(JsonNode.Parse(NativeFeatured.Themes));
        var examples = ArrayOf(JsonNode.Parse(NativeFeatured.Extensions));
        foreach (var item in themes)
        {
            var record = Decode(Prefix + item!.ToJsonString(NativeLook.Json));
            var registry = new JsonObject();
            _ = Resolve(registry,record);
            Registry(registry);
        }
        foreach (var item in examples) Extension(ObjectOf(item));
        var first = ObjectOf(themes[0]);
        var valid = ObjectOf(first["profile"]);
        Require(NativeLook.Code(valid)[12] == ((string?)valid["chart"] == "bars" ? 0 : 1), "shared chart index");
        Require(Decode("XIYU-1 " + valid.ToJsonString())["format"]?.ToString() == "xiyu-theme","legacy");
        var profile = NativeLook.Options(NativeLook.Standard);
        profile["frames"] = JsonNode.Parse("""{"home":{"app0":[0,0,100,100],"notes":[0,0,100,100]}}""");
        profile["forms"] = JsonSerializer.SerializeToNode(new { home = new { notes = NativeStyle.Default } }, NativeLayout.Options);
        var made = Make(profile,new(),"我的桌面","本地创作","",null);
        Require(!made.ToJsonString().Contains("app0"),"local app");
        var invalid = first.DeepClone().AsObject();
        invalid["profile"]!["document"] = @"C:\private";
        Reject(() => Theme(invalid));
        Reject(() => Decode("""{"a":1,"a":2}"""));
        Reject(() => Decode(new string('!',MaxPackage + 1)));
        var marker = new string('1',64);
        Uri proxy = new("http://127.0.0.1:8012/");
        Require(!NativeThemeCommunity.Available(new("https://example.com/"),marker),"external");
        Require((await NativeThemeCommunity.Send(proxy,marker,null,default,new FakeProxy(first))).Count == 1,"proxy listing");
        await NativeThemeCommunity.Send(proxy,marker,made,default,new FakeProxy(first));

        var store = new NativeThemeStore(settings);
        store.Read();
        var stale = new NativeThemeStore(settings);
        stale.Read();
        var installed = new JsonObject();
        Require(Install(installed,ObjectOf(examples[0])) == "ext0","install");
        Require(Install(installed,ObjectOf(examples[0])) == "ext0","duplicate");
        store.Store(installed,first);
        Reject(() => stale.Store(add:first));
        store.Read();
        Require(store.Registry.Count == 1 && store.Favorites.Count == 1,"market persist");
        store.Store(new(), remove:0);
        var look = NativeLook.Load(settings,null,()=>1);
        var newLook = look.Save(settings,NativeLook.Code(valid));
        Reject(() => look.Save(settings,NativeLook.Standard));
        Require(NativeLook.Load(settings,null,()=>1).Values.SequenceEqual(newLook.Values),"persisted palette");
        Require(NativeLook.Load(settings,null,()=>0).Values.SequenceEqual(NativeLook.Standard),"scene collision");

        using var buffer = new MemoryStream();
        using var pixels = new Bitmap(1920,1200);
        using (var g = Graphics.FromImage(pixels))
            for (int i = 0; i < 4; ++i)
            {
                int[] mode = [..NativeLook.Standard];
                mode[1] = i;
                NativeBackdrop.Paint(g,new(0,0,1920,1200),new(0,0,1920,1200),mode,null,15);
            }
        pixels.Save(buffer,ImageFormat.Png);
        var bytes = buffer.ToArray();
        var bad = bytes.ToArray();
        bad[16] = 3;
        Reject(() => NativeWall.Header(bad));
        var export = await Task.Run(() => NativeWall.Export(bytes));
        var jpeg = NativeWall.Unpack(export);
        using (var small = await Task.Run(() => NativeWall.Decode(jpeg, 320)))
            Require(small.Width == 320 && small.Height == 200,"scaled decoding");
        var a = settings.SetWallpaper(0,null,bytes);
        Require(bytes.SequenceEqual(settings.Wallpaper(0).Data!),"saved PNG");
        var b = settings.SetWallpaper(0,a.Revision,jpeg);
        Reject(() => settings.SetWallpaper(0,a.Revision,null));
        var media = Path.Combine(root,"data","media-v1");
        Require(Directory.GetFiles(media,"*.bin").Length == 1 && settings.Wallpaper(1).Data == null,"cleanup");
        settings.SetWallpaper(0,b.Revision,null);
        Require(Directory.GetFiles(media,"*.bin").Length == 0,"clear photo");
        using var backdrop = new NativeBackdrop(settings, form) { ActiveScene = ()=>0 };
        backdrop.SetPerformance("lean",true);
        backdrop.SetPaused(true);
        backdrop.Reload();
        backdrop.SetPaused(false);
        int callbacks = 0;
        using (var wallpaper = new NativeWallpaper(settings,()=>null,()=>callbacks++)
            { Dock = DockStyle.Fill, DisplayId = null, ActiveScene = () => 0 })
        {
            form.Controls.Add(wallpaper);
            Click(wallpaper,"极光");
            Click(wallpaper,"静态");
            Require(!wallpaper.CanLeave,"dirty flag");
            Click(wallpaper,"保存并应用");
            Require(callbacks == 1 && wallpaper.CanLeave && settings.LoadBackground() == "still" &&
                NativeLook.Load(settings,null,()=>0).Values[1] == 1,"wall apply");
            wallpaper.SetPaused(true);
            form.Controls.Remove(wallpaper);
        }

        bool canApply = false;
        var captured = JsonSerializer.SerializeToElement(new {frames = profile["frames"], forms = profile["forms"]});
        using var themesUi = new NativeThemes(settings,()=>null,()=>callbacks++,null)
        {
            Dock = DockStyle.Fill, ActiveScene = ()=>0, Capture = ()=>captured,
            Apply = v => { if (canApply) captured = v; return canApply; }
        };
        form.Controls.Add(themesUi);
        Click(themesUi,"套用当前屏幕");
        Require(callbacks == 1 && NativeLook.Load(settings,null,()=>0).Values[1] == 1,"rejected apply rollback");
        canApply = true;
        Click(themesUi,"套用当前屏幕");
        Require(callbacks == 2 && NativeLook.Load(settings,null,()=>0).Values[0] == 3,"apply");
        Click(themesUi,"撤销套用");
        Require(callbacks == 3 && NativeLook.Load(settings,null,()=>0).Values[1] == 1,"restore");
        Click(themesUi,"分享当前桌面");
        Click(themesUi,"生成预览");
        Children(themesUi).OfType<Button>().Last(b => b.Text == "收藏" && b.Visible).PerformClick();
        store.Read();
        Require(store.Favorites.Count == 1,"capture favorite");
        Click(themesUi,"扩展");
        Click(themesUi,"安装扩展");
        Click(themesUi,"卸载扩展");
        store.Read();
        Require(store.Registry.Count == 0,"uninstall");
        themesUi.SetPaused(true);
        themesUi.SetPaused(false);
        form.Controls.Remove(themesUi);
        using var ext = new NativeThemes(settings,()=>null,()=>callbacks++,null,extensionsOnly:true)
            { Dock = DockStyle.Fill, CommunityRoot = proxy, CommunityKey = marker };
        form.Controls.Add(ext);
        Require(!Children(ext).OfType<Button>().Any(x => x.Visible &&
            x.Text is "社区" or "精选" or "分享当前桌面" or "套用外观" or "收藏"), "extensions only");
        Click(ext,"安装扩展");
        Click(ext,"卸载扩展");
        form.Controls.Remove(ext);
        using var seed = new StreamReader(typeof(NativeThemesProbe).Assembly.GetManifestResourceStream("NativeHome.json")!);
        var home = OverviewModel.Open(seed.ReadToEnd(),settings)!;
        var commands = new List<string?>();
        using var surface = new OverviewSurface(home,commands.Add) { Backdrop = backdrop };
        form.Controls.Add(surface);
        using var view = new Bitmap(surface.Width,surface.Height);
        void Press(int x, int y)
        {
            surface.DrawToBitmap(view,surface.ClientRectangle);
            var r = Math.Min(surface.Width/1600f,surface.Height/1000f);
            var args = new MouseEventArgs(MouseButtons.Left,1,
                (int)(surface.Width/2f + (x-800)*r),(int)(surface.Height/2f + (y-500)*r),0);
            typeof(OverviewSurface).GetMethod("OnMouseClick",System.Reflection.BindingFlags.Instance |
                System.Reflection.BindingFlags.NonPublic)!.Invoke(surface,[args]);
        }
        Press(310,41);
        Require(surface.AccessibleName == "项目栏已收起" && commands.Count == 0,"rail collapse");
        Press(472,688);
        Require(home.IsStar(0),"star in expanded card");
        Press(79,291);
        Require(commands.SequenceEqual(["project0"]),"miniature rail hit testing");
        Press(310,41);
        Require(surface.AccessibleName == "项目栏已展开" && commands.Count == 1,"rail expand");
        Press(288,270);
        Require(!home.IsStar(0),"expanded rail unstar");
        surface.SetPaused(true);
        Console.WriteLine($"Native themes PASS ({themes.Count} themes, {examples.Count} extensions, offline proxy, CAS, media, UI apply, undo, rollback, rail hit tests)");
    }

    [STAThread]
    private static int Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        using var form = new Form { ShowInTaskbar = false, StartPosition = FormStartPosition.Manual, Location = new(-24000,-24000), Size = new(900,600) };
        var root = Directory.CreateTempSubdirectory("xiyu-native-theme-");
        int result = 0;
        form.Shown += async (_,_) =>
        {
            try { if (args.Contains("--memory")) await NativeThemeMemory.Run(); else await Probe(form,root.FullName); }
            catch (Exception ex) { Console.Error.WriteLine(ex); result = 1; }
            finally { form.Close(); }
        };
        try { Application.Run(form); }
        finally { root.Delete(recursive: true); }
        return result;
    }
}
