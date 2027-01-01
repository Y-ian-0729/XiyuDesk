using System.Text.Json;

namespace XiyuDesk;

// Three independent cards. The owner supplies the existing, validated desktop
// bridge. No shell path or command line originates in a card.
internal sealed partial class NativeApps : UserControl
{
    private static readonly Color Base = Color.FromArgb(14, 24, 36);
    private static readonly Color Panel = Color.FromArgb(26, 39, 54);
    private static readonly Color Over = Color.FromArgb(35, 56, 73);
    private static readonly Color Div = Color.FromArgb(44, 65, 80);
    private static readonly Color Ink = Color.FromArgb(237, 246, 255);
    private static readonly Color Quiet = Color.FromArgb(168, 191, 211);
    private static readonly Color Accent = Color.FromArgb(112, 235, 211);
    private static readonly Color Highlight = Color.FromArgb(27, 68, 72);
    private static readonly Color Warning = Color.FromArgb(254, 196, 122);
    private const TextFormatFlags TextFlags = TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine |
        TextFormatFlags.EndEllipsis | TextFormatFlags.NoPadding | TextFormatFlags.NoPrefix |
        TextFormatFlags.PreserveGraphicsClipping | TextFormatFlags.PreserveGraphicsTranslateTransform;
    private readonly Func<string, object, Task<JsonElement>> request;
    private readonly Action<string> open;
    private readonly string kind;
    private bool Shelf => kind == "dock";
    private bool Organizer => kind == "organizer";
    private bool WithDock => installed.Contains("dock");
    private readonly HashSet<string> installed = new(StringComparer.Ordinal);
    private bool initialized, paused, stopped, saving, loading, refreshing, pendingReload, launching;
    private float scale;
    private Font? body, small, title;
    private readonly ToolTip tips = new() { InitialDelay = 390, ReshowDelay = 80, ShowAlways = true };
    private readonly Label status = new()
    {
        AutoEllipsis = true, TextAlign = ContentAlignment.MiddleLeft,
        UseMnemonic = false, ForeColor = Quiet, BackColor = Base
    };
    private readonly Dictionary<string, Button> buttons = [];
    private AppList? list;
    private AppDock? tray;
    private readonly TextBox search = new()
    {
        BorderStyle = BorderStyle.None, BackColor = Panel, ForeColor = Ink,
        MaxLength = 128, PlaceholderText = "搜索名称或分类", AccessibleName = "搜索应用或分类"
    };
    private readonly Panel searchBox = new() { BackColor = Panel };
    private readonly Label section = new()
    {
        ForeColor = Ink, BackColor = Base, AutoEllipsis = true, TextAlign = ContentAlignment.MiddleLeft,
        UseMnemonic = false
    };
    private readonly VScrollBar scroll = new() { TabStop = false, AccessibleName = "滚动列表" };
    private readonly JsonSerializerOptions json = new(JsonSerializerDefaults.Web) { MaxDepth = 7 };
    private ContextMenuStrip? menu;
    private bool Active => !paused && Visible && IsHandleCreated && !stopped;
    internal bool CanLeave => !saving && !movingFiles && !confirming && !editing;

    internal NativeApps(string id, Func<string, object, Task<JsonElement>> request, Action<string> open)
    {
        if (id is not ("apps" or "dock" or "organizer")) throw new ArgumentOutOfRangeException(nameof(id));
        kind = id;
        this.request = request;
        this.open = open;
        installed.Add(id);
        Name = "NativeApps-" + id;
        AccessibleName = id switch { "dock" => "Dock", "organizer" => "桌面整理", _ => "应用库" };
        BackColor = Base;
        ForeColor = Ink;
        AutoScaleMode = AutoScaleMode.None;
        TabStop = false;
        SetStyle(ControlStyles.ResizeRedraw | ControlStyles.AllPaintingInWmPaint, true);
        if (!Shelf)
        {
            Controls.AddRange([status, section, scroll]);
            list = new AppList(this);
            Controls.Add(list);
            scroll.ValueChanged += (_, _) => { list.Invalidate(); VisibleIcons(); };
        }
        if (Organizer) SetupOrganizer();
        else
        {
            tray = new AppDock(this);
            Controls.Add(tray);
            if (!Shelf) SetupLibrary();
        }
        initialized = true;
        Arrange();
    }

    internal void SetInstalled(IEnumerable<string> ids)
    {
        if (stopped) return;
        installed.Clear();
        installed.UnionWith(ids);
        installed.Add(kind == "apps" && !installed.Contains("apps") ? "dock" : kind);
        if (!Organizer) UpdateLibrary();
        Arrange();
    }

    internal void SetPaused(bool value)
    {
        if (stopped) return;
        paused = value;
        Sync();
    }

    private bool started;
    private void Sync()
    {
        if (!initialized || stopped) return;
        if (!Active)
        {
            tray?.Stop();
            menu?.Close();
            ClearIcons();
            return;
        }
        if (Organizer) return;
        if (!started)
        {
            started = true;
            ReloadDock();
        }
        else if (pendingReload) ReloadDock();
        else
        {
            if (loaded && !scanned && !refreshing && (!Shelf || layout.Order.Any(DockLayout.IsApp))) _ = RefreshAsync();
            VisibleIcons();
            tray?.Invalidate();
            list?.Invalidate();
        }
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        Arrange();
        Sync();
    }

    protected override void OnVisibleChanged(EventArgs e)
    {
        base.OnVisibleChanged(e);
        Sync();
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        Arrange();
    }

    protected override void OnDpiChangedAfterParent(EventArgs e)
    {
        base.OnDpiChangedAfterParent(e);
        Arrange();
    }

    private int U(int units) => (int)Math.Round(units * scale);
    private int gap => U(8);
    private int pad => Math.Max(U(12), (Width - U(1350)) / 2);
    private int span => Math.Max(1, Width - 2 * pad);
    private int buttonHeight => U(32);

    private void Arrange()
    {
        if (!initialized || stopped || Width < 1 || Height < 1) return;
        float fit = Shelf ? Math.Min(Width / 280f, Height / 50f) : Math.Min(Width / 524f, Height / 354f);
        float target = Math.Max(DeviceDpi / 96f, Math.Min(Width / 1540f, Height / 920f));
        float next = Math.Clamp(Math.Min(fit, target), .72f, 2.5f);
        if (Math.Abs(scale - next) > .01f)
        {
            scale = next;
            if (body?.Size != U(13))
            {
                menu?.Dispose();
                menu = null;
                var old = body;
                Font = body = new("Microsoft YaHei UI", U(13), FontStyle.Regular, GraphicsUnit.Pixel);
                old?.Dispose();
            }
            if (small?.Size != U(12))
            {
                var old = small;
                status.Font = small = new(body.FontFamily, U(12), FontStyle.Regular, GraphicsUnit.Pixel);
                old?.Dispose();
            }
            if (title?.Size != U(15))
            {
                var old = title;
                section.Font = title = new(body.FontFamily, U(15), FontStyle.Bold, GraphicsUnit.Pixel);
                old?.Dispose();
            }
        }
        if (Shelf) tray!.Bounds = ClientRectangle;
        else
        {
            if (Organizer) ArrangeOrganizer();
            else ArrangeLibrary();
            list!.Arrange();
        }
        tray?.Invalidate();
    }

    private void SetList(int top, int bottom)
    {
        int height = Math.Max(1, bottom - top);
        int size = U(12);
        list!.Bounds = new(pad, top, Math.Max(1, span - size - U(3)), height);
        scroll.Bounds = new(Width - pad - size, top, size, height);
    }

    private void Say(string text, bool issue = false)
    {
        if (stopped) return;
        if (Shelf)
        {
            if (tray!.IsHandleCreated && tray.Visible)
                tips.Show(text, tray, 4, 2, 2800);
            return;
        }
        status.Text = text;
        status.ForeColor = issue ? Warning : Quiet;
        tips.SetToolTip(status, text);
    }

    private Button AddButton(string id, string text, Action click, bool primary = false)
    {
        var button = new Button
        {
            Name = id, Text = text, BackColor = primary ? Highlight : Panel,
            ForeColor = primary ? Accent : Ink, UseMnemonic = false, Cursor = Cursors.Hand,
            UseVisualStyleBackColor = false, FlatStyle = FlatStyle.Flat, AutoEllipsis = true
        };
        button.FlatAppearance.BorderSize = 0;
        button.FlatAppearance.MouseOverBackColor = Over;
        button.FlatAppearance.MouseDownBackColor = Div;
        button.Click += (_, _) => { if (Active) click(); };
        buttons.Add(id, button);
        Controls.Add(button);
        return button;
    }

    private static void Rect(Graphics g, Color color, Rectangle bounds, int radius)
    {
        if (bounds.Width <= 0 || bounds.Height <= 0) return;
        using var b = new SolidBrush(color);
        int r = Math.Min(Math.Min(bounds.Width, bounds.Height) / 2, radius);
        if (r < 1) g.FillRectangle(b, bounds);
        else g.FillRoundedRectangle(b, bounds, new Size(r,r));
    }

    private void LabelText(Graphics g, string text, Rectangle bounds, Color color, Font? font = null,
        TextFormatFlags align = TextFormatFlags.Left)
    {
        if (bounds.Width > 0 && bounds.Height > 0)
            TextRenderer.DrawText(g, text, font ?? body!, bounds, color, TextFlags | align);
    }

    private ContextMenuStrip NewMenu()
    {
        var old = menu;
        menu = new ContextMenuStrip
        {
            BackColor = Panel, ForeColor = Ink, ShowImageMargin = false, Font = body!,
            Renderer = new DarkMenu(), MaximumSize = new Size(U(350), U(480))
        };
        old?.Dispose();
        return menu;
    }
    private sealed class DarkMenu : ToolStripProfessionalRenderer
    {
        protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e)
        {
            using var brush = new SolidBrush(e.Item.Selected ? Over : Panel);
            e.Graphics.FillRectangle(brush, new Rectangle(Point.Empty, e.Item.Size));
        }
        protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e)
        {
            using var pen = new Pen(Div);
            e.Graphics.DrawRectangle(pen, 0, 0, e.ToolStrip.Width - 1, e.ToolStrip.Height - 1);
        }
    }

    private void Option(ContextMenuStrip popup, string text, Action action, bool enabled = true, bool accent = false)
    {
        var item = new ToolStripMenuItem(text.Replace("&","&&"))
        {
            Enabled = enabled, ForeColor = accent ? Accent : Ink, BackColor = Panel
        };
        item.Click += (_, _) => { if (Active && Enabled) action(); };
        popup.Items.Add(item);
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
    {
        if (Active)
        {
            if (!Organizer && !Shelf && keyData == (Keys.Control | Keys.F) && !editing)
            {
                search.Focus();
                search.SelectAll();
                return true;
            }
            if (editing && keyData is Keys.Enter or Keys.Escape)
            {
                EditFinished(keyData == Keys.Enter);
                return true;
            }
            if (confirming && keyData == Keys.Escape)
            {
                CancelChanges();
                return true;
            }
            if (!Shelf && !Organizer && keyData == Keys.Escape && search.TextLength > 0)
            {
                search.Clear();
                return true;
            }
            if (!Shelf && !Organizer && search.Focused && keyData is Keys.Down or Keys.Enter)
            {
                list!.Focus();
                return true;
            }
        }
        return base.ProcessCmdKey(ref msg, keyData);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !stopped)
        {
            stopped = true;
            menu?.Dispose();
            tips.Dispose();
            ClearIcons();
            if (searchBox.Parent == null) searchBox.Dispose();
            if (search.Parent == null) search.Dispose();
            if (status.Parent == null) status.Dispose();
            if (section.Parent == null) section.Dispose();
            if (scroll.Parent == null) scroll.Dispose();
            if (prompt.Parent == null) prompt.Dispose();
            if (editBox.Parent == null) editBox.Dispose();
            if (accept.Parent == null) accept.Dispose();
        }
        base.Dispose(disposing);
        if (disposing)
        {
            small?.Dispose();
            body?.Dispose();
            title?.Dispose();
            small = body = title = null;
        }
    }
}
