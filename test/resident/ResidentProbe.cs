using System.Diagnostics;
using System.Drawing.Imaging;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json;

namespace XiyuDesk;

internal sealed record Scenario(string Folder, int Width, int Height, int Seconds, bool Resources,
    bool Switch, bool Shot, bool Enforce, bool Launcher, bool EnforceCommit, bool All, int Cycles);

internal static class ResidentProbe
{
    [STAThread]
    private static int Main(string[] args)
    {
        var run = JsonSerializer.Deserialize<Scenario>(
            Environment.GetEnvironmentVariable("XIYU_PROBE") ?? "", JsonSerializerOptions.Web)!;
        if (args is ["--observe", var node, var entry]) return TreeSampler.Observe(node, entry, run);
        static string? Take(string name)
        {
            string? value = Environment.GetEnvironmentVariable(name);
            Environment.SetEnvironmentVariable(name, null);
            return value;
        }
        Take("XIYU_PROBE");
        var token = Take("XIYU_PROBE_TOKEN");
        var seed = Take("XIYU_NATIVE_HOME");
        if (LocalSite.Parse(args) is not { } site || !DesktopRequest.Token(token) ||
            seed == null || (run.Shot && (run.Resources || run.Switch || run.All)) ||
            run.Folder != Environment.GetEnvironmentVariable("LOCALAPPDATA") ||
            !Path.GetFileName(run.Folder).StartsWith("xiyu-resident-", StringComparison.Ordinal) ||
            !string.Equals(Path.GetDirectoryName(run.Folder), Path.TrimEndingDirectorySeparator(Path.GetTempPath()),
                StringComparison.OrdinalIgnoreCase)) return 2;
        ApplicationConfiguration.Initialize();
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
        using var form = new Workbench(site, token);
        return form.RunScenario(run, seed);
    }
}

internal sealed partial class Workbench
{
    // WinForms clamps top-level bounds to the physical monitor's tracking
    // limits. Override only this isolated HWND, keeping its real client area.
    private sealed class ProbeSize(Size size) : NativeWindow
    {
        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool SetWindowPos(nint hwnd, nint after, int x, int y, int width, int height, uint flags);
        internal void Apply(nint hwnd)
        {
            AssignHandle(hwnd);
            if (!SetWindowPos(hwnd, 0, -20000, -20000, size.Width, size.Height, 0x14))
                throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
        }
        protected override void WndProc(ref Message m)
        {
            base.WndProc(ref m);
            if (m.Msg != 0x24 || m.LParam == 0) return; // WM_GETMINMAXINFO
            Marshal.WriteInt32(m.LParam, 32, size.Width); // MINMAXINFO.ptMaxTrackSize
            Marshal.WriteInt32(m.LParam, 36, size.Height);
        }
    }

    private string phaseFile = null!;
    private void Phase(string value) => File.WriteAllText(phaseFile, value);

    internal int RunScenario(Scenario run, string seed)
    {
        // No real SessionInstance, login settings, user profile, autostart,
        // pinned desktop, DSH credential or WebView2 directory.
        tray.Visible = false;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        FormBorderStyle = FormBorderStyle.None;
        var screenSize = new Size(run.Width, run.Height);
        MaximumSize = screenSize;
        Bounds = new Rectangle(new Point(-20000, -20000), screenSize);
        phaseFile = Path.Combine(run.Folder, "phase");
        var path = Path.Combine(run.Folder, "XiyuDesk");
        preferences = new(path);
        if (preferences.WebProfile != Path.Combine(path, "WebView2") || Directory.Exists(preferences.WebProfile))
            throw new InvalidDataException("Unexpected WebView2 profile");
        ConfigurePerformance(seed);
        var desktopFolder = Directory.CreateDirectory(Path.Combine(run.Folder, "Desktop")).FullName;
        desktop = new DesktopService(run.Folder, () => desktopFolder, () => new AppCatalog(() => []),
            new SystemPlayers(_ => Task.FromResult(Array.Empty<SystemPlayers.Session>())));
        int result = 1;
        var target = new ProbeSize(screenSize);
        Shown += async (_, _) =>
        {
            try
            {
                target.Apply(Handle);
                await Task.Delay(400);
                if (run.All) await CheckAllInstalled(run, screenSize);
                else
                {
                    if (overview == null || overview.ClientSize != screenSize || activeWeb != null)
                        throw new InvalidOperationException($"Expected a native {screenSize} overview, got {overview?.ClientSize}");
                    await Exercise(run, overview);
                }
                result = 0;
            }
            catch (Exception ex) { Console.Error.WriteLine(ex); }
            finally
            {
                target.ReleaseHandle();
                if (result == 0) Phase("complete");
                quitting = true;
                Close();
            }
        };
        Application.Run(this);
        return result;
    }

    private async Task CheckAllInstalled(Scenario run, Size screenSize)
    {
        var timer = Stopwatch.StartNew();
        // The shipped frontend returns only immutable sample metadata and
        // installed IDs. Compare inside WebView2 and transfer one boolean.
        using var seed = JsonDocument.Parse(homeSeed!);
        var ids = seed.RootElement.GetProperty("components").Deserialize<string[]>()!;
        if (ids.Length < 25) throw new InvalidDataException("Expected the complete catalogue");
        string check = "(() => {const home=window.xiyuReturnHome?.();return !!home && " +
            "!!document.querySelector('[data-act=home].chosen') && home.projects.length===4 && " +
            "JSON.stringify([...home.components].sort())===JSON.stringify(" +
            JsonSerializer.Serialize(ids.Order(StringComparer.Ordinal)) + ")})()";
        while (true)
        {
            if (failed || closing || overview != null || timer.Elapsed.TotalSeconds > 40)
                throw new InvalidOperationException("Expected the fully installed web overview");
            if (activeWeb is { } web && web.Source == site.Root.AbsoluteUri &&
                await web.ExecuteScriptAsync(check) == "true") break;
            await Task.Delay(150);
        }
        if (browser.ClientSize != screenSize) throw new InvalidOperationException("Wrong web viewport size");
        Phase("all");
        await Task.Delay(run.Seconds * 1000);
        if (activeWeb == null || failed || closing || await activeWeb.ExecuteScriptAsync(check) != "true")
            throw new InvalidOperationException("The fully installed web overview changed");
    }

    private async Task Exercise(Scenario run, OverviewSurface home)
    {
        OverviewModel? ReadHome() => OverviewModel.Open(homeSeed, preferences!, DesktopLayer.CurrentDisplay(Handle, layer));
        void FullPaint(Control target)
        {
            bool painted = false;
            void Verify(object? sender, PaintEventArgs e) => painted |= e.ClipRectangle.Contains(target.ClientRectangle);
            target.Paint += Verify;
            target.Refresh();
            if (!painted)
            {
                // Windows may clip an off-screen WM_PAINT to zero. Exercise
                // the production paint path on the same client DC, without
                // allocating a screen-size test bitmap or reading pixels.
                using var dc = target.CreateGraphics();
                using var paint = new PaintEventArgs(dc, target.ClientRectangle);
                InvokePaint(target, paint);
            }
            target.Paint -= Verify;
            if (!painted) throw new InvalidOperationException("No full-size paint pass");
        }
        async Task Stay(string phase, Control? repaint = null)
        {
            Phase(phase);
            var duration = Stopwatch.StartNew();
            while (duration.ElapsedMilliseconds < run.Seconds * 1000)
            {
                var ms = Math.Max(1, run.Seconds * 1000 - (int)duration.ElapsedMilliseconds);
                await Task.Delay(repaint == null ? ms : Math.Min(ms, 2000));
                if (repaint != null && ms >= 2000) FullPaint(repaint);
            }
            if (failed || closing) throw new InvalidOperationException("Workbench unavailable");
        }
        async Task WaitFor(Func<bool> test, string action)
        {
            var timer = Stopwatch.StartNew();
            while (!test())
            {
                if (failed || timer.Elapsed.TotalSeconds > 30) throw new TimeoutException(action);
                await Task.Delay(100);
            }
        }

        FullPaint(home);
        if (run.Shot)
        {
            // Only this generated component-free sample canvas, before any
            // command. Never capture the screen or a list of running apps.
            if (home.Controls.Count != 0) throw new InvalidDataException();
            using var image = new Bitmap(home.Width, home.Height);
            home.DrawToBitmap(image, home.ClientRectangle);
            image.Save(Path.Combine(run.Folder, "sample.png"), ImageFormat.Png);
        }

        foreach (string command in new[] { "week", "bars", "star0", "filter0" }) home.InvokeCommand(command);
        FullPaint(home);
        if (ReadHome() is not { Week: true, Bars: true } saved || !saved.IsStar(0))
            throw new InvalidDataException("Native settings did not persist");
        foreach (string command in new[] { "all", "star0", "day", "line" }) home.InvokeCommand(command);
        FullPaint(home);
        if (ReadHome() is not { Week: false, Bars: false } normal || normal.IsStar(0))
            throw new InvalidDataException("Native settings did not reset");
        await Stay("home");

        if (run.Resources)
        {
            Phase("opening");
            home.InvokeCommand("monitor");
            var panel = home.Controls.OfType<NativeMonitor>().Single();
            if (!panel.Visible || activeWeb != null) throw new InvalidOperationException("Native monitor unavailable");
            var count = typeof(NativeMonitor).GetField("apps", BindingFlags.Instance | BindingFlags.NonPublic)!;
            await WaitFor(() => (int)count.GetValue(panel)! > 0, "First process sample");
            FullPaint(panel);
            var search = panel.Controls.OfType<TextBox>().Single();
            search.Text = Environment.ProcessId.ToString();
            if ((int)count.GetValue(panel)! < 1) throw new InvalidDataException("Missing workbench");
            search.Clear();
            var buttons = panel.Controls.OfType<Button>();
            var pauseSampling = buttons.Single(b => b.Text == "暂停");
            pauseSampling.PerformClick();
            if (pauseSampling.Text != "继续") throw new InvalidDataException("Pause failed");
            pauseSampling.PerformClick();
            if (pauseSampling.Text != "暂停") throw new InvalidDataException("Resume failed");
            await Stay("monitor", panel);
            buttons.Single(b => b.Text.Contains("返回")).PerformClick();
            if (!panel.IsDisposed || home != overview || activeWeb != null) throw new InvalidDataException("Monitor exit");
        }

        if (run.Cycles > 0)
        {
            Phase("cycles");
            var count = typeof(NativeMonitor).GetField("apps", BindingFlags.Instance | BindingFlags.NonPublic)!;
            for (int i = 0; i < run.Cycles; i++)
            {
                home.InvokeCommand(i % 2 == 0 ? "filter2" : "all");
                FullPaint(home);
                home.InvokeCommand("monitor");
                var panel = home.Controls.OfType<NativeMonitor>().Single();
                await WaitFor(() => (int)count.GetValue(panel)! > 0, "Fresh process sample on reopen");
                FullPaint(panel);
                await Task.Delay(350);
                panel.Controls.OfType<Button>().Single(b => b.Text.Contains("返回")).PerformClick();
                if (!panel.IsDisposed || home.Controls.Count != 0 || activeWeb != null)
                    throw new InvalidDataException("Monitor survived disposal");
            }
            home.InvokeCommand("all");
            FullPaint(home);
            await Stay("afterCycles");
        }
        if (!run.Switch) return;
        Phase("activate");
        home.InvokeCommand("project0");
        await WaitFor(() => activeWeb != null && overview == null && !activating, "WebView2 activation");
        var web = activeWeb!;
        var view = browser;
        async Task Expect(string script)
        {
            for (int i = 0; i < 100; ++i)
            {
                if (web.Source == site.Root.AbsoluteUri && await web.ExecuteScriptAsync(script) == "true") return;
                await Task.Delay(100);
            }
            throw new TimeoutException("WebView2 assertion failed: " + script);
        }
        await Expect("!!document.querySelector('[data-act=home]:not(.chosen)') && window.xiyuReturnHome?.() === null");
        // This project is synthetic. Exercise live mode changes and ensure
        // that none of them can discard input or replace the active page.
        await Expect("!!document.querySelector('#draft')");
        await web.ExecuteScriptAsync("(() => {const d=document.querySelector('#draft');" +
            "d.value='Sample draft';d.dispatchEvent(new Event('input',{bubbles:true}));})()");
        foreach (var id in new[] { "balanced", "smooth", "studio", "lean" })
        {
            ChooseSpeed(id);
            await Expect("document.documentElement.dataset.performance === '" + id + "' && " +
                "document.querySelector('#draft')?.value === 'Sample draft'");
            await WaitFor(() => !tryingReturn, "Switch during input");
            if (preferences!.LoadSpeed() != id) throw new InvalidDataException("Profile not saved");
        }
        await ReturnHome();
        if (activeWeb != web || view.IsDisposed || !view.Enabled) throw new InvalidDataException("Project discarded");
        await web.ExecuteScriptAsync("document.querySelector('[data-act=home]').click()");
        await Expect("!!document.querySelector('[data-act=home].chosen') && window.xiyuReturnHome?.() === null");
        await ReturnHome();
        if (activeWeb != web || view.IsDisposed) throw new InvalidDataException("Discarded home draft");
        await web.ExecuteScriptAsync("document.querySelector('[data-proj=\"0\"]').click()");
        await Expect("document.querySelector('#draft')?.value === 'Sample draft'");
        await web.ExecuteScriptAsync("(() => {const d=document.querySelector('#draft');" +
            "d.value='';d.dispatchEvent(new Event('input',{bubbles:true}));" +
            "document.querySelector('[data-act=home]').click()})()");
        await Expect("!!document.querySelector('[data-act=home].chosen') && !!window.xiyuReturnHome?.()");
        await Stay("web");
        Phase("return");
        await ReturnHome();
        if (activeWeb != null || !view.IsDisposed || overview == null) throw new InvalidDataException("Unsafe return");
        overview.InvokeCommand("week");
        FullPaint(overview);
        if (ReadHome() is not { Week: true }) throw new InvalidDataException("Restored UI");
        await Task.Delay(3000); // asynchronous shutdown is charged to 'return'
        await Stay("restored");
    }
}
