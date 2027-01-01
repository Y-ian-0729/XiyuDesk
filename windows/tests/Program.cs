using XiyuDesk;

if (args is ["--wake-check", var key] && Guid.TryParseExact(key, "N", out _))
{
    using var second = new SessionInstance("desktop", false, "Test-" + key);
    if (second.Primary || !second.SameMode) throw new InvalidOperationException("secondary host");
    return;
}

int count = 0;
void Check(bool actual, string name)
{
    count++;
    if (!actual) throw new InvalidOperationException(name);
}

const string root = "http://127.0.0.1:51632/";
var site = LocalSite.Parse([root]) ?? throw new InvalidOperationException(root);
Check(LocalSite.Parse([]) is null, "empty arguments");
Check(LocalSite.Parse([root, root]) is null, "extra arguments");
Check(LocalSite.Parse(["http://127.0.0.1:65535/"]) != null, "maximum port");
foreach (var invalid in new[]
{
    "https://127.0.0.1:51632/", "http://127.1:51632/", "http://127.0.0.1:51632",
    "http://127.0.0.1/", "http://127.0.0.1:0/", "http://127.0.0.1:65536/",
    "http://127.0.0.1:00012/", "http://localhost:51632/", "http://127.0.0.1.example:51632/",
    "http://name@127.0.0.1:51632/", "file:///tmp/app", root + "\n", " " + root,
    root + "a/../", root + "?flag=yes", root + "#app"
}) Check(LocalSite.Parse([invalid]) is null, invalid);

Check(site.AllowsResource(root + "assets/app.js"), "same origin script");
Check(!site.AllowsResource("http://127.0.0.1:51631/"), "wrong port");
Check(!site.AllowsResource("https://127.0.0.1:51632/"), "wrong scheme");
Check(!site.AllowsResource("http://127.0.0.1:51632@example.org/"), "remote site");
Check(!site.AllowsResource("file:///C:/music/song.mp3", true), "file URL");
var blob = "blob:" + root + Guid.NewGuid().ToString("D");
Check(site.AllowsResource(blob, true), "same origin media");
Check(!site.AllowsResource(blob), "blob navigation");
Check(!site.AllowsResource(blob.Replace("51632", "51633"), true), "cross-origin blob");
Check(!site.AllowsResource("blob:" + root + "invalid", true), "non-UUID blob");
Console.WriteLine($"Passed {count} endpoint checks.");

DesktopChecks.Run(site);
ProcessChecks.Run(site);
HardwareChecks.Run();
DisplayChecks.Run(site);
MultiScreenChecks.Run(site);
ScreenSwitchChecks.Run(site);
PackChecks.Run(site);
MarketChecks.Run(site);
PersonalChecks.Run(site);
PortChecks.Run();
StudioChecks.Run(site);
CatalogChecks.Run();
OrganizerChecks.Run();
LayerChecks.Run();
HostChecks.Run();
