using System.Text.Json;

namespace XiyuDesk;

internal sealed partial class Workbench
{
    private bool Transfer(Workbench target, string id, bool move)
    {
        if (target == this || !target.Available || target.OwnerWindow != OwnerWindow ||
            board is not { Editing: false, Islands: true } source || !NativeCatalog.Resident(id) ||
            source.Placement(id) is not { } box || target.overview?.Installed.Contains(id) != true ||
            target.board?.Editing == true || move && (!source.CanRemove(id) || box.Style.Locked)) return false;
        if (target.board == null) target.OpenBoard(true);
        if (target.board is not { Islands: true } dest || dest.Placement(id)?.Style.Locked == true) return false;
        bool exists = dest.ContainsId(id);
        if (!exists) target.NativeRoute(id);
        if (!dest.ContainsId(id)) return false;
        if (!dest.PlaceCopy(box))
        {
            if (!exists && dest.CanRemove(id)) dest.RemoveTile(id);
            return false;
        }
        if (move && source.CanRemove(id)) source.RemoveTile(id);
        return true;
    }

    private sealed class ScreenPanel : UserControl, INativePanel
    {
        private readonly Workbench here;
        private readonly Button power;
        private readonly ComboBox target = SelectBox(), tile = SelectBox();
        private readonly Label result = NativeThemeUi.Label();
        private readonly ListBox screens = new() { Dock = DockStyle.Fill, IntegralHeight = false,
            BackColor = NativeUi.Top, ForeColor = Color.White, BorderStyle = BorderStyle.None };
        private static ComboBox SelectBox() => new() { Width = 200, DropDownStyle = ComboBoxStyle.DropDownList };
        private sealed record Destination(Workbench Window, string Label)
        {
            public override string ToString() => Label;
        }
        private sealed record Card(string Id)
        {
            public override string ToString() => NativeCatalog.Titles[Id];
        }
        public bool CanLeave => true;
        public void SetPaused(bool value) { if (!value) RefreshTargets(); }
        internal ScreenPanel(Workbench window)
        {
            here = window;
            BackColor = NativeThemeUi.Base;
            Padding = new(22);
            power = NativeUi.Button("启用跨屏", 130, async () =>
                await here.OwnerWindow.SetScreens(!here.OwnerWindow.mode.Enabled, here, () => !IsDisposed), true);
            var top = new FlowLayoutPanel { Dock = DockStyle.Top, Height = 52, AutoScroll = true };
            top.Controls.AddRange([power, NativeUi.Button("刷新屏幕",112,RefreshTargets),
                NativeUi.Button("备份布局",112,Backup), NativeUi.Button("恢复布局",112,RestoreLayout)]);
            var actions = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 104, AutoScroll = true };
            actions.Controls.AddRange([tile, target, NativeUi.Button("复制",74,() => Send(false),true),
                NativeUi.Button("移动",74,() => Send(true)),NativeUi.Button("同步到所有屏幕",152,SyncAll),
                NativeUi.Button("切到同一场景",140,Switch)]);
            result.Dock = DockStyle.Bottom;
            result.Height = 52;
            result.AutoSize = false;
            result.Text = "按显示器独立保存布局。传送组件仅同步外观与位置，不会复制私有会话或运行中的任务。";
            tile.DropDown += (_, _) => ListCards();
            Controls.AddRange([screens, top, actions, result]);
            RefreshTargets();
        }

        private void ListCards()
        {
            string? key = (tile.SelectedItem as Card)?.Id;
            tile.Items.Clear();
            foreach (var id in here.board?.Ids.Where(NativeCatalog.Resident) ?? [])
            {
                int n = tile.Items.Add(new Card(id));
                if (id == key) tile.SelectedIndex = n;
            }
            if (tile.Items.Count > 0 && tile.SelectedIndex == -1) tile.SelectedIndex = 0;
        }

        internal void RefreshTargets()
        {
            if (IsDisposed) return;
            power.Text = here.OwnerWindow.mode.Enabled ? "停用跨屏" : "启用跨屏";
            var old = (target.SelectedItem as Destination)?.Window;
            screens.Items.Clear();
            target.Items.Clear();
            foreach (var window in here.OwnerWindow.Windows())
            {
                var screen = window.CurrentScreen;
                string name = screen == null ? "默认桌面" : $"{screen.Name}    {screen.Width} × {screen.Height}";
                string state = window.parked ? "已断开" : window.layer != null ? "已固定" : "窗口";
                screens.Items.Add($"{name}      {state}      {(window == here ? "当前屏幕" : "")}");
                if (window == here || !window.Available) continue;
                int n = target.Items.Add(new Destination(window, name));
                if (window == old) target.SelectedIndex = n;
            }
            if (target.SelectedIndex == -1 && target.Items.Count > 0) target.SelectedIndex = 0;
            ListCards();
        }

        private void Send(bool move)
        {
            result.Text = tile.SelectedItem is Card card && target.SelectedItem is Destination dest &&
                here.Transfer(dest.Window, card.Id, move) ? "组件已传送。" :
                "请启用跨屏、选择组件与目标，并先处理编辑、锁定和播放中的项目。";
            RefreshTargets();
        }
        private void All(Func<Workbench,bool> action)
        {
            var windows = here.OwnerWindow.Windows().Where(w => w != here && w.Available).ToArray();
            result.Text = windows.Length == 0 ? "未连接其他工作台。" :
                $"已完成 {windows.Count(action)} / {windows.Length} 个屏幕。忙碌、锁定或未配置的屏幕将跳过。";
        }
        private void SyncAll() => All(w => tile.SelectedItem is Card c && here.Transfer(w, c.Id, false));
        private void Switch() => All(w => w.board?.Islands == true && here.board != null &&
            w.overview?.Installed.Contains("scenes") == true && w.board.SwitchScene(here.board.ActiveScene));

        private sealed record BackupRow(string Id, NativeLayout Layout);
        private void Backup()
        {
            using var picker = new SaveFileDialog { FileName = "汐屿多屏布局.json", Filter = "布局文件|*.json", OverwritePrompt = true };
            using var owner = here.DialogOwner();
            if (picker.ShowDialog(owner ?? here) != DialogResult.OK) return;
            try
            {
                var items = new List<BackupRow>();
                foreach (var w in here.OwnerWindow.Windows())
                {
                    var key = w.overview?.DisplayId;
                    if (key == null || w.preferences?.NativeText(key) is not string text) continue;
                    items.Add(new(key, JsonSerializer.Deserialize<NativeLayout>(text, NativeLayout.Options)!));
                }
                if (items.Count == 0) { result.Text = "没有可备份的已保存布局。"; return; }
                File.WriteAllBytes(picker.FileName, JsonSerializer.SerializeToUtf8Bytes(items, NativeLayout.Options));
                result.Text = $"已备份 {items.Count} 个布局，不含组件数据。";
            }
            catch (Exception e) when (SettingError(e)) { result.Text = "无法保存备份。"; }
        }
        private void RestoreLayout()
        {
            using var picker = new OpenFileDialog { Filter = "布局文件|*.json" };
            using var owner = here.DialogOwner();
            if (picker.ShowDialog(owner ?? here) != DialogResult.OK) return;
            try
            {
                using var stream = File.OpenRead(picker.FileName);
                if (stream.Length > 2097152) throw new InvalidDataException();
                var bytes = new byte[stream.Length];
                stream.ReadExactly(bytes);
                var items = JsonSerializer.Deserialize<BackupRow[]>(bytes, NativeLayout.Options);
                if (items == null || items.Length is < 1 or > 32 || items.Any(i => i == null || !DisplayLayouts.ValidId(i.Id) ||
                    !NativeLayout.Valid(JsonSerializer.SerializeToUtf8Bytes(i.Layout, NativeLayout.Options))) ||
                    items.DistinctBy(i => i.Id).Count() != items.Length) throw new InvalidDataException();
                if (MessageBox.Show(owner ?? here, "替换对应屏幕的布局？使用中的窗口将跳过。", "恢复多屏布局",
                    MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
                int count = 0;
                foreach (var w in here.OwnerWindow.Windows().OrderBy(w => w == here).ToArray())
                {
                    if (w.parked || w.preferences == null || w.overview?.DisplayId is not string key ||
                        items.FirstOrDefault(i => i.Id == key) is not { } saved || w.NativeBusy() ||
                        w.board?.Item("sessions") is NativeSessions { Connected: true }) continue;
                    w.preferences.StoreNative(key, w.preferences.NativeText(key), saved.Layout);
                    w.Reload();
                    count++;
                }
                if (!IsDisposed) result.Text = $"已恢复 {count} 个屏幕。";
            }
            catch (Exception e) when (SettingError(e) || e is NotSupportedException)
            { if (!IsDisposed) result.Text = "文件无效或未能完成恢复，请检查屏幕布局。"; }
        }
    }
}
