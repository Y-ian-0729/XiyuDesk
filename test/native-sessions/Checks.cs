using System.Diagnostics;

namespace XiyuDesk;

internal sealed partial class NativeSessions
{
    private static void Require(bool value, string reason)
    {
        if (!value) throw new InvalidOperationException(reason);
    }

    [STAThread]
    public static int Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
        // File mtimeNs converted to milliseconds can retain a sub-millisecond
        // fraction. A bridge usually supplies an integer instead.
        var local = System.Text.Json.JsonSerializer.Deserialize<Project>("""{"modified":1798773313417.8071}""", Json);
        Require(local?.Modified == 1798773313417.8071, "fractional local file timestamp");
        var root = new Uri(args.Single());
        var token = Environment.GetEnvironmentVariable("XIYU_TEST_TOKEN")!;
        using var process = Process.GetCurrentProcess();
        long peak = 0;
        void Memory(string? stage)
        {
            lock (process)
            {
                process.Refresh();
                long size = process.PrivateMemorySize64;
                peak = Math.Max(peak, size);
                if (stage != null) Console.WriteLine($"{stage}: private {size / 1048576d:F2} MiB, sampled peak {peak / 1048576d:F2} MiB");
            }
        }
        using var sampler = new System.Threading.Timer(_ => Memory(null), null, 0, 20);
        using var form = new Form
        {
            StartPosition = FormStartPosition.Manual, ShowInTaskbar = false, Location = new(-18000, -18000),
            ClientSize = new(1340, 855)
        };
        int result = 1;
        form.Shown += async (_, _) =>
        {
            try
            {
                int reads = 0;
                using var view = new NativeSessions(() => { }, () => { });
                view.ResolveService = lease =>
                {
                    Require(lease == view && view.Connected, "no sync resolver before consent");
                    reads++;
                    return Task.FromResult((root, token));
                };
                form.Controls.Add(view);
                await Task.Delay(250);
                Require(!view.connected && !view.reading && view.snapshot == null && view.client == null && reads == 0,
                    "unexpected connection");
                Memory("consent");
                form.Controls.Remove(view);
                using (var demo = new NativeSessions(() => { }, () => { }, 0))
                {
                    form.Controls.Add(demo);
                    Require(demo.history != null && demo.client == null && !demo.timer.Enabled, "offline sample");
                    demo.SavePreview("graph");
                    Require(demo.history!.Nodes.Length == 5, "sample graph");
                    for (int i = 3; i >= 0; i--)
                    {
                        demo.rail.ActivateItem!(i);
                        Require(demo.ExampleIndex == i && demo.history!.Nodes.Length >= 3, "select sample");
                        demo.Activate(0);
                        Require(demo.dialog.Visible && demo.body.Text.ReplaceLineEndings("\n").Contains(demo.samples!.Content[i].Summary), "conclusion");
                        demo.cancel.PerformClick();
                        demo.messages.PerformClick();
                        Require(demo.thread && demo.matches.Count == demo.history!.Events.Length, "sample messages");
                        if (i != 0)
                        {
                            demo.run.PerformClick();
                            demo.send.PerformClick();
                            Require(demo.history!.Summary == demo.samples!.Content[i].Answer, "sample answer");
                        }
                        demo.graph.PerformClick();
                    }
                    Memory("4 examples");
                    demo.Activate(3);
                    Require(demo.thread && demo.matches.Count > 0 && demo.step == "生成字幕", "open node");
                    demo.run.PerformClick();
                    Require(demo.draft.TextLength > 0 && !demo.CanLeave, "fill example");
                    demo.send.PerformClick();
                    Require(demo.projects[0].Done == 5 && demo.edited && !demo.CanLeave, "thread update");
                    demo.SavePreview("messages");
                    using (var other = new NativeSessions(() => { }, () => { }, 0))
                    {
                        Require(other.history!.Events.Length < demo.history!.Events.Length && other.projects[0].Done == 2,
                            "independent example sessions");
                    }
                    form.ClientSize = new(640, 420);
                    demo.SavePreview("compact");
                    for (int i = 0; i < 36; i++)
                    {
                        form.ClientSize = new(810 + i * 3, 510 + i * 3);
                        demo.Refresh();
                    }
                    bool left = false;
                    demo.RequestLeave(() => left = demo.CanLeave);
                    demo.cancel.PerformClick();
                    Require(!left && !demo.CanLeave, "discard canceled");
                    demo.RequestLeave(() => left = demo.CanLeave);
                    demo.accept.PerformClick();
                    Require(left && demo.CanLeave, "leave callback");
                }
                form.ClientSize = new(1340, 855);
                using (var reader = new NativeSessions(() => { }, () => { }, -2))
                {
                    Control? batch = null;
                    reader.ResolveService = lease =>
                    {
                        Require(lease != reader && !lease.IsDisposed && (batch == null || lease == batch), "archive lease");
                        batch = lease;
                        return Task.FromResult((root, token));
                    };
                    form.Controls.Add(reader);
                    Require(reader.client == null && batch == null, "no archive connection before import");
                    await reader.CheckArchives();
                    Require(reader.client == null && batch == null, "local archives never open a remote channel");
                    Memory("offline archive");
                }
                form.Controls.Add(view);
                view.SavePreview("welcome");
                await view.CheckSync(Memory);
                Require(view.client == null && reads > 0, "lazy session client released");
                Memory("disconnected");
                form.Controls.Remove(view);
                await CheckLocalDisk(form, root, token);
                result = 0;
            }
            catch (Exception ex) { Console.Error.WriteLine(ex); }
            finally { form.Close(); }
        };
        Application.Run(form);
        return result;
    }

    private async Task Wait(Func<bool> ready, string phase)
    {
        var started = Stopwatch.StartNew();
        while (!ready())
        {
            if (started.ElapsedMilliseconds > 6500)
                throw new TimeoutException(phase + " • " + issue + " • " + notice);
            await Task.Delay(15);
        }
    }

    private void SavePreview(string file)
    {
        if (Environment.GetEnvironmentVariable("XIYU_TEST_SCREENSHOTS") is not { Length: > 0 } path) return;
        Directory.CreateDirectory(path);
        using var bmp = new Bitmap(Width, Height);
        DrawToBitmap(bmp, ClientRectangle);
        bmp.Save(Path.Combine(path, file + ".png"));
    }

    private async Task CheckArchives()
    {
        var temp = Environment.GetEnvironmentVariable("LOCALAPPDATA")!;
        Require(archives.Count == 0 && !Connected && !dual && !timer.Enabled, "offline gate");
        await ImportFiles(new[] { "local.jsonl", "deflated.zip", "stored.zip", "corrupt.zip", "nested.zip", "private.jsonl", "encoding.jsonl" }
            .Select(name => Path.Combine(temp, name)).ToArray());
        Require(dialog.Visible && projects.Length == 3 && archives.Count == 3, "zip and jsonl checks: " + body.Text);
        Require(body.Text.Contains("corrupt.zip") && body.Text.Contains("nested.zip") &&
            body.Text.Contains("private.jsonl") && body.Text.Contains("encoding.jsonl"), "archive rejections");
        cancel.PerformClick();
        for (int i = 0; i < projects.Length; i++)
        {
            Pick(projects[i]);
            await Wait(() => history != null, "archive details");
            Require(thread && matches.Count == 6 && history!.Summary == "验证成功。" && Ready == null, "public rows");
            query.Text = "第 1 轮";
            Require(matches.Count == 6, "search by graph node");
            query.Clear();
            category.PerformClick();
            category.PerformClick();
            category.PerformClick();
            Require(matches.Count == 1 && history!.Events[matches[0]].Kind == "ai", "reply filter");
            category.PerformClick();
            category.PerformClick();
            query.Text = "DO_NOT_SHOW";
            Require(matches.Count == 0, "masked tool arguments");
        }
        graph.PerformClick();
        draft.Text = "只保存在本机";
        send.PerformClick();
        Require(edited && !CanLeave && matches.Count == 7 && history!.Events[^1].Hint == "本地备注", "offline notes");
        overview.PerformClick();
        Pick(projects[^1]);
        await Wait(() => history != null, "archive notes");
        Require(matches.Count == 7 && history!.Events[^1].Body == "只保存在本机", "notes retained");
        SavePreview("archive");
        mode.PerformClick();
        accept.PerformClick();
        Require(CanLeave && projects.Length == 0 && archives.Count == 0 && history == null && !Connected, "clear archive");
    }

    private async Task CheckSync(Action<string> memory)
    {
        read.PerformClick();
        await Wait(() => projects.Length == 2, "catalog");
        Require(projects[0].Tokens == 267 && Ready == null, "usage");
        SavePreview("dashboard");
        Pick(projects[1]);
        await Wait(() => history != null, "long session");
        ShowThread(null);
        Require(matches.Count == 12000 && history!.Nodes.Length == 4, "virtual history");
        Require(feed.Controls.Count == 0, "no per-event controls");
        query.Text = "DO_NOT_SHOW";
        Require(matches.Count == 0, "redaction");
        query.Text = "核对工具输出";
        Require(matches.Count == 2000, "output filter");
        memory("12,000 rows");
        Pick(projects[0]);
        await Wait(() => history != null, "short session");
        draft.Text = "初稿";
        overview.PerformClick();
        Require(!CanLeave && draft.TextLength == 0, "isolate draft");
        Pick(projects[0]);
        await Wait(() => history != null, "recover draft");
        Require(draft.Text == "初稿", "draft recovery");
        mode.PerformClick();
        Require(!dual && dialog.Visible, "explicit opt in");
        accept.PerformClick();
        await Wait(() => Ready?.First != null, "approval");
        review.PerformClick();
        Require(dialog.Visible && body.Text.Contains("原请求"), "initial request");
        refresh.PerformClick();
        await Wait(() => !dialog.Visible, "invalidate stale confirmation");
        review.PerformClick();
        Require(dialog.Visible && body.Text.Contains("内容变更"), "revised request");
        SavePreview("approval");
        accept.PerformClick();
        await Wait(() => Ready is { Stop: true, First: null }, "stop");
        run.PerformClick();
        Require(dialog.Visible, "stop confirmation");
        cancel.PerformClick();
        run.PerformClick();
        accept.PerformClick();
        await Wait(() => Ready?.Resume == true, "resume");
        run.PerformClick();
        accept.PerformClick();
        await Wait(() => Ready?.CanContinue == true, "continue");
        run.PerformClick();
        accept.PerformClick();
        await Wait(() => Ready is { CanContinue: false }, "prompt");
        draft.Text = "保留草稿";
        send.PerformClick();
        await Wait(() => !sending && Ready != null, "lost acknowledgement");
        Require(draft.Text == "保留草稿" && notice.Contains("未自动重发"), "ambiguous prompt");
        SetPaused(true);
        Require(Ready == null && !timer.Enabled, "pause");
        SetPaused(false);
        await Wait(() => Ready != null, "resume polling");
        draft.Text = "重试并验证";
        send.PerformClick();
        await Wait(() => !sending && draft.TextLength == 0, "accepted");
        bool completed = false;
        RequestLeave(() => completed = CanLeave && !Connected);
        await Wait(() => completed, "release");
    }
}
