using System.Text.Json;

namespace XiyuDesk;

// Keep one live source. A hidden card does no polling, and restoring it does
// not open an application, write a setting, or dispatch a command.
internal sealed partial class NativeSoftware : UserControl
{
    partial void StudioFiles(JsonElement data, string id);
    partial void ResetStudioFiles();
    partial void PreferredStudioSource(ref string? preferred);
    private sealed record Source(string Key, string Name, string Kind, string? App, string? Target);
    private sealed record Command(string Caption, string Method, object Args, bool Enabled);
    private static readonly Color Surface = Color.FromArgb(14, 24, 36), PanelColor = Color.FromArgb(26, 42, 57),
        Ink = Color.FromArgb(237, 246, 255), Quiet = Color.FromArgb(169, 194, 213), Accent = Color.FromArgb(112, 235, 211);
    private readonly Func<string, object, Task<JsonElement>> request;
    private readonly Action details;
    private readonly System.Windows.Forms.Timer timer = new();
    private readonly ToolTip tips = new();
    private readonly Label name = TextLine(Accent), title = TextLine(Ink), note = TextLine(Quiet), status = TextLine(Quiet);
    private readonly Button next, setup, reload, launch;
    private readonly Button[] buttons;
    private readonly ListBox downloads = new()
    {
        Name = "downloads", BackColor = PanelColor, ForeColor = Ink, IntegralHeight = false,
        BorderStyle = BorderStyle.None, Visible = false, AccessibleName = "已授权目录最近的文件"
    };
    private readonly CheckBox consent = new()
    {
        Name = "consent", Text = "已核对软件与操作名称", ForeColor = Accent, Visible = false, AutoEllipsis = true
    };
    private readonly List<Command> commands = [];
    private Source[] sources = [];
    private Source? current;
    private Command? confirming;
    private bool paused, stopped, started, busy, sampling, pendingRead;
    private int revision;
    private Font? body, large;
    private float scale;
    private bool Active => !paused && !stopped && Visible && IsHandleCreated;
    internal bool CanLeave => !busy && confirming == null;

    internal NativeSoftware(Func<string, object, Task<JsonElement>> request, Action details)
    {
        this.request = request;
        this.details = details;
        Name = "NativeSoftware";
        AccessibleName = "软件控制";
        AutoScaleMode = AutoScaleMode.None;
        BackColor = Surface;
        Controls.AddRange([name, title, note, status, downloads, consent]);
        setup = Add("settings", "配置", () => { if (CanLeave) this.details(); });
        next = Add("next", "切换", () =>
        {
            if (current == null || !CanLeave) return;
            SelectSource(sources[(Array.IndexOf(sources, current) + 1) % sources.Length]);
        });
        reload = Add("reload", "刷新", ReloadBindings);
        launch = Add("launch", "打开应用", () =>
        {
            if (current?.App is { } app) Execute(new("打开应用", "apps.launch", new { id = app }, true));
        });
        buttons = Enumerable.Range(0, 4).Select(i => Add("action" + i, "", () => ClickCommand(i))).ToArray();
        consent.CheckedChanged += (_, _) => { if (confirming != null) buttons[1].Enabled = consent.Checked && !busy; };
        downloads.SelectedIndexChanged += (_, _) => tips.SetToolTip(downloads, downloads.SelectedItem?.ToString());
        timer.Tick += (_, _) => Sample();
        started = true;
        Arrange();
        ShowCommands();
    }

    private static Label TextLine(Color color) => new()
    {
        AutoEllipsis = true, UseMnemonic = false, ForeColor = color, TextAlign = ContentAlignment.MiddleLeft
    };
    private Button Add(string key, string caption, Action action)
    {
        var button = new Button
        {
            Name = key, Text = caption, FlatStyle = FlatStyle.Flat, ForeColor = Ink, BackColor = PanelColor,
            AutoEllipsis = true, UseMnemonic = false, Cursor = Cursors.Hand, UseVisualStyleBackColor = false
        };
        button.FlatAppearance.BorderSize = 0;
        button.FlatAppearance.MouseOverBackColor = Color.FromArgb(35, 63, 76);
        button.Click += (_, _) => { if (Active && !busy) action(); };
        Controls.Add(button);
        return button;
    }

    protected override void OnResize(EventArgs e) { base.OnResize(e); Arrange(); }
    protected override void OnDpiChangedAfterParent(EventArgs e) { base.OnDpiChangedAfterParent(e); Arrange(); }
    private void Arrange()
    {
        if (!started || stopped || Width < 2 || Height < 2) return;
        float s = Math.Clamp(Math.Min(DeviceDpi / 96f, Math.Min(Width / 302f, Height / 188f)), .72f, 2.5f);
        int U(int units) => (int)Math.Round(s * units);
        if (Math.Abs(scale - s) > .01)
        {
            scale = s;
            if (body?.Size != U(13))
            {
                var prior = body;
                Font = body = new("Microsoft YaHei UI", U(13), FontStyle.Regular, GraphicsUnit.Pixel);
                prior?.Dispose();
            }
            if (large?.Size != U(16))
            {
                var prior = large;
                title.Font = large = new(body.FontFamily, U(16), FontStyle.Bold, GraphicsUnit.Pixel);
                prior?.Dispose();
            }
        }
        int pad = U(10), gap = U(5), row = U(29), right = Width - pad;
        setup.Bounds = new(right - U(51), pad, U(51), row);
        reload.Bounds = new(setup.Left - gap - U(51), pad, U(51), row);
        next.Bounds = new(reload.Left - gap - U(51), pad, U(51), row);
        name.Bounds = new(pad, pad, Math.Max(1, (sources.Length > 1 ? next.Left : reload.Left) - pad - gap), row);
        launch.Bounds = new(right - U(82), Height - row - pad, U(82), row);
        status.Bounds = new(pad, launch.Top, Math.Max(1, (current?.App == null ? right : launch.Left - gap) - pad), row);
        int count = confirming == null ? commands.Count : 2;
        int y = launch.Top - gap - (count > 0 ? row : 0), w = Math.Max(1, right - pad);
        for (int i = 0; i < count; i++)
            buttons[i].Bounds = new(pad + i * (w + gap) / count, y, Math.Max(1, (w + gap) / count - gap), row);
        int top = name.Bottom + gap;
        downloads.Bounds = new(pad, top, w, Math.Max(1, y - top - gap));
        if (confirming != null)
        {
            consent.Bounds = new(pad, y - row, w, row);
            title.Bounds = new(pad, top, w, Math.Max(1, consent.Top - top));
        }
        else
        {
            int half = Math.Max(1, (y - top) / 2);
            title.Bounds = new(pad, top, w, half);
            note.Bounds = new(pad, top + half, w, half);
        }
    }

    // Validate only the binding document shape and capabilities used by this
    // read-only view. Automation rules belong to the existing studio editor.
    private static Source[] Parse(JsonElement value)
    {
        if (value.ValueKind == JsonValueKind.Null) return [];
        using var doc = JsonDocument.Parse(value.GetString()!, new JsonDocumentOptions { MaxDepth = 16, AllowDuplicateProperties = false });
        var root = doc.RootElement;
        if (root.GetProperty("version").GetInt32() != 1 || root.GetProperty("rules").GetArrayLength() > 64 ||
            root.GetProperty("paused").ValueKind is not (JsonValueKind.True or JsonValueKind.False)) throw new InvalidDataException();
        var entries = new List<Source>();
        foreach (var pair in root.GetProperty("bindings").EnumerateObject())
        {
            var b = pair.Value;
            string? Field(string key) => b.TryGetProperty(key, out var field) ? field.GetString() ?? throw new InvalidDataException() : null;
            static bool TextOk(string? s, int max) => s is { Length: > 0 } && s.Length <= max && s == s.Trim() && !s.Any(char.IsControl);
            string id = pair.Name;
            var kind = Field("kind");
            var label = Field("name");
            var app = Field("app");
            var source = Field("source");
            var folder = Field("folder");
            var display = Field("folderName");
            var port = Field("port");
            bool permitted = id switch
            {
                "qq" or "netease" => kind == "player", "baidu" => kind == "downloads",
                "app0" or "app1" or "app2" or "app3" or "app4" => true, _ => false
            };
            if (!permitted || !TextOk(label, 24) || app != null && !DockLayout.IsApp(app) ||
                b.EnumerateObject().Any(p => p.Name is not ("name" or "kind" or "app" or "source" or "folder" or "folderName" or "port")) ||
                (kind != "player" && source != null) || (kind != "downloads" && (folder != null || display != null)) ||
                (kind != "port" && port != null)) throw new InvalidDataException();
            bool valid = kind switch
            {
                "launcher" => app != null,
                "player" => DockLayout.IsApp(source) || source == id && id is "netease" or "qq",
                "downloads" => folder == null ? display == null :
                    folder.Length == 32 && folder.All(char.IsAsciiHexDigitLower) && TextOk(display, 260),
                "port" => ValidPort(port),
                _ => false
            };
            if (!valid) throw new InvalidDataException();
            entries.Add(new(id, label!, kind!, app, source ?? folder ?? port));
        }
        return [.. entries];
    }

    private static bool ValidPort(string? id) => id is { Length: > 0 and <= 48 } && char.IsAsciiLetterLower(id[0]) &&
        id.All(c => char.IsAsciiLetterLower(c) || char.IsAsciiDigit(c) || c is '_' or '-');

    protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); if (started) Sync(); }
    protected override void OnVisibleChanged(EventArgs e) { base.OnVisibleChanged(e); if (started) Sync(); }
    internal void SetPaused(bool value)
    {
        if (paused == value || stopped) return;
        paused = value;
        Sync();
    }
    private bool showing;
    private void Sync()
    {
        if (stopped || showing == Active) return;
        showing = Active;
        if (showing) ReloadBindings();
        else
        {
            timer.Stop();
            ++revision;
            confirming = null;
            commands.Clear();
            ResetStudioFiles();
            pendingRead = false;
            consent.Checked = false;
        }
    }

    internal async void ReloadBindings()
    {
        if (!Active) return;
        if (busy) { pendingRead = true; return; }
        timer.Stop();
        int stamp = ++revision;
        string? preferred = current?.Key;
        current = null;
        sources = [];
        ClearView();
        name.Text = "软件控制";
        title.Text = "正在读取绑定…";
        ShowCommands();
        try
        {
            var value = await request("studio.load", new { });
            if (!Active || stamp != revision) return;
            sources = Parse(value);
            if (sources.Length > 0)
            {
                PreferredStudioSource(ref preferred);
                SelectSource(sources.FirstOrDefault(s => s.Key == preferred) ?? sources[0]);
                return;
            }
            title.Text = "还没有绑定软件";
            note.Text = "选择「配置」接入播放器、下载目录或本地应用";
        }
        catch (Exception)
        {
            if (!Active || stamp != revision) return;
            title.Text = "无法读取软件配置";
            note.Text = "已停止采样，请检查设置后刷新。";
        }
    }

    private void ClearView()
    {
        confirming = null;
        consent.Checked = false;
        downloads.Visible = false;
        downloads.Items.Clear();
        commands.Clear();
        status.Text = note.Text = title.Text = "";
    }

    private void SelectSource(Source source)
    {
        timer.Stop();
        ++revision;
        ResetStudioFiles();
        current = source;
        ClearView();
        name.Text = (sources.Length > 1 ? $"{Array.IndexOf(sources, source) + 1}/{sources.Length}   " : "") + source.Name;
        ShowCommands();
        if (source.Kind == "launcher")
        {
            title.Text = source.Name;
            note.Text = "已绑定 Windows 应用";
        }
        else if (source.Target == null)
        {
            title.Text = "请选择下载目录";
            note.Text = "只观察已授权的本地文件夹";
        }
        else
        {
            title.Text = "正在连接…";
            Sample();
        }
    }

    private void ShowCommands()
    {
        bool confirm = confirming != null;
        next.Visible = sources.Length > 1;
        setup.Enabled = next.Enabled = reload.Enabled = !busy && !confirm;
        launch.Visible = current?.App != null && !confirm;
        launch.Enabled = !busy;
        consent.Visible = confirm;
        note.Visible = !downloads.Visible && !confirm;
        title.Visible = !downloads.Visible;
        for (int i = 0; i < buttons.Length; i++)
        {
            var button = buttons[i];
            button.Visible = confirm ? i < 2 : i < commands.Count;
            if (!button.Visible) continue;
            button.Text = confirm ? (i == 0 ? "取消" : "确认执行") : commands[i].Caption;
            button.Enabled = !busy && (confirm ? (i == 0 || consent.Checked) : commands[i].Enabled);
            button.ForeColor = i == 1 ? Accent : Ink;
        }
        Arrange();
    }

    private async void Sample()
    {
        timer.Stop();
        if (!Active || busy || confirming != null || current is not { Target: { } id } active) return;
        if (sampling) { pendingRead = true; return; }
        sampling = true;
        int stamp = revision;
        int delay = 9000;
        try
        {
            string method = active.Kind switch { "player" => "player.sample", "downloads" => "downloads.sample", _ => "ports.sample" };
            var result = await request(method, new { id });
            if (!Active || revision != stamp) return;
            commands.Clear();
            switch (active.Kind)
            {
                case "player":
                    if (result.ValueKind == JsonValueKind.Null)
                    {
                        title.Text = "未检测到播放会话";
                        note.Text = "请在播放器中开启 Windows 媒体控制";
                        status.Text = "等待播放器";
                    }
                    else { ShowPlayer(result, id); delay = 3000; }
                    break;
                case "downloads": ShowDownloads(result, id); delay = 5000; break;
                case "port": ShowPort(result, id); delay = 3000; break;
            }
        }
        catch (Exception)
        {
            if (!Active || revision != stamp) return;
            ClearView();
            title.Text = "暂时无法连接";
            note.Text = "请检查软件状态或授权";
            status.Text = "将自动重试";
        }
        finally
        {
            sampling = false;
            if (Active && revision == stamp)
            {
                ShowCommands();
                timer.Interval = delay;
                timer.Start();
            }
            if (pendingRead && Active && !busy && confirming == null)
            {
                pendingRead = false;
                Sample();
            }
        }
    }

    private void ShowPlayer(JsonElement data, string target)
    {
        var id = data.GetProperty("id").GetString();
        if (!DockLayout.IsApp(id) || (target.Length == 64 ? target != id : data.GetProperty("provider").GetString() != target))
            throw new InvalidDataException();
        var player = data.GetProperty("name").GetString();
        title.Text = data.GetProperty("title").GetString() is { Length: > 0 } track ? track : player;
        note.Text = data.GetProperty("artist").GetString() is { Length: > 0 } artist ? artist : player;
        bool playing = data.GetProperty("playing").GetBoolean();
        status.Text = playing ? "正在播放" : "已暂停";
        var allowed = data.GetProperty("controls").EnumerateArray().Select(v => v.GetString()).ToArray();
        void AddMedia(string action, string caption) =>
            commands.Add(new(caption, "player.control", new { id, action }, allowed.Contains(action)));
        AddMedia("previous", "上一首");
        AddMedia(playing ? "pause" : "play", playing ? "暂停" : "播放");
        AddMedia("next", "下一首");
    }

    private static string Clock(long ms) => DateTimeOffset.FromUnixTimeMilliseconds(ms).ToLocalTime().ToString("HH:mm");
    private static string Bytes(long size) => size switch
    {
        >= 1073741824 => $"{size / 1073741824d:0.##} GiB",
        >= 1048576 => $"{size / 1048576d:0.##} MiB",
        >= 1024 => $"{size / 1024d:0.#} KiB",
        _ => $"{size} B"
    };
    private void ShowDownloads(JsonElement data, string id)
    {
        StudioFiles(data, id);
        List<string> rows = [];
        foreach (var file in data.GetProperty("files").EnumerateArray().Take(12))
        {
            var growth = file.GetProperty("growth").GetInt64();
            var when = file.GetProperty("partial").GetBoolean() ? "临时文件" : Clock(file.GetProperty("modified").GetInt64());
            rows.Add($"{when}   {Bytes(file.GetProperty("bytes").GetInt64())}" +
                (growth > 0 ? $"  +{Bytes(growth)}" : "") + "   " + file.GetProperty("name").GetString());
        }
        int prior = Math.Max(0, downloads.TopIndex);
        if (rows.Count == 0) rows.Add("目录里还没有文件");
        if (!downloads.Items.Cast<string>().SequenceEqual(rows))
        {
            downloads.BeginUpdate();
            try
            {
                downloads.Items.Clear();
                downloads.Items.AddRange(rows.ToArray());
                downloads.TopIndex = Math.Min(prior, rows.Count - 1);
            }
            finally { downloads.EndUpdate(); }
        }
        downloads.Visible = true;
        status.Text = data.GetProperty("name").GetString() + (data.GetProperty("truncated").GetBoolean() ? " · 部分文件" : "");
        commands.Add(new("打开目录", "downloads.open", new { id }, true));
    }

    private void ShowPort(JsonElement data, string id)
    {
        var state = data.GetProperty("state");
        string? rev = state.GetProperty("revision").GetString();
        if (rev is not { Length: > 0 and <= 64 } || rev.Any(char.IsControl)) throw new InvalidDataException();
        title.Text = state.GetProperty("title").GetString();
        note.Text = state.GetProperty("status").GetString();
        if (state.GetProperty("progress").ValueKind == JsonValueKind.Number)
            note.Text = state.GetProperty("progress").GetInt32() + "%    " + note.Text;
        bool pending = data.GetProperty("pending").GetBoolean();
        status.Text = pending ? "等待软件接收" : "更新于 " + Clock(data.GetProperty("modified").GetInt64());
        foreach (var item in state.GetProperty("actions").EnumerateArray())
        {
            string? action = item.GetProperty("id").GetString();
            string? label = item.GetProperty("label").GetString();
            if (commands.Count == 4 || !ValidPort(action) || label is not { Length: > 0 and <= 22 } || label.Any(char.IsControl))
                throw new InvalidDataException();
            commands.Add(new(label, "ports.send", new { id, revision = rev, action, label }, !pending));
        }
    }

    private void ClickCommand(int i)
    {
        if (confirming is { } command)
        {
            if (i == 0)
            {
                confirming = null;
                consent.Checked = false;
                SelectSource(current!);
            }
            else if (i == 1 && consent.Checked) Execute(command);
            return;
        }
        if (i >= commands.Count || !commands[i].Enabled) return;
        var action = commands[i];
        if (action.Method != "ports.send") { Execute(action); return; }
        timer.Stop();
        ++revision;
        confirming = action;
        consent.Checked = false;
        title.Text = "允许执行「" + action.Caption + "」？";
        status.Text = current!.Name;
        ShowCommands();
        buttons[0].Focus();
    }

    private async void Execute(Command action)
    {
        if (!Active || busy || !action.Enabled || current == null) return;
        busy = true;
        timer.Stop();
        int stamp = ++revision;
        ShowCommands();
        string message;
        try
        {
            // DesktopService opens only opaque IDs from the catalog. Populate
            // it on explicit launch, never as a side effect of restoring a card.
            if (action.Method == "apps.launch")
            {
                var all = await request("apps.list", new { });
                if (!Active || revision != stamp || !all.EnumerateArray().Any(a => a.GetProperty("id").GetString() == current.App))
                    throw new InvalidOperationException();
            }
            var result = await request(action.Method, action.Args);
            message = result.ValueKind == JsonValueKind.True ? "操作已提交" : "请求未被接受，请检查状态";
        }
        catch (Exception) { message = "操作未提交，请检查软件状态"; }
        finally { busy = false; }
        if (!Active) return;
        if (pendingRead || revision != stamp) { pendingRead = false; ReloadBindings(); return; }
        var active = current;
        SelectSource(active);
        status.Text = message;
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !stopped)
        {
            stopped = true;
            ++revision;
            timer.Dispose();
            tips.Dispose();
        }
        base.Dispose(disposing);
        if (disposing)
        {
            body?.Dispose();
            large?.Dispose();
            body = large = null;
        }
    }
}
