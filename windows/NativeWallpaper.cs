using System.Text.Json;

namespace XiyuDesk;

internal static class NativeThemeUi
{
    internal static Color Base => Color.FromArgb(10, 23, 37);
    internal static Color Panel => Color.FromArgb(19, 39, 58);
    internal static Color Accent => Color.FromArgb(109, 233, 209);
    internal static Color Muted => Color.FromArgb(173, 193, 213);
    internal static Button Action(string caption, Action click, bool selected = false)
    {
        var button = new Button
        {
            Text = caption, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink,
            FlatStyle = FlatStyle.Flat, Cursor = Cursors.Hand, UseMnemonic = false,
            Margin = new Padding(0, 0, 7, 7), Padding = new Padding(7, 4, 7, 4)
        };
        button.FlatAppearance.BorderSize = 0;
        Highlight(button, selected);
        button.Click += (_, _) => click();
        return button;
    }
    internal static void Highlight(Button b, bool selected)
    {
        b.BackColor = selected ? Accent : Color.FromArgb(32, 58, 77);
        b.ForeColor = selected ? Base : Color.White;
    }

    internal static Label Label(string text = "") => new()
    {
        Text = text, UseMnemonic = false, ForeColor = Muted, AutoEllipsis = true,
        TextAlign = ContentAlignment.MiddleLeft
    };
    internal static FlowLayoutPanel Row() => new()
    {
        AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Dock = DockStyle.Top,
        Padding = new Padding(0, 7, 0, 0), Margin = Padding.Empty
    };

    internal static string? SelectFile(Control control, Func<Form?> dialogOwner, string filter)
    {
        using var owner = dialogOwner();
        using var dialog = new OpenFileDialog
        {
            Filter = filter, CheckFileExists = true, CheckPathExists = true, RestoreDirectory = true,
            DereferenceLinks = false, AddToRecent = false
        };
        return dialog.ShowDialog((IWin32Window?)owner ?? control) == DialogResult.OK ? dialog.FileName : null;
    }
}

internal sealed class NativeWallpaper : UserControl, INativePanel
{
    private readonly WindowSettings settings;
    private readonly Func<Form?> dialogOwner;
    private readonly Action changed;
    internal string? DisplayId;
    internal Func<int>? ActiveScene;
    private readonly System.Windows.Forms.Timer animate = new() { Interval = 40 };
    private readonly Label status = NativeThemeUi.Label();
    private readonly Panel viewport = new() { Dock = DockStyle.Fill };
    private readonly Button[] scene = new Button[4], motion = new Button[3];
    private readonly Button save, clear, reset, choose;
    private readonly TrackBar shade = new() { Minimum = 0, Maximum = 80, TickStyle = TickStyle.None, Width = 166,
        AccessibleName = "背景遮罩", AutoSize = false, Height = 31, SmallChange = 5 };
    private readonly Label percent = NativeThemeUi.Label();
    private NativeLook? original;
    private string mode = "auto", initialMode = "auto";
    private string? revision;
    private readonly int[] appearance = [..NativeLook.Standard];
    private byte[]? replacement;
    private Bitmap? thumbnail;
    private bool dirty, paused, busy, refreshing, disposed, failed;
    private static readonly string[] Modes = ["auto", "eco", "still"];
    public bool CanLeave => !dirty && !busy;

    internal NativeWallpaper(WindowSettings settings, Func<Form?> dialogOwner, Action changed)
    {
        this.settings = settings;
        this.dialogOwner = dialogOwner;
        this.changed = changed;
        BackColor = NativeThemeUi.Base;
        Padding = new(16, 12, 16, 12);
        var stack = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 5,
            AutoScroll = true, AutoScrollMinSize = new(285, 364) };
        stack.ColumnStyles.Add(new(SizeType.Percent, 100));
        stack.RowStyles.Add(new(SizeType.Percent, 100));
        for (int i = 1; i <= 3; i++) stack.RowStyles.Add(new(SizeType.AutoSize));
        stack.RowStyles.Add(new(SizeType.Absolute, 53));
        var scenes = NativeThemeUi.Row();
        var modes = NativeThemeUi.Row();
        var actions = NativeThemeUi.Row();
        var titles = new[] { "星潮", "极光", "经纬", "墨色" };
        for (int i = 0; i < scene.Length; ++i)
        {
            int index = i;
            scene[i] = NativeThemeUi.Action(titles[i], () => { appearance[1] = index; Background(null); });
            scenes.Controls.Add(scene[i]);
        }
        var names = new[] { "自动", "节能", "静态" };
        for (int i = 0; i < motion.Length; ++i)
        {
            int index = i;
            motion[i] = NativeThemeUi.Action(names[i], () => { mode = Modes[index]; Change(); });
            modes.Controls.Add(motion[i]);
        }
        shade.BackColor = BackColor;
        shade.ValueChanged += (_, _) => { if (!refreshing) { appearance[2] = shade.Value; Change(); } };
        percent.Width = 100;
        percent.Height = 30;
        modes.Controls.AddRange([shade, percent]);
        choose = NativeThemeUi.Action("选择本地图片", Choose);
        clear = NativeThemeUi.Action("使用内置背景", () => Background(null));
        reset = NativeThemeUi.Action("放弃修改", Reload);
        save = NativeThemeUi.Action("保存并应用", Commit, true);
        actions.Controls.AddRange([choose, clear, reset, save]);
        status.Dock = DockStyle.Fill;
        viewport.Paint += (_, e) => NativeBackdrop.Paint(e.Graphics, viewport.ClientRectangle, e.ClipRectangle,
            appearance, thumbnail, mode == "still" ? 0 : Environment.TickCount64);
        viewport.Resize += (_, _) => viewport.Invalidate();
        animate.Tick += (_, _) => viewport.Invalidate(new Rectangle(0, Math.Max(0, viewport.Height - 56), viewport.Width, 56));
        stack.Controls.Add(viewport, 0, 0);
        stack.Controls.Add(scenes, 0, 1);
        stack.Controls.Add(modes, 0, 2);
        stack.Controls.Add(actions, 0, 3);
        stack.Controls.Add(status, 0, 4);
        Controls.Add(stack);
        Load += (_, _) => Reload();
        VisibleChanged += (_, _) => Sync();
    }

    public void SetPaused(bool value) { paused = value; Sync(); }

    private void Sync()
    {
        if (disposed) return;
        choose.Enabled = !busy && !failed;
        clear.Enabled = choose.Enabled && thumbnail != null;
        save.Enabled = choose.Enabled && dirty;
        reset.Enabled = !busy && (dirty || failed);
        for (var i = 0; i < scene.Length; ++i)
        {
            NativeThemeUi.Highlight(scene[i], thumbnail == null && appearance[1] == i);
            scene[i].Enabled = choose.Enabled;
        }
        for (var i = 0; i < motion.Length; ++i)
        {
            NativeThemeUi.Highlight(motion[i], Modes[i] == mode);
            motion[i].Enabled = choose.Enabled && thumbnail == null;
        }
        shade.Enabled = choose.Enabled;
        percent.Text = $"遮罩 {appearance[2]}%";
        animate.Interval = mode == "eco" || SystemInformation.PowerStatus.PowerLineStatus == PowerLineStatus.Offline ? 125 : 40;
        animate.Enabled = !paused && Visible && !busy && mode != "still" && thumbnail == null &&
            SystemInformation.IsMenuAnimationEnabled && !SystemInformation.HighContrast;
        viewport.Invalidate();
    }

    private async void Reload()
    {
        if (busy || disposed) return;
        busy = refreshing = true;
        dirty = failed = false;
        replacement = null;
        thumbnail?.Dispose();
        thumbnail = null;
        Sync();
        try
        {
            original = NativeLook.Load(settings, DisplayId, ActiveScene);
            original.Values.CopyTo(appearance, 0);
            shade.Value = appearance[2];
            mode = initialMode = settings.LoadBackground() ?? "auto";
            NativeWall wall = settings.Wallpaper(original.Slot);
            revision = wall.Revision;
            if (wall.Data != null)
            {
                var bitmap = await Task.Run(() => NativeWall.Decode(wall.Data, 720));
                if (disposed) { bitmap.Dispose(); return; }
                thumbnail = bitmap;
            }
            status.Text = "预览当前场景   ·   仅改变工作台背景，透出系统图标时保留 Windows 壁纸。";
        }
        catch (Exception) { failed = true; if (!disposed) status.Text = "原有背景无法安全读取，文件已保留。"; }
        finally { refreshing = busy = false; Sync(); }
    }

    private void Background(byte[]? bytes, Bitmap? next = null)
    {
        thumbnail?.Dispose();
        thumbnail = next;
        replacement = bytes ?? [];
        Change();
    }
    private void Change()
    {
        dirty = true;
        status.Text = "预览未保存   ·   保存并应用，或放弃修改后离开。";
        Sync();
    }
    private async void Choose()
    {
        if (busy || failed || disposed) return;
        busy = true;
        Sync();
        try
        {
            string? file = NativeThemeUi.SelectFile(this, dialogOwner, "静态壁纸|*.png;*.jpeg;*.jpg");
            if (file == null || disposed) return;
            var data = await Task.Run(() => NativeWall.ReadLocal(file, NativeWall.MaxBytes));
            var preview = await Task.Run(() => NativeWall.Decode(data, 720));
            if (disposed) { preview.Dispose(); return; }
            Background(data, preview);
        }
        catch (Exception)
        {
            if (!disposed) status.Text = "请选择可读取的静态 PNG 或 JPEG。单张不超过 8 MiB、3,200 万像素。";
        }
        finally { busy = false; Sync(); }
    }

    private void Commit()
    {
        if (busy || failed || disposed || original == null || !dirty) return;
        busy = true;
        Sync();
        bool wroteMode = false;
        NativeLook? saved = null;
        try
        {
            if (NativeLook.Load(settings, DisplayId, ActiveScene).Slot != original.Slot ||
                (settings.LoadBackground() ?? "auto") != initialMode ||
                revision != settings.Wallpaper(original.Slot, false).Revision) throw new IOException();
            if (mode != initialMode)
            {
                settings.SaveBackground(JsonSerializer.SerializeToElement(new { mode }));
                wroteMode = true;
            }
            saved = original.Save(settings, appearance);
            if (replacement != null)
                revision = settings.SetWallpaper(saved.Slot, revision, replacement.Length > 0 ? replacement : null).Revision;
            replacement = null;
            initialMode = mode;
            original = saved;
            dirty = false;
            status.Text = "背景已保存。透出系统图标时仍使用 Windows 壁纸。";
        }
        catch (Exception)
        {
            try
            {
                if (saved != null) original = saved.Save(settings, original.Values);
                if (wroteMode && settings.LoadBackground() == mode)
                    settings.SaveBackground(JsonSerializer.SerializeToElement(new { mode = initialMode }));
            }
            catch (Exception) { failed = true; }
            status.Text = "设置已变更或存储不可写。请放弃修改后重新检查。";
        }
        finally { busy = false; Sync(); }
        if (!dirty) changed();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !disposed)
        {
            disposed = true;
            animate.Dispose();
            thumbnail?.Dispose();
            replacement = null;
        }
        base.Dispose(disposing);
    }
}
