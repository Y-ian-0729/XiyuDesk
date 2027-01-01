using System.Text.Json;
using System.Drawing.Drawing2D;

namespace XiyuDesk;

internal sealed partial class NativeBoard : Panel
{
    private readonly WindowSettings settings;
    private readonly string? display;
    private readonly Action<string> route;
    private readonly Action updateRegion;
    private readonly Action writeError;
    private readonly Dictionary<string, NativeTile> tiles = [];
    private readonly Button? pin;
    private readonly FlowLayoutPanel? tools;
    private string? original;
    private bool paused, ready;
    internal bool Islands { get; }
    internal string? DisplayId => display;
    internal IEnumerable<string> Ids => tiles.Keys;
    internal Control? Item(string id) => tiles.GetValueOrDefault(id)?.Item;
    internal bool ContainsId(string id) => tiles.ContainsKey(id);
    internal bool CanLeave => !Editing && tiles.Values.All(t => CanClose(t.Item));
    internal bool CanRemove(string id) => !tiles.TryGetValue(id, out var t) || CanClose(t.Item);
    private static bool CanClose(Control? item) => item switch
    {
        INativePanel panel => panel.CanLeave,
        NativeCard card => card.TrySave() && card.CanLeave,
        NativeApps apps => apps.CanLeave,
        NativeSessions sessions => sessions.CanLeave,
        NativeLibrary library => !library.Busy,
        NativeExtensions extensions => extensions.CanLeave,
        NativeSoftware software => software.CanLeave,
        NativeTutor tutor => tutor.CanLeave,
        NativeMusic music => music.CanLeave,
        _ => true
    };

    internal NativeBoard(WindowSettings settings, string? display, Action<string> route, Action updateRegion,
        Action writeError, bool islands, string? original)
    {
        this.settings = settings;
        this.display = display;
        this.route = route;
        this.updateRegion = updateRegion;
        this.writeError = writeError;
        this.original = original;
        Islands = islands;
        Dock = DockStyle.Fill;
        BackColor = Color.FromArgb(10, 23, 40);
        if (!Islands) return;
        tools = new FlowLayoutPanel { WrapContents = false, BackColor = Color.FromArgb(19, 39, 58) };
        tools.Controls.Add(NativeUi.Button("＋ 组件库", 98, () => route("widgets"), true));
        tools.Controls.Add(NativeUi.Button("项目总览", 90, () => route("overview")));
        pin = NativeUi.Button("固定到桌面", 104, () => route("pin"));
        tools.Controls.Add(pin);
        tools.Controls.Add(NativeUi.Button("返回主页", 90, () => route("home")));
    }

    internal void Start(NativeLayout? saved, IReadOnlySet<string> installed)
    {
        previousLayout = saved;
        InitScenes(saved, installed);
        if (tools != null) AddTile("bar", "汐屿     /     系统桌面", tools);
        if (Islands && saved != null)
        {
            foreach (var box in saved.Tiles)
            {
                if (box.Id != "bar" && (!installed.Contains(box.Id) || !NativeCatalog.Resident(box.Id))) continue;
                if (!ContainsId(box.Id)) route(box.Id);
                if (tiles.TryGetValue(box.Id, out var tile)) tile.StyleBox(box);
            }
        }
        ready = true;
        CleanGroups();
        Arrange();
        ScheduleScenes();
        if (Islands && (original == null || saved is not { Active: true })) Save(true);
    }

    // If verification is unavailable during boot, a missing package is not a
    // deletion request. Keep its geometry in the original slot until that
    // component can be mounted again. Never load code from a layout document.
    private NativeLayout? previousLayout;
    private NativeLayout PreserveUnavailable(NativeLayout next)
    {
        var prior = previousLayout;
        if (prior == null) return next;
        NativeBox[]? ReadSlot(int index) => index == prior.Current ? prior.Tiles : prior.Profiles?[index];
        NativeBox[] Merge(int index, NativeBox[] boxes)
        {
            var old = ReadSlot(index);
            if (old == null) return boxes;
            List<NativeBox>? merged = null;
            for (int i = 0; i < old.Length; i++)
            {
                var missing = old[i];
                if (missing.Id == "bar" || installed.Contains(missing.Id) || boxes.Any(x => x.Id == missing.Id)) continue;
                merged ??= [..boxes];
                merged.Insert(Math.Min(i, merged.Count), missing);
            }
            return merged?.ToArray() ?? boxes;
        }
        if (next.Profiles != null)
            for (int i = 0; i < next.Profiles.Length; i++)
                if (next.Profiles[i] is { } data) next.Profiles[i] = Merge(i, data);
        return next with { Tiles = Merge(next.Current, next.Tiles) };
    }

    internal void Save(bool active) => Persist(active);

    private bool Persist(bool active)
    {
        if (!Islands || !ready || applying || Disposing || IsDisposed) return false;
        if (Editing && active) { RefreshDesign(); return false; }
        var layout = PreserveUnavailable(Snapshot(active));
        try { original = settings.StoreNative(display, original, layout); previousLayout = layout; return true; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or System.Security.SecurityException or
            ArgumentException or InvalidDataException or JsonException) { writeError(); return false; }
    }

    internal void SetPaused(bool value)
    {
        if (paused == value) return;
        paused = value;
        if (sceneTimer != null) sceneTimer.Enabled = !paused && NeedSchedule;
        foreach (var tile in tiles.Values.ToArray()) Pause(tile.Item);
        if (!paused) CheckScenes();
    }

    private void Pause(Control item)
    {
        bool paused = this.paused || item.Parent is NativeTile { Suppressed: true };
        switch (item)
        {
            case INativePanel panel: panel.SetPaused(paused); break;
            case NativeCard card: card.SetPaused(paused); break;
            case NativeApps apps: apps.SetPaused(paused); break;
            case NativeSessions sessions: sessions.SetPaused(paused); break;
            case OverviewSurface surface: surface.SetPaused(paused); break;
            case NativeMonitor monitor: monitor.SetPaused(paused); break;
            case NativeExtensions extensions: extensions.SetPaused(paused); break;
            case NativeSoftware software: software.SetPaused(paused); break;
            case NativeTutor tutor: tutor.SetPaused(paused); break;
            case NativeMusic music: music.SetPaused(paused); break;
        }
    }

    internal Region IslandsRegion()
    {
        var region = new Region();
        region.MakeEmpty();
        foreach (var tile in tiles.Values)
        {
            if (tile.Suppressed) continue;
            if (tile.Region == null) { region.Union(tile.Bounds); continue; }
            using var shape = tile.Region.Clone();
            shape.Translate(tile.Left, tile.Top);
            region.Union(shape);
        }
        IncludeGuides(region);
        return region;
    }

    internal void SetPinned(bool value)
    {
        pinned = value;
        if (pin != null) pin.Text = value ? "还原窗口" : "固定到桌面";
    }

    protected override void OnSizeChanged(EventArgs e)
    {
        base.OnSizeChanged(e);
        if (ready) { Arrange(); CheckScenes(); }
    }
    private static bool LargePanel(string id) => id is "library" or "wallpaper" or "studio" or "market" or
        "crossScreen" or "live" or "archive" or "settings" or "playlist" || id.StartsWith("settings:", StringComparison.Ordinal);

    private Rectangle Preview(string id)
    {
        var size = id switch
        {
            "dock" => new Size(820, 154),
            _ when LargePanel(id) || id is "apps" or "organizer" => new(1120, 720),
            "explain" or "translation" => new(800, 670),
            _ when NativeCatalog.Resident(id) => new(590, 490),
            _ => ClientSize
        };
        var w = Math.Min(size.Width, Width);
        var h = Math.Min(size.Height, Height);
        return new((Width - w) / 2, (Height - h) / 2, w, h);
    }

    private void Arrange()
    {
        if (Width < 1 || Height < 1) return;
        foreach (var tile in tiles.Values)
        {
            var box = tile.Geometry;
            tile.Bounds = !Islands ? Preview(tile.Id) : Fit(tile, new Rectangle(
                (int)Math.Round(box.X * Width / 10000d), (int)Math.Round(box.Y * Height / 10000d),
                (int)Math.Round(box.W * Width / 10000d), (int)Math.Round(box.H * Height / 10000d)));
        }
        updateRegion();
    }

    private Rectangle Fit(NativeTile tile, Rectangle bounds)
    {
        var min = tile.Id switch
        {
            "bar" => new Size(414, 78),
            "designer" => new(356, 412),
            "scenes" => new(474, 372),
            "apps" or "organizer" => new(564, 445),
            _ when LargePanel(tile.Id) || tile.Id is "sessions" or "overview" or "monitor" => new(660, 470),
            "explain" or "translation" => new(322, 420),
            "dock" => new(410, 132),
            _ => new(322, 260)
        };
        int w = Math.Min(Width, tile.Id == "bar" ? min.Width : Math.Max(min.Width, bounds.Width));
        int h = Math.Min(Height, tile.Id == "bar" ? min.Height : Math.Max(min.Height, bounds.Height));
        return new(Math.Clamp(bounds.X, 0, Width - w), Math.Clamp(bounds.Y, 0, Height - h), w, h);
    }

    internal void MoveTile(string id, Rectangle bounds, bool finish)
    {
        if (!Islands || !tiles.TryGetValue(id, out var tile) || Width < 1 || Height < 1) return;
        if (tile.Locked) return;
        tile.Bounds = Fit(tile, bounds);
        updateRegion();
        if (!finish) return;
        tile.Geometry = Box(id, tile.Bounds) with { Form = tile.Geometry.Form };
        Save(true);
    }

    private NativeBox Box(string id, Rectangle r)
    {
        int Scale(int part, int whole) => (int)Math.Round(part * 10000d / Math.Max(whole, 1));
        int w = Math.Clamp(Scale(r.Width, Width), 1, 10000), h = Math.Clamp(Scale(r.Height, Height), 1, 10000);
        return new(id, Math.Clamp(Scale(r.X, Width), 0, 10000 - w), Math.Clamp(Scale(r.Y, Height), 0, 10000 - h), w, h);
    }

    internal void Raise(string id)
    {
        if (!tiles.TryGetValue(id, out var tile)) return;
        if (!Editing || !NativeCatalog.Resident(id)) tile.BringToFront();
        tiles.GetValueOrDefault("bar")?.BringToFront();
        if (Editing) tiles.GetValueOrDefault("designer")?.BringToFront();
    }

    private Rectangle FreeArea(NativeTile tile, Size size)
    {
        const int gap = 12;
        if (size.Width < 400)
        {
            size.Width = Math.Clamp((Width - gap * 5) / 4, 322, 396);
            size.Height = Math.Clamp((Height - 108 - 162 - gap) / 2, 260, 366);
        }
        var occupied = tiles.Values.Where(t => t.Id != "library").Select(t => t.Bounds).ToList();
        if (!tiles.ContainsKey("dock") && Height >= 780)
            occupied.Add(new((Width - 710) / 2, Height - 151, 710, 138));
        int top = Height < 480 ? 0 : 102;
        int best = int.MaxValue;
        Rectangle result = default;
        // Try the edges of existing cards. Cost depends on the number of
        // visible cards. If space is tight, minimize the overlap.
        var xs = new[] { Width - size.Width - gap, gap }.Concat(occupied.SelectMany(r =>
            new[] { r.Left - gap - size.Width, r.Right + gap })).Distinct().OrderDescending();
        var ys = new[] { top, Height - size.Height - gap }.Concat(occupied.Select(r => r.Bottom + gap)).Distinct().Order();
        foreach (var y in ys)
        foreach (var x in xs)
        {
            var candidate = Fit(tile, new(x, y, size.Width, size.Height));
            if (candidate.X != x || candidate.Y != y) continue;
            var outer = Rectangle.Inflate(candidate, gap, gap);
            int score = 0;
            foreach (var other in occupied)
            {
                var cut = Rectangle.Intersect(other, outer);
                score += cut.Width * cut.Height;
            }
            if (score >= best) continue;
            result = candidate;
            best = score;
            if (best == 0) return result;
        }
        if (!result.IsEmpty) return result;
        return Fit(tile, new(12, top, size.Width, size.Height));
    }

    internal void AddTile(string id, string title, Control content)
    {
        var tile = new NativeTile(this, id, title, content, () => route("close:" + id));
        var desired = id switch
        {
            "bar" => new Rectangle((Width - 414) / 2, 12, 414, 78),
            "designer" => new(Width - 406, 94, 394, Math.Clamp(Height - 107, 414, 824)),
            "scenes" => new(Width / 2 - 270, 100, 540, Math.Clamp(Height - 125, 400, 568)),
            "dock" => new((Width - 710) / 2, Height - 151, 710, 138),
            "explain" or "translation" => new(Width - 482, 115, 460, 544),
            "apps" or "organizer" => new(40, 102, 800, 510),
            _ when LargePanel(id) || id is "sessions" or "monitor" or "overview" =>
                new(Width / 12, 96, Width * 5 / 6, Height - 115),
            _ => new(12, 102, 366, 322)
        };
        tile.Bounds = !Islands ? Preview(tile.Id) : Fit(tile, desired);
        if (Islands && id != "bar" && NativeCatalog.Resident(id) && id != "dock")
            tile.Bounds = FreeArea(tile, desired.Size);
        tile.Geometry = Box(id, tile.Bounds);
        tiles.Add(id, tile);
        Controls.Add(tile);
        Raise(id);
        Pause(content);
        if (ready)
        {
            updateRegion();
            if (NativeCatalog.Resident(id)) Save(true);
            // A restored or transferred tile must not activate another screen.
            if (FindForm()?.ContainsFocus == true) content.Focus();
        }
    }

    internal void RemoveTile(string id)
    {
        if (id == "bar") return;
        if (drag?.ContainsKey(id) == true) FinishDrag(id);
        if (!tiles.Remove(id, out var tile)) return;
        if (id == "designer") EndDesign();
        tile.Dispose();
        if (NativeCatalog.Resident(id)) { selection.Remove(id); CleanGroups(); }
        updateRegion();
        if (NativeCatalog.Resident(id)) Save(true);
        if (id == "scenes") CheckScenes(true);
        else if (tile.Geometry.Style.VisibleWhen != null) ScheduleScenes();
    }

    private sealed partial class NativeTile : Panel
    {
        internal readonly string Id;
        internal readonly Control Item;
        internal NativeBox Geometry = null!;
        private readonly bool rounded;
        protected override void OnSizeChanged(EventArgs e)
        {
            base.OnSizeChanged(e);
            if (!rounded || Width < 30 || Height < 30) return;
            ShapeTile();
            Invalidate();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            if (!rounded || Id == "bar" || Width < 40) return;
            DrawEdge(e.Graphics);
            using var line = new Pen(Color.FromArgb(67, 106, 126), 2);
            e.Graphics.DrawLine(line, Width / 2 - 19, Height - 4, Width / 2 + 19, Height - 4);
        }

        internal NativeTile(NativeBoard board, string id, string title, Control item, Action close)
        {
            HostBoard = board;
            Id = id;
            Item = item;
            Padding = new(1, 1, 1, board.Islands && id != "bar" ? 8 : 1);
            rounded = board.Islands || NativeCatalog.Resident(id) || id == "library";
            BackColor = Color.FromArgb(20, 40, 56);
            if (!board.Islands && id is ("sessions" or "monitor" or "archive"))
            {
                item.Dock = DockStyle.Fill;
                Controls.Add(item);
                return;
            }
            var head = new Panel { Dock = DockStyle.Top, Height = 33, BackColor = NativeUi.Top };
            var grip = new Label
            {
                Text = (board.Islands ? "    ⠿    " : "   汐屿    /    ") + title, Dock = DockStyle.Fill,
                Font = NativeUi.Face,
                TextAlign = ContentAlignment.MiddleLeft, ForeColor = NativeUi.Accent,
                Cursor = board.Islands ? Cursors.SizeAll : Cursors.Default
            };
            head.Controls.Add(grip);
            Grip = grip;
            Header = head;
            if (id != "bar")
            {
                var back = NativeUi.Button(board.Islands ? "×" : "‹  返回主页", board.Islands ? 42 : 100, close);
                back.AccessibleName = board.Islands ? "关闭" + title : "返回主页";
                back.BackColor = NativeUi.Top;
                back.Dock = DockStyle.Right;
                head.Controls.Add(back);
            }
            item.Dock = DockStyle.Fill;
            Controls.Add(item);
            Controls.Add(head);
            if (!board.Islands) return;
            HookSurface = handle => Hook(handle, false);
            item.Enter += (_, _) => board.Raise(id);
            if (NativeCatalog.Resident(id))
            {
                item.MouseDown += (_, e) => { if (e.Button == MouseButtons.Left) board.Raise(id); };
                grip.MouseDoubleClick += (_, _) => { if (board.Editing) board.InspectGroup(id); };
            }
            Hook(grip, false);
            if (id == "bar") return;
            Cursor = Cursors.SizeNWSE;
            item.Cursor = Cursors.Default;
            Hook(this, true);

            void Hook(Control handle, bool resize)
            {
                Point? start = null;
                Rectangle before = default;
                handle.MouseDown += (_, e) =>
                {
                    if (e.Button != MouseButtons.Left) return;
                    if (!board.StartDrag(id, resize)) return;
                    board.Raise(id);
                    start = MousePosition;
                    before = Bounds;
                    handle.Capture = true;
                };
                handle.MouseMove += (_, _) =>
                {
                    if (start is not Point anchor || !handle.Capture) return;
                    var delta = MousePosition - (Size)anchor;
                    var next = before;
                    if (resize) next.Size += (Size)delta;
                    else next.Offset(delta);
                    board.DragTo(id, next, resize);
                };
                handle.MouseUp += (_, _) => handle.Capture = false;
                handle.MouseCaptureChanged += (_, _) =>
                {
                    if (start == null || handle.Capture || IsDisposed || Disposing) return;
                    start = null;
                    board.FinishDrag(id);
                };
            }
        }
    }
}

internal static class NativeUi
{
    internal static readonly Font Face = new("Microsoft YaHei UI", 14, FontStyle.Regular, GraphicsUnit.Pixel);
    internal static readonly Color Top = Color.FromArgb(19, 39, 58);
    internal static readonly Color Accent = Color.FromArgb(110, 233, 209);
    internal static Button Button(string title, int width, Action action, bool bright = false)
    {
        var button = new Button
        {
            Text = title, Width = width, Height = 34, Font = Face, FlatStyle = FlatStyle.Flat, Cursor = Cursors.Hand,
            BackColor = bright ? Accent : Color.FromArgb(31, 55, 74),
            ForeColor = bright ? Top : Color.White, UseMnemonic = false
        };
        button.FlatAppearance.BorderSize = 0;
        button.Click += (_, _) => action();
        return button;
    }
}
