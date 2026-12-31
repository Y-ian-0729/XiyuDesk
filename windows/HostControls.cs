using System.ComponentModel;
using System.Security;
using System.Text.Json;

namespace XiyuDesk;

internal sealed partial class Workbench
{
    private readonly ToolStripMenuItem remember = new("记住固定状态") { Enabled = false };
    private readonly ToolStripMenuItem startAtLogin = new("登录时启动（需安装版）") { Enabled = false };
    private readonly ToolStripMenuItem reload = new("重新加载") { Enabled = false };
    private readonly System.Windows.Forms.Timer wakeTimer = new() { Interval = 350 };
    private readonly System.Windows.Forms.Timer loading = new() { Interval = 30000 };
    private WindowSettings? preferences;
    private LoginStartup? startup;
    private string? restoreDisplay;
    private bool recoverOnLaunch, failed, closing, wasMaximized, layoutQueued;
    private long nextWarning;
    private Control? recovery;
    internal bool DesktopWindowLost { get; private set; }

    // Only Program.Main enables persistence. Preview URLs and test windows
    // don't read the user's preferences or open the login registry key.
    internal void ConfigureHost(SessionInstance instance, bool recover)
    {
        recoverOnLaunch = recover;
        wakeTimer.Tick += (_, _) =>
        {
            if (instance.WakeRequested() && Enabled && !closing) RestoreWindow();
        };
        wakeTimer.Start();
        if (ticket == null || !Environment.UserInteractive) return;
        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (!Path.IsPathFullyQualified(local)) return;
        preferences = new(Path.Combine(local, "XiyuDesk"));
        remember.Enabled = true;
        try
        {
            var saved = preferences.Read();
            remember.Checked = saved.Remember;
            if (!recover) restoreDisplay = saved.Display;
        }
        catch (Exception ex) when (SettingError(ex))
        {
            Warn("未读取固定偏好", "将使用普通窗口。可通过托盘重新设置。");
        }
        try
        {
            startup = LoginStartup.Installed(local);
            if (startup == null) return;
            startAtLogin.Text = "登录时启动汐屿";
            startAtLogin.Checked = startup.Enabled();
            startAtLogin.Enabled = true;
        }
        catch (Exception ex) when (SettingError(ex))
        {
            startAtLogin.Text = "登录启动项不可用";
        }
    }

    private static bool SettingError(Exception ex) => ex is UnauthorizedAccessException or IOException or
        SecurityException or JsonException or InvalidDataException or ArgumentException;

    private void ToggleRemember()
    {
        if (!remember.Checked && MessageBox.Show(
            "以后启动时，如果上次选择了固定，汐屿会在同一显示器上覆盖桌面图标。\n\n只记录固定偏好和显示器标识，不保存草稿、会话凭据或操作。确定开启吗？",
            "记住固定状态", MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2)
            != DialogResult.Yes) return;
        SavePreference(!remember.Checked);
    }

    private void SavePreference(bool enabled)
    {
        if (preferences == null) return;
        try
        {
            var display = enabled ? layer?.DisplayId : null;
            preferences.Save(new(enabled, display));
            remember.Checked = enabled;
            if (!enabled) restoreDisplay = null;
            if (enabled && layer != null && display == null)
                Warn("无法识别此显示器", "本次保持固定，下次将使用普通窗口。");
        }
        catch (Exception ex) when (SettingError(ex))
        {
            Warn("固定偏好未保存", "下次启动仍使用原有设置，请检查本地目录权限。");
        }
    }

    private void ToggleLogin()
    {
        if (startup == null) return;
        if (!startAtLogin.Checked && MessageBox.Show(
            "在当前用户登录 Windows 时自动打开汐屿？启动时使用普通桌面模式，不会自动进入 DSH 会话。",
            "登录时启动", MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2)
            != DialogResult.Yes) return;
        try
        {
            startup.Set(!startAtLogin.Checked);
            startAtLogin.Checked = startup.Enabled();
        }
        catch (Exception ex) when (SettingError(ex))
        {
            Warn("无法更改登录启动项", "请检查用户权限或是否存在同名启动项。");
        }
    }

    private void Warn(string title, string detail)
    {
        if (IsDisposed || Disposing || closing) return;
        try { tray.ShowBalloonTip(5000, title, detail, ToolTipIcon.Warning); }
        catch (Win32Exception) { Text = title; }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        base.OnFormClosing(e);
        closing = !e.Cancel;
    }

    protected override void OnHandleDestroyed(EventArgs e)
    {
        if (layer != null && !RecreatingHandle && !closing && !Environment.HasShutdownStarted)
            DesktopWindowLost = true;
        base.OnHandleDestroyed(e);
    }

    // Don't tear down WebView2 on its own event stack. Mark the old instance
    // untrusted immediately and never accept a completion from the old page.
    private void BrowserFailed(string reason)
    {
        if (failed || IsDisposed || Disposing || closing || !IsHandleCreated) return;
        failed = true;
        activeWeb = null;
        restoreDisplay = null;
        loading.Stop();
        attach.Enabled = false;
        reload.Enabled = false;
        BeginInvoke(() =>
        {
            if (IsDisposed || Disposing || closing) return;
            if (layer != null) RestoreWindow();
            Controls.Remove(browser);
            browser.Dispose();
            Text = "汐屿桌面 · 工作台已中断";
            var panel = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 2 };
            panel.RowStyles.Add(new RowStyle(SizeType.Percent, 55));
            panel.RowStyles.Add(new RowStyle(SizeType.Percent, 45));
            panel.Controls.Add(new Label
            {
                AutoSize = true, ForeColor = Color.White, Font = new Font(Font.FontFamily, 12),
                Anchor = AnchorStyles.Bottom, TextAlign = ContentAlignment.MiddleCenter,
                Padding = new Padding(20),
                Text = reason + "\n\n未保存的草稿可能已丢失。重试只打开首页，不会重复提交操作。\n请先在 DSH 或文件夹中核实未完成的操作。"
            }, 0, 0);
            var button = new Button
            {
                Text = "重新打开工作台", Anchor = AnchorStyles.Top, AutoSize = true,
                Padding = new Padding(18, 7, 18, 7), UseVisualStyleBackColor = true
            };
            button.Click += (_, _) => Reload();
            panel.Controls.Add(button, 0, 1);
            recovery = panel;
            Controls.Add(panel);
            reload.Enabled = true;
            button.Focus();
        });
    }

    private void Reload()
    {
        if (!reload.Enabled || IsDisposed || Disposing || closing) return;
        if (!failed && MessageBox.Show(
            "重新加载将清除本页草稿并断开同步。已经提交的操作可能仍在执行，请先核实结果。\n\n要继续吗？",
            "重新加载工作台", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2)
            != DialogResult.Yes) return;
        if (!reload.Enabled || IsDisposed || Disposing || closing) return;
        reload.Enabled = false;
        attach.Enabled = false;
        activeWeb = null;
        restoreDisplay = null;
        recovery?.Dispose();
        recovery = null;
        browser.Dispose();
        browser = NewBrowser();
        navigation = 0;
        failed = false;
        Controls.Add(browser);
        InitializeBrowser(this, EventArgs.Empty);
    }
}
