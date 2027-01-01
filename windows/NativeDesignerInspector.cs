namespace XiyuDesk;

internal sealed partial class NativeBoard
{
    private Control BuildInspector()
    {
        var root = new Panel { Padding = new(10), BackColor = Color.FromArgb(11, 25, 41), ForeColor = Color.White };
        var footer = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 42 };
        var tools = new FlowLayoutPanel { Dock = DockStyle.Top, Height = 42 };
        var page = new Panel { Dock = DockStyle.Fill };
        var header = new Label { Height = 34, Dock = DockStyle.Top, ForeColor = NativeUi.Accent, TextAlign = ContentAlignment.MiddleLeft };
        editHint = new Label { Height = 46, Dock = DockStyle.Bottom, ForeColor = Color.LightSteelBlue, TextAlign = ContentAlignment.MiddleLeft };
        root.Controls.AddRange([page, header, tools, editHint, footer]);
        var tabs = new List<FlowLayoutPanel>();
        void Tab(int n)
        {
            for (int i = 0; i < tabs.Count; i++)
            {
                tabs[i].Visible = i == n;
                tools.Controls[i].ForeColor = i == n ? NativeUi.Top : Color.White;
                tools.Controls[i].BackColor = i == n ? NativeUi.Accent : NativeUi.Top;
            }
            string[] messages = [
                "按住 Ctrl 点标题多选。空白处框选，按住 Alt 暂停吸附。",
                "拖动下沿缩放。按住 Shift 锁定宽高比。",
                "移入卡片可直接操作。退出后恢复旋转与外观。",
                "编辑期间条件暂停。预览可检查实际可见性。"
            ];
            Hint(messages[n]);
        }
        FlowLayoutPanel Add(string title)
        {
            var view = new FlowLayoutPanel { Dock = DockStyle.Fill, AutoScroll = true, WrapContents = true };
            int index = tabs.Count;
            tabs.Add(view);
            page.Controls.Add(view);
            tools.Controls.Add(NativeUi.Button(title, 71, () => Tab(index)));
            return view;
        }
        var layers = Add("图层");
        var geometry = Add("定位");
        var skin = Add("外观");
        var visibility = Add("显示");
        var refreshers = new List<Action<NativeStyle, Rectangle>>();
        bool observed = false;
        static void Break(FlowLayoutPanel view) => view.SetFlowBreak(view.Controls[^1], true);
        static void Caption(FlowLayoutPanel view, string caption)
        {
            view.Controls.Add(new Label { Text = caption, Width = 302, Height = 33, TextAlign = ContentAlignment.MiddleLeft, ForeColor = NativeUi.Accent });
            Break(view);
        }
        static void LabelFor(FlowLayoutPanel view, string text) =>
            view.Controls.Add(new Label { Width = 86, Height = 30, Text = text, TextAlign = ContentAlignment.MiddleLeft });
        static NumericUpDown Number(FlowLayoutPanel view, string text, int min, int max)
        {
            LabelFor(view, text);
            var n = new NumericUpDown { Minimum = min, Maximum = max, Font = NativeUi.Face, Width = 188,
                ForeColor = Color.White, BackColor = NativeUi.Top, BorderStyle = BorderStyle.FixedSingle, AccessibleName = text };
            view.Controls.Add(n);
            Break(view);
            return n;
        }
        static ComboBox Options(FlowLayoutPanel view, string name, string[] names)
        {
            LabelFor(view, name);
            var combo = Picker(names, 191);
            combo.AccessibleName = name;
            view.Controls.Add(combo);
            Break(view);
            return combo;
        }
        static CheckBox Check(FlowLayoutPanel view, string label)
        {
            var check = new CheckBox { Text = label, Width = 146, Height = 30, ForeColor = Color.White };
            view.Controls.Add(check);
            return check;
        }
        void Group(FlowLayoutPanel view, (string Text, Action Click)[] entries, int w = 70)
        {
            foreach (var (text, click) in entries) view.Controls.Add(NativeUi.Button(text, w, click));
            Break(view);
        }
        var lst = new ListBox { Width = 301, Height = 164, IntegralHeight = false, BackColor = NativeUi.Top, Font = NativeUi.Face,
            ForeColor = Color.White, BorderStyle = BorderStyle.None, AccessibleName = "组件图层" };
        layers.Controls.Add(lst);
        Break(layers);
        var picking = Check(layers, "连续多选");
        picking.CheckedChanged += (_, _) => multi = picking.Checked;
        var magnet = Check(layers, "智能吸附");
        magnet.Checked = true;
        magnet.CheckedChanged += (_, _) => freeDrag = !magnet.Checked;
        Break(layers);
        var layerIds = Array.Empty<string>();
        lst.MouseDown += (_, e) =>
        {
            int index = lst.IndexFromPoint(e.Location);
            if (index >= 0 && index < layerIds.Length) Pick(layerIds[index], multi || (ModifierKeys & (Keys.Control | Keys.Shift)) != 0);
        };
        lst.KeyDown += (_, e) =>
        {
            if (e.KeyCode == Keys.Enter && lst.SelectedIndex >= 0) Pick(layerIds[lst.SelectedIndex], multi);
        };
        Group(layers, [("全选", SelectAllCards), ("锁定", () => Alter(ToggleLock)),
            ("组合", () => Alter(() => Combine(false))), ("解组", () => Alter(() => Combine(true)))]);
        Group(layers, [("进入当前组", () => { if (primary != null) InspectGroup(primary); }),
            ("返回上层", Ascend)], 145);
        Caption(layers, "堆叠顺序");
        Group(layers, [("置顶", () => Alter(() => Layer("front"))), ("上移", () => Alter(() => Layer("up"))),
            ("下移", () => Alter(() => Layer("down"))), ("置底", () => Alter(() => Layer("back")))]);
        Caption(layers, "对齐与等间距");
        foreach (var group in new[] { new[] {"left", "cx", "right", "dx"}, new[] {"top", "cy", "bottom", "dy"}, new[] {"width", "height", "size"} })
        {
            var names = new Dictionary<string,string>
            {
                ["left"] = "左对齐", ["cx"] = "水平中", ["right"] = "右对齐", ["dx"] = "横等距",
                ["top"] = "顶对齐", ["cy"] = "垂直中", ["bottom"] = "底对齐", ["dy"] = "纵等距",
                ["width"] = "同宽", ["height"] = "同高", ["size"] = "同尺寸"
            };
            Group(layers, group.Select(k => (names[k], (Action)(() => Alter(() => ArrangeSelection(k))))).ToArray());
        }
        Caption(geometry, "主项位置与尺寸  ·  像素");
        var x = Number(geometry, "横向坐标", 0, 50000);
        var y = Number(geometry, "纵向坐标", 0, 50000);
        var w = Number(geometry, "宽度", 1, 50000);
        var h = Number(geometry, "高度", 1, 50000);
        var lockRatio = Check(geometry, "保持宽高比");
        Break(geometry);
        void Position()
        {
            if (Primary is not { } t || t.Locked) { Hint("请先选择未锁定组件。"); return; }
            var rect = new Rectangle((int)x.Value, (int)y.Value, (int)w.Value, (int)h.Value);
            if (lockRatio.Checked && t.Geometry.Style.Ratio is int ratio)
            {
                if (rect.Width == t.Width) rect.Width = (int)Math.Round(rect.Height * ratio / 10000d);
                else rect.Height = (int)Math.Round(rect.Width * 10000d / ratio);
            }
            if (Fit(t, rect) != rect) { Hint("超出工作区或小于组件最小尺寸。"); return; }
            CommitPositions(new() { [t] = rect });
            t.UpdateStyle(t.Geometry.Style with { Ratio = lockRatio.Checked ? (int)Math.Clamp(Math.Round(rect.Width * 10000d / rect.Height), 100, 1000000) : null });
        }
        Group(geometry, [("应用位置与尺寸", () => Alter(Position))], 186);
        Caption(geometry, "旋转与缩放");
        var angle = Number(geometry, "旋转角度", -180, 180);
        var zoom = Number(geometry, "内容缩放 %", 60, 160);
        var fit = Options(geometry, "内容适配", ["自适应", "完整容纳", "铺满"]);
        string[] fits = ["auto", "contain", "flow"];
        void Rotate(int delta) => Alter(() =>
        {
            foreach (var t in Chosen.Where(Mutable).ToArray())
            {
                var s = t.Geometry.Style;
                int a = delta == 0 ? (int)angle.Value : ((s.Rotate + delta + 540) % 360) - 180;
                t.UpdateStyle(s with { Rotate = a, Zoom = (int)zoom.Value, Fit = fits[fit.SelectedIndex] });
            }
        });
        Group(geometry, [("逆转 90°", () => Rotate(-90)), ("顺转 90°", () => Rotate(90)), ("应用", () => Rotate(0))], 94);
        refreshers.Add((s, r) =>
        {
            x.Value = Math.Clamp(r.X, 0, 50000); y.Value = Math.Clamp(r.Y, 0, 50000);
            w.Value = Math.Clamp(r.Width, 1, 50000); h.Value = Math.Clamp(r.Height, 1, 50000);
            lockRatio.Checked = s.Ratio != null; angle.Value = s.Rotate; zoom.Value = s.Zoom; fit.SelectedIndex = Array.IndexOf(fits, s.Fit);
        });
        var only = Check(skin, "仅应用到主项");
        Break(skin);
        string[] shapes = ["auto", "square", "round", "pill", "circle", "custom"];
        string[] materials = ["auto", "glass", "solid", "mist", "ink", "clear"];
        var shape = Options(skin, "形状", ["自适应", "方形", "圆角", "胶囊", "圆形", "自定义"]);
        var material = Options(skin, "材质", ["原生", "玻璃", "实色", "柔雾", "墨色", "透明"]);
        var opacity = Number(skin, "不透明度 %", 10, 100);
        var radius = Number(skin, "圆角 %", 0, 50);
        var stroke = Number(skin, "描边", 0, 12);
        TextBox ColorBox(string text)
        {
            LabelFor(skin, text);
            var box = new TextBox { MaxLength = 7, Width = 188, BackColor = NativeUi.Top, ForeColor = Color.White,
                AccessibleName = text, Font = NativeUi.Face, BorderStyle = BorderStyle.FixedSingle };
            skin.Controls.Add(box);
            Break(skin);
            return box;
        }
        var outline = ColorBox("描边色");
        var shadow = Number(skin, "阴影 %", 0, 100);
        var tint = ColorBox("阴影色");
        var blur = Number(skin, "模糊", 0, 96);
        var dx = Number(skin, "水平偏移", -64, 64);
        var dy = Number(skin, "垂直偏移", -64, 64);
        void ApplySkin(NativeStyle source)
        {
            foreach (var t in Chosen.Where(t => !only.Checked || t.Id == primary).ToArray())
            {
                var s = t.Geometry.Style;
                t.UpdateStyle(s with { Shape = source.Shape, Material = source.Material, Opacity = source.Opacity,
                    Radius = source.Radius, Stroke = source.Stroke, StrokeColor = source.StrokeColor,
                    Shadow = source.Shadow, ShadowColor = source.ShadowColor, Blur = source.Blur, OffsetX = source.OffsetX, OffsetY = source.OffsetY });
            }
        }
        void ReadSkin()
        {
            if (!NativeStyle.ColorValid(outline.Text) || !NativeStyle.ColorValid(tint.Text))
            { Hint("请输入 #RRGGBB 格式的颜色。"); return; }
            Alter(() => ApplySkin(new NativeStyle { Shape = shapes[shape.SelectedIndex], Material = materials[material.SelectedIndex],
                Opacity = (int)opacity.Value, Radius = (int)radius.Value, Stroke = (int)stroke.Value, StrokeColor = outline.Text,
                Shadow = (int)shadow.Value, ShadowColor = tint.Text, Blur = (int)blur.Value, OffsetX = (int)dx.Value, OffsetY = (int)dy.Value }));
        }
        Group(skin, [("应用外观", ReadSkin), ("复制外观", () => { brush = Primary?.Geometry.Style; Hint("已复制主项外观。"); }),
            ("粘贴外观", () => { if (brush != null) Alter(() => ApplySkin(brush)); })], 94);
        refreshers.Add((s, _) =>
        {
            shape.SelectedIndex = Array.IndexOf(shapes, s.Shape); material.SelectedIndex = Array.IndexOf(materials, s.Material);
            opacity.Value = s.Opacity; radius.Value = s.Radius; stroke.Value = s.Stroke; outline.Text = s.StrokeColor;
            shadow.Value = s.Shadow; tint.Text = s.ShadowColor; blur.Value = s.Blur; dx.Value = s.OffsetX; dy.Value = s.OffsetY;
        });
        Caption(visibility, "主项显示条件");
        var condition = Options(visibility, "条件", ["始终显示", ..Triggers]);
        var from = TimePicker(8);
        var to = TimePicker(18);
        LabelFor(visibility, "开始 / 结束");
        visibility.Controls.AddRange([from, to]);
        Break(visibility);
        condition.SelectedIndexChanged += (_, _) => from.Enabled = to.Enabled = condition.SelectedIndex == 1;
        Group(visibility, [("保存显示条件", () => Alter(() =>
        {
            if (Primary is not { } tile) return;
            if (condition.SelectedIndex == 1 && Minute(from) == Minute(to)) { Hint("开始与结束时间须不同。"); return; }
            tile.UpdateStyle(tile.Geometry.Style with
            {
                VisibleWhen = condition.SelectedIndex == 0 ? null : NativeRule.Conditions[condition.SelectedIndex - 1],
                FromMinute = condition.SelectedIndex == 1 ? Minute(from) : null, ToMinute = condition.SelectedIndex == 1 ? Minute(to) : null
            });
        }))], 176);
        refreshers.Add((s, _) =>
        {
            condition.SelectedIndex = s.VisibleWhen == null ? 0 : Array.IndexOf(NativeRule.Conditions, s.VisibleWhen) + 1;
            from.Enabled = to.Enabled = condition.SelectedIndex == 1;
            from.Value = DateTime.Today.AddMinutes(s.FromMinute ?? 480); to.Value = DateTime.Today.AddMinutes(s.ToMinute ?? 1080);
        });
        Group(footer, [("撤销", () => Undo(false)), ("重做", () => Undo(true)),
            ("预览", () => { preview = !preview; page.Enabled = !preview; ApplyConditions(Situation()); RefreshDesign();
                footer.Controls[2].Text = preview ? "编辑" : "预览"; }),
            ("取消", () => CompleteDesign(true)), ("保存", () => CompleteDesign(false))], 56);
        redraw = () =>
        {
            if (observed || root.IsDisposed) return;
            observed = true;
            try
            {
                var sequence = Residents.ToArray();
                layerIds = sequence.Select(t => t.Id).ToArray();
                int first = lst.TopIndex;
                lst.BeginUpdate();
                lst.Items.Clear();
                foreach (var tile in sequence)
                {
                    int group = this.Group(tile);
                    lst.Items.Add((selection.Contains(tile.Id) ? " ✓  " : "     ") + NativeCatalog.Titles[tile.Id] +
                        (tile.Locked ? "   ·  已锁" : "") + (group != 0 ? $"   ·  组 {group}" : ""));
                }
                lst.SelectedIndex = Array.IndexOf(layerIds, primary);
                if (first >= 0 && first < sequence.Length) lst.TopIndex = first;
                lst.EndUpdate();
                header.Text = selection.Count == 0 ? "请从上方组件库添加或选择组件" :
                    $"已选择 {selection.Count} 项    /    主项 · {NativeCatalog.Titles[primary!]}    /    深度 {path.Count}";
                if (Primary is { } t) foreach (var refresh in refreshers) refresh(t.Geometry.Style, t.Bounds);
                footer.Controls[0].Enabled = back.Count > 0 && !preview;
                footer.Controls[1].Enabled = forward.Count > 0 && !preview;
            }
            finally { observed = false; }
        };
        Tab(0);
        return root;
    }
}
