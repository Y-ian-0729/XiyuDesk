namespace XiyuDesk;

internal sealed partial class NativeSessions : UserControl
{
    partial void StudioProjects(bool reset);
    private readonly Action close, details;
    private readonly int initial;
    private readonly System.Windows.Forms.Timer timer = new();
    private bool paused, connected, dual, reading, sending, leaving, again, thread, edited;
    private int epoch, draftRevision;
    private long updated;
    private string? issue, chosen;
    private string notice = "";
    private Project[] projects = [];
    private Project[] visible = [];
    private readonly List<int> matches = [];
    private History? history;
    private Channel? channel;
    private Snapshot? snapshot;
    private Samples? samples;
    private readonly Dictionary<string, string> drafts = [];
    private readonly Dictionary<string, Project> draftProjects = [];
    private string? step;
    private int filter;
    private bool ExampleMode => initial >= 0;
    private Project? Current => chosen == null ? null : projects.FirstOrDefault(p => p.Bookmark == chosen);
    private int ExampleIndex => Array.FindIndex(projects, p => p.Bookmark == chosen);
    internal bool CanLeave => !sending && !leaving && !importing && drafts.Count == 0 && !edited && validate == null;
    internal bool Connected => connected;
    internal void RequestLeave(Action next)
    {
        if (dialog.Visible) { Dismiss(); return; }
        ConfirmExit(next);
    }

    internal NativeSessions(Uri root, string sessionKey, Action close, Action details)
        : this(root, sessionKey, close, details, -1) { }

    internal NativeSessions(Uri root, string sessionKey, Action close, Action details, int sampleIndex)
    {
        key = sessionKey;
        client = LocalClient(root, sessionKey);
        this.close = close;
        this.details = details;
        initial = sampleIndex;
        timer.Tick += (_, _) => Poll();
        Build();
        Present();
    }

    protected override void OnLoad(EventArgs e)
    {
        base.OnLoad(e);
        if (ExampleMode && samples == null) Poll();
    }

    internal void SetPaused(bool value)
    {
        if (paused == value || IsDisposed) return;
        paused = value;
        if (value)
        {
            ResetGrant();
            StudioProjects(true);
            rail.ReleaseBuffer();
            feed.ReleaseBuffer();
        }
        else if (ExampleMode ? samples == null : connected) Poll();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !IsDisposed)
        {
            lifetime.Cancel();
            timer.Dispose();
            client.Dispose();
            lifetime.Dispose();
            ReleaseFonts();
        }
        base.Dispose(disposing);
    }

    private void ResetGrant()
    {
        epoch++;
        timer.Stop();
        channel = null;
        CheckDecision();
    }

    private void Connect(bool control)
    {
        if (ExampleMode || ArchiveMode || sending || leaving) return;
        ResetGrant();
        StudioProjects(true);
        connected = true;
        dual = control;
        issue = null;
        notice = "";
        Present();
        Poll();
    }

    private void ConfirmExit(Action next)
    {
        if (sending || leaving || importing) return;
        if (CanLeave) Exit(next);
        else Dialog("离开当前工作台？",
            $"还有 {drafts.Count} 份草稿。" + (ArchiveMode ? "导入的记录与本地备注也将清除。" : edited ? "本次演示中的更改也将清除。" : "") +
            "\n此处不会自动向 DSH 发送内容。", "放弃并离开", () => Exit(next));
    }

    private async void Exit(Action next)
    {
        if (sending || leaving) return;
        leaving = true;
        ResetGrant();
        surface.Enabled = false;
        if (connected)
        {
            try { await Request<object>("/api/sessions/end", new { selected = (string?)null, version = (string?)null }); }
            catch (Exception) { /* grants also expire server-side */ }
        }
        if (IsDisposed) return;
        connected = false;
        if (ArchiveMode) ClearArchive();
        drafts.Clear();
        draftProjects.Clear();
        edited = leaving = false;
        next();
    }

    private async void Poll()
    {
        timer.Stop();
        if (paused || leaving || (!connected && !ExampleMode)) return;
        if (reading || sending) { again = true; return; }
        reading = true;
        again = false;
        int stamp = epoch, delay = 1500;
        try
        {
            await EnsureReadEndpoint();
            if (IsDisposed || stamp != epoch) return;
            if (ExampleMode)
            {
                var demo = await Request<Samples>("/api/native/examples", new { });
                if (IsDisposed || stamp != epoch) return;
                if (initial >= demo.Projects.Length || new[] { demo.Content.Length, demo.Sessions.Length,
                    demo.Graphs.Length, demo.Revised.Length, demo.Turns.Length }.Any(n => n != demo.Projects.Length))
                    throw new InvalidDataException();
                samples = demo;
                projects = demo.Projects.Select((p, i) => p with { Bookmark = "demo" + i, Id = "demo" + i }).ToArray();
                issue = null;
                Pick(projects[initial]);
                return;
            }
            var selected = Current?.Id;
            var version = history?.Id == selected ? history?.Version : null;
            var fresh = await Request<Snapshot>("/api/sessions/sync",
                dual ? new { selected, version, control = true } : new { selected, version });
            if (IsDisposed || stamp != epoch) return;
            if (fresh.Items.Any(p => !ValidId(p.Id) || !ValidId(p.Version) || p.Bookmark is not { Length: 64 }
                || string.IsNullOrEmpty(p.Name)) || fresh.Detail is { } d && (d.Id != selected ||
                d.Nodes is null || d.Events is null || d.Rounds is null || d.Events.Any(r => r is null)))
                throw new InvalidDataException();
            bool changed = issue != null || !projects.SequenceEqual(fresh.Items);
            var badge = Current is { } before ? LabelFor(before) : null;
            snapshot = fresh with { Items = [], Detail = null, Control = null };
            if (changed) projects = fresh.Items;
            var target = Current;
            if (target == null || target.Id != selected || history?.Version != target.Version)
            {
                changed |= history != null;
                history = null;
            }
            if (target != null && fresh.Detail is { } detail && target.Id == detail.Id && target.Version == detail.Version)
            {
                history = detail;
                changed = true;
            }
            issue = null;
            channel = dual ? fresh.Control : null;
            updated = Environment.TickCount64;
            CheckDecision();
            changed |= badge != (target != null ? LabelFor(target) : null);
            if (changed) Present();
            else RefreshActions();
            if (!ExampleMode && !ArchiveMode && fresh.Remaining == 0) StudioProjects(false);
            delay = fresh.Remaining > 0 || (target != null && selected != target.Id) ? 180 : 1500;
        }
        catch (Exception ex)
        {
            if (IsDisposed || stamp != epoch) return;
            channel = null;
            StudioProjects(true);
            var code = (ex as ChannelException)?.Code;
            issue = ExampleMode ? "演示加载失败，请刷新重试" : Failure(code);
            CheckDecision();
            Present();
            delay = code == "BUSY" ? 350 : 4500;
        }
        finally
        {
            reading = false;
            if (!IsDisposed && !paused && !sending && !leaving && (connected || ExampleMode && again && samples == null))
            {
                timer.Interval = again ? 1 : delay;
                timer.Start();
            }
        }
    }

    private void Pick(Project? project)
    {
        if (sending || leaving || importing) return;
        ResetGrant();
        chosen = project?.Bookmark;
        step = null;
        thread = false;
        notice = "";
        filter = 0;
        query.Clear();
        draft.Text = chosen != null ? drafts.GetValueOrDefault(chosen, "") : "";
        draft.SelectionStart = draft.TextLength;
        draft.ClearUndo();
        history = null;
        if (samples != null && ExampleIndex is int i && i >= 0)
            history = new(project!.Id, "", samples.Sessions[i], samples.Graphs[i], [], samples.Content[i].Summary);
        Present(true);
        if (ArchiveMode && project != null) OpenArchive(project);
        else if (!ExampleMode && !ArchiveMode) Poll();
    }

    private void Remember()
    {
        draftRevision++;
        if (chosen == null) return;
        bool hadDraft = drafts.ContainsKey(chosen);
        if (draft.TextLength > 0)
        {
            drafts[chosen] = draft.Text;
            if (Current is { } p) draftProjects[chosen] = p;
        }
        else
        {
            drafts.Remove(chosen);
            draftProjects.Remove(chosen);
        }
        RefreshActions();
        if (hadDraft != drafts.ContainsKey(chosen)) FilterProjects();
    }

    private void Simulate(string text)
    {
        int i = ExampleIndex;
        if (samples is null || i < 0 || history == null) return;
        var p = projects[i];
        var data = samples.Content[i];
        int k = step == null ? -1 : Array.FindIndex(history.Nodes, n => n.Title == step);
        var entry = new Row(DateTime.Now.ToString("HH:mm"), "me", k, text, step ?? "", Model: p.Model + " · " + p.Mode);
        bool custom = text != data.ExampleText;
        Row[] response = custom ? [new(entry.Time, "info", k, "已记录补充要求", "本地演示",
            "本次演示不会向 DSH 发送消息或执行操作。")] : samples.Turns[i];
        samples.Sessions[i] = [.. history.Events, entry, .. response];
        if (!custom)
        {
            if (i < 2) projects[i] = p with { Done = p.Max, State = 2 };
            samples.Graphs[i] = samples.Revised[i];
            samples.Content[i] = data with { Summary = data.Answer };
        }
        edited = true;
        draft.Clear();
        Pick(projects[i]);
        ShowThread(null);
        notice = "已记录到演示，未调用模型";
        RefreshActions();
    }

    private Channel? Ready => !paused && !leaving && !sending && dual && issue == null &&
        Environment.TickCount64 - updated < 10000 && history is not null &&
        channel is { Online: true, Code: null } c && ValidId(c.Grant) &&
        c.Selected == history.Id && c.Selected == Current?.Id ? c : null;

    private void Submit()
    {
        if (sending || leaving || importing || paused || dialog.Visible) return;
        var text = draft.Text.Trim();
        if (text.Length == 0 || text.Length > 4000 || text.Contains('\0')) return;
        if (ArchiveMode) { AppendNote(text); return; }
        if (ExampleMode) { Simulate(text); return; }
        if (step != null) text = "关于" + step + "，" + text;
        if (!dual || Current == null)
        {
            try { Clipboard.SetText(text); notice = "已复制，未发送至 DSH"; }
            catch (Exception) { notice = "剪贴板正忙，请重试"; }
            RefreshActions();
        }
        else if (Ready is { Supports.Prompt: true } c)
            Send(c, new { kind = "prompt", text, requestId = Guid.NewGuid() }, draft.Text);
        else Poll();
    }

    private async void Send(Channel c, object command, string? original = null)
    {
        if (Ready != c) return;
        int revision = draftRevision;
        sending = true;
        ResetGrant();
        notice = "正在等待 DSH 确认…";
        RefreshActions();
        try
        {
            var result = await Request<Reply>("/api/sessions/act", new { c.Selected, c.Grant, command });
            if (IsDisposed) return;
            if (!result.Accepted) throw new ChannelException(result.Code);
            if (original != null && revision == draftRevision && draft.Text == original)
            {
                draft.Clear();
                step = null;
            }
            notice = "DSH 已接受请求";
        }
        catch (Exception ex)
        {
            if (IsDisposed) return;
            notice = Failure((ex as ChannelException)?.Code) + "，请核对结果，未自动重发";
        }
        finally
        {
            sending = false;
            if (!IsDisposed) { Present(); Poll(); }
        }
    }

    private Func<bool>? validate;

    private void CheckDecision()
    {
        if (validate == null || validate()) return;
        validate = null;
        Dismiss();
        notice = "请求状态已变化，请重新核对";
    }

    private void Review(bool approval)
    {
        if (Ready is not { } c || Current is not { } project) { Poll(); return; }
        void Ask(string title, string body, Func<Channel, bool> matchesState, string button, object command,
            object? reject = null)
        {
            bool StillCurrent() => Ready is { } now && now.Grant == c.Grant && now.Selected == c.Selected &&
                Current?.Name == project.Name && matchesState(now);
            void Confirm(object action)
            {
                if (StillCurrent()) Send(Ready!, action);
                else { notice = "请求已过期，请重新核对"; RefreshActions(); Poll(); }
            }
            validate = StillCurrent;
            Dialog(title, "会话 · " + project.Name + "\n\n" + body, button, () => Confirm(command),
                reject == null ? null : () => Confirm(reject));
        }
        if (approval && c.First is { } a)
            Ask("审核请求 · 仅限本次", a.Title + "\n\n" + a.Detail, now => now.RunId == c.RunId && now.First == a,
                "仅允许本次", new { kind = "approval", approvalId = a.Id, decision = "allow-once" },
                new { kind = "approval", approvalId = a.Id, decision = "reject" });
        else if (!approval && c.Stop)
            Ask("停止本轮执行？", "只停止本轮，排队中的后续任务仍可能执行。",
                now => now.Stop && now.RunId == c.RunId, "停止本轮", new { kind = "stop", c.RunId });
        else if (!approval && c.Resume)
            Ask("恢复执行队列？", $"将按顺序执行队列中的 {c.Queued} 条消息，请先核对任务和权限。",
                now => now.Resume && now.QueueId == c.QueueId && now.Queued == c.Queued,
                "恢复队列", new { kind = "resumeQueue", c.QueueId });
        else if (!approval && c.Continue && c.CanContinue)
            Ask("继续执行任务？", "从上次暂停处继续执行，保留输入框中的草稿。",
                now => now.Continue && now.CanContinue, "继续执行", new { kind = "continue", requestId = Guid.NewGuid() });
        else if (!approval && c.Continue)
        {
            if (draft.TextLength == 0) draft.Text = "请继续执行当前任务，沿用之前的要求。";
            draft.Focus();
        }
    }
}
