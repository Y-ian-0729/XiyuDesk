using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;
using static XiyuDesk.NativeCardStore;

namespace XiyuDesk;

// Native cards use ordinary Windows input controls only while editing. Static
// cards have no frame loop. The host owns mounting, resizing and the caption.
internal sealed partial class NativeCard : UserControl
{
    private readonly string id;
    private readonly WindowSettings settings;
    private readonly NativeCardStore? store;
    private readonly Uri root;
    private readonly string? token;
    private readonly Action details;
    private readonly System.Windows.Forms.Timer wake = new();
    private readonly Peers peers;
    private bool paused, running, disposed, unreadable, dirty, updating;
    private string? error;
    private TextBox? editor;
    private DateTimePicker? picker;

    // All sibling controls on a desktop share a settings instance and UI
    // thread. Changes propagate on commit, without a watcher or idle polling.
    private sealed class Peers
    {
        internal event Action<NativeCard>? Saved;
        internal event Action<DateOnly>? Picked;
        internal void Notify(NativeCard source) => Saved?.Invoke(source);
        internal void Pick(DateOnly date) => Picked?.Invoke(date);
    }
    private static readonly ConditionalWeakTable<WindowSettings, Peers> Groups = new();

    internal NativeCard(string id, WindowSettings settings, Uri root, string? token, Action details)
    {
        this.id = id;
        this.settings = settings;
        this.root = root;
        this.token = token;
        this.details = details;
        peers = Groups.GetOrCreateValue(settings);
        store = id switch
        {
            "tasks" or "calendar" => new(settings, "tasks"),
            "notes" or "countdown" or "weather" => new(settings, id),
            "focus" => new(settings, "clock"),
            _ => null
        };
        AutoScaleMode = AutoScaleMode.None;
        DoubleBuffered = true;
        ResizeRedraw = true;
        BackColor = Base;
        ForeColor = Ink;
        TabStop = true;
        wake.Tick += (_, _) => TickCard();
        peers.Saved += OnPeerSaved;
        if (id is "calendar" or "tasks") peers.Picked += OnDatePicked;
        ResizeCard();
        if (id is "notes" or "tasks") CreateEditor();
    }

    internal bool CanLeave => !dirty;
    internal event Action? WorkspaceSaved;

    internal bool TrySave()
    {
        if (dirty && id == "notes") SaveNotes(noteIndex);
        if (dirty && id != "notes")
        {
            error ??= "请先保存或按 Esc 取消";
            Invalidate();
        }
        return CanLeave;
    }

    internal void SetPaused(bool value)
    {
        paused = value;
        CheckActivity();
    }

    private void CheckActivity()
    {
        bool active = !disposed && !paused && Visible && IsHandleCreated;
        if (running == active) return;
        running = active;
        wake.Stop();
        if (!active)
        {
            if (dirty && id == "notes") TrySave();
            CancelWeather();
            ReleaseSampler();
            return;
        }
        if (store != null && !dirty) Reload();
        TickCard();
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        CheckActivity();
    }
    protected override void OnHandleDestroyed(EventArgs e)
    {
        base.OnHandleDestroyed(e);
        CheckActivity();
    }
    protected override void OnVisibleChanged(EventArgs e)
    {
        base.OnVisibleChanged(e);
        CheckActivity();
    }

    private void Schedule(long delay)
    {
        wake.Stop();
        if (!running) return;
        wake.Interval = (int)Math.Clamp(delay, 25L, int.MaxValue);
        wake.Start();
    }

    private void TickCard()
    {
        wake.Stop();
        if (!running || unreadable) return;
        switch (id)
        {
            case "notes":
                if (dirty) SaveNotes(noteIndex);
                return;
            case "resources": Sample(); return;
            case "weather": RefreshForecast(); return;
            case "focus": FocusAction("tick"); return;
            case "clock":
                Schedule(60000 - DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() % 60000);
                break;
            case "calendar": case "tasks": case "countdown":
                if (lastDay != Today)
                {
                    if (!dirty && selected == lastDay) OnDatePicked(Today);
                    lastDay = Today;
                }
                AtMidnight();
                break;
            case "moyi": case "moyiWrite": case "moyiReview": case "moyiMood":
            case "kmp": case "kmpCards": case "kmpReview":
                ReadPersonal();
                AtMidnight();
                break;
        }
        Invalidate();
    }

    private void AtMidnight() => Schedule((long)(DateTime.Today.AddDays(1) - DateTime.Now).TotalMilliseconds + 100);

    private void OnPeerSaved(NativeCard other)
    {
        if (!running || other == this || dirty) return;
        if (id == other.id || (id == "calendar" && other.id == "tasks"))
        {
            Reload();
            TickCard();
        }
    }

    private void Reload()
    {
        try
        {
            store!.Load();
            unreadable = false;
            error = null;
            if (id == "notes") ShowPage((int?)store.Current?["index"] ?? 0);
            if (id == "tasks") ArrangeTasks();
            if (id == "calendar") MarkDates();
            if (id == "focus") clock = FocusClock.Read(store.Current, Now);
            if (id == "weather") ReadPlace();
        }
        catch (Exception ex) when (DataError(ex))
        {
            unreadable = true;
            wake.Stop();
        }
        if (editor != null) editor.Visible = !unreadable;
        Invalidate();
    }

    private bool Commit(JsonObject data)
    {
        if (unreadable) return false;
        try
        {
            if (store!.Save(data))
            {
                dirty = id == "tasks" && editor!.TextLength > 0;
                error = null;
                peers.Notify(this);
                if (id == "focus") WorkspaceSaved?.Invoke();
                Invalidate();
                return true;
            }
            error = "内容已变更，未覆盖";
        }
        catch (Exception ex) when (DataError(ex)) { error = "保存失败，请重试"; }
        wake.Stop();
        Invalidate();
        return false;
    }

    private void CreateEditor()
    {
        var notes = id == "notes";
        editor = new TextBox
        {
            AccessibleName = notes ? "便签内容" : id == "tasks" ? "新待办" : "倒数日名称",
            PlaceholderText = notes ? "写点什么…" : id == "tasks" ? "添加待办，回车保存" : "输入目标名称",
            MaxLength = notes ? 3000 : id == "tasks" ? 100 : 32,
            BorderStyle = BorderStyle.None,
            ForeColor = Ink,
            BackColor = Panel,
            Font = body,
            Multiline = notes,
            AcceptsReturn = notes,
            ScrollBars = notes ? ScrollBars.Vertical : ScrollBars.None,
        };
        editor.TextChanged += (_, _) =>
        {
            if (updating) return;
            dirty = notes || id == "countdown" || editor.Text.Length != 0;
            error = null;
            if (notes) Schedule(400);
            Invalidate();
        };
        editor.KeyDown += (_, e) =>
        {
            if (e.KeyCode == Keys.Enter && (!notes || e.Control))
            {
                e.SuppressKeyPress = true;
                Command("save");
            }
            if (e.KeyCode == Keys.Escape && !notes)
            {
                e.SuppressKeyPress = true;
                Command("cancel");
            }
        };
        if (notes) editor.LostFocus += (_, _) => { if (!disposed && dirty) TrySave(); };
        Controls.Add(editor);
        PositionEditor();
    }

    private void PositionEditor()
    {
        if (editor == null) return;
        editor.Font = body;
        if (id == "notes") editor.Bounds = Box(14, 37, W - 28, H - 49);
        else
        {
            int y = id == "tasks" ? H - 21 : H / 2 - 12;
            editor.SetBounds(V(14), V(y) - editor.PreferredHeight / 2, V(W - (id == "tasks" ? 64 : 28)), editor.PreferredHeight);
        }
        if (picker != null)
        {
            picker.Font = body;
            picker.SetBounds(V(8), id == "tasks" ? V(2) : V(H - 21) - picker.PreferredHeight / 2,
                V(W - 106), picker.PreferredHeight);
        }
    }

    private void Command(string action, int value = 0)
    {
        if (disposed || paused) return;
        if (action == "details") { if (TrySave()) details(); return; }
        if (action == "reload")
        {
            if (store != null && !dirty) Reload();
            TickCard();
            return;
        }
        if (unreadable) return;
        switch (id)
        {
            case "notes":
                if (action == "cancel") { dirty = false; Reload(); }
                else SaveNotes(action == "page" ? value : noteIndex);
                break;
            case "tasks": TaskAction(action, value); break;
            case "calendar": CalendarAction(action, value); break;
            case "countdown": GoalAction(action); break;
            case "focus": FocusAction(action); break;
        }
        Invalidate();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !disposed)
        {
            if (dirty && id == "notes") TrySave();
            disposed = true;
            running = false;
            peers.Saved -= OnPeerSaved;
            peers.Picked -= OnDatePicked;
            wake.Dispose();
            CancelWeather();
            ReleaseSampler();
            DisposeFonts();
        }
        base.Dispose(disposing);
    }
}
