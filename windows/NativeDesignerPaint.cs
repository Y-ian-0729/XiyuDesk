using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace XiyuDesk;

internal sealed partial class NativeBoard
{
    private sealed partial class NativeTile
    {
        private readonly NativeBoard HostBoard;
        private Label? Grip;
        private Panel? Header;
        private Action<Control>? HookSurface;
        private Projection? projection;
        private bool selected, main;
        internal bool Suppressed;
        internal bool Locked => Geometry?.Style.Locked == true;
        private NativeStyle Look => Geometry?.Style ?? NativeStyle.Default;
        private static Color Tint(string value) => Color.FromArgb(Convert.ToInt32(value[1..], 16) | unchecked((int)0xff000000));
        private static Color Material(string key) => key switch
        {
            "glass" => Color.FromArgb(26, 70, 84),
            "solid" => Color.FromArgb(36, 48, 73),
            "mist" => Color.FromArgb(48, 56, 80),
            "ink" => Color.FromArgb(9, 14, 24),
            "clear" => Color.FromArgb(10, 23, 40),
            _ => NativeUi.Top
        };

        internal void UpdateStyle(NativeStyle style) => StyleBox(Geometry with { Form = style });
        internal void StyleBox(NativeBox box)
        {
            var old = Look;
            Geometry = box;
            if (old == Look || !NativeCatalog.Resident(Id)) return;
            if (Grip != null) Grip.Cursor = Locked ? Cursors.Hand : Cursors.SizeAll;
            var s = Look;
            int inset = Math.Max(1, s.Stroke);
            if (s.Shadow != 0) inset += Math.Clamp(s.Blur / 5 + 3, 3, 20);
            Padding = new(inset, inset, inset, Math.Max(8, inset));
            ShapeTile();
            RenderStyle();
            Invalidate();
        }

        private void ShapeTile()
        {
            if (Width < 30 || Height < 30) return;
            int edge = Math.Min(Width, Height);
            int corner = Look.Shape switch
            {
                "custom" => (int)Math.Round(edge * Look.Radius / 100d),
                "square" => 0, "round" => Math.Min(36, edge / 6),
                "pill" or "circle" => 24,
                _ => 14
            };
            if (corner == 0) { Region = null; return; }
            using var path = new GraphicsPath();
            path.AddRoundedRectangle(ClientRectangle, new Size(corner, corner));
            Region = new Region(path);
        }

        private void DrawEdge(Graphics g)
        {
            var s = Look;
            int depth = Padding.Left - Math.Max(1, s.Stroke);
            var r = ClientRectangle;
            if (depth > 0 && s.Shadow > 0)
            {
                var color = Tint(s.ShadowColor);
                for (int i = 0; i < depth; i++)
                {
                    int alpha = (int)(s.Shadow * 2.55 * (i + 1d) / depth);
                    using var line = new Pen(Color.FromArgb(alpha, color));
                    var box = Rectangle.Inflate(r, -i - 1, -i - 1);
                    box.Offset(s.OffsetX * (depth - i) / 64, s.OffsetY * (depth - i) / 64);
                    g.DrawRectangle(line, box);
                }
            }
            if (s.Stroke > 0 || selected)
            {
                int inset = depth + s.Stroke / 2;
                using var line = new Pen(selected ? main ? NativeUi.Accent : Color.CornflowerBlue : Tint(s.StrokeColor),
                    selected ? Math.Max(2, s.Stroke) : s.Stroke);
                g.DrawRectangle(line, inset, inset, Math.Max(1, Width - inset * 2 - 1), Math.Max(1, Height - inset * 2 - 1));
            }
        }

        internal void Highlight(bool on, bool lead)
        {
            selected = on;
            main = lead;
            RenderStyle();
            Invalidate();
        }

        private void RenderStyle()
        {
            if (Header == null || Grip == null || !NativeCatalog.Resident(Id)) return;
            var s = Look;
            Header.BackColor = selected ? main ? Color.FromArgb(30, 91, 94) : Color.FromArgb(35, 58, 99) : Material(s.Material);
            Grip.Text = (s.Locked ? "    •   已锁   " : "    ⠿    ") + NativeCatalog.Titles[Id] +
                (s.Rotate != 0 ? $"    {s.Rotate}°" : "") + (s.VisibleWhen != null ? "    ◷" : "");
            bool need = s.Rotate != 0 || s.Zoom != 100 || s.Opacity < 100 || s.Material != "auto" ||
                s.Shape is "circle" or "pill";
            if (!need)
            {
                projection?.Dispose();
                projection = null;
            }
            else
            {
                if (projection == null)
                {
                    projection = new(this);
                    Controls.Add(projection);
                    HookSurface?.Invoke(projection);
                }
                projection.Restyle();
            }
        }

        // HWND input, caret, drag and IME stay with the original child.
        // The display transform is for viewing only. On pointer entry, reveal
        // the live control instead of forwarding synthetic clicks to a bitmap.
        private sealed class Projection : Control
        {
            private readonly NativeTile tile;
            private readonly System.Windows.Forms.Timer watch = new() { Interval = 180 };
            private bool painting, watching;
            private Control Body => tile.Item;
            private bool WithinBudget => Width > 0 && Height > 0 && (long)Width * Height <= 900000;
            internal Projection(NativeTile owner)
            {
                tile = owner;
                TabStop = false;
                SetStyle(ControlStyles.Opaque | ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint, true);
                Body.Invalidated += Changed;
                Body.SizeChanged += SizeChange;
                Body.LocationChanged += SizeChange;
                Body.Enter += EnterBody;
                watch.Tick += Watch;
            }
            private void SizeChange(object? sender, EventArgs e)
            {
                Bounds = Body.Bounds;
                if (!WithinBudget) { watch.Stop(); watching = false; Visible = false; return; }
                if (!watching) Visible = true;
                Invalidate();
            }
            private void Changed(object? sender, InvalidateEventArgs e)
            {
                if (!painting && Visible && !watching) Invalidate();
            }
            private void EnterBody(object? sender, EventArgs e) { if (!tile.HostBoard.Editing) Reveal(); }
            private void Reveal()
            {
                if (watching || !WithinBudget) return;
                watching = true;
                Visible = false;
                watch.Start();
            }
            private void Watch(object? sender, EventArgs e)
            {
                if (Body.Visible && !tile.HostBoard.paused && (!tile.HostBoard.Editing || tile.HostBoard.preview) &&
                    (Body.RectangleToScreen(Body.ClientRectangle).Contains(MousePosition) ||
                    Body.ContainsFocus && FocusInText(Body))) return;
                watching = false;
                watch.Stop();
                Visible = true;
                BringToFront();
                Invalidate();
            }
            internal void Restyle()
            {
                Bounds = Body.Bounds;
                if (!WithinBudget) { watch.Stop(); watching = false; Visible = false; return; }
                if (tile.HostBoard.Editing) { watch.Stop(); watching = false; Visible = true; }
                BringToFront();
                Invalidate();
            }
            protected override void OnMouseEnter(EventArgs e)
            {
                base.OnMouseEnter(e);
                if (!tile.HostBoard.Editing || tile.HostBoard.preview) Reveal();
            }
            protected override void Dispose(bool disposing)
            {
                if (disposing)
                {
                    watch.Dispose();
                    Body.SizeChanged -= SizeChange;
                    Body.LocationChanged -= SizeChange;
                    Body.Invalidated -= Changed;
                    Body.Enter -= EnterBody;
                }
                base.Dispose(disposing);
            }

            protected override void OnPaint(PaintEventArgs e)
            {
                var style = tile.Look;
                var g = e.Graphics;
                g.Clear(Material(style.Material));
                if (Width <= 0 || Height <= 0 || painting || Body.IsDisposed || tile.HostBoard.paused) return;
                // An unusually large view keeps live native rendering. Never
                // allocate an entire 4K frame just for a transformed widget.
                if (!WithinBudget) return;
                painting = true;
                try
                {
                    using var image = new Bitmap(Width, Height, PixelFormat.Format32bppPArgb);
                    Body.DrawToBitmap(image, ClientRectangle);
                    using var effects = new ImageAttributes();
                    float alpha = style.Opacity / 100f;
                    if (style.Material is "glass" or "mist") alpha *= .83f;
                    effects.SetColorMatrix(new ColorMatrix { Matrix33 = alpha });
                    if (style.Material == "clear") effects.SetColorKey(Body.BackColor, Body.BackColor);
                    var state = g.Save();
                    try
                    {
                        if (style.Shape is "pill" or "circle")
                        {
                            using var mask = new GraphicsPath();
                            int d = Math.Min(Width, Height);
                            if (style.Shape == "circle") mask.AddEllipse((Width - d) / 2, (Height - d) / 2, d, d);
                            else mask.AddRoundedRectangle(ClientRectangle, new(d / 2, d / 2));
                            g.SetClip(mask, CombineMode.Intersect);
                        }
                        double radians = style.Rotate * Math.PI / 180d, cos = Math.Abs(Math.Cos(radians)), sin = Math.Abs(Math.Sin(radians));
                        double fit = Math.Min(Width / (Width * cos + Height * sin), Height / (Height * cos + Width * sin));
                        float scale = (float)((style.Fit == "flow" ? 1 : fit) * style.Zoom / 100d);
                        g.TranslateTransform(Width / 2f, Height / 2f);
                        g.RotateTransform(style.Rotate);
                        g.ScaleTransform(scale, scale);
                        g.InterpolationMode = InterpolationMode.HighQualityBilinear;
                        g.DrawImage(image, new Rectangle(-Width / 2, -Height / 2, Width, Height),
                            0, 0, Width, Height, GraphicsUnit.Pixel, effects);
                    }
                    finally { g.Restore(state); }
                }
                catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or ExternalException)
                { Visible = false; }
                finally { painting = false; }
            }
        }
    }
}
