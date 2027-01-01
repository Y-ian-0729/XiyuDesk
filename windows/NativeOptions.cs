using System.Text.Json;
using System.Text.Json.Nodes;

namespace XiyuDesk;

internal sealed partial class Workbench
{
    private void ShowOptions(NativeBoard owner, string id)
    {
        if (owner.ContainsId("settings"))
        {
            if (!owner.CanRemove("settings")) { owner.Raise("settings"); return; }
            owner.RemoveTile("settings");
        }
        if (id == "music" && OwnerWindow.Windows().Any(w => w.board?.Item(id) is NativeMusic { CanLeave: false }))
        { Warn("正在播放音乐", "请先暂停播放，再管理本地列表。"); return; }
        Control panel = id switch
        {
            "software" => new NativeStudio(studioRuntime!, true),
            "moyi" or "kmp" => new NativePersonal(preferences!, id, DialogOwner,
                (trigger, title) => OwnerWindow.studioRuntime?.Emit(trigger, title)),
            "music" => new NativePlaylist(preferences!, DialogOwner, RefreshMusic),
            "extensions" => new NativeThemes(preferences!, DialogOwner, VisualChanged, overview!.DisplayId, extensionsOnly: true)
            {
                ActiveScene = () => owner.ActiveScene
            },
            "explain" or "translation" => new TutorSetup(this, owner.Item(id) as NativeTutor),
            _ => Options(owner, id)
        };
        owner.AddTile("settings", NativeCatalog.Titles.GetValueOrDefault(id, "工作台") + "     /     管理", panel);
    }

    private void RefreshMusic()
    {
        foreach (var w in OwnerWindow.Windows())
            if (w.board?.Item("music") is NativeMusic music) music.RefreshPlaylist();
    }

    private Control Options(NativeBoard owner, string page)
    {
        var panel = new Panel { Padding = new(22), BackColor = NativeThemeUi.Base, AutoScroll = true };
        var body = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, ColumnCount = 1 };
        body.ColumnStyles.Add(new(SizeType.Percent, 100));
        panel.Controls.Add(body);
        Label Caption(string text, int height = 43)
        {
            var label = NativeThemeUi.Label(text);
            label.Height = height;
            label.Dock = DockStyle.Top;
            body.Controls.Add(label);
            return label;
        }
        FlowLayoutPanel Row()
        {
            var row = NativeThemeUi.Row();
            body.Controls.Add(row);
            return row;
        }
        void Open(string id)
        {
            if (board != owner || closing) return;
            owner.RemoveTile("settings");
            NativeRoute(id);
        }
        if (page == "weather")
        {
            Caption("天气     /     地点授权").ForeColor = NativeUi.Accent;
            Caption("允许后，工作台会将下方坐标发送给 MET Norway 获取预报。坐标保存于本机，可随时撤销。",56);
            var store = new NativeCardStore(preferences!, "weather");
            try { store.Load(); }
            catch (Exception ex) when (NativeCardStore.DataError(ex))
            { Caption("地点记录不可读，原文件已保留。"); return panel; }
            var location = NativeCard.AuthorizedPlace(store.Current);
            NumericUpDown Number(int max, double? initial) => new()
            {
                Minimum = -max, Maximum = max, DecimalPlaces = 4, Increment = .01m, Width = 122,
                Value = (decimal)(initial ?? 0)
            };
            var lat = Number(90, location?.Lat);
            var lon = Number(180, location?.Lon);
            using var cities = typeof(Workbench).Assembly.GetManifestResourceStream("Cities.txt");
            if (cities != null)
            {
                using var source = new StreamReader(cities);
                var search = new TextBox { PlaceholderText = "搜索城市名或拼音", Width = 210, MaxLength = 24 };
                var picker = new ComboBox { Width = 206, DropDownStyle = ComboBoxStyle.DropDownList };
                var points = source.ReadToEnd().Split('\n',StringSplitOptions.RemoveEmptyEntries).Select(line => line.Trim().Split(' ')).ToArray();
                void Filter()
                {
                    picker.Items.Clear();
                    foreach (var point in points)
                        if (point[0].Contains(search.Text.Trim()) || point[1].Contains(search.Text.Trim(),StringComparison.OrdinalIgnoreCase))
                            picker.Items.Add(point[0]);
                    if (picker.Items.Count > 0) picker.SelectedIndex = 0;
                }
                search.TextChanged += (_, _) => Filter();
                Filter();
                Row().Controls.AddRange([search,picker,NativeUi.Button("填入坐标",104,() =>
                {
                    if (picker.SelectedItem is not string name) return;
                    var point = points.First(p => p[0] == name);
                    lat.Value = decimal.Parse(point[2], System.Globalization.CultureInfo.InvariantCulture);
                    lon.Value = decimal.Parse(point[3], System.Globalization.CultureInfo.InvariantCulture);
                })]);
            }
            Row().Controls.AddRange([NativeThemeUi.Label("纬度"),lat,NativeThemeUi.Label("经度"),lon]);
            var buttons = Row();
            var status = Caption(location == null ? "未授权" : "已允许按坐标获取天气。");
            void Write(bool allow)
            {
                try
                {
                    var doc = allow ? new JsonObject { ["lat"] = (double)lat.Value, ["lon"] = (double)lon.Value, ["consent"] = "MET-2026-11-05" }
                        : new JsonObject();
                    if (!store.SaveLocation(doc)) throw new InvalidDataException();
                    (owner.Item("weather") as NativeCard)?.StudioReload();
                    status.Text = allow ? "已保存地点并授权。" : "已撤销授权。";
                }
                catch (Exception e) when (NativeCardStore.DataError(e)) { status.Text = "设置已变化或不可写，请重新打开。"; }
            }
            buttons.Controls.AddRange([NativeUi.Button("同意并保存", 122, () => Write(true), true),
                NativeUi.Button("撤销授权", 110, () => Write(false))]);
        }
        if (page is "monitor" or "resources")
        {
            Caption("工作台进程    /    本次快照").ForeColor = NativeUi.Accent;
            using var process = System.Diagnostics.Process.GetCurrentProcess();
            Caption($"宿主专用提交量    {process.PrivateMemorySize64 / 1048576d:F1} MiB    ·    线程   {process.Threads.Count}    ·    本地服务   {(Backend?.Running == true ? "运行中" : "未驻留")}");
            foreach (var w in OwnerWindow.Windows())
                Caption((w.CurrentScreen?.Name ?? "默认屏幕") + "    /    " +
                    string.Join("  ·  ", w.board?.Ids.Where(NativeCatalog.Resident).Select(id => NativeCatalog.Titles[id]) ?? []));
            Caption("原生组件共享进程。系统无法分别核算每张卡片的工作集，这里仅显示可核实的宿主数据。");
        }

        Caption("快速访问    /    项目与组件").ForeColor = NativeUi.Accent;
        var filter = new TextBox { PlaceholderText = "输入项目、组件或指令名称", Dock = DockStyle.Top, MaxLength = 80 };
        body.Controls.Add(filter);
        var list = Row();
        void Link(string name, string id) => list.Controls.Add(NativeThemeUi.Action(name, () => Open(id)));
        Link("组件市场","widgets");
        Link("系统桌面","islands");
        if (LiveKey != null) Link("独立任务","live");
        var model = ModelFor(CurrentScreen, false);
        if (model != null)
        {
            for (int i = 0; i < model.Projects.Length; i++) Link(model.Projects[i].Name, "project" + i);
            foreach (var pair in NativeCatalog.Titles)
                if (model.Installed.Contains(pair.Key)) Link(pair.Value, pair.Key);
        }
        filter.TextChanged += (_, _) =>
        {
            list.SuspendLayout();
            foreach (Control item in list.Controls)
                item.Visible = item.Text.Contains(filter.Text.Trim(), StringComparison.CurrentCultureIgnoreCase);
            list.ResumeLayout();
        };
        filter.KeyDown += (_, e) =>
        {
            if (e.KeyCode != Keys.Enter) return;
            e.SuppressKeyPress = true;
            list.Controls.OfType<Button>().FirstOrDefault(b => b.Visible)?.PerformClick();
        };
        Caption("性能模式    /    当前会话保持打开").ForeColor = NativeUi.Accent;
        var speedRow = Row();
        foreach (var (id, name) in new[] { ("lean","极致轻量"), ("balanced","均衡"), ("smooth","高帧率"), ("studio","高性能") })
        {
            var button = NativeThemeUi.Action(name, () =>
            {
                OwnerWindow.ChooseSpeed(id);
                foreach (Button b in speedRow.Controls) NativeThemeUi.Highlight(b, Equals(speed, b.Tag));
            }, speed == id);
            button.Tag = id;
            speedRow.Controls.Add(button);
        }
        return panel;
    }
}
