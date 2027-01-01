using System.Text.Json;
using System.Text.Json.Nodes;
using static XiyuDesk.NativeThemeUi;
using static XiyuDesk.ThemeFormat;

namespace XiyuDesk;

internal sealed partial class NativeThemes : UserControl, INativePanel
{
    private readonly WindowSettings settings;
    private readonly Func<Form?> dialogOwner;
    private readonly Action changed;
    private readonly string? displayId;
    private readonly bool extensionsOnly;
    internal Func<int>? ActiveScene = null;
    internal new Func<JsonElement>? Capture = null;
    internal Func<JsonElement, bool>? Apply = null;
    internal Uri? CommunityRoot = null;
    internal string? CommunityKey = null;
    internal Func<Task<(Uri, string?)>>? ResolveCommunity = null;

    private readonly NativeThemeStore store;
    private readonly CancellationTokenSource lifetime = new();
    private readonly ListBox items = new()
    {
        Dock = DockStyle.Fill, BackColor = NativeThemeUi.Panel, ForeColor = Color.White,
        BorderStyle = BorderStyle.None, IntegralHeight = false, AccessibleName = "方案", ItemHeight = 36,
        DrawMode = DrawMode.OwnerDrawFixed
    };
    private readonly Label details = Label(), status = Label();
    private readonly Panel preview = new() { Dock = DockStyle.Fill };
    private readonly FlowLayoutPanel editor = Row();
    private readonly TextBox title = Input("桌面名称", 30), author = Input("署名", 22), description = Input("简短介绍",100);
    private readonly CheckBox embed = new() { Text = "附上当前图片", AutoSize = true, ForeColor = Color.White };
    private readonly Button apply, undo, star, save, copy, submit, online;
    private readonly TextBox filter = Input("筛选名称或作者", 60);
    private readonly List<Button> tabs = [];
    private readonly JsonArray featured;
    private readonly JsonArray examples = ArrayOf(JsonNode.Parse(NativeFeatured.Extensions));
    private JsonArray shared = new();
    private JsonObject? imported, confirm;
    private Bitmap? thumbnail;
    private int previewVersion, page;
    private static readonly SemaphoreSlim PreviewGate = new(1,1);
    private bool busy, paused, disposed, failed, changing, localDraft;
    private enum View { Featured, Saved, Extensions, Installed, Shared, Preview }
    private sealed record Entry(JsonObject Item, int Index, string? Slot)
    {
        public override string ToString() => (string)Item["name"]!;
    }
    private Entry? Current => items.SelectedItem as Entry;
    public bool CanLeave => !busy;
    private bool Connected => NativeThemeCommunity.Available(CommunityRoot, CommunityKey);

    private static TextBox Input(string name, int limit) => new()
    {
        Width = 136, PlaceholderText = name, AccessibleName = name, MaxLength = limit,
        BackColor = NativeThemeUi.Panel, ForeColor = Color.White, BorderStyle = BorderStyle.FixedSingle
    };

    internal NativeThemes(WindowSettings settings, Func<Form?> dialogOwner, Action changed, string? displayId, bool extensionsOnly = false)
    {
        this.settings = settings;
        this.dialogOwner = dialogOwner;
        this.changed = changed;
        this.displayId = displayId;
        this.extensionsOnly = extensionsOnly;
        featured = extensionsOnly ? new JsonArray() : ArrayOf(JsonNode.Parse(NativeFeatured.Themes));
        store = new(settings);
        BackColor = NativeThemeUi.Base;
        Padding = new(14, 9, 14, 9);
        var rows = new TableLayoutPanel
        {
            Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 6, AutoScroll = true, AutoScrollMinSize = new(365, 390)
        };
        rows.ColumnStyles.Add(new(SizeType.Percent,100));
        for (int i = 0; i < 6; i++)
            rows.RowStyles.Add(i switch
            {
                2 => new(SizeType.Percent,100), 3 => new(SizeType.Absolute,55),
                5 => new(SizeType.Absolute,55), _ => new(SizeType.AutoSize)
            });
        var top = Row();
        foreach (var name in new[] { "精选", "收藏", "扩展", "已安装", "社区", "预览" })
        {
            int index = tabs.Count;
            tabs.Add(Action(name, () => SelectView((View)index)));
            top.Controls.Add(tabs[^1]);
        }
        online = tabs[(int)View.Shared];
        top.Controls.AddRange([filter, Action("导入", () => Import(false)), Action("粘贴", () => Import(true))]);
        if (!extensionsOnly) top.Controls.Add(Action("分享当前桌面", () => { editor.Visible = !editor.Visible; if (editor.Visible) title.Focus(); }));
        else tabs[0].Visible = tabs[1].Visible = false;
        filter.TextChanged += (_, _) => { if (!changing) RefreshItems(); };
        editor.Controls.AddRange([title, author, description, embed, Action("生成预览", CreateDraft, true)]);
        editor.Visible = false;
        items.DrawItem += (_, e) =>
        {
            if (e.Index < 0 || e.Index >= items.Items.Count) return;
            var selected = (e.State & DrawItemState.Selected) != 0;
            using var brush = new SolidBrush(selected ? Color.FromArgb(28, 70, 84) : items.BackColor);
            e.Graphics.FillRectangle(brush, e.Bounds);
            TextRenderer.DrawText(e.Graphics, items.Items[e.Index]!.ToString(), items.Font,
                Rectangle.Inflate(e.Bounds, -8, 0), selected ? NativeThemeUi.Accent : Color.White,
                TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine);
            e.DrawFocusRectangle();
        };
        items.SelectedIndexChanged += (_, _) => { if (!changing) Review(); };
        var split = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, RowCount = 1 };
        split.ColumnStyles.Add(new(SizeType.Percent,32));
        split.ColumnStyles.Add(new(SizeType.Percent,68));
        split.RowStyles.Add(new(SizeType.Percent,100));
        split.Controls.Add(items,0,0);
        split.Controls.Add(preview,1,0);
        preview.Paint += (_, e) => PaintItem(e.Graphics);
        preview.Resize += (_, _) => preview.Invalidate();
        var actions = Row();
        apply = Action("套用当前屏幕", () => Run(Use),true);
        undo = Action("撤销套用", () => Run(Restore));
        star = Action("收藏", () => Run(Favorite));
        save = Action("导出文件", () => Run(() => Export(false)));
        copy = Action("复制分享码", () => Run(() => Export(true)));
        submit = Action("提交社区审核", Submit);
        actions.Controls.AddRange([apply, undo, star, save, copy, submit]);
        details.Dock = status.Dock = DockStyle.Fill;
        details.ForeColor = Color.White;
        rows.Controls.Add(top,0,0);
        rows.Controls.Add(editor,0,1);
        rows.Controls.Add(split,0,2);
        rows.Controls.Add(details,0,3);
        rows.Controls.Add(actions,0,4);
        rows.Controls.Add(status,0,5);
        Controls.Add(rows);
        Load += (_,_) =>
        {
            try { store.Read(); }
            catch { failed = true; }
            online.Visible = !extensionsOnly && Connected;
            SelectView(extensionsOnly ? View.Extensions : View.Featured);
        };
    }

    public void SetPaused(bool value)
    {
        if (disposed || paused == value) return;
        paused = value;
        Review();
    }

    private async void Run(Func<Task> operation)
    {
        if (busy || disposed) return;
        busy = true;
        Enabled = false;
        try { await operation(); }
        catch (Exception ex)
        {
            confirm = confirmApply = null;
            if (!disposed) status.Text = ex switch
            {
                InvalidDataException e when e.Message.StartsWith("扩展") || e.Message.StartsWith("最多") => e.Message,
                IOException => "本地数据已变化或文件不可写。请重新打开主题市场后重试。",
                _ => "无法完成操作。请检查方案格式、文件大小或社区连接。"
            };
        }
        finally
        {
            busy = false;
            if (!disposed) { Enabled = true; SyncButtons(); }
        }
    }
    private async Task<JsonArray> SendCommunity(JsonObject? content)
    {
        // A restarted local service has a new origin and credentials. Resolve
        // both together only on explicit actions. Never retry a submission.
        if (ResolveCommunity != null)
        {
            var endpoint = await ResolveCommunity();
            if (disposed) throw new OperationCanceledException();
            (CommunityRoot, CommunityKey) = endpoint;
        }
        return await NativeThemeCommunity.Send(CommunityRoot, CommunityKey, content, lifetime.Token);
    }

    private void SelectView(View view, bool fetched = false)
    {
        if (extensionsOnly && view is not (View.Extensions or View.Installed or View.Preview)) return;
        if (view == View.Shared && !fetched)
        {
            Run(async () =>
            {
                status.Text = "正在获取已审核的主题…";
                shared = await SendCommunity(null);
                if (!disposed) SelectView(View.Shared, true);
            });
            return;
        }
        page = (int)view;
        changing = true;
        filter.Clear();
        for (var i = 0; i < tabs.Count; i++) Highlight(tabs[i], i == page);
        RefreshItems();
    }
    private void RefreshItems()
    {
        changing = true;
        items.BeginUpdate();
        items.Items.Clear();
        var source = (View)page switch
        {
            View.Featured => featured, View.Saved when !failed => store.Favorites,
            View.Extensions => examples, View.Shared => shared, _ => null
        };
        void Add(JsonObject item, int index, string? slot = null)
        {
            if ((item["name"] + " " + item["author"]).Contains(filter.Text.Trim(),StringComparison.OrdinalIgnoreCase))
                items.Items.Add(new Entry(item,index,slot));
        }
        if (source != null) for (int i = 0; i < source.Count; i++) Add(ObjectOf(source[i]),i);
        if ((View)page == View.Installed && !failed)
            foreach (var (slot, item) in store.Registry) Add(ObjectOf(item), -1, slot);
        if ((View)page == View.Preview && imported != null) Add(imported, -1);
        if (items.Items.Count > 0) items.SelectedIndex = 0;
        items.EndUpdate();
        changing = false;
        Review();
    }

    private void SyncButtons()
    {
        bool selected = Current != null;
        bool theme = Current?.Item.ContainsKey("format") == true;
        apply.Enabled = selected && !failed && !(theme && extensionsOnly);
        apply.Text = theme ? Apply == null ? "套用外观" : "套用当前屏幕" : (View)page == View.Installed ? "卸载扩展" : "安装扩展";
        star.Visible = theme && !failed;
        star.Text = (View)page == View.Saved ? "取消收藏" : "收藏";
        save.Enabled = copy.Enabled = selected;
        undo.Visible = previous != null;
        submit.Visible = Connected && theme && localDraft && (View)page == View.Preview && imported?["wallpaper"] == null;
        tabs[(int)View.Preview].Enabled = imported != null;
    }

    private async void Review()
    {
        int version = ++previewVersion;
        confirmApply = null;
        confirm = null;
        thumbnail?.Dispose();
        thumbnail = null;
        preview.Invalidate();
        SyncButtons();
        if (paused) return;
        var value = Current?.Item;
        details.Text = value == null ? "暂无方案。" : $"{value["name"]}   ·   {value["author"]}     {value["description"]}";
        status.Text = failed ? "主题库无法安全读取。原文件已保留，当前只读。" :
            value?["extensions"] is JsonObject ext ? $"包含 {ext.Count} 个扩展   ·   " +
                (value["wallpaper"] == null ? "内置背景" : "含图片") + (Apply == null ? "   ·   仅套用外观。进入桌面设计模式可套用组件布局。" : "   ·   仅调整当前屏幕已有的兼容组件。") :
                value == null ? "可以导入方案或分享当前桌面。" : "声明式扩展   ·   安装后可从扩展组件打开。";
        if (value?["wallpaper"]?.GetValue<string>() is not string uri) return;
        try
        {
            await PreviewGate.WaitAsync(lifetime.Token);
            try
            {
                if (disposed || version != previewVersion) return;
                var bitmap = await Task.Run(() => NativeWall.Decode(NativeWall.Unpack(uri), 480));
                if (disposed || version != previewVersion) { bitmap.Dispose(); return; }
                thumbnail = bitmap;
                preview.Invalidate();
            }
            finally { PreviewGate.Release(); }
        }
        catch { if (!disposed && version == previewVersion) status.Text = "图片预览失败，套用时会重新校验。"; }
    }

    private void PaintItem(Graphics g)
    {
        var view = preview.ClientRectangle;
        if (view.Width < 4 || view.Height < 4 || Current == null) return;
        var value = Current.Item;
        var profile = value["profile"] as JsonObject;
        var code = profile == null ? NativeLook.Standard : NativeLook.Code(profile);
        NativeBackdrop.Paint(g,view,view,code,thumbnail);
        var accent = NativeLook.ColorAt(code[0]);
        if (profile?["frames"]?["home"] is JsonObject boxes && boxes.Count != 0)
        {
            using var surface = new SolidBrush(Color.FromArgb(174,NativeThemeUi.Panel));
            using var pen = new Pen(Color.FromArgb(104,accent));
            using var bar = new SolidBrush(accent);
            foreach (var (_, frame) in boxes)
            {
                if (frame is not JsonArray p) continue;
                Rectangle r = new((int)p[0]! * view.Width / 10000, (int)p[1]! * view.Height / 10000,
                    (int)p[2]! * view.Width / 10000, (int)p[3]! * view.Height / 10000);
                if (r.Width < 4 || r.Height < 4) continue;
                g.FillRectangle(surface,r);
                g.DrawRectangle(pen,r);
                if (r.Width > 16 && r.Height > 12) g.FillRectangle(bar, r.X + 4, r.Y + 5, r.Width / 3, 2);
            }
        }
        else
        {
            var label = value["name"] + "\n" + (value["type"]?.ToString() switch
            {
                "checklist" => string.Join("\n",ArrayOf(value["config"]!["items"]).Select(t => "· " + t)),
                "timer" => $"{value["config"]!["minutes"]} 分钟  /  {value["config"]!["breakMinutes"]} 分钟",
                "world-clock" => string.Join("  ", ArrayOf(value["config"]!["zones"]).Select(t => t!["label"])),
                _ => value["description"]?.ToString()
            });
            TextRenderer.DrawText(g,label,Font,view,accent,TextFormatFlags.HorizontalCenter |
                TextFormatFlags.VerticalCenter | TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix);
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !disposed)
        {
            disposed = true;
            lifetime.Cancel();
            lifetime.Dispose();
            thumbnail?.Dispose();
            previous = null;
        }
        base.Dispose(disposing);
    }
}
