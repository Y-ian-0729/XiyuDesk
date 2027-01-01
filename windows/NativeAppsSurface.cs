using System.Drawing.Drawing2D;

namespace XiyuDesk;

internal sealed partial class NativeApps
{
    // Shared pointer capture keeps drags inside this card. External files and
    // drag payloads cannot be interpreted as application identifiers.
    private abstract class Surface : Control
    {
        protected readonly NativeApps owner;
        protected int cursor, hover = -1;
        private Point origin;
        private int pressed = -1;
        private string? startId;
        protected bool dragging;
        protected int U(int value) => owner.U(value);
        protected abstract int Count { get; }
        protected abstract int Hit(Point point);
        protected abstract string Key(int index);
        protected abstract void SelectItem(int index, Point point);
        protected virtual void Reveal(int index) => Invalidate();
        protected virtual int Step => 1;
        protected virtual int Page => 1;
        protected virtual void Hovering(Point point) { }
        protected virtual void Drop(Point point, string? id) { }
        protected virtual void Context(int index, Point point)
        {
            if (!owner.Organizer) owner.ItemMenu(this, Key(index), point);
        }

        protected Surface(NativeApps owner)
        {
            this.owner = owner;
            BackColor = Base;
            TabStop = true;
            SetStyle(ControlStyles.Selectable | ControlStyles.UserPaint | ControlStyles.ResizeRedraw |
                ControlStyles.AllPaintingInWmPaint, true);
        }
        protected override void OnGotFocus(EventArgs e) { base.OnGotFocus(e); Invalidate(); }
        protected override void OnLostFocus(EventArgs e) { base.OnLostFocus(e); Invalidate(); }
        protected override bool IsInputKey(Keys keyData) => (keyData & Keys.KeyCode) is Keys.Left or Keys.Right or
            Keys.Up or Keys.Down or Keys.PageUp or Keys.PageDown or Keys.Home or Keys.End || base.IsInputKey(keyData);
        protected override void OnKeyDown(KeyEventArgs e)
        {
            base.OnKeyDown(e);
            if (!owner.Active || Count == 0 || owner.editing) return;
            cursor = Math.Clamp(cursor, 0, Count - 1);
            int dest = e.KeyCode switch
            {
                Keys.Home => 0, Keys.End => Count - 1, Keys.Left => cursor - 1, Keys.Right => cursor + 1,
                Keys.Up => cursor - Step, Keys.Down => cursor + Step, Keys.PageDown => cursor + Page,
                Keys.PageUp => cursor - Page, _ => int.MinValue
            };
            e.SuppressKeyPress = true;
            if (dest != int.MinValue)
            {
                dest = Math.Clamp(dest, 0, Count - 1);
                if (e.Alt && this is AppDock && owner.Ready) owner.Place(Key(cursor), dest);
                cursor = dest;
                Reveal(cursor);
            }
            else if (e.KeyCode is Keys.Space or Keys.Enter) SelectItem(cursor, new Point(-1,-1));
            else if (e.KeyCode == Keys.Apps || (e.Shift && e.KeyCode == Keys.F10)) Context(cursor, new(0,0));
            else if (e.KeyCode == Keys.Delete && this is AppDock) owner.TogglePin(Key(cursor));
            else e.SuppressKeyPress = false;
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (!owner.Active || owner.editing || e.Clicks > 1) return;
            int i = Hit(e.Location);
            if (i < 0 || i >= Count) return;
            Focus();
            cursor = i;
            Invalidate();
            if (e.Button == MouseButtons.Right) Context(i, e.Location);
            else if (e.Button == MouseButtons.Left)
            {
                origin = e.Location;
                pressed = i;
                startId = Key(i);
                Capture = true;
            }
        }
        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            if (!owner.Active) return;
            int i = Hit(e.Location);
            if (pressed >= 0 && Math.Max(Math.Abs(e.X - origin.X), Math.Abs(e.Y - origin.Y)) >= U(6)) dragging = true;
            if (i != hover)
            {
                hover = i;
                Cursor = i < 0 ? Cursors.Default : Cursors.Hand;
                owner.tips.SetToolTip(this, i < 0 || dragging ? null : owner.Organizer ? owner.files[i].Name : owner.AppName(Key(i)));
                Invalidate();
            }
            Hovering(e.Location);
        }
        protected override void OnMouseUp(MouseEventArgs e)
        {
            int i = pressed;
            bool drag = dragging;
            string? id = startId;
            pressed = -1;
            dragging = false;
            Capture = false;
            base.OnMouseUp(e);
            if (!owner.Active || i < 0 || e.Button != MouseButtons.Left || owner.editing) return;
            if (drag && !owner.Organizer) Drop(e.Location, id);
            else if (!drag && i == Hit(e.Location) && i < Count && id == Key(i)) SelectItem(i, e.Location);
        }
        protected override void OnMouseCaptureChanged(EventArgs e)
        {
            base.OnMouseCaptureChanged(e);
            if (!Capture)
            {
                pressed = -1;
                dragging = false;
                owner.tray?.SetDrop(-1);
            }
        }
        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            hover = -1;
            Invalidate();
        }
    }

    private sealed class AppDock : Surface
    {
        private int drop = -1;
        private float pivot = -10f;
        protected override int Count => owner.pins.Length;
        protected override string Key(int index) => owner.pins[index];
        private int Pitch => Math.Max(1, Math.Min((Width - U(16)) / Math.Max(1, Count), Height * 4 / 5));
        private int Start => (Width - Pitch * Count) / 2;
        internal AppDock(NativeApps owner) : base(owner)
        {
            AccessibleName = "Dock · 拖动或按 Alt 加左右键排序，Delete 移除";
            DoubleBuffered = true;
        }
        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            DoubleBuffered = (long)Width * Height <= 900_000;
        }
        protected override int Hit(Point p)
        {
            if (!ClientRectangle.Contains(p) || p.X < Start || p.X >= Start + Pitch * Count) return -1;
            return (p.X - Start) / Pitch;
        }
        internal int Target(Point p) => !ClientRectangle.Contains(p) ? -1 : Math.Clamp((p.X - Start) / Pitch, 0, Count);
        internal void SetDrop(int index)
        {
            if (index == drop) return;
            drop = index;
            Invalidate();
        }
        internal void Stop()
        {
            hover = drop = -1;
            pivot = -10;
            Capture = false;
            if (!IsDisposed) Invalidate();
        }
        protected override void SelectItem(int index, Point point) => owner.Launch(Key(index));
        protected override void Hovering(Point point)
        {
            if (dragging) SetDrop(Target(point));
            float next = hover < 0 || dragging || SynthesizedMotionDisabled ? -10f :
                (point.X - Start) / (float)Pitch - .5f;
            if (Math.Abs(pivot - next) < .015f) return;
            pivot = next;
            Invalidate();
        }
        private bool SynthesizedMotionDisabled => owner.layout.Magnify == 0 || !SystemInformation.IsMenuAnimationEnabled;
        protected override void Drop(Point point, string? id)
        {
            int dest = Target(point);
            if (id != null && dest >= 0) owner.Place(id, dest);
        }
        protected override void OnMouseLeave(EventArgs e)
        {
            pivot = -10;
            base.OnMouseLeave(e);
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            int pitch = Pitch;
            int size = Math.Max(1, Math.Min(pitch * 74 / 100, Height * 55 / 100));
            int baseline = (Height + size) / 2 + U(4);
            var plate = new Rectangle(Start - U(6), Math.Max(1, baseline - size - U(10)), Count * pitch + U(12), size + U(20));
            Rect(g, Panel, plate, U(19));
            if (drop >= 0)
                Rect(g, Accent, new(Start + drop * pitch - 1, baseline - size, U(3), size), U(2));
            for (int i = 0; i < Count; i++)
            {
                float delta = Math.Abs(i - pivot);
                float strength = owner.layout.Magnify switch { 1 => .12f, 2 => .26f, 3 => .4f, _ => 0 };
                float lens = delta < 2 ? (1 + MathF.Cos(delta * MathF.PI / 2)) * strength / 2 : 0;
                int side = Math.Min(pitch, (int)Math.Round(size * (1 + lens)));
                int x = Start + pitch * i + pitch / 2;
                if (hover == i || (Focused && cursor == i))
                    Rect(g, Accent, new(x - U(5), baseline + U(4), U(10), U(3)), U(2));
                owner.DrawIcon(g, Key(i), new(x - side / 2, baseline - side, side, side));
            }
        }
    }

    private sealed class AppList : Surface
    {
        private int row = 1, columns = 1, rows = 1;
        private int Offset => owner.scroll.Value;
        protected override int Step => columns;
        protected override int Page => columns * rows;
        protected override int Count => owner.Organizer ? owner.files.Count : owner.results.Length;
        protected override string Key(int i) => owner.Organizer ? owner.files[i].Ids[0] : owner.results[i];
        internal AppList(NativeApps owner) : base(owner)
        {
            AccessibleName = owner.Organizer ? "桌面文件预览 · 按空格选择" : "应用列表 · 按回车打开";
        }
        internal IEnumerable<string> VisibleApps() => owner.results.Skip(Offset * columns).Take((rows + 1) * columns);
        internal void Arrange(bool reset = false)
        {
            if (!owner.initialized || owner.stopped) return;
            row = Math.Max(1, U(owner.Organizer ? 36 : 72));
            columns = owner.Organizer ? 1 : Math.Max(1, Width / U(218));
            rows = Math.Max(1, Height / row);
            int total = (Count + columns - 1) / columns;
            owner.scroll.Maximum = Math.Max(0, total - 1);
            owner.scroll.LargeChange = rows;
            owner.scroll.SmallChange = 1;
            owner.scroll.Value = reset ? 0 : Math.Min(Offset, Math.Max(0, total - rows));
            owner.scroll.Visible = !owner.confirming && total > rows;
            cursor = reset ? 0 : Math.Clamp(cursor, 0, Math.Max(0, Count - 1));
            hover = -1;
            owner.VisibleIcons();
            Invalidate();
        }
        internal void RefreshIcon(string id)
        {
            int i = Array.IndexOf(owner.results, id);
            if (i >= 0) Invalidate(Cell(i));
        }
        private Rectangle Cell(int i)
        {
            int col = i % columns;
            return new(col * Width / columns, (i / columns - Offset) * row,
                (col + 1) * Width / columns - col * Width / columns, row);
        }
        protected override int Hit(Point p)
        {
            if (!ClientRectangle.Contains(p)) return -1;
            int i = (Offset + p.Y / row) * columns + (p.X * columns / Math.Max(1, Width));
            return i >= Count ? -1 : i;
        }
        protected override void Reveal(int i)
        {
            int target = i / columns;
            if (target < Offset) owner.scroll.Value = target;
            else if (target >= Offset + rows) owner.scroll.Value = target - rows + 1;
            Invalidate();
        }
        protected override void OnMouseWheel(MouseEventArgs e)
        {
            if (e.Delta == 0) return;
            int max = Math.Max(0, owner.scroll.Maximum + 1 - rows);
            int step = owner.Organizer ? 3 : 1;
            owner.scroll.Value = Math.Clamp(Offset - Math.Sign(e.Delta) * step, 0, max);
            if (e is HandledMouseEventArgs handled) handled.Handled = true;
            hover = -1;
        }
        private int DragTarget(Point p)
        {
            var strip = owner.tray!;
            return strip.Target(strip.PointToClient(PointToScreen(p)));
        }
        protected override void Hovering(Point point)
        {
            if (dragging && owner.WithDock && !owner.Organizer) owner.tray!.SetDrop(DragTarget(point));
        }
        protected override void Drop(Point point, string? id)
        {
            if (!owner.WithDock) return;
            int dest = DragTarget(point);
            if (id != null && dest >= 0) owner.Place(id, dest);
        }
        protected override void SelectItem(int index, Point point)
        {
            if (owner.Organizer) owner.ToggleFile(index);
            else if (owner.WithDock && point.X >= Cell(index).Right - U(36)) owner.TogglePin(Key(index));
            else owner.Launch(Key(index));
        }

        protected override void OnPaintBackground(PaintEventArgs pevent) { }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            Rect(g, Base, e.ClipRectangle, 0);
            if (Count == 0)
            {
                string hint = !owner.Organizer ? "没有匹配的应用" :
                    owner.previewing ? "正在读取文件…" : owner.plan == null ?
                    "点击「预览桌面」查看可按类型整理的文件" : "没有可整理的文件";
                owner.LabelText(g, hint, ClientRectangle, Quiet, owner.title, TextFormatFlags.HorizontalCenter);
                return;
            }
            int last = Math.Min(Count, (Offset + rows + 1) * columns);
            for (int i = Offset * columns; i < last; i++)
            {
                var box = Cell(i);
                if (!box.IntersectsWith(e.ClipRectangle)) continue;
                box.Inflate(-U(3), -U(3));
                bool focus = Focused && i == cursor;
                Rect(g, focus ? Highlight : i == hover ? Over : Panel, box, U(9));
                if (focus) Rect(g, Accent, new(box.X, box.Y + U(8), U(3), box.Height - U(16)), U(2));
                if (owner.Organizer) FileTile(g, i, box);
                else AppTile(g, i, box);
            }
        }

        private void AppTile(Graphics g, int i, Rectangle box)
        {
            string id = Key(i);
            int mid = box.Top + box.Height / 2, left = box.Left + U(62);
            int width = box.Right - left - U(owner.WithDock ? 34 : 8);
            owner.DrawIcon(g, id, new(box.X + U(10), mid - U(20), U(40), U(40)));
            owner.LabelText(g, owner.AppName(id), new(left, mid - U(23), width, U(24)), Ink);
            owner.LabelText(g, owner.Category(id), new(left, mid + U(2), width, U(20)), Quiet, owner.small);
            if (owner.WithDock)
            {
                bool pinned = owner.pins.Contains(id);
                var badge = new Rectangle(box.Right - U(30), mid - U(11), U(22), U(22));
                Rect(g, pinned ? Highlight : Div, badge, U(7));
                owner.LabelText(g, pinned ? "✓" : "+", badge, pinned ? Accent : Quiet, owner.title, TextFormatFlags.HorizontalCenter);
            }
        }
        private void FileTile(Graphics g, int i, Rectangle box)
        {
            var entry = owner.files[i];
            int count = entry.Ids.Count(owner.selected.Contains);
            int left = entry.Header ? U(10) : U(30);
            int mid = box.Top + box.Height / 2;
            var check = new Rectangle(box.Left + left, mid - U(9), U(18), U(18));
            Rect(g, count > 0 ? Accent : Div, check, U(5));
            if (count > 0)
                owner.LabelText(g, count == entry.Ids.Length ? "✓" : "−", check, Base, owner.body, TextFormatFlags.HorizontalCenter);
            owner.LabelText(g, entry.Name, new(check.Right + U(10), box.Y, box.Width - left - U(134), box.Height),
                entry.Header ? Accent : Ink);
            owner.LabelText(g, entry.Size, new(box.Right - U(100), box.Y, U(90), box.Height), Quiet, owner.small, TextFormatFlags.Right);
        }
    }
}
