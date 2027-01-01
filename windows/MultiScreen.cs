using System.ComponentModel;
using System.Runtime.InteropServices;

namespace XiyuDesk;

// A single process owns the tray icon, local site, desktop STA and user profile.
// Each display has a separate WebView, navigation and editor. No HWND is owned
// by another workbench HWND: pinning one window must not hide its siblings.
internal sealed partial class Workbench
{
    private readonly Workbench? leader;
    private Workbench OwnerWindow => leader ?? this;
    private DesktopService SharedService => OwnerWindow.desktop ??= new DesktopService();
    private readonly Dictionary<string, Workbench> otherWindows = [];
    private readonly ToolStripMenuItem multiMenu = new("跨屏工作台") { Visible = false };
    private readonly ScreenSwitch screenSwitch = new();
    private ScreenComponent? screenComponent;
    private TaskCompletionSource? observedShutdown;
    private readonly System.Windows.Forms.Timer screenWatch = new() { Interval = 1800 };
    private PageRevision revision = new();
    private ScreenPreference mode = ScreenPreference.Off;
    private DisplayLayouts.Target? bound;
    private bool parked, reconciling, quitting, moving;
    private string ScreenTitle => bound == null ? "汐屿桌面" :
        "汐屿桌面 · " + bound.Info.Name + (leader == null ? " · 主窗口" : "");
    protected override bool ShowWithoutActivation => leader != null;

    private IEnumerable<Workbench> Windows() => otherWindows.Values.Prepend(this)
        .Where(w => !w.IsDisposed && !w.Disposing && !w.closing);

    private Workbench AccessibleWindow() => Windows().FirstOrDefault(w => !w.parked) ?? this;

    private void NotifyScreens(string message, Workbench? sender = null)
    {
        foreach (var window in Windows().ToArray())
        {
            if (window == sender || window.activeWeb is not { } web) continue;
            try
            {
                if (web.Source == site.Root.AbsoluteUri) web.PostWebMessageAsJson(message);
            }
            catch (Exception ex) when (ex is COMException or InvalidOperationException) { }
        }
    }

    private void ConfigureScreens()
    {
        if (preferences == null) return;
        screenComponent = new(Environment.GetEnvironmentVariable("XIYU_SCREEN_COMPONENT"),
            Environment.GetEnvironmentVariable("XIYU_COMPONENT_ROOT"));
        multiMenu.Visible = true;
        menu.Opening += (_, _) => BuildScreenMenu();
        screenWatch.Tick += (_, _) => ReconcileScreens();
        try
        {
            mode = screenComponent.Restore(preferences.LoadScreens());
            if (!mode.Enabled) return;
            // A remembered single-screen pin cannot leak into this mode.
            restoreDisplay = null;
            screenWatch.Start();
            var targets = DesktopLayer.Connected();
            var preferred = DisplayLayouts.Anchor(targets, null, mode.Anchor);
            if (preferred != null) Bind(preferred, opening: true);
        }
        catch (Exception ex) when (SettingError(ex) || ex is InvalidOperationException or Win32Exception)
        {
            Warn("未能恢复跨屏工作台", "已保留原有配置。请检查显示器和本地目录。");
        }
    }

    private static void AddAction(ToolStripMenuItem parent, string label, Action action, bool enabled = true,
        bool selected = false)
    {
        var item = new ToolStripMenuItem(label) { Checked = selected, Enabled = enabled };
        item.Click += (_, _) => action();
        parent.DropDownItems.Add(item);
    }

    private void BuildScreenMenu()
    {
        // Rebuild when opened, not during a hotplug while the pointer may be
        // above an item. A stale click can only target the original instance.
        while (multiMenu.DropDownItems.Count != 0)
        {
            var old = multiMenu.DropDownItems[0];
            multiMenu.DropDownItems.RemoveAt(0);
            old.Dispose();
        }
        var label = !mode.Enabled && screenComponent is { Available: false }
            ? "请在组件市场安装跨屏工作台" : "启用跨屏工作台";
        AddAction(multiMenu, label, () => _ = SetScreens(!mode.Enabled), selected: mode.Enabled);
        attach.Visible = detach.Visible = remember.Visible = reload.Visible = !mode.Enabled;
        pause.Visible = !mode.Enabled && layer != null;
        if (!mode.Enabled) return;
        multiMenu.DropDownItems.Add(new ToolStripSeparator());
        foreach (var w in Windows())
        {
            if (w.bound == null) continue;
            var info = w.bound.Info;
            var state = w.parked ? "已断开" : w.layer != null ? (w.layer.Paused ? "桌面图标" : "已固定") :
                w.Visible ? "窗口" : "已隐藏";
            var item = new ToolStripMenuItem(info.Name + (w == this ? " · 主窗口" : "") +
                $" · {info.Width}×{info.Height} · {state}") { Enabled = !w.parked };
            multiMenu.DropDownItems.Add(item);
            if (w.layer == null)
            {
                AddAction(item, "显示工作台", () => { if (w.Available) w.RestoreWindow(); });
                AddAction(item, "固定到桌面并交互", () => { if (w.Available) w.Pin(); }, w.attach.Enabled);
                if (mode.Pins.Contains(info.Id))
                    AddAction(item, "取消此屏自动固定", () => { if (w.Available) RememberPin(info.Id, false); });
            }
            else
            {
                AddAction(item, w.pause.Text!, () => { if (w.Available) w.ToggleIcons(); });
                AddAction(item, "还原普通窗口", () => { if (w.Available) w.Unpin(); });
            }
            AddAction(item, "重新加载此工作台", () => { if (w.Available) w.Reload(); }, w.reload.Enabled);
        }
        if (bound == null) AddAction(multiMenu, "等待可识别的显示器", () => { }, false);
    }

    private bool Available => !parked && !IsDisposed && !Disposing && !closing && bound != null;

    private bool SaveMode(ScreenPreference next)
    {
        if (preferences == null) return false;
        try
        {
            preferences.SaveScreens(next);
            mode = next;
            return true;
        }
        catch (Exception ex) when (SettingError(ex))
        {
            Warn("未能保存多屏偏好", "请检查本地文件版本、写入权限和空间。已保留之前的偏好。");
            return false;
        }
    }

    private void RememberPin(string id, bool pin)
    {
        if (mode.Enabled && mode.Pins.Contains(id) != pin)
            SaveMode(mode.Pin(id, pin));
    }

    private Task SetScreens(bool enable, Workbench? requester = null,
        Func<bool>? stillCurrent = null, Action<bool>? respond = null)
    {
        bool Ready() => preferences != null && !reconciling && !IsDisposed && !Disposing && !closing &&
            !quitting && (stillCurrent?.Invoke() ?? true) && !Windows().Any(w => w.choosing || !w.Enabled);

        bool Installed()
        {
            // Always permit turning off, including after an external removal.
            if (!enable || screenComponent is not { Available: false }) return true;
            Warn("跨屏工作台", "请在组件市场安装跨屏工作台");
            return false;
        }

        bool Confirm()
        {
            if (!Ready() || !Installed()) return false;
            var here = requester ?? AccessibleWindow();
            var question = enable
                ? "启用跨屏工作台？\n\n每块可识别的扩展屏幕将打开独立工作台。你可以跨屏传送组件、同步卡片、手动联动布局方案和备份多屏布局。\n\n每屏分别保存布局与固定状态，启动或重连时自动恢复。固定后会覆盖该屏桌面图标。请先保存正在编辑的布局。"
                : "停用所有窗口的跨屏工作台？\n\n" +
                    (requester?.leader != null ? "本窗口和其他副窗口将关闭，只保留主窗口。" : "所有副窗口将关闭，只保留主窗口。") +
                    "未保存的布局和未发送的草稿会丢失，请先保存需要保留的内容。\n\n已保存的各屏布局和固定偏好会保留。";
            using var detached = here.DialogOwner();
            return MessageBox.Show(detached ?? here, question, "跨屏工作台", MessageBoxButtons.YesNo,
                MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) == DialogResult.Yes && Ready() && Installed();
        }

        async Task Finish()
        {
            // The initiating satellite must receive its reply before its
            // WebView is removed. Wait for its next display.current round trip.
            // A frozen or reloading view must not prevent shutdown.
            if (requester is { leader: not null, IsDisposed: false })
            {
                var seen = requester.observedShutdown = new(TaskCreationOptions.RunContinuationsAsynchronously);
                await Task.WhenAny(seen.Task, Task.Delay(1200));
                requester.observedShutdown = null;
            }
            if (!mode.Enabled && !IsDisposed && !Disposing) CloseOthers();
        }

        return screenSwitch.Set(enable, () => mode.Enabled, Confirm, () => ApplyScreens(enable),
            respond, () => NotifyScreens("""{"type":"xiyu.displays"}"""), Finish);
    }

    private void ApplyScreens(bool enable)
    {
        if (enable)
        {
            if (overview != null) ActivateWeb(null);
            var info = DesktopLayer.CurrentDisplay(Handle, layer);
            if (info == null)
            {
                Warn("无法可靠识别当前显示器", "请将工作台移动到可识别的扩展屏幕后再试。");
                return;
            }
            var next = mode with { Enabled = true, Anchor = info.Id };
            if (layer != null) next = next.Pin(info.Id, true);
            if (!SaveMode(next)) return;
            screenWatch.Start();
            ReconcileScreens(announce: false);
        }
        else
        {
            if (!SaveMode(mode with { Enabled = false })) return;
            screenWatch.Stop();
            bound = null;
            Text = ScreenTitle;
            if (parked || !Visible)
            {
                parked = false;
                RestoreWindow();
                Bounds = DesktopLayer.Fit(Bounds, Screen.FromHandle(Handle).WorkingArea);
            }
        }
    }

    private void Bind(DisplayLayouts.Target target, bool opening)
    {
        var info = target.Info with { Multi = true, Leader = leader == null };
        var changed = bound?.WorkArea != target.WorkArea;
        var initial = bound == null;
        bound = target with { Info = info };
        if (!failed) Text = ScreenTitle;
        if (opening) StartPosition = FormStartPosition.Manual;
        if (layer == null && !moving)
        {
            var area = target.WorkArea;
            if (WindowState == FormWindowState.Maximized && !area.IntersectsWith(Bounds))
                WindowState = FormWindowState.Normal;
            if (WindowState == FormWindowState.Normal)
            {
                var desired = Bounds;
                if (opening || !area.IntersectsWith(desired))
                {
                    var width = Math.Min(1440, area.Width * 9 / 10);
                    var height = Math.Min(900, area.Height * 9 / 10);
                    desired = new(area.X + (area.Width - width) / 2, area.Y + (area.Height - height) / 2,
                        width, height);
                }
                if (changed || !area.Contains(desired) || desired != Bounds)
                    Bounds = DesktopLayer.Fit(desired, area);
            }
        }
        if (parked)
        {
            parked = false;
            Show();
            SendMotionHint();
        }
        else if (!initial) return;
        if (layer != null || !OwnerWindow.mode.Pins.Contains(info.Id)) return;
        if (opening || !attach.Enabled) restoreDisplay = info.Id;
        else Mount(info.Id);
    }

    private void Park()
    {
        if (parked || moving || choosing || !Enabled) return;
        // Keep the same WebView, display key and draft while disconnected.
        // A detached screen must never write into the remaining monitor.
        if (layer != null && !RestoreWindow(activate: false)) return;
        parked = true;
        Hide();
        SendMotionHint();
    }

    private void ReconcileScreens(bool announce = true)
    {
        if (!mode.Enabled || IsDisposed || Disposing || closing || reconciling) return;
        reconciling = true;
        try
        {
            var targets = DesktopLayer.Connected();
            // A transient zero-screen response is possible during a driver
            // restart. Do not hide every window or assign a different key.
            if (targets.Length == 0) return;
            bool changed = false;
            if (bound == null && DisplayLayouts.Anchor(targets, null, mode.Anchor) is { } first)
            {
                Bind(first, opening: false);
                changed = true;
            }
            foreach (var window in Windows().ToArray())
            {
                var prior = window.bound;
                var target = DisplayLayouts.Anchor(targets, prior?.Info.Id, null);
                var disconnected = window.parked;
                if (target == null) window.Park();
                else window.Bind(target, opening: false);
                changed |= disconnected != window.parked || prior != window.bound;
            }
            foreach (var target in targets)
            {
                var id = target.Info.Id;
                if (id == bound?.Info.Id) continue;
                if (otherWindows.TryGetValue(id, out var old) && !old.IsDisposed) continue;
                var child = new Workbench(site, ticket, sessionKey, this);
                child.Bind(target, opening: true);
                otherWindows[id] = child;
                child.Show();
                changed = true;
            }
            if (changed && announce) NotifyScreens("""{"type":"xiyu.displays"}""");
        }
        catch (Exception ex) when (ex is Win32Exception or InvalidOperationException or ArgumentException)
        {
            if (Environment.TickCount64 >= nextWarning)
            {
                nextWarning = Environment.TickCount64 + 60000;
                Warn("显示器状态暂不可用", "已保留当前窗口和布局，将自动重试。");
            }
        }
        finally { reconciling = false; }
    }

    protected override void OnResizeBegin(EventArgs e)
    {
        moving = true;
        base.OnResizeBegin(e);
    }

    protected override void OnResizeEnd(EventArgs e)
    {
        moving = false;
        base.OnResizeEnd(e);
        CheckOverviewScreen();
        if (bound != null && layer == null) OwnerWindow.ReconcileScreens();
    }

    private void CloseOthers()
    {
        foreach (var child in otherWindows.Values)
        {
            child.quitting = true;
            if (!child.IsDisposed) child.Dispose();
        }
        otherWindows.Clear();
    }

    private void DisposeScreens()
    {
        quitting = true;
        screenWatch.Dispose();
        CloseOthers();
    }
}
