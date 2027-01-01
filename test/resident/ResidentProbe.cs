using System.Diagnostics;
using System.Drawing.Imaging;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json;

namespace XiyuDesk;

internal sealed record Scenario(string Folder, int Width, int Height, int Seconds, bool Resources,
    bool Switch, bool Shot, bool Enforce, bool Launcher, bool EnforceCommit, bool All, bool Board, int Cycles, int Turns, int Hold, string? Report, bool Activate, bool Disk)
{
    internal int Duration(string name) => name == "combined" ? Math.Max(Hold, Seconds) : Seconds;
}

internal static class ResidentProbe
{
    [STAThread]
    private static int Main(string[] args)
    {
        if (args is ["--check-trends"]) return TreeSampler.CheckTrends();
        var run = JsonSerializer.Deserialize<Scenario>(
            Environment.GetEnvironmentVariable("XIYU_PROBE") ?? "", JsonSerializerOptions.Web)!;
        if (args is ["--observe", var node, var entry]) return TreeSampler.Observe(node, entry, run);
        if ((run.Shot && (run.Resources || run.Switch || run.All && !run.Board)) ||
            run.Folder != Environment.GetEnvironmentVariable("LOCALAPPDATA") ||
            !Path.GetFileName(run.Folder).StartsWith("xiyu-resident-", StringComparison.Ordinal) ||
            !string.Equals(Path.GetDirectoryName(run.Folder), Path.TrimEndingDirectorySeparator(Path.GetTempPath()),
                StringComparison.OrdinalIgnoreCase)) return 2;
        if (run.Activate && !IsolatedActivation.Enter(run)) return run.Launcher ? 0 : 3;
        ApplicationConfiguration.Initialize();
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
        using var backend = new NativeBackend(Environment.GetEnvironmentVariable("XIYU_PROBE_NODE")!,
            Environment.GetEnvironmentVariable("XIYU_PROBE_ENTRY")!);
        var seed = backend.Bootstrap(Path.Combine(run.Folder, "XiyuDesk", "components-v1"));
        string token = Convert.ToHexStringLower(System.Security.Cryptography.RandomNumberGenerator.GetBytes(32));
        using var form = new Workbench(LocalSite.Parse(["http://127.0.0.1:1/"])!, token) { Backend = backend };
        int code = form.RunScenario(run, seed);
        // An interactive launcher would display a modal on nonzero exit. The
        // observer still requires both a completion marker and no failure file.
        return run.Launcher ? 0 : code;
    }
}

internal sealed partial class NativeSessions
{
    internal bool ProbeAvailable => connected && projects.Length == 1;
    internal void ProbeSelect() => Pick(projects.Single());
    internal int ProbeRows => history?.Events.Length ?? 0;

    internal void ProbeView(bool showThread)
    {
        if (!connected || issue != null || Environment.TickCount64 - updated > 40000)
            throw new InvalidOperationException("History sync stopped responding");
        (showThread ? messages : graph).PerformClick();
        if (thread != showThread || category.Visible != showThread)
            throw new InvalidOperationException("View switch failed");
        feed.Refresh();
    }
}

internal sealed partial class Workbench
{
    private sealed class PassiveForm : Form { protected override bool ShowWithoutActivation => true; }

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
        if (Directory.Exists(Path.Combine(path, "WebView2")))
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
                    if (overview == null || overview.ClientSize != screenSize)
                        throw new InvalidOperationException($"Expected a native {screenSize} overview, got {overview?.ClientSize}");
                    await Exercise(run, overview);
                }
                result = 0;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine(ex);
                File.WriteAllText(Path.Combine(run.Folder, "failed"), ex.ToString());
            }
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


    [DllImport("user32.dll")] private static extern int GetWindowRgn(nint window, nint region);
    [DllImport("gdi32.dll")] private static extern nint CreateRectRgn(int left, int top, int right, int bottom);
    [DllImport("gdi32.dll")] private static extern bool PtInRegion(nint region, int x, int y);
    [DllImport("gdi32.dll")] private static extern bool DeleteObject(nint handle);

    private void CheckClipping()
    {
        // A separate off-screen HWND plays the role of Explorer. Query the
        // effective window shape in user32, not just the managed rectangle.
        if (board?.Item("notes") is not Control note) throw new InvalidDataException();
        using var view = new PassiveForm { ShowInTaskbar = false, FormBorderStyle = FormBorderStyle.None,
            StartPosition = FormStartPosition.Manual, Bounds = Bounds };
        using var icons = new Panel { Dock = DockStyle.Fill };
        view.Controls.Add(icons);
        view.Show();
        var region = CreateRectRgn(0, 0, 0, 0);
        try
        {
            layer = DesktopLayer.AttachTo(Handle, view.Handle, new(view.Location, ClientSize));
            ClipDesktop();
            void CheckAt(int x, int y, bool on)
            {
                if (GetWindowRgn(Handle, region) <= 0 || PtInRegion(region, x, y) != on)
                    throw new InvalidDataException($"Window shape at {x},{y}");
            }
            CheckAt(5, 5, false);
            CheckAt(note.Parent!.Left + 10, note.Parent.Top + 40, true);
            board.MoveTile("notes", new(0, 0, 352, 273), true);
            CheckAt(5, 5, true);
            board.MoveTile("notes", new(26, 110, 354, 330), true);
            CheckAt(5, 5, false);
            if (icons.Parent != view) throw new InvalidDataException("Icon container changed");
            board.SetPaused(true);
            board.SetPaused(false);
        }
        finally
        {
            DeleteObject(region);
            layer?.Restore();
            layer = null;
            ClipDesktop();
        }
        if (Region != null) throw new InvalidDataException("Window remained clipped");
    }

    private void CheckPlaylist(string folder)
    {
        var media = Directory.CreateDirectory(Path.Combine(folder, "XiyuDesk", "media-v1")).FullName;
        var file = Path.Combine(media, "music.json");
        var track = new LocalTrack(Guid.NewGuid().ToString("D"), "测试曲目.wav", "audio/wav", 16);
        var queue = new LocalQueue([track], 0, 4);
        var bytes = JsonSerializer.SerializeToUtf8Bytes(queue, LocalQueue.Json);
        File.WriteAllBytes(file, bytes);
        // Inert test bytes, never decoded or played.
        var blob = Path.Combine(media, "music-" + track.Id + ".bin");
        File.WriteAllBytes(blob, new byte[16]);
        using (var stream = preferences!.OpenTrack(track))
            if (stream.Length != 16) throw new InvalidDataException("Unexpected track length");
        if ((track with { Id = "../outside" }).Valid) throw new InvalidDataException("Unsafe playlist path");
        var saved = preferences.Playlist(bytes, queue with { Position = 19 })!;
        if (LocalQueue.Read(saved).Position != 19) throw new InvalidDataException("Missing position");
        bool conflict = false;
        try { preferences.Playlist(bytes, queue); }
        catch (InvalidDataException) { conflict = true; }
        if (!conflict || !File.ReadAllBytes(file).SequenceEqual(saved)) throw new InvalidDataException("Stale playlist edit");
        File.Delete(blob);
        File.Delete(file);
    }

    private async Task CheckAllInstalled(Scenario run, Size screenSize)
    {
        void Check(bool value, string name)
        {
            if (!value || failed || closing) throw new InvalidOperationException(name);
        }
        async Task Wait(Func<bool> match, string step)
        {
            for (int i = 0; i < 100 && !match(); i++) await Task.Delay(90);
            Check(match(), step);
        }
        async Task Stay(string name)
        {
            Phase(name);
            await Task.Delay(run.Duration(name) * 1000);
            Check(!Directory.Exists(Path.Combine(run.Folder, "XiyuDesk", "WebView2")), "Unexpected WebView2 profile");
        }
        using var seed = JsonDocument.Parse(homeSeed!);
        var ids = seed.RootElement.GetProperty("components").Deserialize<string[]>()!;
        Check(ids.Length == 25 && overview?.ClientSize == screenSize && overview.Installed.SetEquals(ids), "Installed catalogue");
        await Stay("all");
        if (!run.Board) return;
        Phase("mount");
        CheckPlaylist(run.Folder);
        if (run.Shot)
        {
            string Iso(int days) => DateTime.Today.AddDays(days).ToString("yyyy-MM-dd");
            var doc = JsonSerializer.Serialize(new
            {
                version = 1,
                notes = new { index = 0, pages = new[] { "今日备忘\n\n梳理项目进度，检查交付清单。\n\n下午三点，和设计组过一遍演示。", "", "" } },
                tasks = new { version = 1, items = new[] {
                    new { title = "准备项目简报", date = Iso(0), done = true },
                    new { title = "核对演示素材", date = Iso(1), done = false },
                    new { title = "排练本周发布会", date = Iso(3), done = false } } },
                countdown = new { title = "下一次发布", date = Iso(12), since = Iso(-18) }
            });
            preferences!.SaveWidgets(JsonSerializer.SerializeToElement(new { value = doc }));
        }
        NativeRoute("islands");
        NativeRoute("notes");
        CheckClipping();
        NativeRoute("overview");
        Check(board is { Islands: true } && board.Item("overview") is OverviewSurface, "Open projects without exiting desktop");
        NativeRoute("close:overview");
        NativeRoute("widgets");
        await Wait(() => board?.Item("library") is NativeLibrary, "Market service connection");
        var market = (NativeLibrary)board!.Item("library")!;
        await Wait(() => market.Loaded, "Native catalogue");
        await market.Run("refresh");
        await market.Run("remove", "calendar");
        Check(!overview!.Installed.Contains("calendar"), "Native uninstall");
        await market.Run("install", "calendar");
        Check(overview.Installed.Contains("calendar"), "Native install");
        await Stay("library");
        Phase("unloadLibrary");
        NativeRoute("calendar");
        NativeRoute("tasks");
        NativeRoute("focus");
        NativeRoute("countdown");
        NativeRoute("music");
        NativeRoute("dock");
        Check(market.IsDisposed && board.Islands && board.Ids.Count() == 8, "Floating widgets");
        await Wait(() => !Backend!.Running, "Idle service release");
        await Stay("common");
        if (run.Shot)
        {
            // Off-screen synthetic cards only, before the host samples any
            // processes or opens a DSH page. No screenshot of the Windows desktop.
            var cards = new[] { "notes", "calendar", "focus", "tasks", "countdown", "music" };
            int w = (board.Width - 96) / 3;
            int h = (board.Height - 288) / 2;
            for (int i = 0; i < cards.Length; i++)
                board.MoveTile(cards[i], new(32 + (w + 16) * (i % 3), 106 + (h + 16) * (i / 3), w, h), true);
            using var image = new Bitmap(board.Width, board.Height);
            board.DrawToBitmap(image, board.ClientRectangle);
            image.Save(Path.Combine(run.Folder, "sample.png"), ImageFormat.Png);
        }
        foreach (var key in ids.Where(NativeCatalog.Resident)) NativeRoute(key);
        foreach (var key in ids.Where(NativeCatalog.Resident))
        {
            var child = board.Item(key);
            Check(child is { Visible: true }, "Tile " + key);
            child!.Refresh();
        }
        await Stay("desktop");
        Phase("openProject");
        NativeRoute("project0");
        await Wait(() => board.Item("sessions") is NativeSessions, "Sample connection");
        var session = (NativeSessions)board.Item("sessions")!;
        Button ButtonNamed(string name) => session.Controls.Find(name, true).OfType<Button>().Single();
        await Wait(() => ButtonNamed("Messages").Visible, "Native sample project");
        await Stay("flow");
        ButtonNamed("Messages").PerformClick();
        await Wait(() => ButtonNamed("Category").Visible, "Native history");
        await Stay("messages");
        NativeRoute("close:sessions");
        Check(session.IsDisposed, "Close native sample");
        NativeRoute("goSync");
        await Wait(() => board.Item("sessions") is NativeSessions, "Consent page");
        var consent = (NativeSessions)board.Item("sessions")!;
        Check(!consent.Connected && consent.Controls.Find("Read", true).Single().Visible, "DSH requires consent");
        if (run.Turns > 0)
        {
            Phase("sync");
            ((Button)consent.Controls.Find("Read", true).Single()).PerformClick();
            await Wait(() => consent.ProbeAvailable, "Mock project list");
            consent.ProbeSelect();
            await Wait(() => consent.ProbeRows == run.Turns * 6, "Projected history");
            ((Button)consent.Controls.Find("Messages", true).Single()).PerformClick();
            await Stay("history");
        }
        NativeRoute("close:sessions");
        await Wait(() => consent.IsDisposed, "Disconnect safely");
        var previous = board;
        var saved = previous.Ids.ToArray();
        var expectedPosition = previous.Item("notes")!.Parent!.Location;
        CloseBoard(false);
        Check(previous.IsDisposed && overview.Visible, "Release native controls");
        OpenBoard(true, true);
        Check(board != null && saved.ToHashSet().SetEquals(board.Ids) &&
            board.Item("notes")!.Parent!.Location == expectedPosition, "Restore geometry and visible cards");
        Phase("disconnect");
        await Wait(() => !Backend!.Running, "Disconnect idle worker");
        await Stay("reopened");
        foreach (string id in new[] { "scenes", "studio", "market", "wallpaper", "crossScreen", "designer" })
        {
            NativeRoute(id);
            await Wait(() => board!.Item(id) is { Visible: true }, "Open " + id);
            board!.Item(id)!.Refresh();
        }
        await Stay("advanced");
        foreach (string id in new[] { "designer", "crossScreen", "studio", "wallpaper", "market", "scenes" })
        {
            NativeRoute("close:" + id);
            Check(!board!.ContainsId(id), "Release " + id);
        }
        await ProbeScreens(run);
        await Stay("screens");
        if (run.Turns > 0)
        {
            Phase("openAll");
            NativeRoute("tasks");
            NativeRoute("archive");
            await Wait(() => board!.ContainsId("archive"), "Archive panel");
            NativeRoute("goSync");
            await Wait(() => board!.ContainsId("sessions"), "History panel");
            var history = (NativeSessions)board!.Item("sessions")!;
            ((Button)history.Controls.Find("Read", true).Single()).PerformClick();
            await Wait(() => history.ProbeAvailable, "Second mock list");
            history.ProbeSelect();
            await Wait(() => history.ProbeRows == run.Turns * 6, "Second history");
            ((Button)history.Controls.Find("Messages", true).Single()).PerformClick();
            foreach (string id in new[] { "scenes", "studio", "market", "wallpaper", "crossScreen", "designer" }) NativeRoute(id);
            Check(ids.All(board.ContainsId), "25 components together");
            if (run.Hold < 20) await Stay("combined");
            else
            {
                // Exercise the UI thread, never the composer or live actions.
                Phase("combined");
                var elapsed = Stopwatch.StartNew();
                int pulses = 0;
                long limit = 1000L * run.Duration("combined");
                while (elapsed.ElapsedMilliseconds < limit)
                {
                    await Task.Delay((int)Math.Clamp(limit - elapsed.ElapsedMilliseconds, 1, 15000));
                    Check(history.ProbeRows == run.Turns * 6 && ids.All(board.ContainsId) &&
                        otherWindows.Count == 1 && otherWindows.Values.Single().board?.ContainsId("tasks") == true,
                        "Lost history, component or second display");
                    history.ProbeView((++pulses & 1) == 0);
                    File.WriteAllText(Path.Combine(run.Folder, "pulse"), pulses.ToString());
                }
                File.WriteAllText(Path.Combine(run.Folder, "combined-duration"), elapsed.ElapsedMilliseconds.ToString());
                Check(!Directory.Exists(Path.Combine(run.Folder, "XiyuDesk", "WebView2")), "Unexpected browser profile");
            }
            Check(history.ProbeRows == run.Turns * 6 && ids.All(board.ContainsId), "Full history and panels still mounted");
            Phase("unloadAll");
            NativeRoute("close:designer");
            NativeRoute("close:archive");
            NativeRoute("close:sessions");
            await Wait(() => history.IsDisposed && !Backend!.Running, "Combined shutdown");
        }
        CloseOthers();
        ReturnOverview();
        Check(board == null && overview.Visible && Region == null, "Exit islands");
    }

    private async Task ProbeScreens(Scenario run)
    {
        string key = new string('d', 64);
        var target = new DisplayLayouts.Target(new(key, "隔离屏幕", 1440, 900, false), new(-24000,-20000,1440,900));
        Workbench Open()
        {
            var child = CreateFollower();
            child.ShowInTaskbar = false;
            child.Bind(target, opening: true);
            otherWindows[key] = child;
            child.Show();
            return child;
        }
        var second = Open();
        await Task.Delay(300);
        if (second.overview?.DisplayId != key || second.board != null || board?.DisplayId == key ||
            !Transfer(second, "calendar", false) || !Transfer(second, "tasks", true) ||
            board!.ContainsId("tasks") || !board.ContainsId("calendar") ||
            !second.board!.ContainsId("tasks")) throw new InvalidDataException("Independent screens");
        var saved = second.board.Placement("tasks");
        CloseOthers();
        second = Open();
        await Task.Delay(350);
        if (second.board?.Placement("tasks") != saved || !second.board!.ContainsId("calendar") ||
            board.ContainsId("tasks")) throw new InvalidDataException("Restore second screen");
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
        if (run.Activate)
        {
            Phase("focusing");
            using var editor = new TextBox { Text = "合成测试", Bounds = new(16, 16, 260, 40), ImeMode = ImeMode.NoControl };
            Controls.Add(editor);
            editor.BringToFront();
            IsolatedActivation.Focus(this, editor);
            await Task.Delay(500);
            IsolatedActivation.Verify(this, editor, run);
            await Stay("activated");
            IsolatedActivation.Verify(this, editor, run);
        }

        if (run.Resources)
        {
            Phase("opening");
            home.InvokeCommand("monitor");
            var panel = home.Controls.OfType<NativeMonitor>().Single();
            if (!panel.Visible) throw new InvalidOperationException("Native monitor unavailable");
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
            if (!panel.IsDisposed || home != overview) throw new InvalidDataException("Monitor exit");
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
                if (!panel.IsDisposed || home.Controls.Count != 0)
                    throw new InvalidDataException("Monitor survived disposal");
            }
            home.InvokeCommand("all");
            FullPaint(home);
            await Stay("afterCycles");
        }
        if (!run.Switch) return;
        Phase("activate");
        NativeRoute("project0");
        await WaitFor(() => board?.Item("sessions") != null, "Native session");
        var project = (NativeSessions)board!.Item("sessions")!;
        await WaitFor(() => project.Controls.Find("Messages", true).Single().Visible, "Project view");
        project.Controls.Find("Messages", true).OfType<Button>().Single().PerformClick();
        await Stay("project");
        Phase("return");
        ReturnOverview();
        await WaitFor(() => board == null && !Backend!.Running, "Idle worker exit");
        if (!project.IsDisposed || overview == null) throw new InvalidDataException("Unsafe return");
        overview.InvokeCommand("week");
        FullPaint(overview);
        if (ReadHome() is not { Week: true }) throw new InvalidDataException("Restored UI");
        await Task.Delay(3000); // asynchronous shutdown is charged to 'return'
        await Stay("restored");
    }
}
