using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace XiyuDesk;

// The test form has no tray, session singleton or persistent WebView profile.
// Running under Node gives ProcessMetrics the same parent and browser tree as
// the workbench. Only aggregate process group statistics go to the console.
internal sealed class MonitorProbe : Form
{
    protected override bool ShowWithoutActivation => true;

    [STAThread]
    private static int Main(string[] args)
    {
        var token = Environment.GetEnvironmentVariable("XIYU_PROBE_TOKEN");
        Environment.SetEnvironmentVariable("XIYU_PROBE_TOKEN", null);
        if (args.Length < 2 || !DesktopRequest.Token(token) ||
            LocalSite.Parse([args[0]]) is not { } site) return 2;
        ApplicationConfiguration.Initialize();
        using var form = new MonitorProbe
        {
            StartPosition = FormStartPosition.Manual,
            Location = new Point(-18000, -16000),
            ClientSize = new Size(1440, 940),
            ShowInTaskbar = false,
            FormBorderStyle = FormBorderStyle.None,
            Opacity = 0
        };
        int status = 1;
        form.Shown += async (_, _) =>
        {
            try
            {
                await form.Check(site, args[1], token!, args.Contains("--stress"));
                status = 0;
            }
            catch (Exception ex) { Console.Error.WriteLine("Monitor check failed: " + ex.GetType().Name); }
            finally { form.Close(); }
        };
        Application.Run(form);
        return status;
    }

    private async Task Check(LocalSite site, string folder, string ticket, bool stress)
    {
        using var service = new DesktopService(folder, () => folder, () => new AppCatalog());
        using var browser = new WebView2 { Dock = DockStyle.Fill };
        Controls.Add(browser);
        var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(folder, "profile"));
        await browser.EnsureCoreWebView2Async(env);
        var web = browser.CoreWebView2;
        int apps = 0, desk = 0, basic = 0, hardware = 0, failed = 0;
        int Total() => apps + desk + basic + hardware;
        web.WebMessageReceived += async (sender, e) =>
        {
            try
            {
                var req = DesktopRequest.Read(e.WebMessageAsJson, e.Source, site, ticket);
                if (req == null) return;
                string reply;
                if (req.Method is "system.sample" or "system.apps" or "system.desk" or "system.hardware")
                {
                    reply = await service.Handle(req);
                    if (req.Method == "system.apps") apps++;
                    if (req.Method == "system.desk") desk++;
                    if (req.Method == "system.sample") basic++;
                    if (req.Method == "system.hardware") hardware++;
                    if (JsonSerializer.Deserialize<JsonElement>(reply).TryGetProperty("error", out _)) failed++;
                }
                else reply = JsonSerializer.Serialize(new { id = req.Id, result = (string?)null });
                if (!browser.IsDisposed) web.PostWebMessageAsJson(reply);
            }
            catch (Exception) { failed++; }
        };
        web.NavigationStarting += (_, e) => e.Cancel = e.Uri != site.Root.AbsoluteUri;
        web.Navigate(site.Root.AbsoluteUri);

        async Task Until(string expr)
        {
            for (int i = 0; i < 80; i++)
            {
                await Task.Delay(110);
                if (await web.ExecuteScriptAsync("!!(" + expr + ")") == "true") return;
            }
            Console.Error.WriteLine("Timed out waiting for " + expr);
            throw new TimeoutException();
        }

        async Task Click(string selector)
        {
            var expr = "document.querySelector('" + selector + "')";
            await Until(expr);
            await web.ExecuteScriptAsync(expr + ".click()");
        }

        // Use a separate pair of process readings. This does not require the
        // monitor view to be open and does not increment its poll counters.
        var measure = new ProcessMetrics(true);
        async Task Report(string phase)
        {
            await Task.Delay(2700);
            measure.Sample();
            var started = Total();
            await Task.Delay(10010);
            var result = JsonSerializer.SerializeToElement(measure.Sample(), new JsonSerializerOptions(JsonSerializerDefaults.Web));
            var group = result.GetProperty("desk");
            var child = group.GetProperty("processes").GetArrayLength();
            var cpu = group.GetProperty("cpu").GetDouble();
            var mem = group.GetProperty("memory").GetDouble() / 1024 / 1024;
            var kind = result.GetProperty("memoryKind").GetString();
            Console.WriteLine($"{phase} group={child} CPU={cpu:F3}% {kind}={mem:F1}MiB polls={Total() - started}");
            if (child < 4) throw new InvalidOperationException("Expected WebView2 subprocesses");
        }

        await Until("document.querySelector('#plot') && !document.querySelector('#packs-open')?.closest('[inert]')");
        await Report("before");
        if (Total() != 0) throw new InvalidOperationException("Unexpected idle sampling");
        await Click("#packs-open");
        await Click("[data-open=resources]:enabled");
        await Until("document.querySelector('.rs-more') && !document.hidden");
        await Report("card");
        if (basic < 4 || apps + desk + hardware != 0) throw new InvalidOperationException("Unexpected card polling");
        await Click(".rs-more");
        await Click("#resource-monitor [data-tab=\"1\"]");
        await Until("document.querySelector('#resource-monitor [data-row]')");
        await Report("apps");
        if (stress)
        {
            await web.ExecuteScriptAsync("const interval=document.querySelector('#resource-monitor select');" +
                "interval.value='1000';interval.dispatchEvent(new Event('change'));");
            for (int round = 0; round < 4; round++) await Report("apps-intensive" + round);
        }
        await Until("document.querySelector('#resource-monitor [data-id] td:nth-child(2)')?.textContent.includes('%')");
        await Click("#resource-monitor [data-tab=\"2\"]");
        await Until("document.querySelector('#resource-monitor [data-id=resources]')?.textContent.includes('ms/s')");
        await Report("parts");
        await Click("#resource-monitor [data-freeze]");
        await Task.Delay(500);
        var before = Total();
        if (stress) await Report("paused");
        await Task.Delay(2500);
        if (failed != 0 || before != Total() || apps < 5 || desk < 5) throw new InvalidOperationException();
        Console.WriteLine($"WebView2 monitor passed. Basic={basic}, Apps={apps}, Desk={desk}, Hardware={hardware}");
    }
}
