using System.Text.Json;

namespace XiyuDesk;

internal sealed partial class NativeApps
{
    private static readonly string[] Tools = ["0", "1", "2", "3", "7", "8"];
    private static readonly string[] Lens = ["关闭", "轻柔", "标准", "强烈"];
    private DockLayout layout = new(Tools, []);
    private Dictionary<string, AppEntry> catalog = [];
    private string[] results = [];
    private string[] pins = [];
    private bool loaded, scanned, editing;
    private string filter = "", edited = "";
    private readonly TextBox editBox = new()
    {
        MaxLength = 16, BorderStyle = BorderStyle.FixedSingle, ForeColor = Ink, BackColor = Panel,
        AccessibleName = "自定义分类，留空恢复自动分类"
    };
    private bool Ready => loaded && !saving && !loading && !editing;
    private bool Available(string id) => id switch
    {
        "8" => installed.Contains("music"), "2" => installed.Contains("archive"),
        "7" => installed.Contains("organizer"), _ => true
    };
    private string AppName(string id) => id switch
    {
        "0" => installed.Contains("apps") ? "应用库" : "管理 Dock",
        "1" => "项目总览", "2" => "导入会话", "3" => "项目对话", "7" => "整理桌面", "8" => "音乐",
        _ => catalog.TryGetValue(id, out var app) ? app.Name : (scanned ? "应用不可用" : "读取中")
    };
    private string Category(string id) => layout.Groups.TryGetValue(id, out var label) ? label :
        catalog.TryGetValue(id, out var app) ? app.Category : Tools.Contains(id) ? "工作台" : "不可用";

    private void SetupLibrary()
    {
        searchBox.Controls.Add(search);
        Controls.AddRange([searchBox, editBox]);
        search.TextChanged += (_, _) => UpdateLibrary(true);
        AddButton("filter", "全部分类 ▾", FilterMenu);
        AddButton("refresh", "刷新", () => { if (loaded) _ = RefreshAsync(); else ReloadDock(); });
        AddButton("organize", "整理桌面", () => open("organizer"), true);
        AddButton("magnify", "", () => _ = SaveAsync(layout with { Magnify = (layout.Magnify + 1) % 4 }));
        AddButton("restore", "恢复默认", () => _ = SaveAsync(layout with { Order = Tools, Magnify = 2 }));
        AddButton("commit", "保存分类", () => EditFinished(true), true);
        AddButton("close", "取消", () => EditFinished(false));
        tips.SetToolTip(buttons["restore"], "恢复初始快捷入口和标准放大，保留自定义分类");
        tips.SetToolTip(buttons["magnify"], "切换悬停放大强度，遵循系统动画偏好");
        Say("正在读取应用库…");
    }

    private void ArrangeLibrary()
    {
        int top = gap, right = Width - pad;
        var edit = buttons["commit"];
        edit.Visible = buttons["close"].Visible = editBox.Visible = editing;
        edit.Bounds = new(right - U(160), top, U(88), buttonHeight);
        buttons["close"].Bounds = new(right - U(64), top, U(64), buttonHeight);
        editBox.Bounds = new(pad, top + (buttonHeight - editBox.Height) / 2, Math.Max(1, span - U(168)), buttonHeight);
        bool show = installed.Contains("organizer");
        buttons["organize"].Visible = !editing && show;
        buttons["organize"].Bounds = new(right - U(88), top, U(88), buttonHeight);
        if (show) right -= U(96);
        buttons["refresh"].Visible = buttons["filter"].Visible = searchBox.Visible = !editing;
        buttons["refresh"].Bounds = new(right - U(60), top, U(60), buttonHeight);
        buttons["filter"].Bounds = new(right - U(188), top, U(120), buttonHeight);
        searchBox.Bounds = new(pad, top, Math.Max(1, right - pad - U(196)), buttonHeight);
        search.Bounds = new(gap, (buttonHeight - search.PreferredHeight) / 2, Math.Max(1, searchBox.Width - 2 * gap), buttonHeight);
        top += buttonHeight + gap;
        section.Bounds = new(pad, top, span, buttonHeight);
        right = Width - pad;
        tray!.Visible = buttons["restore"].Visible = buttons["magnify"].Visible = WithDock;
        buttons["magnify"].Bounds = new(right - U(190), top, U(104), buttonHeight);
        buttons["restore"].Bounds = new(right - U(80), top, U(80), buttonHeight);
        top += buttonHeight + U(4);
        if (WithDock)
        {
            section.Width = Math.Max(1, span - U(194));
            tray.Bounds = new(pad, top, span, Math.Min(U(82), Math.Max(U(62), Height / 7)));
            top = tray.Bottom + gap;
        }
        status.Bounds = new(pad, Height - U(33), span, U(28));
        SetList(top, status.Top - U(3));
    }

    internal async void ReloadDock()
    {
        if (stopped || Organizer) return;
        pendingReload = true;
        if (!Active || loading || saving || editing) return;
        pendingReload = false;
        loading = true;
        UpdateLibrary();
        try
        {
            var result = await request("dock.load", new { });
            if (stopped) return;
            var saved = result.ValueKind == JsonValueKind.Null ? new DockLayout(Tools, []) : result.Deserialize<DockLayout>(json);
            if (saved?.Valid() != true) throw new InvalidDataException();
            layout = saved;
            loaded = true;
        }
        catch (Exception)
        {
            loaded = false;
            Say("无法读取 Dock 设置，已暂停写入。请刷新后重试。", true);
        }
        finally
        {
            loading = false;
            UpdateLibrary();
        }
        if (stopped) return;
        if (pendingReload) ReloadDock();
        else if (!scanned && (!Shelf || layout.Order.Any(DockLayout.IsApp))) await RefreshAsync();
    }

    private async Task RefreshAsync()
    {
        if (stopped || refreshing || !Active) return;
        refreshing = true;
        UpdateLibrary();
        if (!Shelf && loaded) Say("正在读取 Windows 应用…");
        try
        {
            var result = await request("apps.list", new { });
            if (stopped) return;
            catalog = (result.Deserialize<AppEntry[]>(json) ?? [])
                .Where(a => DockLayout.IsApp(a.Id) && !string.IsNullOrWhiteSpace(a.Name) && !string.IsNullOrEmpty(a.Category))
                .ToDictionary(a => a.Id);
            scanned = true;
            ClearIcons();
            if (!Shelf && loaded && !editing)
                Say(WithDock ? "点击打开应用 · 拖入 Dock 固定或拖动排序 · 右键查看更多操作" : "点击打开应用 · 右键编辑分类");
        }
        catch (Exception) { Say("无法读取 Windows 应用，请刷新后重试。", true); }
        finally
        {
            refreshing = false;
            UpdateLibrary();
        }
    }

    private async Task SaveAsync(DockLayout next)
    {
        if (!Active || !Ready) return;
        if (!next.Valid()) { Say("分类或固定数量超出限制，未保存。", true); return; }
        saving = true;
        UpdateLibrary();
        try
        {
            var result = await request("dock.save", new { order = next.Order, groups = next.Groups, magnify = next.Magnify });
            if (stopped) return;
            if (result.ValueKind != JsonValueKind.True) throw new InvalidDataException();
            layout = next;
            if (!Shelf) Say(WithDock ? "已保存更改 · 拖动图标排序 · 右键查看更多操作" : "分类已保存");
        }
        catch (Exception)
        {
            Say("更改未保存，正在重新加载上次保存的布局。", true);
            pendingReload = true;
        }
        finally
        {
            saving = false;
            UpdateLibrary();
            if (pendingReload) ReloadDock();
        }
    }

    private void UpdateLibrary(bool reset = false)
    {
        if (stopped || Organizer) return;
        pins = layout.Order.Where(Available).ToArray();
        tray!.Invalidate();
        if (Shelf) { VisibleIcons(); return; }
        string text = search.Text.Trim();
        IEnumerable<string> source = filter == "*" ? pins : Tools.Where(Available).Concat(catalog.Keys);
        if (filter.StartsWith('/')) source = source.Where(id => Category(id) == filter[1..]);
        results = source.Where(id => AppName(id).Contains(text, StringComparison.CurrentCultureIgnoreCase) ||
            Category(id).Contains(text, StringComparison.CurrentCultureIgnoreCase)).ToArray();
        buttons["filter"].Text = (filter switch { "" => "全部分类", "*" => "已固定", _ => filter[1..] }) + "  ▾";
        int hidden = layout.Order.Length - pins.Length;
        section.Text = $"应用  {results.Length}" + (WithDock ? $"     Dock  {pins.Length} / 13" +
            (hidden > 0 ? $"   保留 {hidden}" : "") : "");
        buttons["magnify"].Text = $"放大  {Lens[layout.Magnify]}";
        buttons["restore"].Enabled = buttons["magnify"].Enabled = Ready;
        buttons["refresh"].Enabled = !refreshing && !loading && !saving;
        list!.Arrange(reset);
    }

    private void FilterMenu()
    {
        var popup = NewMenu();
        void Add(string key, string label) => Option(popup, label, () => { filter = key; UpdateLibrary(true); }, true, key == filter);
        Add("", "全部分类");
        if (WithDock) Add("*", "已固定");
        foreach (var category in Tools.Where(Available).Concat(catalog.Keys).Select(Category).Distinct().Order())
            Add("/" + category, category);
        popup.Show(buttons["filter"], 0, buttonHeight);
    }

    private void EditCategory(string id)
    {
        if (!Ready || Shelf || !installed.Contains("apps") || !catalog.ContainsKey(id)) return;
        editing = true;
        edited = id;
        editBox.Text = Category(id);
        Say($"“{AppName(id)}” 的分类 · 最多 16 个字符 · 清空恢复自动分类");
        Arrange();
        UpdateLibrary();
        editBox.Focus();
        editBox.SelectAll();
    }

    private void EditFinished(bool save)
    {
        if (!editing) return;
        string value = editBox.Text.Trim();
        if (save && value.Any(char.IsControl)) { Say("分类名称含无效字符。", true); return; }
        editing = false;
        Arrange();
        UpdateLibrary();
        if (pendingReload) { ReloadDock(); Say("其他窗口已更新配置，请重新编辑。", true); return; }
        if (!save || !catalog.TryGetValue(edited, out var app)) { Say("已取消更改"); return; }
        var groups = new Dictionary<string, string>(layout.Groups);
        if (value.Length == 0 || value == app.Category) groups.Remove(edited);
        else groups[edited] = value;
        _ = SaveAsync(layout with { Groups = groups });
    }

    private void TogglePin(string id)
    {
        if (!Ready || !WithDock || id == "0") return;
        if (layout.Order.Contains(id)) _ = SaveAsync(layout with { Order = layout.Order.Where(k => k != id).ToArray() });
        else Place(id, pins.Length);
    }

    // The index is in the visible strip. Preserve unavailable tools and their saved order.
    private void Place(string id, int index)
    {
        if (!Active || !Ready || !WithDock || !Available(id) ||
            (!Tools.Contains(id) && !catalog.ContainsKey(id) && !layout.Order.Contains(id))) return;
        var order = layout.Order.ToList();
        bool pinned = order.Remove(id);
        if (order.Count >= 13) { Say("Dock 最多固定 13 项，请先移除一个图标。", true); return; }
        var others = order.Where(Available).ToArray();
        index = Math.Clamp(index, 0, others.Length);
        if (pinned && Array.IndexOf(pins, id) == index) return;
        order.Insert(index == others.Length ? order.Count : order.IndexOf(others[index]), id);
        _ = SaveAsync(layout with { Order = [.. order] });
    }

    private async void Launch(string id)
    {
        if (!Active || launching || !CanLeave || !Available(id)) return;
        if (Tools.Contains(id))
        {
            open(id switch { "0" => "apps", "1" => "home", "2" => "web:archive", "3" => "project0", "7" => "organizer", _ => "music" });
            return;
        }
        if (!catalog.ContainsKey(id)) { Say("应用不可用，请在应用库中刷新。", true); return; }
        launching = true;
        try
        {
            var result = await request("apps.launch", new { id });
            if (result.ValueKind != JsonValueKind.True) throw new InvalidOperationException();
            if (!Shelf) Say("已请求启动 " + AppName(id));
        }
        catch (Exception) { Say("启动失败，请刷新应用库后重试。", true); }
        finally { launching = false; }
    }

    private void ItemMenu(Control source, string id, Point point)
    {
        if (!Active || editing) return;
        var popup = NewMenu();
        Option(popup, "打开  " + AppName(id), () => Launch(id), Tools.Contains(id) || catalog.ContainsKey(id), true);
        if (WithDock && id != "0")
            Option(popup, pins.Contains(id) ? "从 Dock 移除" : "固定到 Dock", () => TogglePin(id), Ready);
        if (!Shelf && installed.Contains("apps") && catalog.ContainsKey(id))
            Option(popup, "编辑分类", () => EditCategory(id), Ready);
        if (Shelf && id != "0") Option(popup, "管理 Dock", () => open("apps"));
        popup.Show(source, point);
    }
}
