using System.Text.Json.Nodes;
using static XiyuDesk.NativeCardStore;

namespace XiyuDesk;

internal sealed partial class NativeCard
{
    partial void StudioEvent(string trigger, string title, string? date);
    private int noteIndex, goalIndex, offset;
    private DateOnly lastDay = Today, selected = Today, month = new(Today.Year, Today.Month, 1);
    private int[] order = [];
    private bool dayFilter;
    private HashSet<DateOnly>? marked;
    private JsonArray? Items => store?.Current?["items"] as JsonArray;

    private void ShowPage(int index)
    {
        noteIndex = index;
        updating = true;
        editor!.Text = ((string?)store!.Current?["pages"]?[index] ?? "").ReplaceLineEndings("\r\n");
        updating = false;
    }

    private void SaveNotes(int index)
    {
        wake.Stop();
        if (!dirty && index == noteIndex) return;
        var text = editor!.Text.ReplaceLineEndings("\n");
        if (text.Length > 1500) { error = "已超 1500 字"; Invalidate(); return; }
        var doc = store!.Current?.DeepClone().AsObject() ?? new JsonObject { ["pages"] = new JsonArray("", "", "") };
        if (dirty) doc["pages"]![noteIndex] = text;
        doc["index"] = index;
        if (Commit(doc) && index != noteIndex) ShowPage(index);
    }

    private void DrawNotes(Graphics g)
    {
        if (error != null)
        {
            TextAt(g, error, 8, 3, W - 122, 24, Amber, small);
            Chip(g, "放弃更改", W - 111, 3, 64, "cancel");
            Chip(g, "重试", W - 44, 3, 38, "save");
        }
        else
        {
            for (int i = 0; i < 3; i++)
                Chip(g, (i + 1).ToString(), 8 + i * 28, 3, 26, "page", i, noteIndex == i);
            TextAt(g, dirty ? "正在保存…" : "本地便签", 96, 3, W - 138, 24, Quiet, small, TextFormatFlags.Right);
            Chip(g, "…", W - 33, 3, 26, "details");
        }
        Fill(g, 8, 31, W - 16, H - 37, Panel);
    }

    private void OnDatePicked(DateOnly date)
    {
        selected = date;
        month = new(date.Year, date.Month, 1);
        if (id == "tasks" && !unreadable)
        {
            offset = 0;
            dayFilter = true;
            ArrangeTasks();
        }
        Invalidate();
    }

    private void MarkDates()
    {
        marked = Items?.Where(i => !(bool)i!["done"]!).Select(i => Day(i!["date"])).ToHashSet();
    }

    private void CalendarAction(string action, int value)
    {
        if (action == "month")
        {
            var next = month.AddMonths(value);
            if (next.Year is >= 1900 and <= 2099) month = next;
        }
        else
        {
            var date = action == "today" ? Today : month.AddDays(value - 1);
            peers.Pick(date);
            StudioEvent("calendar.select", Iso(date), Iso(date));
        }
    }

    private void DrawCalendar(Graphics g)
    {
        TextAt(g, month.ToString("yyyy 年 M 月"), 10, 0, W - 110, 24, Ink, W < 235 ? body : strong);
        Chip(g, "‹", W - 99, 0, 24, "month", -1);
        Chip(g, "今天", W - 73, 0, 42, "today");
        Chip(g, "›", W - 29, 0, 24, "month", 1);
        int first = ((int)month.DayOfWeek + 6) % 7;
        int days = DateTime.DaysInMonth(month.Year, month.Month);
        int rows = (first + days + 6) / 7;
        bool compact = H < 146;
        int top = compact ? 24 : 46;
        var line = (H - top - 3f) / rows;
        var cell = (W - 12f) / 7;
        if (!compact)
            for (int i = 0; i < 7; i++)
                Center(g, "一二三四五六日"[i].ToString(), 6 + (int)(cell * i), 24, (int)cell, 22, Quiet, small);
        for (int i = 0; i < days; i++)
        {
            var day = month.AddDays(i);
            int n = i + first, x = 6 + (int)(cell * (n % 7)), y = top + (int)(line * (n / 7));
            int w = (int)cell, h = (int)line;
            bool active = Target(g, x, y, w, h, "day", i + 1);
            if (day == selected || active) Fill(g, x + 2, y, w - 4, h, day == selected ? Mint : Hover);
            Center(g, (i + 1).ToString(), x, y, w, h, day == selected ? Base : day == Today ? Mint : Ink, compact ? small : body);
            if (marked?.Contains(day) == true) Fill(g, x + w - 7, y + 2, 4, 4, day == selected ? Base : Amber);
        }
    }

    private void ArrangeTasks()
    {
        var items = Items;
        order = items == null ? [] : Enumerable.Range(0, items.Count)
            .Where(i => !dayFilter || Day(items[i]!["date"]) == selected)
            .OrderBy(i => (bool)items[i]!["done"]!)
            .ThenBy(i => (string?)items[i]!["date"], StringComparer.Ordinal)
            .ThenBy(i => items[i]!["priority"]?.ToString() switch { "high" => 0, "low" => 2, _ => 1 })
            .ToArray();
        offset = Math.Clamp(offset, 0, Math.Max(0, order.Length - 1));
    }

    private int Rows => Math.Max(1, (H - 67) / 29);
    private void TaskAction(string action, int value)
    {
        if (action == "date")
        {
            if (picker != null) return;
            picker = new DateTimePicker
            {
                AccessibleName = "待办日期", Value = selected.ToDateTime(TimeOnly.MinValue),
                MinDate = new DateTime(1900, 1, 1), MaxDate = new DateTime(2099, 12, 31),
                Format = DateTimePickerFormat.Custom, CustomFormat = "yyyy-MM-dd"
            };
            Controls.Add(picker);
            PositionEditor();
            picker.Focus();
            return;
        }
        if (picker != null && action != "scroll")
        {
            if (action == "setDate" || action == "save") peers.Pick(DateOnly.FromDateTime(picker.Value));
            picker.Dispose();
            picker = null;
            if (action != "save") return;
        }
        if (action == "filter") { dayFilter = !dayFilter; offset = 0; ArrangeTasks(); return; }
        if (action == "scroll") { offset = Math.Clamp(offset + value, 0, Math.Max(0, order.Length - Rows)); return; }
        if (action == "cancel") { editor!.Clear(); Reload(); TickCard(); return; }
        var doc = store!.Current?.DeepClone().AsObject() ?? new JsonObject { ["version"] = 1, ["items"] = new JsonArray() };
        var items = doc["items"]!.AsArray();
        if (action == "save")
        {
            var title = editor!.Text.Trim();
            if (title.Length == 0 || title.Any(c => c < ' ')) { error = "请输入待办"; return; }
            if (items.Count >= 60) { error = "已达 60 条上限"; return; }
            string day = Iso(selected);
            try
            {
                var normalized = title.Normalize(System.Text.NormalizationForm.FormKC);
                if (items.Any(i => (string?)i!["date"] == day && string.Equals(
                    ((string)i["title"]!).Normalize(System.Text.NormalizationForm.FormKC).Trim(),
                    normalized, StringComparison.OrdinalIgnoreCase))) { error = "同日已存在"; return; }
            }
            catch (ArgumentException) { error = "请检查输入"; return; }
            items.Insert(0, new JsonObject { ["id"] = Guid.NewGuid().ToString(), ["title"] = title,
                ["date"] = day, ["done"] = false, ["priority"] = "medium" });
            if (!Commit(doc)) return;
            editor.Clear();
            StudioEvent("task.add", title, day);
        }
        else if (action == "done" && value >= 0 && value < items.Count)
        {
            items[value]!["done"] = !(bool)items[value]!["done"]!;
            if (!Commit(doc)) return;
            if ((bool)items[value]!["done"]!) StudioEvent("task.done",
                (string)items[value]!["title"]!, (string?)items[value]!["date"]);
        }
        ArrangeTasks();
        if (action == "save") offset = Math.Max(0, Array.IndexOf(order, 0) - Rows + 1);
        AtMidnight();
    }

    private void DrawTasks(Graphics g)
    {
        var date = selected == Today ? "今天" : selected.ToString("M/d");
        if (picker != null)
        {
            Chip(g, "取消", W - 94, 0, 42, "cancelDate");
            Chip(g, "确定", W - 50, 0, 44, "setDate", selected: true);
        }
        else if (error != null)
        {
            TextAt(g, error, 9, 0, W - 63, 24, Amber, small);
            Chip(g, "取消", W - 52, 0, 45, "cancel");
        }
        else
        {
            Chip(g, (dayFilter ? "当天" : "全部") + " " + order.Length, 8, 0, 56, "filter", selected: dayFilter);
            Chip(g, date, 65, 0, 47, "date");
            if (order.Length > Rows)
            {
                Chip(g, "↑", W - 89, 0, 26, "scroll", -Rows);
                Chip(g, "↓", W - 62, 0, 26, "scroll", Rows);
            }
            Chip(g, "…", W - 33, 0, 26, "details");
        }
        if (order.Length == 0) Center(g, "暂无待办", 6, 25, W - 12, H - 64, Quiet);
        int rows = Rows, start = Math.Min(offset, Math.Max(0, order.Length - rows));
        for (int j = 0; j < rows && j + start < order.Length; j++)
        {
            int y = 25 + j * 29, index = order[start + j];
            var task = Items![index]!;
            var done = (bool)task["done"]!;
            if (Target(g, 8, y, W - 16, 28, "done", index)) Fill(g, 8, y, W - 16, 28, Panel);
            var day = Day(task["date"]);
            var color = done ? Mint : day < Today || task["priority"]?.ToString() == "high" ? Amber : Blue;
            Center(g, done ? "✓" : "○", 10, y, 20, 28, color, strong);
            TextAt(g, (string)task["title"]!, 34, y, W - 90, 28, done ? Quiet : Ink);
            TextAt(g, day == Today ? "今天" : day.ToString("M/d"), W - 55, y, 43, 28, color, small, TextFormatFlags.Right);
        }
        Fill(g, 8, H - 36, W - 56, 30, Panel);
        Chip(g, "＋", W - 44, H - 36, 36, "save", selected: true, h: 30);
    }

    private int GoalCount => store!.Current == null ? 0 : 1 + ((store.Current["others"] as JsonArray)?.Count ?? 0);


    private void GoalAction(string action)
    {
        if (action == "next") { goalIndex = (goalIndex + 1) % Math.Max(1, GoalCount); return; }
        if (action == "add")
        {
            if (editor != null || GoalCount >= 8) return;
            picker = new DateTimePicker
            {
                AccessibleName = "目标日期", Value = DateTime.Today.AddDays(7),
                Format = DateTimePickerFormat.Custom, CustomFormat = "yyyy-MM-dd"
            };
            Controls.Add(picker);
            CreateEditor();
            editor!.Focus();
            dirty = true;
            return;
        }
        if (editor == null || picker == null) return;
        if (action == "save")
        {
            var title = editor.Text.Trim();
            if (title.Length == 0) { error = "请输入目标名称"; return; }
            var item = new JsonObject { ["title"] = title, ["date"] = Iso(DateOnly.FromDateTime(picker.Value)), ["since"] = Iso(Today) };
            var doc = store!.Current?.DeepClone().AsObject();
            if (doc == null) doc = item;
            else
            {
                doc["others"] ??= new JsonArray();
                doc["others"]!.AsArray().Add(item);
            }
            if (!Commit(doc)) return;
            goalIndex = GoalCount - 1;
        }
        picker.Dispose();
        editor.Dispose();
        picker = null;
        editor = null;
        dirty = false;
        error = null;
        if (action == "cancel") Reload();
        AtMidnight();
    }

    private void DrawGoal(Graphics g)
    {
        if (editor != null)
        {
            TextAt(g, error ?? "新目标", 10, 0, W - 20, 24, error == null ? Quiet : Amber, small);
            Fill(g, 8, H / 2 - 26, W - 16, 28, Panel);
            Chip(g, "取消", W - 94, H - 35, 42, "cancel", h: 28);
            Chip(g, "保存", W - 50, H - 35, 44, "save", selected: true, h: 28);
            return;
        }
        if (GoalCount == 0) { Message(g, "设置一个值得期待的日子", "添加倒数日", "add"); return; }
        goalIndex = Math.Min(GoalCount - 1, goalIndex);
        var goal = goalIndex == 0 ? store!.Current! : store!.Current!["others"]![goalIndex - 1]!;
        var end = Day(goal["date"]);
        int days = end.DayNumber - Today.DayNumber;
        TextAt(g, (string)goal["title"]!, 10, 0, W - 134, 26, Ink, strong);
        if (GoalCount > 1) Chip(g, $"{goalIndex + 1} / {GoalCount}", W - 118, 1, 50, "next");
        if (GoalCount < 8) Chip(g, "＋", W - 64, 1, 28, "add");
        Chip(g, "…", W - 33, 1, 26, "details");
        Center(g, days == 0 ? "今天" : $"{Math.Abs(days)} 天", 4, H / 2 - 20, W - 8, 44, Amber, figure);
        Center(g, (days < 0 ? "已过去" : days == 0 ? "就是今天" : "还剩") + "  ·  " + Iso(end),
            4, H - 27, W - 8, 22, Quiet, small);
        if (H >= 130 && goal["since"] != null)
        {
            int total = end.DayNumber - Day(goal["since"]).DayNumber;
            if (total > 0) Bar(g, H - 36, 1 - (double)days / total, Amber);
        }
    }

    private FocusClock clock;
    private static long Now => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    private int Minutes => clock.Rest ? store!.RestMinutes : store!.FocusMinutes;

    private void FocusAction(string action)
    {
        long now = Now;
        var next = clock.Change(action, now, Minutes);
        if (clock != next)
        {
            if (!Commit(next.Write(store!.Current))) return;
            var before = clock;
            clock = next;
            if (!before.Rest && before.Until == 0 && next.Until > now) StudioEvent("focus.start", "专注", null);
            if (!before.Rest && before.Until > 0 && before.Until <= now && next.Rest) StudioEvent("focus.end", "专注", null);
        }
        if (clock.Until > now) Schedule((clock.Until - now - 1) % 1000 + 1);
        else if (clock.Count > 0) AtMidnight();
        else wake.Stop();
        Invalidate();
    }

    private void DrawFocus(Graphics g)
    {
        long duration = clock.Duration == 0 ? Minutes * 60000L : clock.Duration;
        long left = clock.Until > 0 ? Math.Clamp(clock.Until - Now, 0, duration) : clock.Remaining > 0 ? clock.Remaining : duration;
        var phase = clock.Rest ? "休息" : "专注";
        if (clock.Duration == 0) Chip(g, phase + " ⇄", 8, 1, 62, "phase");
        else TextAt(g, phase, 10, 1, 48, 24, Blue);
        if (error != null) Chip(g, error + " · 刷新", W - 138, 1, 132, "reload");
        else
        {
            TextAt(g, $"今日  {clock.Count}  轮", W - 142, 1, 102, 24, Quiet, small, TextFormatFlags.Right);
            Chip(g, "…", W - 33, 1, 26, "details");
        }
        long seconds = (left + 999) / 1000;
        Center(g, $"{seconds / 60:00}:{seconds % 60:00}", 0, H / 2 - 26, W, 44, Ink, figure);
        if (H >= 130) Bar(g, H - 48, 1 - (double)left / duration, clock.Rest ? Blue : Mint);
        var label = clock.Until > 0 ? "暂停" : clock.Remaining > 0 ? "继续" : "开始";
        Chip(g, label + phase, 8, H - 33, W - 88, "toggle", selected: true, h: 28);
        Chip(g, "重置", W - 76, H - 33, 68, "reset", h: 28);
    }
}
