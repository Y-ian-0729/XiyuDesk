using System.Text.Json;

namespace XiyuDesk;

internal sealed partial class NativeCard
{
    // Observe committed deadlines using the same cross-screen notification as
    // the focus card. A switch may remove the source card from this desktop.
    internal static Action WatchDeadline(WindowSettings settings, Action<long> report)
    {
        var peers = Groups.GetOrCreateValue(settings);
        void Read(NativeCardStore? store)
        {
            var value = FocusClock.Read(store?.Current, Now);
            report(value.Rest ? 0 : value.Until);
        }
        void Saved(NativeCard card) { if (card.id == "focus") Read(card.store); }
        try
        {
            var initial = new NativeCardStore(settings, "clock");
            initial.Load();
            Read(initial);
        }
        catch (Exception e) when (NativeCardStore.DataError(e)) { report(0); }
        peers.Saved += Saved;
        return () => peers.Saved -= Saved;
    }
}

internal sealed partial class NativeSessions
{
    internal bool SceneRunning => channel?.Running == true || projects.Any(p => p.Busy || p.State == 1);
    internal bool SceneWaiting => channel?.First != null || channel?.PendingInput == true || projects.Any(p => p.State == 0);
}

internal sealed partial class NativeBoard
{
    private static readonly string[] SceneNames = ["日常", "专注", "项目"];
    private static readonly string[] Triggers = [
        "指定时段", "周一至周五", "周末", "正在专注", "项目执行中", "项目待处理",
        "宽屏 ≥ 1.9", "窄屏 ≤ 1.4", "夜间 19–7 时", "白天 7–19 时", "无项目执行", "非专注时段"
    ];
    private readonly NativeBox[]?[] profiles = new NativeBox[]?[3];
    private NativeRule[] switches = [];
    private int current, manual, hold = -1;
    private bool applying, pinned;
    private long focusUntil;
    private Action? unwatchFocus;
    private bool switching;
    private System.Windows.Forms.Timer? sceneTimer;
    private readonly HashSet<string> installed = [];
    internal bool Editing => editStart != null;
    internal int ActiveScene => current;
    internal event Action<int>? SceneChanged;
    internal NativeBox? Placement(string id) => tiles.GetValueOrDefault(id)?.Geometry;
    private IEnumerable<NativeTile> Residents => Controls.OfType<NativeTile>().Where(t => NativeCatalog.Resident(t.Id));
    private NativeBox[] SnapshotTiles() => Controls.OfType<NativeTile>().Reverse()
        .Where(t => t.Id == "bar" || NativeCatalog.Resident(t.Id)).Select(t => t.Geometry).ToArray();

    internal void SetInstalled(IEnumerable<string> ids)
    {
        installed.Clear();
        installed.UnionWith(ids);
        if (ready) ScheduleScenes();
    }

    private void InitScenes(NativeLayout? state, IReadOnlySet<string> ids)
    {
        SetInstalled(ids);
        if (!Islands || state == null) return;
        current = state.Current;
        manual = state.Manual;
        if (state.Profiles != null) state.Profiles.CopyTo(profiles, 0);
        switches = state.Switches ?? [];
    }

    private NativeLayout Snapshot(bool active)
    {
        var copy = (NativeBox[]?[])profiles.Clone();
        copy[current] = null;
        return new(1, active, SnapshotTiles())
        {
            Profiles = copy.Any(v => v != null) ? copy : null,
            Switches = switches.Length == 0 ? null : switches,
            Current = current, Manual = manual
        };
    }

    private NativeSituation Situation()
    {
        var session = Item("sessions") as NativeSessions;
        return new(DateTime.Now, Width, Height, focusUntil > DateTimeOffset.Now.ToUnixTimeMilliseconds(),
            session?.SceneRunning == true, session?.SceneWaiting == true);
    }

    private bool NeedSchedule => Islands && ((installed.Contains("scenes") && switches.Length > 0) ||
        installed.Contains("designer") && tiles.Values.Any(t => t.Geometry?.Style.VisibleWhen != null));

    private void ScheduleScenes()
    {
        if (!ready || applying || Disposing || IsDisposed) return;
        var observeFocus = Islands && installed.Contains("focus") &&
            (installed.Contains("scenes") && switches.Any(s => s.When == "focus") ||
             installed.Contains("designer") && tiles.Values.Any(t => t.Geometry?.Style.VisibleWhen is "focus" or "quiet"));
        if (observeFocus) unwatchFocus ??= NativeCard.WatchDeadline(settings, value => focusUntil = value);
        else if (unwatchFocus != null) { unwatchFocus(); unwatchFocus = null; focusUntil = 0; }
        if (sceneTimer == null && NeedSchedule)
        {
            sceneTimer = new() { Interval = 1500 };
            sceneTimer.Tick += (_, _) => CheckScenes();
        }
        if (sceneTimer != null) sceneTimer.Enabled = !paused && NeedSchedule;
        CheckScenes();
    }

    private int Matched(NativeSituation state) => !installed.Contains("scenes") ? -1 :
        Array.FindIndex(switches, r => state.Matches(r.When, r.Start, r.End));

    private bool TextInput => tiles.Values.Any(t => t.ContainsFocus && FocusInText(t));
    private static bool FocusInText(Control c) => c is TextBoxBase or UpDownBase or DateTimePicker or ComboBox ||
        c.Controls.Cast<Control>().Any(child => child.ContainsFocus && FocusInText(child));
    private void CheckScenes(bool force = false)
    {
        if (!Islands || !ready || applying || Disposing || IsDisposed || paused || drag != null || switching) return;
        if (!force && !NeedSchedule && !tiles.Values.Any(t => t.Suppressed)) return;
        var state = Situation();
        if (!Editing && installed.Contains("scenes") && !ContainsId("scenes") && !ContainsId("library") &&
            !ContainsId("market") && !ContainsId("studio") && !ContainsId("wallpaper") &&
            !ContainsId("settings") && !ContainsId("playlist") && !ContainsId("crossScreen") && !TextInput)
        {
            int match = Matched(state);
            if (hold != match) hold = -1;
            int target = match < 0 || hold == match ? manual : switches[match].Slot;
            if (target != current && SwitchTo(target, false)) return;
        }
        ApplyConditions(state);
    }

    private void ApplyConditions(NativeSituation state)
    {
        bool changed = false;
        foreach (var tile in Residents.ToArray())
        {
            var s = tile.Geometry.Style;
            bool hide = installed.Contains("designer") && (!Editing || preview) && !state.Matches(s.VisibleWhen, s.FromMinute ?? 0, s.ToMinute ?? 0);
            if (tile.Suppressed == hide || (hide && (tile.ContainsFocus && FocusInText(tile) || !CanClose(tile.Item)))) continue;
            tile.Suppressed = hide;
            tile.Visible = !hide;
            Pause(tile.Item);
            changed = true;
        }
        if (changed) updateRegion();
    }

    internal bool SwitchScene(int slot) => SwitchTo(slot, true);

    private bool SwitchTo(int slot, bool user)
    {
        if (!Islands || !ready || applying || Editing || switching || drag != null ||
            slot is < 0 or > 2 || !installed.Contains("scenes")) return false;
        switching = true;
        try
        {
            int old = current, defaultSlot = manual, oldHold = hold;
            var originalSlot = profiles[slot];
            if (current != slot)
            {
                var before = SnapshotTiles();
                if (!ReplaceCards(originalSlot ?? before)) return false;
                profiles[current] = before;
                profiles[slot] = null;
                current = slot;
            }
            if (user) { manual = slot; hold = Matched(Situation()); }
            bool saved = Persist(true);
            if (!saved)
            {
                if (current != old)
                {
                    ReplaceCards(profiles[old]!);
                    profiles[old] = null;
                    profiles[slot] = originalSlot;
                    current = old;
                }
                manual = defaultSlot;
                hold = oldHold;
            }
            ScheduleScenes();
            ApplyConditions(Situation());
            if (saved) SceneChanged?.Invoke(current);
            return saved;
        }
        finally { switching = false; }
    }

    // Apply geometry without remounting shared cards. Never destroy a draft,
    // confirmation, pending command, or playing audio to satisfy a rule.
    private bool ReplaceCards(NativeBox[] boxes)
    {
        if (applying || !NativeLayout.Check(boxes)) return false;
        var keep = boxes.Where(b => installed.Contains(b.Id) || b.Id == "bar").ToArray();
        var remove = Residents.Where(t => !keep.Any(b => b.Id == t.Id)).ToArray();
        if (remove.Any(t => !CanClose(t.Item))) return false;
        applying = true;
        var old = tiles.Keys.ToHashSet();
        SuspendLayout();
        try
        {
            foreach (var box in keep)
            {
                if (!ContainsId(box.Id)) route(box.Id);
                if (!ContainsId(box.Id))
                {
                    foreach (var id in tiles.Keys.Except(old).ToArray()) RemoveTile(id);
                    return false;
                }
            }
            foreach (var t in remove) RemoveTile(t.Id);
            foreach (var box in keep)
            {
                var tile = tiles[box.Id];
                tile.StyleBox(box);
                tile.BringToFront();
            }
            foreach (var panel in Controls.OfType<NativeTile>().Where(t => !NativeCatalog.Resident(t.Id)).Reverse().ToArray())
                panel.BringToFront();
            tiles.GetValueOrDefault("bar")?.BringToFront();
            Arrange();
        }
        finally { applying = false; ResumeLayout(); }
        CleanGroups();
        return true;
    }

    // Layout exports never include local paths, extension IDs, app bindings,
    // DSH state or screen identity. Keep the original web theme vocabulary.
    private static string? WebName(string id) => id switch
    {
        "moyi" => "moyiWrite", "kmp" => "kmpCards", "explain" => "kmpAsk",
        "calendar" or "tasks" or "notes" or "countdown" or "focus" or "resources" or
        "weather" or "dock" or "music" => id,
        _ => null
    };

    internal JsonElement CaptureTheme()
    {
        var frames = new Dictionary<string, int[]>();
        var forms = new Dictionary<string, NativeStyle>();
        var groupMap = new Dictionary<int, HashSet<string>>();
        var boxes = SnapshotTiles().Where(b => WebName(b.Id) != null).ToArray();
        foreach (var box in boxes)
        {
            int child = 0;
            foreach (var id in box.Style.Groups)
            {
                if (!groupMap.TryGetValue(id, out var set)) groupMap[id] = set = [];
                set.Add(child == 0 ? box.Id : "#" + child);
                child = id;
            }
        }
        int level = 0;
        foreach (var box in boxes)
        {
            var id = WebName(box.Id)!;
            int w = Math.Max(100, box.W), h = Math.Max(100, box.H);
            frames[id] = [Math.Min(10000 - w, box.X), Math.Min(10000 - h, box.Y), w, h];
            forms[id] = box.Style.WithGroups(box.Style.Groups.Where(g => groupMap[g].Count >= 2).ToArray()) with { Level = ++level };
        }
        return JsonSerializer.SerializeToElement(new { frames = new { home = frames }, forms = new { home = forms } }, NativeLayout.Options);
    }

    internal bool ApplyTheme(JsonElement profile)
    {
        if (!Islands || !ready || Editing || drag != null || applying || profile.ValueKind != JsonValueKind.Object) return false;
        try
        {
            if (!profile.TryGetProperty("frames", out var pages) || !pages.TryGetProperty("home", out var frames)) return true;
            JsonElement forms = default;
            if (profile.TryGetProperty("forms", out var all)) all.TryGetProperty("home", out forms);
            var next = SnapshotTiles().ToList();
            foreach (var key in NativeCatalog.Titles.Keys)
            {
                string? mapped = WebName(key);
                if (mapped == null || !installed.Contains(key) || !frames.TryGetProperty(mapped, out var rect)) continue;
                next.RemoveAll(b => b.Id == key);
                if (rect.ValueKind == JsonValueKind.Number && rect.GetInt32() == 0) continue;
                if (rect.GetArrayLength() != 4) return false;
                var box = new NativeBox(key, rect[0].GetInt32(), rect[1].GetInt32(), rect[2].GetInt32(), rect[3].GetInt32());
                if (forms.ValueKind == JsonValueKind.Object && forms.TryGetProperty(mapped, out var f))
                    box = box with { Form = f.Deserialize<NativeStyle>(NativeLayout.Options) ?? throw new InvalidDataException() };
                if (!box.Valid) return false;
                next.Add(box);
            }
            var before = SnapshotTiles();
            if (!ReplaceCards(next.OrderBy(b => b.Style.Level ?? 0).ToArray())) return false;
            if (!Persist(true)) { ReplaceCards(before); ApplyConditions(Situation()); return false; }
            ScheduleScenes();
            return true;
        }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException or InvalidDataException or
            FormatException or OverflowException or ArgumentException or IndexOutOfRangeException) { return false; }
    }

    internal bool PlaceCopy(NativeBox source)
    {
        if (!Islands || !ready || Editing || drag != null || applying || !source.Valid || !NativeCatalog.Resident(source.Id) ||
            !tiles.TryGetValue(source.Id, out var tile) || tile.Locked) return false;
        var before = SnapshotTiles();
        tile.StyleBox(source with { Form = source.Form == null ? null : source.Style.WithGroups([]) with { Level = null } });
        CleanGroups();
        Arrange();
        bool ok = Persist(true);
        if (!ok) ReplaceCards(before);
        ScheduleScenes();
        return ok;
    }

    internal bool ConfigureTile(string id, string? size, string? position, string? shape, string? fit, int? scale, string? aspect)
    {
        if (!Islands || Editing || drag != null || applying || !NativeCatalog.Resident(id) || !tiles.TryGetValue(id, out var tile) || tile.Locked) return false;
        var style = tile.Geometry.Style;
        int? ratio = aspect switch
        {
            null => style.Ratio, "free" => null,
            "lock" => (int)Math.Round(tile.Width * 10000d / Math.Max(1, tile.Height)),
            _ => int.TryParse(aspect, out int r) ? r : 0
        };
        style = style with { Shape = shape ?? style.Shape, Fit = fit ?? style.Fit, Zoom = scale ?? style.Zoom, Ratio = ratio };
        if (!style.Valid || size is not (null or "compact" or "standard" or "wide" or "large") ||
            position is not (null or "tl" or "t" or "tr" or "l" or "c" or "r" or "bl" or "b" or "br")) return false;
        var bounds = tile.Bounds;
        bounds.Size = size switch
        {
            "compact" => new(322, 260), "standard" => new(386, 316),
            "wide" => new(636, 306), "large" => new(630, 478), _ => bounds.Size
        };
        if (shape == "circle") bounds.Height = bounds.Width;
        else if (ratio is > 0) bounds.Height = (int)Math.Round(bounds.Width * 10000d / ratio.Value);
        if (position != null)
        {
            bounds.X = position.Contains('l') ? 12 : position.Contains('r') ? Width - bounds.Width - 12 : (Width - bounds.Width) / 2;
            bounds.Y = position.Contains('t') ? 12 : position.Contains('b') ? Height - bounds.Height - 12 : (Height - bounds.Height) / 2;
        }
        var before = tile.Geometry;
        tile.Bounds = Fit(tile, bounds);
        tile.StyleBox(Box(id, tile.Bounds) with { Form = style });
        if (!Persist(true)) { tile.StyleBox(before); Arrange(); return false; }
        updateRegion();
        return true;
    }

    private static ComboBox Picker(IEnumerable<string> names, int width)
    {
        var combo = new ComboBox { Width = width, DropDownStyle = ComboBoxStyle.DropDownList,
            Font = NativeUi.Face, BackColor = NativeUi.Top, ForeColor = Color.White, FlatStyle = FlatStyle.Flat };
        combo.Items.AddRange(names.Cast<object>().ToArray());
        combo.SelectedIndex = 0;
        return combo;
    }

    private static DateTimePicker TimePicker(int hour) => new()
    {
        Width = 92, Format = DateTimePickerFormat.Custom, CustomFormat = "HH:mm",
        ShowUpDown = true, Value = DateTime.Today.AddHours(hour), Font = NativeUi.Face
    };
    private static int Minute(DateTimePicker time) => time.Value.Hour * 60 + time.Value.Minute;
    private static string Time(int minute) => $"{minute / 60:D2}:{minute % 60:D2}";

    internal void OpenScenes()
    {
        if (!Islands || !installed.Contains("scenes") || applying || Editing) return;
        if (ContainsId("scenes")) { Raise("scenes"); return; }
        var panel = new Panel { BackColor = BackColor, ForeColor = Color.White, Padding = new(14) };
        var bar = new FlowLayoutPanel { Height = 42, Dock = DockStyle.Top };
        var note = new Label { Dock = DockStyle.Top, Height = 39, ForeColor = NativeUi.Accent, TextAlign = ContentAlignment.MiddleLeft };
        var list = new ListBox { BackColor = NativeUi.Top, BorderStyle = BorderStyle.None, ForeColor = Color.White,
            Dock = DockStyle.Fill, Font = NativeUi.Face, IntegralHeight = false, AccessibleName = "按优先级排序的切换规则" };
        var bottom = new FlowLayoutPanel { Height = 125, Dock = DockStyle.Bottom };
        var when = Picker(Triggers.Take(9), 140);
        var destination = Picker(SceneNames, 76);
        var start = TimePicker(8);
        var end = TimePicker(18);
        void Redraw(int index = -1, string? message = null)
        {
            list.Items.Clear();
            for (int i = 0; i < switches.Length; i++)
            {
                var rule = switches[i];
                string key = rule.When == "time" ? Time(rule.Start) + " – " + Time(rule.End) :
                    Triggers[Array.IndexOf(NativeRule.Conditions, rule.When)];
                list.Items.Add($"  {i + 1}     {key}      →      {SceneNames[rule.Slot]}");
            }
            if (index >= 0 && index < list.Items.Count) list.SelectedIndex = index;
            note.Text = message ?? $"当前 · {SceneNames[current]}     手选 · {SceneNames[manual]}     已启用 {switches.Length} / 6 条规则";
            for (int i = 0; i < 3; i++)
            {
                bar.Controls[i].ForeColor = current == i ? NativeUi.Top : Color.White;
                bar.Controls[i].BackColor = current == i ? NativeUi.Accent : Color.FromArgb(31, 55, 74);
            }
        }
        foreach (var slot in Enumerable.Range(0, 3))
            bar.Controls.Add(NativeUi.Button(SceneNames[slot], 80, () =>
            {
                if (SwitchScene(slot)) { Raise("scenes"); Redraw(); }
                else Redraw(-1, "请先处理未保存的草稿或正在播放的音乐。");
            }));
        bar.Controls.Add(NativeUi.Button("恢复自动", 102, () =>
        {
            hold = -1;
            int match = Matched(Situation());
            bool ok = SwitchTo(match < 0 ? manual : switches[match].Slot, false);
            Redraw(-1, ok ? null : "请先处理草稿或正在执行的操作。");
        }));
        void Edit(string action)
        {
            int i = list.SelectedIndex;
            if (action != "add" && i < 0) { note.Text = "请先选择一条规则。"; return; }
            var copy = switches.ToList();
            if (action is "add" or "update")
            {
                var rule = new NativeRule(NativeRule.Conditions[when.SelectedIndex], destination.SelectedIndex,
                    Minute(start), Minute(end));
                if (!rule.Valid) { note.Text = "时段起止时间不能相同。"; return; }
                if (action == "update") copy[i] = rule;
                else
                {
                    if (copy.Count == 6) { note.Text = "最多保留六条规则。"; return; }
                    i = copy.Count;
                    copy.Add(rule);
                }
            }
            else if (action == "delete") copy.RemoveAt(i);
            else
            {
                int to = i + (action == "up" ? -1 : 1);
                if (to < 0 || to >= copy.Count) return;
                (copy[to], copy[i]) = (copy[i], copy[to]);
                i = to;
            }
            var previous = switches;
            switches = copy.ToArray();
            if (!Persist(true))
            {
                switches = previous;
                Redraw(-1, "规则未保存，已还原。");
                return;
            }
            hold = -1;
            ScheduleScenes();
            Redraw(i, "已更新，关闭面板后按首个匹配条件切换。");
        }
        when.SelectedIndexChanged += (_, _) => start.Enabled = end.Enabled = when.SelectedIndex == 0;
        list.SelectedIndexChanged += (_, _) =>
        {
            int index = list.SelectedIndex;
            if (index < 0 || index >= switches.Length) return;
            var rule = switches[index];
            when.SelectedIndex = Array.IndexOf(NativeRule.Conditions, rule.When);
            destination.SelectedIndex = rule.Slot;
            start.Value = DateTime.Today.AddMinutes(rule.Start);
            end.Value = DateTime.Today.AddMinutes(rule.End);
        };
        bottom.Controls.AddRange([when, destination, start, end]);
        bottom.SetFlowBreak(end, true);
        foreach (var (id, text) in new[] { ("add", "新增"), ("update", "修改"), ("up", "上移"), ("down", "下移"), ("delete", "删除") })
            bottom.Controls.Add(NativeUi.Button(text, 74, () => Edit(id), id == "add"));
        bottom.Controls.Add(new Label { Text = "首个匹配条件优先，可跨午夜。首次切换会复制当前布局。", ForeColor = Color.LightSteelBlue,
            Width = 422, Height = 39 });
        panel.Controls.AddRange([list, note, bar, bottom]);
        AddTile("scenes", "动态布局   /   本屏方案", panel);
        Redraw();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            unwatchFocus?.Invoke();
            unwatchFocus = null;
            sceneTimer?.Dispose();
            sceneTimer = null;
            HideGuides();
        }
        base.Dispose(disposing);
    }
}
