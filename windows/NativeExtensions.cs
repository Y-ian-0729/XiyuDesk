using System.Globalization;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace XiyuDesk;

internal sealed partial class WindowSettings
{
    // Reuse the same protected file and bounds as LoadMarket, but never
    // transcode or retain a UTF-16 copy of the bundled theme wallpapers.
    internal byte[]? ReadExtensionBytes()
    {
        Validate(market);
        if (!ExistsForDocument(directory)) return null;
        using var parent = DesktopOrganizer.PinLocalData(directory, directory: true);
        if (!ExistsForDocument(market)) return null;
        var bytes = CheckedBytes(market, MarketLimit, 1, null);
        _ = Utf8.GetCharCount(bytes);
        return bytes;
    }
}

// Read-only projection of web/extensions.js. The registry, not the themes
// bundled beside it, is the source of installed slots. No data from a
// manifest can select an executable, URL, path, event or drawing operation.
internal sealed class NativeExtension
{
    internal enum View { Clock, Timer, Checklist }
    internal required string Name { get; init; }
    internal required View Kind { get; init; }
    internal required Color Accent { get; init; }
    internal string[] Labels { get; private set; } = [];
    internal TimeZoneInfo[] Zones { get; private set; } = [];
    internal int Minutes { get; private set; }
    internal int BreakMinutes { get; private set; }
    // Like extension-view.js, interaction state belongs only to this view.
    internal bool ShortTime, Rest;
    internal int Checked;
    internal long Until, Remaining;
    internal int Duration => (Rest ? BreakMinutes : Minutes) * 60000;

    internal void Advance(long now)
    {
        if (Until == 0) return;
        Remaining = Math.Clamp(Until - now, 0, Duration);
        if (Remaining == 0) Until = 0;
    }

    internal void Toggle(long now)
    {
        if (Until != 0)
        {
            Advance(now);
            Until = 0;
        }
        else
        {
            if (Remaining == 0) Remaining = Duration;
            Until = now + Remaining;
        }
    }

    internal void Reset()
    {
        Checked = 0;
        Until = 0;
        Remaining = Duration;
    }

    private static void Require(bool condition)
    {
        if (!condition) throw new InvalidDataException();
    }

    private static string Label(JsonElement field, int max)
    {
        string s = field.GetString() ?? throw new InvalidDataException();
        Require(s.Length > 0 && s.Length <= max && s == s.Trim());
        bool letter = false;
        foreach (var rune in s.EnumerateRunes())
        {
            if (Rune.IsLetter(rune) || Rune.IsNumber(rune)) { letter = true; continue; }
            if (Rune.GetUnicodeCategory(rune) is UnicodeCategory.NonSpacingMark or UnicodeCategory.SpacingCombiningMark
                or UnicodeCategory.EnclosingMark) continue;
            Require(rune.IsBmp && " .,·_+-!?，。、：；？！—…「」【】（）()％%".Contains((char)rune.Value));
        }
        Require(letter);
        return s;
    }

    private static readonly JsonSerializerOptions Compact = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    internal static NativeExtension[] Read(WindowSettings settings)
    {
        var bytes = settings.ReadExtensionBytes();
        if (bytes == null) return [];
        using var document = JsonDocument.Parse(bytes, new() { AllowDuplicateProperties = false });
        var root = document.RootElement;
        Require(root.EnumerateObject().Count() == 3 && root.GetProperty("version").GetInt32() == 1 &&
            root.GetProperty("themes").GetArrayLength() <= 32);
        var slots = root.GetProperty("extensions");
        Require(slots.EnumerateObject().Count() <= 6);
        var ids = new HashSet<string>(StringComparer.Ordinal);
        var views = new NativeExtension?[6];
        foreach (var slot in slots.EnumerateObject())
        {
            Require(slot.Name is "ext0" or "ext1" or "ext2" or "ext3" or "ext4" or "ext5");
            var item = slot.Value;
            Require(item.EnumerateObject().Count() == 8 && item.GetProperty("version").GetInt32() == 1);
            string id = item.GetProperty("id").GetString() ?? "";
            Require(id.Length is >= 3 and <= 32 && id is not ("constructor" or "prototype") &&
                Regex.IsMatch(id, @"\A[a-z][a-z0-9-]{2,31}\z") && ids.Add(id));
            Label(item.GetProperty("author"), 18);
            Label(item.GetProperty("description"), 48);
            var entry = new NativeExtension
            {
                Name = Label(item.GetProperty("name"), 16),
                Kind = item.GetProperty("type").GetString() switch
                {
                    "world-clock" => View.Clock, "timer" => View.Timer, "checklist" => View.Checklist,
                    _ => throw new InvalidDataException()
                },
                Accent = item.GetProperty("accent").GetString() switch
                {
                    "tide" => Color.FromArgb(103, 233, 207), "blue" => Color.FromArgb(132, 190, 255),
                    "iris" => Color.FromArgb(191, 163, 255), "rose" => Color.FromArgb(255, 162, 186),
                    "gold" => Color.FromArgb(255, 204, 126), "leaf" => Color.FromArgb(155, 226, 156),
                    _ => throw new InvalidDataException()
                }
            };
            var config = item.GetProperty("config");
            if (entry.Kind == View.Timer)
            {
                Require(config.EnumerateObject().Count() == 2);
                entry.Minutes = config.GetProperty("minutes").GetInt32();
                entry.BreakMinutes = config.GetProperty("breakMinutes").GetInt32();
                Require(entry.Minutes is >= 1 and <= 180 && entry.BreakMinutes is >= 0 and <= 60);
                entry.Reset();
            }
            else
            {
                bool clock = entry.Kind == View.Clock;
                Require(config.EnumerateObject().Count() == 1);
                var list = config.GetProperty(clock ? "zones" : "items");
                int count = list.GetArrayLength();
                Require(count >= 1 && count <= (clock ? 3 : 12));
                entry.Labels = new string[count];
                if (clock) entry.Zones = new TimeZoneInfo[count];
                int i = 0;
                foreach (var row in list.EnumerateArray())
                {
                    if (clock)
                    {
                        Require(row.EnumerateObject().Count() == 2);
                        entry.Labels[i] = Label(row.GetProperty("label"), 12);
                        string zone = row.GetProperty("timeZone").GetString() ?? "";
                        Require(zone.Length <= 64 && Regex.IsMatch(zone, @"\A(?:UTC|[A-Za-z][A-Za-z_-]*(?:/[A-Za-z0-9_+-]+){1,2})\z"));
                        entry.Zones[i] = TimeZoneInfo.FindSystemTimeZoneById(zone);
                    }
                    else entry.Labels[i] = Label(row, 40);
                    i++;
                }
                Require(entry.Labels.Distinct(StringComparer.Ordinal).Count() == count);
            }
            Require(JsonSerializer.SerializeToUtf8Bytes(item, Compact).Length <= 2048);
            views[slot.Name[3] - '0'] = entry;
        }
        return views.OfType<NativeExtension>().ToArray();
    }
}

internal sealed partial class NativeExtensions : UserControl
{
    private static readonly Color Surface = Color.FromArgb(14, 24, 36), Panel = Color.FromArgb(26, 42, 57),
        Ink = Color.FromArgb(237, 246, 255), Quiet = Color.FromArgb(169, 194, 213), Mint = Color.FromArgb(112, 235, 211);
    private static readonly CultureInfo Chinese = CultureInfo.GetCultureInfo("zh-CN");
    private readonly WindowSettings settings;
    private readonly System.Windows.Forms.Timer tick = new();
    private readonly Button next, manage, action, reset, phase;
    private readonly ListBox list = new()
    {
        AccessibleName = "扩展清单", BorderStyle = BorderStyle.None, IntegralHeight = false,
        DrawMode = DrawMode.OwnerDrawFixed, BackColor = Surface, ForeColor = Ink, Visible = false
    };
    private NativeExtension[] entries = [];
    private int index;
    private bool paused, started, disposed, failed;
    private Font? body, large;
    private int row;
    private float scale;
    private NativeExtension? Current => entries.Length == 0 ? null : entries[index];
    private bool Active => !paused && !disposed && Visible && IsHandleCreated;
    private static long Now => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    internal bool CanLeave => true;

    internal NativeExtensions(WindowSettings settings, Action details)
    {
        this.settings = settings;
        AccessibleName = "组件扩展";
        AutoScaleMode = AutoScaleMode.None;
        DoubleBuffered = true;
        ResizeRedraw = true;
        BackColor = Surface;
        next = AddButton("切换", () => { if (entries.Length > 1) SelectEntry((index + 1) % entries.Length); });
        manage = AddButton("管理", details);
        action = AddButton("开始", () =>
        {
            if (Current is not { } entry) return;
            if (entry.Kind == NativeExtension.View.Clock) entry.ShortTime = !entry.ShortTime;
            if (entry.Kind == NativeExtension.View.Timer) entry.Toggle(Now);
            RefreshView();
        });
        reset = AddButton("重置", () => { Current?.Reset(); list.Invalidate(); RefreshView(); });
        phase = AddButton("休息", () =>
        {
            if (Current is not { BreakMinutes: > 0, Until: 0 } entry) return;
            entry.Rest = !entry.Rest;
            entry.Reset();
            RefreshView();
        });
        list.DrawItem += DrawTask;
        list.MouseClick += (_, e) => { if (e.Button == MouseButtons.Left) ToggleItem(list.IndexFromPoint(e.Location)); };
        list.KeyDown += (_, e) =>
        {
            if (e.KeyCode is not (Keys.Space or Keys.Enter)) return;
            e.SuppressKeyPress = true;
            ToggleItem(list.SelectedIndex);
        };
        Controls.Add(list);
        tick.Tick += (_, _) => RefreshView();
        LayoutItems();
        RefreshView();
    }

    private Button AddButton(string text, Action onClick)
    {
        var button = new Button
        {
            Text = text, FlatStyle = FlatStyle.Flat, Cursor = Cursors.Hand, BackColor = Panel,
            ForeColor = Ink, UseMnemonic = false
        };
        button.FlatAppearance.BorderSize = 0;
        button.Click += (_, _) => { if (Active) onClick(); };
        Controls.Add(button);
        return button;
    }

    internal void SetPaused(bool value)
    {
        paused = value;
        CheckActivity();
    }
    protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); CheckActivity(); }
    protected override void OnHandleDestroyed(EventArgs e) { tick.Stop(); base.OnHandleDestroyed(e); }
    protected override void OnVisibleChanged(EventArgs e) { base.OnVisibleChanged(e); CheckActivity(); }
    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        DoubleBuffered = (long)Width * Height <= 900_000;
        if (manage != null) LayoutItems();
    }

    private int generation;
    internal void RegistryChanged()
    {
        generation++;
        started = failed = false;
        CheckActivity();
    }
    private async void CheckActivity()
    {
        if (disposed) return;
        if (!Active) { tick.Stop(); return; }
        if (started) { RefreshView(); return; }
        started = true;
        int serial = generation;
        NativeExtension[] loaded;
        try { loaded = await Task.Run(() => NativeExtension.Read(settings)); }
        catch (Exception ex) when (NativeCardStore.DataError(ex) ||
            ex is KeyNotFoundException or TimeZoneNotFoundException or InvalidTimeZoneException)
        {
            failed = true;
            loaded = [];
        }
        if (disposed || serial != generation) return;
        entries = loaded;
        SelectEntry(0);
    }

    private void SelectEntry(int value)
    {
        index = value;
        list.BeginUpdate();
        list.Items.Clear();
        list.Visible = Current is { Kind: NativeExtension.View.Checklist };
        if (Current is { Kind: NativeExtension.View.Checklist } entry)
        {
            list.Items.AddRange(entry.Labels);
            list.SelectedIndex = 0;
        }
        list.EndUpdate();
        RefreshView();
    }

    private void ToggleItem(int i)
    {
        if (!Active || Current is not { Kind: NativeExtension.View.Checklist } entry ||
            i < 0 || i >= entry.Labels.Length) return;
        entry.Checked ^= 1 << i;
        list.Invalidate();
        RefreshView();
    }

    private void RefreshView()
    {
        if (disposed) return;
        tick.Stop();
        var entry = Current;
        next.Visible = entries.Length > 1;
        next.Text = $"切换 {index + 1}/{entries.Length}";
        action.Visible = entry is { Kind: NativeExtension.View.Clock or NativeExtension.View.Timer };
        phase.Visible = entry is { BreakMinutes: > 0 };
        reset.Visible = entry is { Kind: NativeExtension.View.Checklist or NativeExtension.View.Timer };
        if (entry != null)
        {
            action.BackColor = entry.Accent;
            action.ForeColor = Surface;
            long now = Now;
            int delay = 0;
            switch (entry.Kind)
            {
                case NativeExtension.View.Clock:
                    action.Text = entry.ShortTime ? "12H" : "24H";
                    delay = (int)(60020 - now % 60000);
                    break;
                case NativeExtension.View.Timer:
                    entry.Advance(now);
                    action.Text = entry.Until != 0 ? "暂停" : entry.Remaining == 0 ? "再来一轮" :
                        entry.Remaining == entry.Duration ? "开始" : "继续";
                    phase.Text = entry.Rest ? "专注" : "休息";
                    phase.Enabled = entry.Until == 0;
                    if (entry.Until != 0) delay = (int)((entry.Remaining - 1) % 1000 + 1);
                    break;
            }
            reset.Enabled = entry.Kind != NativeExtension.View.Checklist || entry.Checked != 0;
            if (Active && delay > 0)
            {
                tick.Interval = Math.Max(25, delay);
                tick.Start();
            }
        }
        Invalidate();
    }

    private void LayoutItems()
    {
        int w = ClientSize.Width, h = ClientSize.Height;
        float fit = Math.Min(w / 286f, h / 180f);
        float requested = Math.Max(DeviceDpi / 96f, Math.Min(w / 410f, h / 310f));
        float desired = Math.Clamp(MathF.Floor(Math.Min(fit, requested) * 8) / 8, .85f, 4f);
        if (scale != desired)
        {
            scale = desired;
            var old = body;
            large?.Dispose();
            body = new Font("Microsoft YaHei UI", 13 * scale, GraphicsUnit.Pixel);
            large = new Font("Segoe UI", 34 * scale, FontStyle.Bold, GraphicsUnit.Pixel);
            Font = body;
            old?.Dispose();
        }
        row = (int)Math.Round(30 * scale);
        int pad = row / 4;
        manage.SetBounds(w - 2 * row - pad, pad, 2 * row, row);
        next.SetBounds(manage.Left - 3 * row - 4, pad, 3 * row, row);
        int bottom = h - row - pad;
        reset.SetBounds(w - 2 * row - pad, bottom, 2 * row, row);
        phase.SetBounds(reset.Left - 2 * row - 4, bottom, 2 * row, row);
        action.SetBounds(pad, bottom, 3 * row, row);
        list.ItemHeight = row;
        list.SetBounds(pad, row + 3 * pad, w - 2 * pad, Math.Max(1, bottom - row - 4 * pad));
    }

    private void DrawTask(object? sender, DrawItemEventArgs e)
    {
        if (Current is not { Kind: NativeExtension.View.Checklist } entry || e.Index < 0 || e.Index >= entry.Labels.Length) return;
        var box = e.Bounds;
        bool done = (entry.Checked & (1 << e.Index)) != 0;
        using var brush = new SolidBrush(list.Focused && list.SelectedIndex == e.Index ? Panel : Surface);
        e.Graphics.FillRectangle(brush, box);
        TextRenderer.DrawText(e.Graphics, done ? "✓" : "○", body, new Rectangle(box.Left, box.Top, row, box.Height),
            entry.Accent, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
        TextRenderer.DrawText(e.Graphics, entry.Labels[e.Index], body,
            new Rectangle(box.Left + row, box.Top, box.Width - row, box.Height), done ? Quiet : Ink,
            TextFormatFlags.SingleLine | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        if (disposed || body == null) return;
        int w = ClientSize.Width, top = list.Top, h = list.Height;
        void TextIn(string text, int x, int y, int width, int height, Color color, TextFormatFlags align = 0, Font? font = null)
        {
            if (width <= 0 || height <= 0) return;
            TextRenderer.DrawText(e.Graphics, text, font ?? body, new Rectangle(x, y, width, height), color,
                align | TextFormatFlags.NoPrefix | TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine | TextFormatFlags.VerticalCenter);
        }
        var entry = Current;
        TextIn(entry?.Name ?? "组件扩展", 8, manage.Top, (next.Visible ? next.Left : manage.Left) - 12, row, entry?.Accent ?? Mint);
        if (entry == null)
        {
            TextIn(failed ? "扩展清单无效，未加载任何扩展" : "暂无已安装扩展，可在管理中添加", 6, top, w - 12, h, Quiet,
                TextFormatFlags.HorizontalCenter);
            return;
        }
        if (entry.Kind == NativeExtension.View.Clock)
        {
            int height = h / entry.Labels.Length;
            var instant = DateTimeOffset.UtcNow;
            for (int i = 0; i < entry.Labels.Length; i++)
            {
                int y = top + i * height;
                var local = TimeZoneInfo.ConvertTime(instant, entry.Zones[i]);
                TextIn(entry.Labels[i], 9, y, w / 3, height, Ink);
                TextIn(local.ToString("M/d · ddd", Chinese), w / 3 + 8, y, w / 3 - 8, height, Quiet);
                TextIn(local.ToString(entry.ShortTime ? "tt h:mm" : "HH:mm", Chinese), 2 * w / 3, y, w / 3 - 10, height,
                    local.Hour is >= 6 and < 18 ? entry.Accent : Quiet, TextFormatFlags.Right);
            }
        }
        else if (entry.Kind == NativeExtension.View.Timer)
        {
            long seconds = (entry.Remaining + 999) / 1000;
            TextIn($"{seconds / 60:00}:{seconds % 60:00}", 0, top, w, h - row, Ink, TextFormatFlags.HorizontalCenter, large);
            string state = entry.Remaining == 0 ? "已结束" : entry.Rest ? "休息" : "专注";
            TextIn($"{state}  ·  {entry.Duration / 60000} 分钟", 0, top + h - row - 4, w, row, Quiet, TextFormatFlags.HorizontalCenter);
            using var track = new SolidBrush(Panel);
            using var accent = new SolidBrush(entry.Accent);
            e.Graphics.FillRectangle(track, 10, top + h - 3, w - 20, 3);
            e.Graphics.FillRectangle(accent, 10, top + h - 3, (int)((w - 20) * entry.Remaining / entry.Duration), 3);
        }
        else
        {
            int count = System.Numerics.BitOperations.PopCount((uint)entry.Checked);
            TextIn($"已完成  {count} / {entry.Labels.Length}", 10, reset.Top, reset.Left - 20, row, entry.Accent);
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !disposed)
        {
            disposed = true;
            tick.Dispose();
            body?.Dispose();
            large?.Dispose();
            entries = [];
        }
        base.Dispose(disposing);
    }
}
