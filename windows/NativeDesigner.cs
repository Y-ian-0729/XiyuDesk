namespace XiyuDesk;

internal sealed partial class NativeBoard
{
    private NativeBox[]? editStart;
    private readonly HashSet<string> selection = [];
    private readonly Stack<int> path = new();
    private string? primary;
    private bool preview, continuous, restoring, multi, freeDrag;
    private readonly List<NativeBox[]> back = [], forward = [];
    private NativeBox[]? dragStart;
    private Dictionary<string, Rectangle>? drag;
    private Rectangle dragGroup;
    private Panel? lineX, lineY;
    private Point? marqueeStart;
    private Label? editHint;
    private Action? redraw;
    private NativeStyle? brush;
    private IEnumerable<NativeTile> Chosen => Residents.Where(t => selection.Contains(t.Id));
    private NativeTile? Primary => primary == null ? null : tiles.GetValueOrDefault(primary);
    private static bool Mutable(NativeTile t) => !t.Locked;
    private static Rectangle Union(IEnumerable<Rectangle> list) => list.Aggregate(Rectangle.Union);

    // Integer group IDs are local to one profile. A path goes from the
    // innermost group to the root, so entering a group reveals its children.
    private bool InScope(NativeTile tile) => path.Count == 0 || tile.Geometry.Style.Groups.Contains(path.Peek());
    private int Group(NativeTile tile)
    {
        var ids = tile.Geometry.Style.Groups;
        int n = path.Count == 0 ? ids.Length : Array.IndexOf(ids, path.Peek());
        return n <= 0 ? 0 : ids[n - 1];
    }
    private IEnumerable<NativeTile> Peers(NativeTile tile)
    {
        int group = Group(tile);
        return group == 0 ? [tile] : Residents.Where(t => Group(t) == group);
    }
    private void CleanGroups()
    {
        if (applying) return;
        var all = Residents.ToArray();
        var groups = new Dictionary<int, HashSet<string>>();
        foreach (var t in all)
        {
            string child = t.Id;
            foreach (var group in t.Geometry.Style.Groups)
            {
                if (!groups.TryGetValue(group, out var members)) groups[group] = members = [];
                members.Add(child);
                child = "#" + group;
            }
        }
        foreach (var t in all)
        {
            int[] before = t.Geometry.Style.Groups, remaining = before.Where(g => groups[g].Count >= 2).ToArray();
            if (before.Length != remaining.Length) t.UpdateStyle(t.Geometry.Style.WithGroups(remaining));
        }
        if (path.Any(id => !groups.TryGetValue(id, out var g) || g.Count < 2)) { path.Clear(); selection.Clear(); }
    }
    private void Pick(string id, bool add, bool keep = false)
    {
        if (!tiles.TryGetValue(id, out var tile) || !NativeCatalog.Resident(id)) return;
        if (!InScope(tile)) { path.Clear(); selection.Clear(); }
        bool remove = !keep && add && selection.Contains(id);
        if (!add && !(keep && selection.Contains(id))) selection.Clear();
        foreach (var peer in Peers(tile).ToArray())
            if (remove) selection.Remove(peer.Id); else selection.Add(peer.Id);
        primary = remove ? selection.LastOrDefault() : id;
        RefreshDesign();
    }
    private void InspectGroup(string id)
    {
        if (!tiles.TryGetValue(id, out var tile)) return;
        if (Group(tile) is not > 0) { Hint("当前是独立组件。"); return; }
        path.Push(Group(tile));
        Pick(id, false);
    }
    private void Ascend()
    {
        if (path.TryPop(out _) && Primary is { } tile) Pick(tile.Id, false);
        else { selection.Clear(); RefreshDesign(); }
    }
    private void Hint(string text)
    {
        if (editHint != null && !editHint.IsDisposed) editHint.Text = text;
    }
    private void RefreshDesign()
    {
        if (!Editing || restoring) return;
        selection.RemoveWhere(id => !tiles.ContainsKey(id));
        if (primary == null || !selection.Contains(primary)) primary = selection.LastOrDefault();
        foreach (var t in Residents.ToArray()) t.Highlight(!preview && selection.Contains(t.Id), t.Id == primary);
        redraw?.Invoke();
    }
    private void Remember(NativeBox[] before)
    {
        if (!Editing || restoring || before.SequenceEqual(SnapshotTiles())) return;
        if (back.Count == 48) back.RemoveAt(0);
        back.Add(before);
        forward.Clear();
    }
    private bool Restore(NativeBox[] boxes)
    {
        restoring = true;
        try
        {
            if (!ReplaceCards(boxes)) return false;
            path.Clear();
            CleanGroups();
            ApplyConditions(Situation());
            Raise("designer");
            return true;
        }
        finally { restoring = false; }
    }
    private void Undo(bool redo)
    {
        var from = redo ? forward : back;
        if (from.Count == 0) return;
        var before = SnapshotTiles();
        if (!Restore(from[^1])) { Hint("请先处理未保存内容。"); return; }
        from.RemoveAt(from.Count - 1);
        (redo ? back : forward).Add(before);
        RefreshDesign();
    }

    private void Alter(Action change)
    {
        if (preview || !Editing || drag != null) return;
        var before = SnapshotTiles();
        change();
        Remember(before);
        updateRegion();
        RefreshDesign();
    }
    private void Combine(bool release)
    {
        var selected = Chosen.ToArray();
        if (release)
        {
            foreach (var t in selected)
            {
                int group = Group(t);
                if (group == 0) continue;
                t.UpdateStyle(t.Geometry.Style.WithGroups(t.Geometry.Style.Groups.Where(id => id != group).ToArray()));
            }
            CleanGroups();
            return;
        }
        if (Units().Length < 2) { Hint("请至少选择两个独立组件或分组。"); return; }
        if (selected.Any(t => t.Geometry.Style.Groups.Length >= 8)) { Hint("组合最多嵌套八层。"); return; }
        var used = Residents.SelectMany(t => t.Geometry.Style.Groups).ToHashSet();
        var id = Enumerable.Range(1, 47).FirstOrDefault(x => !used.Contains(x));
        if (id == 0) { Hint("没有可用组号。"); return; }
        foreach (var t in selected)
        {
            var groups = t.Geometry.Style.Groups.ToList();
            groups.Insert(groups.Count - path.Count, id);
            t.UpdateStyle(t.Geometry.Style.WithGroups(groups.ToArray()));
        }
        CleanGroups();
    }

    private sealed record Unit(NativeTile[] Members, Rectangle Area);
    private Unit[] Units() => Chosen.GroupBy(t => Group(t) == 0 ? t.Id : "#" + Group(t))
        .Select(g => new Unit(g.ToArray(), Union(g.Select(t => t.Bounds)))).ToArray();

    private void Layer(string mode)
    {
        if (selection.Count == 0) return;
        var sequence = Residents.ToList();
        if (mode is "front" or "back")
            sequence = sequence.OrderBy(t => selection.Contains(t.Id) == (mode == "front") ? 0 : 1).ToList();
        else
        {
            bool up = mode == "up";
            if (!up) sequence.Reverse();
            for (int i = 1; i < sequence.Count; i++)
                if (selection.Contains(sequence[i].Id) && !selection.Contains(sequence[i - 1].Id))
                    (sequence[i - 1], sequence[i]) = (sequence[i], sequence[i - 1]);
            if (!up) sequence.Reverse();
        }
        foreach (var tile in sequence.AsEnumerable().Reverse()) tile.BringToFront();
        tiles.GetValueOrDefault("bar")?.BringToFront();
        Raise("designer");
    }

    private void CommitPositions(Dictionary<NativeTile, Rectangle> changes)
    {
        if (changes.Count == 0) return;
        if (changes.Keys.Any(t => t.Locked))
        { Hint("选区包含锁定项。"); return; }
        if (changes.Any(e => Fit(e.Key, e.Value) != e.Value))
        { Hint("位置或尺寸超出可用范围，原布局已保留。"); return; }
        foreach (var (tile, area) in changes)
        {
            tile.Bounds = area;
            tile.Geometry = Box(tile.Id, area) with { Form = tile.Geometry.Form };
        }
    }
    private void ArrangeSelection(string mode)
    {
        if (Primary == null) return;
        var selected = Units();
        if (mode is "width" or "height" or "size")
        {
            if (selected.Any(unit => unit.Members.Length != 1)) { Hint("请先进入组，或解除组合。"); return; }
            var changes = new Dictionary<NativeTile, Rectangle>();
            foreach (var tile in Chosen)
            {
                var r = tile.Bounds;
                if (mode != "height") r.Width = Primary.Width;
                if (mode != "width") r.Height = Primary.Height;
                if (tile.Geometry.Style.Ratio is int ratio && Math.Abs(r.Width - r.Height * ratio / 10000d) > 1)
                { Hint("统一尺寸与组件比例冲突。"); return; }
                changes.Add(tile, r);
            }
            CommitPositions(changes);
            return;
        }
        bool horizontal = mode is "left" or "right" or "cx" or "dx";
        bool spread = mode is "dx" or "dy";
        if (selected.Length < (spread ? 3 : 2)) { Hint(spread ? "等距分布至少需要三项。" : "请至少选择两项。"); return; }
        var range = Union(selected.Select(u => u.Area));
        selected = selected.OrderBy(u => horizontal ? u.Area.Left : u.Area.Top).ToArray();
        var map = new Dictionary<NativeTile, Rectangle>();
        double cursor = horizontal ? range.Left : range.Top;
        double gap = ((horizontal ? range.Width : range.Height) - selected.Sum(u => horizontal ? u.Area.Width : u.Area.Height))
            / (double)(selected.Length - 1);
        foreach (var unit in selected)
        {
            Rectangle box = unit.Area;
            int delta = mode switch
            {
                "left" => range.Left - box.Left, "right" => range.Right - box.Right,
                "top" => range.Top - box.Top, "bottom" => range.Bottom - box.Bottom,
                "cx" => range.Left + (range.Width - box.Width) / 2 - box.Left,
                "cy" => range.Top + (range.Height - box.Height) / 2 - box.Top,
                _ => (int)Math.Round(cursor) - (horizontal ? box.Left : box.Top)
            };
            foreach (var tile in unit.Members)
            {
                var rect = tile.Bounds;
                rect.Offset(horizontal ? delta : 0, horizontal ? 0 : delta);
                map.Add(tile, rect);
            }
            cursor += (horizontal ? box.Width : box.Height) + gap;
        }
        CommitPositions(map);
    }

    private bool StartDrag(string id, bool resize)
    {
        if (drag != null || !tiles.TryGetValue(id, out var tile)) return false;
        if (NativeCatalog.Resident(id) && Editing)
        {
            if (preview) return false;
            bool add = multi || (ModifierKeys & (Keys.Shift | Keys.Control)) != 0;
            Pick(id, add, !add);
            if (!selection.Contains(id)) return false;
        }
        var group = NativeCatalog.Resident(id) ? (Editing ? Chosen : Peers(tile)).ToArray() : [tile];
        if (group.Any(t => t.Locked)) { Hint("请先解除位置锁定。"); return false; }
        if (Editing) dragStart = SnapshotTiles();
        drag = group.ToDictionary(t => t.Id, t => t.Bounds);
        dragGroup = Union(drag.Values);
        continuous = resize;
        return true;
    }
    private void DragTo(string id, Rectangle proposal, bool resize)
    {
        if (drag == null || !drag.TryGetValue(id, out var old)) return;
        bool allowSnap = Editing && !freeDrag && NativeCatalog.Resident(id) && (ModifierKeys & Keys.Alt) == 0;
        int dx = resize ? proposal.Width - old.Width : proposal.X - old.X;
        int dy = resize ? proposal.Height - old.Height : proposal.Y - old.Y;
        if (allowSnap)
        {
            var frame = dragGroup;
            if (resize) frame.Size += new Size(dx, dy); else frame.Offset(dx, dy);
            var others = Residents.Where(t => !drag.ContainsKey(t.Id)).Select(t => t.Bounds).Append(ClientRectangle).ToArray();
            int? gx = Snap(frame, others, resize, true, ref dx);
            int? gy = Snap(frame, others, resize, false, ref dy);
            Guides(gx, gy);
        }
        if (!resize)
        {
            dx = Math.Clamp(dx, -dragGroup.Left, Math.Max(-dragGroup.Left, Width - dragGroup.Right));
            dy = Math.Clamp(dy, -dragGroup.Top, Math.Max(-dragGroup.Top, Height - dragGroup.Bottom));
            foreach (var (key, at) in drag)
                if (tiles.TryGetValue(key, out var tile)) tile.Location = at.Location + new Size(dx, dy);
        }
        else if (drag.Count > 1)
        {
            double scale = Math.Abs(dx) >= Math.Abs(dy) ? 1 + dx / (double)old.Width : 1 + dy / (double)old.Height;
            double high = Math.Min((Width - dragGroup.Left) / (double)dragGroup.Width, (Height - dragGroup.Top) / (double)dragGroup.Height);
            double low = 0;
            foreach (var (key, at) in drag)
            {
                var min = Fit(tiles[key], Rectangle.Empty);
                low = Math.Max(low, Math.Max(min.Width / (double)at.Width, min.Height / (double)at.Height));
            }
            if (low > high) return;
            scale = Math.Clamp(scale, low, high);
            int Scale(int x) => (int)Math.Round(x * scale);
            foreach (var (key, at) in drag)
            {
                tiles[key].Bounds = Fit(tiles[key], new(dragGroup.Left + Scale(at.X - dragGroup.X),
                    dragGroup.Top + Scale(at.Y - dragGroup.Y), Scale(at.Width), Scale(at.Height)));
            }
        }
        else
        {
            var tile = tiles[id];
            var bounds = old;
            bounds.Size += new Size(dx, dy);
            int? ratio = tile.Geometry.Style.Ratio;
            if (tile.Geometry.Style.Shape == "circle") ratio = 10000;
            if (ratio == null && (ModifierKeys & Keys.Shift) != 0) ratio = (int)(old.Width * 10000d / old.Height);
            if (ratio is > 0)
            {
                if (Math.Abs(dx) >= Math.Abs(dy)) bounds.Height = (int)(bounds.Width * 10000d / ratio.Value);
                else bounds.Width = (int)(bounds.Height * ratio.Value / 10000d);
            }
            tile.Bounds = Fit(tile, bounds);
        }
        updateRegion();
    }
    private void FinishDrag(string id)
    {
        if (drag == null || IsDisposed || Disposing) return;
        foreach (var key in drag.Keys)
            if (tiles.TryGetValue(key, out var tile)) tile.Geometry = Box(key, tile.Bounds) with { Form = tile.Geometry.Form };
        drag = null;
        continuous = false;
        HideGuides();
        updateRegion();
        if (dragStart != null) { Remember(dragStart); dragStart = null; }
        Save(true);
    }

    private static int? Snap(Rectangle area, Rectangle[] targets, bool size, bool horizontal, ref int shift)
    {
        int Start(Rectangle r) => horizontal ? r.Left : r.Top;
        int Length(Rectangle r) => horizontal ? r.Width : r.Height;
        int End(Rectangle r) => Start(r) + Length(r);
        int Center(Rectangle r) => Start(r) + Length(r) / 2;
        int offset = 8, hit = 0;
        void Try(int a, int b)
        {
            if (Math.Abs(b - a) >= Math.Abs(offset)) return;
            offset = b - a; hit = b;
        }
        foreach (var r in targets)
        {
            if (size) Try(End(area), Start(area) + Length(r));
            foreach (var p in new[] { Start(r), End(r), Center(r) })
            {
                Try(End(area), p);
                if (!size) { Try(Start(area), p); Try(Center(area), p); }
            }
            if (!size)
                foreach (var other in targets)
                    if (End(r) + Length(area) <= Start(other))
                        Try(Start(area), (End(r) + Start(other) - Length(area)) / 2);
        }
        if (offset == 8) return null;
        shift += offset;
        return hit;
    }

    private void Guides(int? x, int? y)
    {
        Panel? Guide(Panel? line, int? pos, bool vertical)
        {
            if (pos == null) { if (line != null) line.Visible = false; return line; }
            if (line == null)
            {
                line = new Panel { BackColor = NativeUi.Accent, Enabled = false };
                Controls.Add(line);
            }
            line.Bounds = vertical ? new(pos.Value, 0, 1, Height) : new(0, pos.Value, Width, 1);
            line.Visible = true;
            line.BringToFront();
            return line;
        }
        lineX = Guide(lineX, x, true);
        lineY = Guide(lineY, y, false);
    }
    private void IncludeGuides(Region region)
    {
        if (lineX?.Visible == true) region.Union(lineX.Bounds);
        if (lineY?.Visible == true) region.Union(lineY.Bounds);
    }
    private void HideGuides()
    {
        lineX?.Dispose(); lineY?.Dispose();
        lineX = lineY = null;
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        base.OnMouseDown(e);
        if (Editing && !pinned && !preview && e.Button == MouseButtons.Left)
        { marqueeStart = e.Location; Capture = true; }
    }
    private Rectangle Marquee(Point p)
    {
        var a = marqueeStart ?? p;
        return Rectangle.FromLTRB(Math.Min(a.X, p.X), Math.Min(a.Y, p.Y), Math.Max(a.X, p.X), Math.Max(a.Y, p.Y));
    }
    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        if (marqueeStart != null) Invalidate();
    }
    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        if (marqueeStart == null) return;
        using var edge = new Pen(NativeUi.Accent, 2);
        e.Graphics.DrawRectangle(edge, Marquee(PointToClient(MousePosition)));
    }
    protected override void OnMouseUp(MouseEventArgs e)
    {
        base.OnMouseUp(e);
        if (marqueeStart == null) return;
        var r = Marquee(e.Location);
        marqueeStart = null;
        Capture = false;
        Invalidate();
        if ((ModifierKeys & (Keys.Control | Keys.Shift)) == 0) selection.Clear();
        foreach (var tile in Residents.Where(t => InScope(t) && t.Bounds.IntersectsWith(r)))
            foreach (var peer in Peers(tile)) selection.Add(peer.Id);
        RefreshDesign();
    }
    internal void OpenDesigner()
    {
        if (!Islands || applying || !installed.Contains("designer")) return;
        if (Editing) { Raise("designer"); return; }
        editStart = SnapshotTiles();
        ApplyConditions(Situation());
        var editor = BuildInspector();
        AddTile("designer", "布局设计   /   拖动组件标题", editor);
        if (Residents.FirstOrDefault() is { } first) Pick(first.Id, false);
        else RefreshDesign();
    }

    private void EndDesign()
    {
        if (!Editing) return;
        editStart = null;
        selection.Clear();
        back.Clear(); forward.Clear(); path.Clear();
        primary = null;
        editHint = null;
        redraw = null;
        preview = multi = freeDrag = false;
        foreach (var tile in Residents.ToArray()) tile.Highlight(false, false);
        Save(true);
        ScheduleScenes();
    }

    private void CompleteDesign(bool cancel)
    {
        if (!Editing || continuous || drag != null || editStart == null) return;
        if (cancel && !Restore(editStart)) { Hint("请先保存组件中的内容。"); return; }
        route("close:designer");
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
    {
        if (!Editing || TextInput) return base.ProcessCmdKey(ref msg, keyData);
        if (keyData == (Keys.Control | Keys.Enter)) { CompleteDesign(false); return true; }
        if (keyData == Keys.Escape)
        {
            if (path.Count > 0) Ascend(); else CompleteDesign(true);
            return true;
        }
        if (keyData == (Keys.Control | Keys.Z)) { Undo(false); return true; }
        if (keyData == (Keys.Control | Keys.Y)) { Undo(true); return true; }
        if (keyData == (Keys.Control | Keys.A)) { SelectAllCards(); return true; }
        if (keyData == (Keys.Control | Keys.G)) { Alter(() => Combine(false)); return true; }
        if (keyData == (Keys.Control | Keys.Shift | Keys.G)) { Alter(() => Combine(true)); return true; }
        if (keyData == Keys.K) { Alter(ToggleLock); return true; }
        if ((keyData & Keys.Control) != 0 && (keyData & Keys.KeyCode) is Keys.OemOpenBrackets or Keys.OemCloseBrackets)
        {
            var toTop = (keyData & Keys.KeyCode) == Keys.OemCloseBrackets;
            var edge = (keyData & Keys.Shift) != 0;
            Alter(() => Layer(toTop ? edge ? "front" : "up" : edge ? "back" : "down"));
            return true;
        }
        if ((keyData & Keys.KeyCode) is Keys.Up or Keys.Down or Keys.Left or Keys.Right)
        {
            int delta = (keyData & Keys.Shift) == 0 ? 1 : 10;
            int dx = (keyData & Keys.KeyCode) switch { Keys.Left => -delta, Keys.Right => delta, _ => 0 };
            int dy = (keyData & Keys.KeyCode) switch { Keys.Up => -delta, Keys.Down => delta, _ => 0 };
            Alter(() => CommitPositions(Chosen.ToDictionary(t => t, t => { var r = t.Bounds; r.Offset(dx, dy); return r; })));
            return true;
        }
        return base.ProcessCmdKey(ref msg, keyData);
    }

    private void ToggleLock()
    {
        bool locked = Chosen.Any(Mutable);
        foreach (var tile in Chosen.ToArray()) tile.UpdateStyle(tile.Geometry.Style with { Locked = locked });
    }

    private void SelectAllCards()
    {
        selection.Clear();
        selection.UnionWith(Residents.Where(InScope).Select(t => t.Id));
        RefreshDesign();
    }
}
