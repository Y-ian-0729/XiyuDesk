using System.Drawing.Drawing2D;

namespace XiyuDesk;

internal sealed partial class NativeSessions
{
    private string LabelFor(Project p)
    {
        if (p.Bookmark == chosen && Ready is { } c)
        {
            if (c.First != null) return "待审批";
            if (c.PendingInput) return "待处理";
            if (c.Running) return "执行中";
            if (c.CanContinue) return "可继续";
        }
        if (p.Busy && p.Status != "待审批") return "可能执行中";
        return string.IsNullOrEmpty(p.Status) ? States[Math.Clamp(p.State + 1, 1, 3)] : p.Status;
    }

    private static Color Tone(int state) => state switch { 0 => Gold, 1 => Blue, 2 => Mint, _ => Muted };
    private static string Progress(Project p) => $"{p.Done} / {p.Max} " + (p.Mode == null ? "轮" : "步");
    private static string Tokens(Project p) =>
        (p.Mode != null ? $"今日 {p.Day:N0}" : p.Tokens?.ToString("N0") ?? "未记录") + " Token";
    private static string Kind(string value) => value switch
    {
        "me" => "我", "ai" => "助手", "answer" => "结论", "info" => "记录", "read" => "工具调用",
        "write" => "写入", "ok" => "执行结果", "end" => "本轮结束", "plan" => "计划", "run" => "执行",
        "err" => "执行失败", "diff" => "修改", "wait" => "等待", _ => "过程"
    };
    private static string Short(string s, int limit = 300) =>
        (s.Length > limit ? s[..limit] + "…" : s).ReplaceLineEndings("  ");

    private void FilterProjects()
    {
        string term = search.Text.Trim();
        visible = projects.Concat(draftProjects.Values.Where(d => !projects.Any(p => p.Bookmark == d.Bookmark)))
            .Where(p => (term.Length == 0 || p.Name.Contains(term, StringComparison.OrdinalIgnoreCase)
                || p.Model.Contains(term, StringComparison.OrdinalIgnoreCase)) && stateIndex switch
                {
                    0 => true, 4 => LabelFor(p) == "待审批", 5 => drafts.ContainsKey(p.Bookmark),
                    _ => p.State == stateIndex - 1
                }).ToArray();
        rail.Count = visible.Length;
    }

    private void ShowThread(string? node)
    {
        step = node;
        thread = true;
        filter = 0;
        query.Clear();
        Present(true);
    }

    private void FilterRows()
    {
        matches.Clear();
        if (chosen == null) { feed.Count = projects.Length + 1; return; }
        if (history == null) { feed.Count = 1; return; }
        if (!thread) { feed.Count = 1 + history.Nodes.Length; return; }
        var node = Array.FindIndex(history.Nodes, n => n.Title == step);
        var term = query.Text.Trim();
        var demo = samples?.Content[ExampleIndex];
        bool MatchesContext(Row row)
        {
            if (row.Node >= 0 && row.Node < history.Nodes.Length &&
                history.Nodes[row.Node].Title.Contains(term, StringComparison.OrdinalIgnoreCase)) return true;
            if (demo == null) return false;
            if (row.Kind is "ai" or "answer" && "DeepSeek".Contains(term, StringComparison.OrdinalIgnoreCase))
                return true;
            if (row.Files == null) return false;
            foreach (int i in row.Files)
            {
                var file = i >= 0 && i < demo.Files.Length ? demo.Files[i] : demo.Result;
                if (file[0].Contains(term, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }
        for (int i = 0; i < history.Events.Length; i++)
        {
            var row = history.Events[i];
            if (node >= 0 && node != row.Node) continue;
            bool keep = filter switch
            {
                1 => row.Kind is "me" or "ai" or "answer",
                2 => row.Kind is not ("me" or "ai" or "answer"),
                3 => ExampleMode ? row.Kind is "write" or "diff" or "answer" : row.Kind == "ai",
                4 => row.Kind == "err",
                _ => true
            };
            if (keep && (row.Matches(term) || MatchesContext(row))) matches.Add(i);
        }
        feed.Count = Math.Max(1, matches.Count);
    }

    private void Activate(int i)
    {
        if (sending || leaving || importing) return;
        if (chosen == null)
        {
            if (i > 0) Pick(projects[i - 1]);
            else Dialog("用量统计", ExampleMode
                ? $"今日 {projects.Sum(p => p.Day):N0} Token\n近一周 {projects.Sum(p => p.Days):N0} Token"
                : $"输入 {projects.Sum(p => p.Usage?.Input ?? 0):N0} Token\n输出 {projects.Sum(p => p.Usage?.Output ?? 0):N0} Token\n" +
                    $"{projects.Count(p => p.Usage == null)} 个会话未记录用量\n\n{projects.Sum(p => p.Calls)} 次工具调用");
            return;
        }
        if (history == null) return;
        if (!thread && i > 0) { ShowThread(history.Nodes[i - 1].Title); return; }
        if (!thread)
        {
            var p = Current!;
            var detail = p.Name + "\n" + string.Join("   ·   ", p.Model, LabelFor(p), Progress(p), Tokens(p)) + "\n\n" + history.Summary;
            if (samples != null)
            {
                var data = samples.Content[ExampleIndex];
                foreach (var file in data.Files) detail += "\n\n" + string.Join("\n", file);
                if (data.Summary == data.Answer) detail += "\n\n" + string.Join("\n", data.Result);
            }
            Dialog("当前结论", detail);
            return;
        }
        if (matches.Count == 0) return;
        var row = history.Events[matches[i]];
        string text = string.Join("\n\n", new[] { row.Model, row.Body, row.Hint, row.Output }.Where(v => v.Length > 0));
        if (samples != null && row.Files != null)
        {
            var data = samples.Content[ExampleIndex];
            foreach (int index in row.Files)
                text += "\n\n" + string.Join("\n", index >= 0 && index < data.Files.Length ? data.Files[index] : data.Result);
        }
        Dialog(Kind(row.Kind) + "    " + row.Time, text);
    }

    private void TextAt(Graphics g, string text, int x, int y, int width, int height, Font font, Color color,
        bool wrap = false, bool alignRight = false)
    {
        const TextFormatFlags basic = TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding | TextFormatFlags.EndEllipsis;
        TextRenderer.DrawText(g, text, font, new Rectangle(U(x), U(y), U(width), U(height)), color, basic |
            (wrap ? TextFormatFlags.WordBreak : TextFormatFlags.SingleLine | TextFormatFlags.VerticalCenter) |
            (alignRight ? TextFormatFlags.Right : TextFormatFlags.Left));
    }
    private void Box(Graphics g, Color color, int x, int y, int w, int h, int radius = 5)
    {
        if (w < 1 || h < 1) return;
        using var brush = new SolidBrush(color);
        int r = U(Math.Min(Math.Min(w, h) / 2, radius));
        if (r < 1) g.FillRectangle(brush, U(x), U(y), U(w), U(h));
        else g.FillRoundedRectangle(brush, new Rectangle(U(x), U(y), U(w), U(h)), new Size(r, r));
    }

    private void DrawProject(Graphics g, int index, int width, bool hover)
    {
        int w = (int)(width / scale) - 5;
        var p = visible[index];
        bool active = p.Bookmark == chosen;
        Color accent = Tone(p.State);
        Box(g, active ? Color.FromArgb(24, 69, 76) : hover ? Raised : Card, 0, 0, w, 78, 12);
        if (active) Box(g, Mint, 0, 20, 3, 38);
        string prefix = drafts.ContainsKey(p.Bookmark) ? "草稿 · " : p.Pinned ? "置顶 · " : "";
        TextAt(g, prefix + Short(p.Name), 15, 9, w - 30, 24, strong, White);
        int progress = Math.Min(121, w - 104);
        TextAt(g, LabelFor(p), 15, 36, w - progress - 30, 21, small, accent);
        TextAt(g, Progress(p), w - progress - 15, 36, progress, 21, small, Muted, alignRight: true);
        Box(g, Edge, 15, 64, w - 30, 3);
        Box(g, accent, 15, 64, (int)((w - 30) * Math.Clamp(p.Done / (double)Math.Max(p.Max, 1), 0, 1)), 3);
    }

    private void DrawContent(Graphics g, int index, int width, bool hover)
    {
        int w = (int)(width / scale) - 5;
        Color bg = hover ? Raised : Card;
        if (chosen == null)
        {
            if (index == 0)
            {
                int size = (w + 10) / 3;
                void Stat(int n, string name, string value, Color color)
                {
                    int x = n * size;
                    Box(g, bg, x, 0, size - 10, 94, 14);
                    Box(g, color, x + 17, 23, 7, 7);
                    TextAt(g, name, x + 33, 14, size - 50, 24, small, Muted);
                    TextAt(g, value, x + 16, 38, size - 40, 43, large, color);
                }
                Stat(0, "待处理", projects.Count(p => p.State == 0).ToString(), Gold);
                Stat(1, "工具调用", projects.Sum(p => p.Calls).ToString("N0"), Blue);
                Stat(2, ExampleMode ? "今日 Token" : "已记录 Token",
                    ExampleMode ? projects.Sum(p => p.Day).ToString("N0") :
                    projects.Any(p => p.Usage != null) ? projects.Sum(p => p.Tokens ?? 0).ToString("N0") : "—", Mint);
            }
            else
            {
                var p = projects[index - 1];
                Box(g, bg, 0, 0, w, 94, 14);
                Box(g, Tone(p.State), 20, 25, 10, 10);
                TextAt(g, Short(p.Name), 44, 15, w - 200, 30, strong, White);
                TextAt(g, LabelFor(p) + "   ›", w - 164, 15, 140, 30, regular, Tone(p.State), alignRight: true);
                TextAt(g, p.Model + "   ·   " + Progress(p) + "   ·   " + Tokens(p), 44, 46, w - 238, 28, regular, Muted);
                Box(g, Edge, w - 175, 58, 150, 5);
                Box(g, Tone(p.State), w - 175, 58, 150 * p.Done / Math.Max(1, p.Max), 5);
            }
            return;
        }
        if (history == null || thread && matches.Count == 0)
        {
            TextAt(g, history != null ? "未找到匹配的消息" : Current == null ? "未找到原会话" : "正在读取公开消息…",
                18, 20, w - 30, 40, regular, Muted);
            return;
        }
        if (thread)
        {
            var r = history.Events[matches[index]];
            var color = r.Kind switch { "err" => Coral, "me" => Blue, "answer" or "ai" => Mint, _ => Muted };
            Box(g, bg, 0, 0, w, 118, 12);
            Box(g, color, 18, 20, 9, 9);
            TextAt(g, Kind(r.Kind) + "    " + r.Time + "   " + Short(r.Hint) + "   " + r.Model,
                38, 9, w - 120, 30, small, color);
            TextAt(g, "展开   ›", w - 83, 9, 61, 30, small, Muted, alignRight: true);
            TextAt(g, Short(r.Body) + "  " + Short(r.Output), 18, 44, w - 42, 62, regular, White, true);
            return;
        }
        bool compact = graphHeight < 91;
        int card = graphHeight - (compact ? 7 : 10);
        if (index == 0)
        {
            Box(g, hover ? Raised : Color.FromArgb(20, 53, 62), 0, 0, w, card, 12);
            TextAt(g, "当前结论", 20, compact ? 4 : 9, 130, 25, strong, Mint);
            TextAt(g, "查看全文   ›", w - 150, compact ? 4 : 9, 130, 25, small, Mint, alignRight: true);
            int y = compact ? 28 : 38;
            TextAt(g, Short(history.Summary), 20, y, w - 45, card - y - 6, regular, White, !compact);
            return;
        }
        int node = index - 1;
        var item = history.Nodes[node];
        var tone = Tone(item.State);
        bool last = index == history.Nodes.Length;
        bool branch = ExampleMode && ExampleIndex == 0 && node is 2 or 3;
        int dot = branch ? 52 : 22;
        int center = card / 2;
        if (index > 1) Box(g, Edge, 21, 0, 2, center);
        if (!last) Box(g, Edge, 21, center, 2, graphHeight - center + 1);
        if (branch) Box(g, Edge, 21, center - 1, 30, 2);
        using (var ring = new SolidBrush(tone))
        using (var inside = new SolidBrush(Navy))
        {
            g.FillEllipse(ring, U(dot - 8), U(center - 8), U(16), U(16));
            g.FillEllipse(inside, U(dot - 4), U(center - 4), U(8), U(8));
        }
        int start = dot + 23;
        Box(g, bg, start, 0, w - start, card, 12);
        string tokens = history.Rounds.Length > node && history.Rounds[node].Tokens is long n ? $"    {n:N0} Token" : "";
        TextAt(g, item.Title + tokens, start + 18, compact ? 4 : 9, w - start - 210, 25, strong, White);
        TextAt(g, item.Status + "   ›", w - 204, compact ? 4 : 9, 183, 25, regular, tone, alignRight: true);
        int descriptionTop = compact ? 28 : 38;
        TextAt(g, Short(item.Body), start + 18, descriptionTop, w - start - 42, card - descriptionTop - 6,
            regular, Muted, !compact);
    }

    // The backing store is one visible row, independent of history length,
    // screen height and desktop resolution. Scroll offsets are in pixels.
    private sealed class Strip : Control
    {
        private readonly BufferedGraphicsContext buffer = new();
        private int count, height = 1, hot = -1, cursor = -1, offset, lastEnd, drag = -1;
        internal Action<Graphics, int, int, bool>? Draw;
        internal Action<int>? ActivateItem;
        [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
        internal int Count { set { count = value; UpdateRange(); Invalidate(); } }
        [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
        internal int RowHeight
        {
            set { if (value != height) { height = value; UpdateRange(); Invalidate(); } }
        }
        private int End => Math.Max(0, count * height - ClientSize.Height);
        private int Track => End > 0 ? Math.Max(10, DeviceDpi / 8) : 0;
        private int Thumb => Math.Min(Height, Math.Max(26, (int)(Height * (double)Height / Math.Max(1, count * height))));
        private int ThumbTop => (int)(offset * (double)(Height - Thumb) / Math.Max(1, End));
        internal Strip()
        {
            SetStyle(ControlStyles.Opaque | ControlStyles.AllPaintingInWmPaint |
                ControlStyles.ResizeRedraw | ControlStyles.UserPaint | ControlStyles.Selectable, true);
            BackColor = Navy;
            Cursor = Cursors.Hand;
            TabStop = true;
        }
        internal void ReleaseBuffer() => buffer.Invalidate();
        protected override void Dispose(bool disposing)
        {
            if (disposing && !IsDisposed) buffer.Dispose();
            base.Dispose(disposing);
        }
        internal void Reset(bool end)
        {
            offset = end ? End : 0;
            hot = cursor = -1;
            Invalidate();
        }
        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            UpdateRange();
        }
        private void UpdateRange()
        {
            bool follow = offset > 0 && offset == lastEnd;
            lastEnd = End;
            offset = follow ? lastEnd : Math.Min(lastEnd, offset);
            cursor = Math.Min(cursor, count - 1);
        }
        private void ScrollTo(int value)
        {
            offset = Math.Clamp(value, 0, End);
            hot = -1;
            Invalidate();
        }
        protected override void OnMouseWheel(MouseEventArgs e)
        {
            ScrollTo(offset - e.Delta * height / 120);
            base.OnMouseWheel(e);
        }
        private int Index(int y) => Math.Clamp((offset + y) / Math.Max(height, 1), 0, count);
        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (End <= 0 || e.X < Width - Track || e.Button != MouseButtons.Left) return;
            drag = e.Y >= ThumbTop && e.Y <= ThumbTop + Thumb ? e.Y - ThumbTop : Thumb / 2;
            Capture = true;
            MoveThumb(e.Y);
        }
        private void MoveThumb(int y) => ScrollTo((int)(Math.Clamp((y - drag) / (double)Math.Max(1, Height - Thumb), 0, 1) * End));
        protected override void OnMouseCaptureChanged(EventArgs e)
        {
            drag = -1;
            base.OnMouseCaptureChanged(e);
        }
        protected override void OnMouseMove(MouseEventArgs e)
        {
            if (drag >= 0 && Capture) { MoveThumb(e.Y); return; }
            int next = e.X >= Width - Track ? -1 : Index(e.Y);
            if (hot != next) { hot = next; Invalidate(); }
            base.OnMouseMove(e);
        }
        protected override void OnMouseLeave(EventArgs e) { hot = -1; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnMouseClick(MouseEventArgs e)
        {
            base.OnMouseClick(e);
            if (e.Button != MouseButtons.Left || e.X >= Width - Track || drag >= 0) return;
            Focus();
            cursor = Index(e.Y);
            if (cursor >= 0 && cursor < count) ActivateItem?.Invoke(cursor);
        }
        protected override bool IsInputKey(Keys keyData) =>
            keyData is Keys.Up or Keys.Down or Keys.Enter or Keys.Space || base.IsInputKey(keyData);
        protected override void OnKeyDown(KeyEventArgs e)
        {
            if (count == 0) return;
            int page = Math.Max(1, ClientSize.Height / height);
            if (cursor < Index(0) || cursor > Index(Height - 1)) cursor = Index(0);
            int next = e.KeyCode switch
            {
                Keys.Up => cursor - 1, Keys.Down => cursor + 1,
                Keys.Home => 0, Keys.End => count - 1,
                Keys.PageDown => cursor + page, Keys.PageUp => cursor - page,
                _ => cursor
            };
            cursor = Math.Clamp(next, 0, count - 1);
            if (e.KeyCode is Keys.Enter or Keys.Space) { ActivateItem?.Invoke(cursor); return; }
            ScrollTo(Math.Clamp(offset, Math.Max(0, (cursor + 1) * height - Math.Max(ClientSize.Height, height)), cursor * height));
            base.OnKeyDown(e);
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            int width = Width - Track;
            if (width <= 0 || height <= 1 || Draw == null) return;
            var capacity = new Size(width + 1, height + 1);
            if (buffer.MaximumBuffer != capacity) buffer.MaximumBuffer = capacity;
            int first = Index(e.ClipRectangle.Top);
            int y = first * height - offset;
            for (int i = first; i < count && y < e.ClipRectangle.Bottom; i++, y += height)
            {
                using var band = buffer.Allocate(e.Graphics, new Rectangle(0, y, width, height));
                var g = band.Graphics;
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.TranslateTransform(0, y);
                g.Clear(Navy);
                Draw(g, i, width, i == hot || Focused && cursor == i);
                band.Render(e.Graphics);
            }
            if (y < Height)
            {
                using var brush = new SolidBrush(Navy);
                e.Graphics.FillRectangle(brush, 0, y, Width, Height - y);
            }
            if (Track > 0)
            {
                using var bg = new SolidBrush(Navy);
                using var handle = new SolidBrush(drag >= 0 ? Mint : Color.FromArgb(73, 101, 125));
                e.Graphics.FillRectangle(bg, width, 0, Track, Height);
                e.Graphics.FillRoundedRectangle(handle, new Rectangle(width + Track / 4, ThumbTop, Track / 2, Thumb),
                    new Size(3, 3));
            }
        }
    }
}
