using System.Text;
using System.Text.Json.Nodes;
using static XiyuDesk.PersonalLibrary;

namespace XiyuDesk;

internal sealed partial class NativePersonal
{
    private async void Import()
    {
        busy = true;
        try
        {
            using var owner = dialogOwner();
            using var picker = new OpenFileDialog
            {
                Filter = Diary ? "墨忆完整备份|*.json" : "Markdown 知识卡|*.md;*.markdown",
                Multiselect = !Diary, CheckFileExists = true, CheckPathExists = true, DereferenceLinks = false,
                RestoreDirectory = true, AddToRecent = false
            };
            if (picker.ShowDialog((IWin32Window?)owner ?? this) != DialogResult.OK || stopped) return;
            string[] paths = picker.FileNames;
            if (paths.Length is 0 or > 240) throw new PersonalIssue("一次最多选择 240 个文件。");
            Say("正在检查本机文件…");
            bool diary = Diary;
            var choices = await Task.Run(() => ReadFiles(paths, diary));
            if (!stopped) Build(() => ImportChoices(choices));
        }
        catch (Exception e)
        {
            if (!stopped) Say((e as PersonalIssue)?.Message ??
                (Diary ? "请选择 16 MiB 内的墨忆 v2 完整备份。" : "请选择 160 KiB 内且包含问题和答案的 Markdown。"), true);
        }
        finally { busy = false; }
    }
    private static Dictionary<string, List<JsonObject>> ReadFiles(string[] paths, bool diary)
    {
        static string Read(string path, int limit)
        {
            if (!Path.IsPathFullyQualified(path) || path.StartsWith(@"\\", StringComparison.Ordinal) ||
                new DriveInfo(path).DriveType is not (DriveType.Fixed or DriveType.Removable)) throw new InvalidDataException();
            using var parent = DesktopOrganizer.PinFolder(Path.GetDirectoryName(path)!, out _);
            using var file = DesktopOrganizer.PinLocalData(path);
            long size = RandomAccess.GetLength(file);
            if (size < 1 || size > limit) throw new InvalidDataException();
            var bytes = new byte[(int)size];
            int used = 0;
            while (used < bytes.Length)
            {
                int n = RandomAccess.Read(file, bytes.AsSpan(used), used);
                if (n == 0) throw new EndOfStreamException();
                used += n;
            }
            return new UTF8Encoding(false, true).GetString(bytes).TrimStart('\uFEFF');
        }
        if (diary) return ParseBackup(Read(paths.Single(), 16 * 1024 * 1024));
        var cards = new List<JsonObject>();
        foreach (var path in paths)
        {
            try { cards.Add(ParseMarkdown(Read(path, 160 * 1024))); }
            catch (Exception e) when (e is InvalidDataException or IOException or UnauthorizedAccessException or ArgumentException) { }
        }
        if (cards.Count == 0) throw new InvalidDataException();
        return new() { ["kmp"] = cards };
    }
    private CheckedListBox Checklist()
    {
        var list = Row(new CheckedListBox
        {
            CheckOnClick = true, BorderStyle = BorderStyle.None, BackColor = NativeUi.Top, ForeColor = Color.White,
            HorizontalScrollbar = true, IntegralHeight = false
        }, 164);
        var all = Row(new CheckBox { Text = "全选当前列表" }, 25);
        all.CheckedChanged += (_, _) =>
        {
            list.BeginUpdate();
            try { for (int i = 0; i < list.Items.Count; ++i) list.SetItemChecked(i, all.Checked); }
            finally { list.EndUpdate(); }
        };
        return list;
    }
    private void ImportChoices(Dictionary<string, List<JsonObject>> choices)
    {
        if (choices.Count == 0)
        {
            Hint("备份中没有可导入的文字记录。");
            Buttons(Button("返回", () => Build()));
            return;
        }
        ComboBox? account = null;
        if (Diary)
        {
            Hint("来源账号  ·  选择需要导入的日记", 28, true);
            account = Choices("", choices.ToDictionary(p => p.Key, p => $"{p.Key}  ·  {p.Value.Count} 篇"));
        }
        else Hint("选择需要导入的 Markdown 知识卡", 28, true);
        var list = Checklist();
        JsonObject[] available = [];
        void Fill()
        {
            var source = choices[account == null ? "kmp" : Value(account)!];
            available = source.Where(item => Entries.All(row => Diary ? S(row!, "id") != S(item, "id") : !SameCard(row!, item))).ToArray();
            list.Items.Clear();
            list.Items.AddRange(available.Select(Heading).Cast<object>().ToArray());
            Say($"可选 {available.Length} 条  ·  已跳过本机重复记录。");
        }
        if (account != null) account.SelectedIndexChanged += (_, _) => Fill();
        Fill();
        Buttons(Button("确认导入", () =>
        {
            var next = Entries.DeepClone().AsArray();
            int before = next.Count;
            foreach (int i in list.CheckedIndices)
            {
                var row = available[i];
                if (!Diary && next.Any(n => SameCard(n!, row))) continue;
                next.Add(row.DeepClone());
            }
            if (before == next.Count) throw new PersonalIssue("请先勾选记录。");
            Save(next, $"已导入 {next.Count - before} 条文字记录。");
        }, 118, true), Button("取消", () => Build()));
        Hint("仅导入所选文字。附件、媒体、账号资料与机器信息会被跳过。启用同步后，本机记录会与来源合并。", 62);
    }
    private void ExportDiary(JsonObject[] entries)
    {
        Hint("导出墨忆文字副本", 28, true);
        var account = Input("墨忆目标账号 ID", 160);
        var list = Checklist();
        list.Items.AddRange(entries.Select(Heading).Cast<object>().ToArray());
        Buttons(Button("导出副本", () =>
        {
            if (list.CheckedItems.Count == 0) throw new PersonalIssue("请先勾选需要导出的记录。");
            Export("moyi", DiaryCopy(list.CheckedIndices.Cast<int>().Select(i => entries[i]), account.Text.Trim()));
        }, 112, true), Button("返回", () => Build()));
        Hint("每条记录使用新 ID，导出文件为明文，最多 2 MiB。请核对目标账号。", 58);
    }
    private void Export(string format, string text)
    {
        var export = ExportDocument.Personal(format, text) ?? throw new PersonalIssue("导出内容无效或超过 2 MiB。");
        busy = true;
        try
        {
            using var owner = dialogOwner();
            var destination = export.Choose((IWin32Window?)owner ?? this);
            if (stopped || destination == null) return;
            if (!export.Write(destination)) throw new PersonalIssue("未能写入目标文件。");
            Say("已导出明文副本，请妥善保管。");
        }
        finally { busy = false; }
    }

    private void Sync()
    {
        Hint(Diary ? "墨忆日记  ·  双向同步" : "哪里不会点哪里  ·  双向同步", 28, true);
        if (links?.Status(kind) is not { } channel)
        {
            Hint("请在主屏工作台中打开此面板。", 52);
            return;
        }
        string collection = Diary ? (links.WithTasks ? "文字日记和待办" : "文字日记") : "知识卡与复习进度";
        Hint($"首次连接会合并两端的{collection}。之后新增、修改和删除都会同步。请先备份并核对账号。", 68);
        var detail = Hint("", 88, true);
        var actions = Row(new FlowLayoutPanel { WrapContents = true }, 84);
        var differences = Input("没有待处理的冲突", 16000, height: 98);
        differences.ReadOnly = true;
        Hint("同步仅在本机进行。关闭面板后继续同步，编辑期间会暂缓合并。", 52);
        string? last = null;
        async void Request(string? action = null, string? expected = null)
        {
            if (links.Busy) { Say("同步正在进行，请稍候。"); return; }
            busy = syncing = true;
            Say("正在检查来源…");
            try
            {
                await links.Check(kind, action, expected);
                if (!stopped && !library.Current()) Reload();
            }
            catch { if (!stopped) Say("无法验证同步后的本机记录，请重新读取。", true); }
            finally
            {
                busy = syncing = false;
                if (!stopped)
                {
                    last = null;
                    UpdateStatus();
                    // A separate editor may still own a draft. The regular timer will retry.
                }
            }
        }
        void Show()
        {
            var scope = channel.Scope;
            var bound = channel.Bound;
            var origin = scope == "" ? bound : scope;
            string shortId = origin[..Math.Min(8, origin.Length)];
            var conflict = channel.Conflict;
            string state = !channel.Enabled ? (bound == "" ? "未连接" : "已暂停") :
                channel.Pending ? "待对端接收" : channel.Deferred ? "等待编辑结束" :
                scope.Length == 0 ? "等待来源" : channel.Meta["last"] == null ? "正在合并" : "已同步";
            var description = channel.Error ?? (channel.Mismatch ? "来源已变化，请切回已关联账号或暂停后解除关联。" :
                scope == "" ? Diary ? "请在墨忆连接版的存储设置中开启双向同步。" : "请在 DSH 的汐屿卡片库中连接工作区。" :
                "来源  " + shortId + "  ·  " + collection);
            if (channel.Meta["counts"] is JsonArray counts)
                description += "  " + string.Join(" / ", counts.Select(c => c?.ToString()));
            if (channel.Meta["last"] is JsonValue stamp && stamp.TryGetValue<long>(out long ms) && ms > 0 && ms < 253402300799999)
                description += "  ·  " + DateTimeOffset.FromUnixTimeMilliseconds(ms).ToLocalTime().ToString("MM-dd HH:mm");
            if ((int?)channel.Meta["protected"] > 0) description += "  ·  受保护 " + channel.Meta["protected"];
            if (conflict != null) state = $"{conflict["count"]} 条冲突，以下选择将应用于全部冲突。";
            string signature = state + description + conflict?["token"];
            if (last == signature) return;
            last = signature;
            detail.Text = state + Environment.NewLine + description;
            Clear(actions);
            differences.Text = "";
            void Add(string label, Action handler, bool primary = false) =>
                actions.Controls.Add(Button(label, handler, 94, primary));
            void Confirm(string action, string prompt, string? token)
            {
                Clear(actions);
                detail.Text = prompt;
                Add("确认", () => Request(action, token), true);
                Add("取消", () => { last = null; Show(); });
            }
            if (conflict != null && channel.Enabled && channel.Error == null)
            {
                if (conflict["details"] is JsonArray items)
                    differences.Text = string.Join("\r\n\r\n", items.Take(20).Select(item =>
                        $"汐屿    {item?["local"]}\r\n来源    {item?["remote"]}"));
                string token = S(conflict, "token");
                void Choose(string label, string action) => Add(label, () =>
                    Confirm(action, $"对全部 {conflict["count"]} 条冲突执行「{label}」？包含删除的记录也将按选择处理。", token));
                if ((bool?)conflict["readOnly"] != true) Choose("采用汐屿", "local");
                Choose("采用来源", "remote");
                Choose("保留两份", "both");
            }
            if (channel.Enabled) Add("暂停", () => Request("pause", bound));
            else
            {
                if (scope != "" && !channel.Mismatch && channel.Error == null)
                    Add(bound == "" ? "连接并合并" : "恢复同步", () =>
                        Confirm("enable", $"将本机{collection}与 {shortId} 合并并以明文保存在本机，确认开启？", scope), true);
                if (bound != "" || channel.Meta["error"] != null)
                    Add("解除关联", () => Confirm("forget", "将清除本机关联、同步基线和上次备份。两端现有记录保留。", bound));
            }
            Add("检查来源", () => Request());
            Say(links.WithTasks || !Diary ? "只有确认连接后才会交换记录。" : "未安装待办组件，两端待办各自保留。");
        }
        renderStatus = Show;
        Show();
    }
}
