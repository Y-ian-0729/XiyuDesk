using System.Text.Json;

namespace XiyuDesk;

internal sealed partial class NativeApps
{
    private sealed record FileRow(string Name, string Size, string[] Ids, bool Header);
    private readonly List<FileRow> files = [];
    private readonly HashSet<string> selected = [];
    private DesktopOrganizer.Plan? plan;
    private bool confirming, movingFiles, undoing, previewing;
    private readonly Label prompt = new()
    {
        TextAlign = ContentAlignment.MiddleCenter, AutoEllipsis = true, UseMnemonic = false, ForeColor = Ink, BackColor = Panel
    };
    private readonly CheckBox accept = new()
    {
        Text = "我已核对数量和目标位置，允许移动文件", ForeColor = Warning, BackColor = Panel,
        AutoEllipsis = true, CheckAlign = ContentAlignment.MiddleLeft
    };

    private void SetupOrganizer()
    {
        Controls.AddRange([prompt, accept]);
        AddButton("preview", "预览桌面", () => _ = PreviewAsync(), true);
        AddButton("all", "全选", () =>
        {
            if (plan == null || previewing || confirming) return;
            if (selected.Count == plan.Files.Count) selected.Clear();
            else selected.UnionWith(plan.Files.Select(item => item.Id));
            UpdateOrganizer();
        });
        AddButton("move", "整理选中项", () => ConfirmChanges(false), true);
        AddButton("undo", "撤销上一批", () => ConfirmChanges(true));
        AddButton("cancel", "返回", CancelChanges);
        AddButton("confirm", "确认移动", () => _ = ApplyAsync(), true);
        accept.CheckedChanged += (_, _) => buttons["confirm"].Enabled = confirming && accept.Checked && !movingFiles;
        Say("只处理桌面顶层文件 · 保留文件夹与快捷方式 · 同名或发生变化的文件自动跳过");
        UpdateOrganizer();
    }

    private void UpdateOrganizer()
    {
        if (stopped) return;
        bool busy = previewing || confirming;
        int count = plan?.Files.Count ?? 0;
        buttons["preview"].Enabled = !busy;
        buttons["preview"].Text = previewing ? "读取中…" : plan == null ? "预览桌面" : "重新预览";
        buttons["all"].Enabled = count > 0 && !busy;
        buttons["all"].Text = count > 0 && selected.Count == count ? "全不选" : "全选";
        buttons["move"].Enabled = selected.Count > 0 && !busy;
        buttons["undo"].Enabled = plan?.Undo is { Count: > 0 } && !busy;
        buttons["cancel"].Enabled = !movingFiles;
        buttons["confirm"].Enabled = confirming && accept.Checked && !movingFiles;
        buttons["confirm"].Text = movingFiles ? "正在移动…" : undoing ? "确认撤销" : "确认移动";
        accept.Enabled = !movingFiles;
        section.Text = confirming ? (undoing ? "撤销上一批整理" : "核对整理计划") :
            plan == null ? "桌面文件整理" : $"选中  {selected.Count} / {count}     已跳过  {plan.Skipped}";
        if (initialized) Arrange();
        list!.Invalidate();
    }

    private void ArrangeOrganizer()
    {
        int right = Width - pad;
        int row = buttonHeight, top = gap;
        section.Bounds = new(pad, top, Math.Max(1, span - U(198)), row);
        status.Bounds = new(pad, Height - U(34), span, U(26));
        buttons["all"].Bounds = new(right - U(178), top, U(74), row);
        buttons["preview"].Bounds = new(right - U(96), top, U(96), row);
        top += row + gap;
        int footer = status.Top - row - gap;
        buttons["undo"].Bounds = new(pad, footer, U(116), row);
        buttons["move"].Bounds = new(right - U(124), footer, U(124), row);
        buttons["cancel"].Bounds = new((Width - U(216)) / 2, footer, U(92), row);
        buttons["confirm"].Bounds = new(buttons["cancel"].Right + gap, footer, U(116), row);
        SetList(top, footer - gap);
        buttons["all"].Visible = buttons["preview"].Visible = buttons["undo"].Visible =
            buttons["move"].Visible = list!.Visible = !confirming;
        buttons["cancel"].Visible = buttons["confirm"].Visible = accept.Visible = prompt.Visible = confirming;
        if (confirming)
        {
            accept.Bounds = new((Width - U(324)) / 2, footer - U(60), U(324), U(44));
            prompt.Bounds = new(pad, top, span, Math.Max(1, accept.Top - top - gap));
        }
    }

    private static string FileSizeLabel(long bytes) => bytes switch
    {
        >= 1L << 30 => $"{bytes / 1073741824d:0.##} GiB",
        >= 1 << 20 => $"{bytes / 1048576d:0.##} MiB",
        >= 1024 => $"{bytes / 1024d:0.#} KiB",
        _ => $"{bytes} B"
    };

    private const string PreviewInfo = "桌面  ›  汐屿整理  ›  分类文件夹 · 清单有效 15 分钟 · 同名或已修改的文件跳过";
    private async Task PreviewAsync(string? resultText = null)
    {
        if (!Active || previewing || confirming || movingFiles) return;
        previewing = true;
        selected.Clear();
        files.Clear();
        plan = null;
        UpdateOrganizer();
        Say(resultText ?? "正在预览可整理的文件，尚未移动文件…");
        try
        {
            var result = await request("organize.preview", new { });
            if (stopped) return;
            var next = result.Deserialize<DesktopOrganizer.Plan>(json) ?? throw new InvalidDataException();
            if (next.Files.Count > 1000 || next.Files.Select(f => f.Id).Distinct().Count() != next.Files.Count)
                throw new InvalidDataException();
            foreach (var group in next.Files.GroupBy(f => f.Category).OrderBy(group => group.Key))
            {
                files.Add(new($"{group.Key}   ·   {group.Count()} 项", "", group.Select(f => f.Id).ToArray(), true));
                foreach (var file in group.OrderBy(f => f.Name))
                    files.Add(new(file.Name, FileSizeLabel(file.Size), [file.Id], false));
            }
            plan = next;
            Say(resultText ?? PreviewInfo);
        }
        catch (Exception)
        {
            files.Clear();
            Say((resultText == null ? "" : resultText + " · ") + "预览失败，请检查文件访问权限后重试。", true);
        }
        finally
        {
            previewing = false;
            UpdateOrganizer();
            if (!stopped) list!.Arrange(true);
        }
    }

    private void ToggleFile(int index)
    {
        if (plan == null || confirming || index < 0 || index >= files.Count) return;
        var ids = files[index].Ids;
        if (ids.All(selected.Contains)) selected.ExceptWith(ids);
        else selected.UnionWith(ids);
        UpdateOrganizer();
        Say(PreviewInfo);
    }

    private void ConfirmChanges(bool undo)
    {
        if (plan == null || confirming || previewing || movingFiles) return;
        int count = undo ? plan.Undo?.Count ?? 0 : selected.Count;
        if (count < 1) return;
        confirming = true;
        undoing = undo;
        accept.Checked = false;
        string path = undo ? "从「汐屿整理」移回 Windows 桌面" : "从 Windows 桌面移入「汐屿整理」下各分类文件夹";
        prompt.Text = $"{(undo ? "撤销上一批，最多还原" : "移动")} {count} 个文件\r\n\r\n{path}\r\n同名或已修改的文件将跳过，不覆盖现有文件。";
        Say("点击返回或按 Esc 取消。");
        UpdateOrganizer();
        buttons["cancel"].Focus();
    }

    private void CancelChanges()
    {
        if (movingFiles || !confirming) return;
        confirming = accept.Checked = false;
        Say(PreviewInfo);
        UpdateOrganizer();
        list!.Focus();
    }

    private async Task ApplyAsync()
    {
        if (!Active || plan == null || !confirming || movingFiles || !accept.Checked) return;
        var ids = plan.Files.Select(f => f.Id).Where(selected.Contains).ToArray();
        if (undoing ? plan.Undo == null : ids.Length == 0 || ids.Length != selected.Count) return;
        movingFiles = true;
        UpdateOrganizer();
        Say("正在移动文件，请稍候…");
        string? message = null;
        try
        {
            var result = undoing
                ? await request("organize.undo", new { token = plan.Undo!.Token })
                : await request("organize.apply", new { token = plan.Token, ids });
            var outcome = result.Deserialize<DesktopOrganizer.Outcome>(json) ?? throw new InvalidDataException();
            message = $"{(undoing ? "已还原" : "已整理")} {outcome.Moved} 项 · 跳过 {outcome.Skipped} 项";
        }
        catch (Exception)
        {
            Say("未能确认整理结果，请核对桌面文件后重新预览。", true);
        }
        finally
        {
            // The service consumes a plan on apply. Never retry an ambiguous write.
            plan = null;
            files.Clear();
            selected.Clear();
            movingFiles = confirming = false;
            if (!stopped) accept.Checked = false;
            UpdateOrganizer();
        }
        if (stopped || message == null) return;
        Say(message);
        await PreviewAsync(message);
    }
}
