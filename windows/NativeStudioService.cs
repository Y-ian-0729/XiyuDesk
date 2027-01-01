using System.Text.Json;
using System.Text.Json.Nodes;
using static XiyuDesk.NativeCardStore;

namespace XiyuDesk;

// Lives with the installed component, not its editor. No poller, model, browser,
// process enumeration or second session connection. Only scheduled rules need a timer.
internal sealed class NativeStudioService : IDisposable
{
    private static readonly List<NativeStudioService> instances = [];
    private readonly WindowSettings settings;
    internal readonly Func<string, object, Task<JsonElement>> Request;
    private readonly Func<NativeBoard?> board;
    private readonly Action<string> route, notify;
    private readonly Func<bool> leader;
    private HashSet<string> installed = [];
    private System.Windows.Forms.Timer? timer;
    private long minute;
    private string? raw;
    private bool loaded, disposed, paused, dispatching;
    private readonly Queue<string> seen = new(), history = new();
    internal IEnumerable<string> History => history.Reverse();
    internal bool Busy { get; private set; }
    internal int Epoch { get; private set; }
    internal StudioState State { get; private set; } = StudioState.Empty();
    internal bool Has(string id) => installed.Contains(id);
    internal string? Error { get; private set; }
    internal event Action? Changed;
    private bool Running => loaded && Error == null && !disposed && !paused && !State.Paused && Has("studio") && leader();

    internal NativeStudioService(WindowSettings settings, Func<string, object, Task<JsonElement>> request,
        Func<NativeBoard?> board, Action<string> route, Action<string> notify, Func<bool> leader)
    {
        this.settings = settings;
        Request = request;
        this.board = board;
        this.route = route;
        this.notify = notify;
        this.leader = leader;
        instances.Add(this);
    }
    internal static NativeStudioService? For(Control control)
    {
        foreach (var service in instances)
            if (service.board()?.Contains(control) == true) return service;
        return null;
    }

    internal void SetInstalled(IEnumerable<string> ids)
    {
        if (disposed) return;
        bool first = installed.Count == 0;
        if (!first && installed.SetEquals(ids)) return;
        installed = [..ids];
        if (first) _ = Reload();
        else Restart();
    }
    internal void SetPaused(bool value)
    {
        if (value == paused || disposed) return;
        paused = value;
        Restart();
    }
    private void Restart()
    {
        Epoch++;
        timer?.Dispose();
        timer = null;
        if (Running && State.Rules.Any(r => r.Enabled && r.Trigger == "daily"))
        {
            minute = DateTimeOffset.Now.ToUnixTimeSeconds() / 60;
            timer = new() { Interval = 15000 };
            timer.Tick += Tick;
            timer.Start();
        }
    }
    private void Tick(object? sender, EventArgs e) => CheckMinute(DateTimeOffset.Now);
    internal void CheckMinute(DateTimeOffset time)
    {
        long before = minute;
        minute = time.ToUnixTimeSeconds() / 60;
        if (before + 1 == minute) Emit("daily", time.ToString("HH:mm", System.Globalization.CultureInfo.InvariantCulture),
            time.ToString("yyyyMMddHHmm", System.Globalization.CultureInfo.InvariantCulture));
    }
    public void Dispose()
    {
        disposed = true;
        instances.Remove(this);
        timer?.Dispose();
        Changed = null;
        history.Clear();
        seen.Clear();
    }
    private async Task<string?> Read()
    {
        var doc = await Request("studio.load", new { });
        return doc.ValueKind == JsonValueKind.Null ? null : doc.GetString();
    }
    internal async Task Reload()
    {
        if (Busy || disposed) return;
        Busy = true;
        try
        {
            raw = await Read();
            State = StudioState.Parse(raw);
            loaded = true;
            Error = null;
        }
        catch { Error = "无法读取联动配置，原文件已保留。请检查版本并重试。"; }
        finally
        {
            Busy = false;
            if (!disposed) { Restart(); Changed?.Invoke(); }
        }
    }
    internal async Task Save(StudioState next)
    {
        if (!loaded || Busy || disposed || Error != null) throw new StudioError("配置不可用，请重新读取。");
        if ((!Has("studio") && (State.Paused != next.Paused || !State.Rules.SequenceEqual(next.Rules))) ||
            (!Has("software") && State.Bindings != next.Bindings)) throw new StudioError("请先安装对应组件。");
        string value = next.Encode();
        Busy = true;
        try
        {
            if (await Read() != raw)
            {
                Error = "其他桌面已修改配置，请重新读取。";
                throw new StudioError(Error);
            }
            if (disposed || !(await Request("studio.save", new { value })).GetBoolean())
                throw new StudioError("未能保存，请重新读取。");
            bool refresh = State.Bindings != next.Bindings;
            raw = value;
            State = next;
            if (disposed) return;
            Restart();
            if (refresh) (board()?.Item("software") as NativeSoftware)?.ReloadBindings();
            // All windows in this host share a protected settings directory.
            foreach (var sibling in instances.ToArray())
                if (sibling != this && !sibling.disposed) _ = sibling.Reload();
        }
        finally
        {
            Busy = false;
            if (!disposed) Changed?.Invoke();
        }
    }

    internal Dictionary<string, string> Names()
    {
        Dictionary<string, string> names = new(StudioState.Utilities);
        if (Has("software")) foreach (var (id, binding) in State.Bindings) names[id] = binding.Name;
        if (Has("extensions"))
        {
            try
            {
                if (settings.ReadExtensionBytes() is { } bytes)
                {
                    using var document = JsonDocument.Parse(bytes);
                    foreach (var slot in document.RootElement.GetProperty("extensions").EnumerateObject())
                        if (StudioState.Extension(slot.Name) && slot.Value.GetProperty("name").GetString() is { Length: > 0 and <= 16 } title)
                            names[slot.Name] = title;
                }
            }
            catch { /* A corrupt market document cannot block the editor. */ }
        }
        return names;
    }

    internal bool Wants(string trigger)
    {
        if (!Running) return false;
        foreach (var rule in State.Rules)
            if (rule.Enabled && rule.Trigger == trigger) return true;
        return false;
    }
    private void Log(string text)
    {
        if (history.Count == 80) history.Dequeue();
        history.Enqueue($"{DateTime.Now:HH:mm:ss}    {text}");
    }
    internal void Emit(string trigger, string title, string? key = null, string? date = null)
    {
        if (dispatching || !Wants(trigger)) return;
        if (key != null)
        {
            string token = trigger + ":" + key;
            if (seen.Contains(token)) return;
            if (seen.Count == 512) seen.Dequeue();
            seen.Enqueue(token);
        }
        int revision = Epoch;
        var target = board();
        // Let the originating control finish its commit before routing a tile.
        if (target is { IsHandleCreated: true, IsDisposed: false }) target.BeginInvoke(() => Run());
        else Run();
        void Run()
        {
            if (revision != Epoch || dispatching || !Running) return;
            dispatching = true;
            try
            {
                HashSet<(string, string?)> effects = [];
                foreach (var rule in State.Rules)
                {
                    if (!rule.Enabled || rule.Trigger != trigger || rule.At != null && rule.At != title ||
                        !effects.Add((rule.Action, rule.Value))) continue;
                    try
                    {
                        if (Busy) throw new StudioError("正在更新配置");
                        if (Missing(rule) != null) throw new StudioError("所需组件未安装");
                        Execute(rule, title, date);
                        Log(rule.Summary + "    完成");
                    }
                    catch (StudioError e) { Log(rule.Summary + "    " + e.Message); }
                    catch { Log(rule.Summary + "    未执行，请检查数据及权限"); }
                }
            }
            finally { dispatching = false; }
        }
    }
    private static bool EnteringText(Control control)
    {
        if (!control.ContainsFocus) return false;
        if (control is TextBoxBase or ComboBox or DateTimePicker or UpDownBase) return true;
        foreach (Control child in control.Controls) if (EnteringText(child)) return true;
        return false;
    }
    private void Execute(StudioRule rule, string title, string? date)
    {
        string day = DateOnly.TryParseExact(date, "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture,
            System.Globalization.DateTimeStyles.None, out var value) ? Iso(value) : Iso(Today);
        string label = new string(title.Take(500).Where(c => !char.IsControl(c)).ToArray()).Trim();
        var text = (rule.Value ?? "").Replace("{日期}", day).Replace("{标题}", label).Trim();
        var owner = board();
        switch (rule.Action)
        {
            case "notify":
                if (!StudioState.Text(text, 160)) throw new StudioError("提醒文字长度无效");
                notify(text);
                break;
            case "note": Write(new("notes", Text: text)); break;
            case "task": Write(new("tasks", Text: text, Date: day)); break;
            case "open":
                if (owner is not { Islands: true, Editing: false } || EnteringText(owner))
                    throw new StudioError("请在桌面空闲时使用");
                Open(owner, new(rule.Value!));
                break;
            case "preset":
                if (owner is not { Islands: true, Editing: false } || EnteringText(owner) || !owner.SwitchScene(rule.Value![0] - '0'))
                    throw new StudioError("当前无法切换布局");
                break;
            case "play" or "pause":
                if (!Has("music") || owner?.Item("music") is not NativeMusic music || !music.StudioPlayback(rule.Action == "play"))
                    throw new StudioError("请打开本地音乐并添加歌曲");
                break;
        }
    }

    internal string? Missing(StudioRule rule)
    {
        var source = rule.Trigger switch
        {
            "task.add" or "task.done" => "tasks", "focus.start" or "focus.end" => "focus",
            "calendar.select" => "calendar", "diary.saved" => "moyi", "card.saved" => "kmp",
            "project.done" or "project.approval" => "sessions", "download.new" => "software",
            "music.end" => "music", _ => "studio"
        };
        var destination = rule.Action switch
        {
            "play" or "pause" => "music", "task" => "tasks", "note" => "notes", "preset" => "scenes",
            "open" => StudioState.Pack(rule.Value!), _ => "studio"
        };
        return !Has(source) ? source : !Has(destination) ? destination : null;
    }

    private void Open(NativeBoard owner, StudioWidget widget)
    {
        var id = StudioState.Pack(widget.Id);
        if (!Has(id) || !StudioState.Utility(widget.Id) || StudioState.AppSlot(widget.Id) && !State.Bindings.ContainsKey(widget.Id)
            || StudioState.Extension(widget.Id) && !Names().ContainsKey(widget.Id))
            throw new StudioError("请先安装或绑定目标组件。");
        route(id);
        if (!owner.ContainsId(id)) throw new StudioError("当前无法打开组件。");
        if (owner.Item(id) is NativeSoftware software) software.StudioSelect(widget.Id);
        if ((widget.Size != null || widget.Position != null || widget.Shape != null || widget.Fit != null ||
            widget.Scale != null || widget.Aspect != null) && !owner.ConfigureTile(id, widget.Size, widget.Position,
                widget.Shape, widget.Fit, widget.Scale, widget.Aspect))
            throw new StudioError("组件已打开，当前布局不可调整。");
    }
    internal StudioState Preview(StudioPlan plan)
    {
        if (!Has("studio")) throw new StudioError("请先安装联动工作室。");
        if (plan.Widgets.Length != 0 && board() is not { Islands: true, Editing: false })
            throw new StudioError("请从桌面模式打开联动工作室，退出布局编辑后再添加组件。");
        var rules = State.Rules.ToList();
        var bindings = State.Bindings;
        foreach (var rule in plan.Rules)
        {
            if (!rule.Valid() || rules.Any(r => r.Same(rule))) throw new StudioError("联动重复或无效。");
            if (rules.Count == 64) throw new StudioError("最多可保存 64 条规则。");
            rules.Add(rule);
        }
        foreach (var widget in plan.Widgets)
        {
            if (!StudioState.Utility(widget.Id) || !Has(StudioState.Pack(widget.Id)))
                throw new StudioError($"请先安装对应组件 · {Names().GetValueOrDefault(widget.Id, widget.Id)}");
            if (StudioState.Templates.TryGetValue(widget.Id, out var template) && !bindings.ContainsKey(widget.Id))
            {
                if (bindings == State.Bindings) bindings = new(bindings);
                bindings.Add(widget.Id, template);
            }
        }
        return State with { Rules = [..rules], Bindings = bindings };
    }
    internal async Task Apply(StudioPlan plan)
    {
        var next = Preview(plan);
        if (plan.Rules.Length != 0 || next.Bindings != State.Bindings) await Save(next);
        int written = 0;
        foreach (var widget in plan.Widgets)
        {
            try
            {
                if (disposed || board() is not { Islands: true, Editing: false } owner) throw new StudioError("桌面已离开。");
                Open(owner, widget);
                if (widget.Text != null) Write(widget);
                written++;
            }
            catch (StudioError e)
            {
                throw new StudioError($"已保存 {plan.Rules.Length} 条规则，完成 {written} 项组件设置。{e.Message}");
            }
        }
    }
    private void Write(StudioWidget widget)
    {
        var id = widget.Id;
        var card = board()?.Item(id) as NativeCard;
        if (!Has(id) || card is { CanLeave: false }) throw new StudioError("组件未安装或正在编辑。");
        var db = new NativeCardStore(settings, id);
        db.Load();
        var next = db.Current?.DeepClone().AsObject();
        string text = widget.Text ?? "";
        string day = widget.Date ?? Iso(Today);
        if (id == "tasks")
        {
            if (!StudioState.Text(text, 100)) throw new StudioError("待办内容应为 1 至 100 个字符。");
            next ??= new JsonObject { ["version"] = 1, ["items"] = new JsonArray() };
            var items = next["items"]!.AsArray();
            if (items.Count >= 60) throw new StudioError("待办已满。");
            var normalized = text.Normalize(System.Text.NormalizationForm.FormKC);
            if (items.Any(t => (string?)t!["date"] == day && string.Equals(
                ((string)t["title"]!).Normalize(System.Text.NormalizationForm.FormKC).Trim(), normalized, StringComparison.OrdinalIgnoreCase)))
                throw new StudioError("同日待办已存在。");
            items.Insert(0, new JsonObject { ["id"] = Guid.NewGuid().ToString(), ["title"] = text, ["done"] = false,
                ["date"] = day, ["priority"] = widget.Priority ?? "medium" });
        }
        else if (id == "notes")
        {
            next ??= new JsonObject { ["pages"] = new JsonArray("", "", ""), ["index"] = 0 };
            var pages = next["pages"]!.AsArray();
            int index = (int)next["index"]!;
            string prior = (string)pages[index]!;
            var appended = prior.Length == 0 ? text : prior + "\n" + text;
            if (text.Length == 0 || appended.Length > 1500) throw new StudioError("当前便签页空间不足或内容为空。");
            pages[index] = appended;
        }
        else if (id == "countdown")
        {
            var goal = new JsonObject { ["title"] = text, ["date"] = day, ["since"] = Iso(Today) };
            if (next == null) next = goal;
            else
            {
                next["others"] ??= new JsonArray();
                if (next["others"]!.AsArray().Count >= 7) throw new StudioError("倒数日已满。");
                next["others"]!.AsArray().Add(goal);
            }
        }
        else throw new StudioError("不支持写入此组件。");
        if (!db.Save(next)) throw new StudioError("数据已变化，请刷新。");
        card?.StudioReload();
        if (id == "tasks") (board()?.Item("calendar") as NativeCard)?.StudioReload();
    }
}
