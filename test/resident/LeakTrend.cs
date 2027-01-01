namespace XiyuDesk;

internal static partial class TreeSampler
{
    internal static int CheckTrends()
    {
        static Sample Row(long ws, long commit, int handles, int gdi, int user) =>
            new(0, 0, ws, 0, 0, commit, 0, commit, 1, handles, gdi, user);
        var stable = new LeakTrend();
        var rising = new LeakTrend();
        var late = new LeakTrend();
        for (int i = 0; i < 1440; i++)
        {
            // Cold cache, a one-off jump and a temporary spike must not
            // look like sustained growth across three distinct blocks.
            int extra = i < 5 ? i : i == 180 ? 20 : i > 600 ? 9 : 0;
            stable.Push(Row((30 + extra) * MB, (40 + extra) * MB, 500, 120, 40));
            rising.Push(Row(30 * MB, 40 * MB + i * MB, 500 + i * 9, 120 + i * 3, 40 + i * 3));
            late.Push(Row((30 + Math.Max(0, i - 1420)) * MB, 40 * MB, 500, 120, 40));
            if (i < 19 && (stable.Ready || rising.Ready)) throw new InvalidDataException("Warm-up");
        }
        if (stable.Alarm || !stable.Ready || !rising.Alarm || !late.Alarm) throw new InvalidDataException("Trend classification");
        var rows = new List<Sample> { Row(1, 1, 0, 0, 0), Row(2, 9, 0, 0, 0), Row(3, 4, 0, 0, 0) };
        if (Median(rows) is not { Total: 2, Commit: 4 }) throw new InvalidDataException("Independent medians");
        var folder = Directory.CreateTempSubdirectory("xiyu-stats-");
        try
        {
            using var trace = new Trace(folder.FullName);
            foreach (var sample in rows.Concat(rows)) trace.Push(sample);
            if (trace.Steady(6) is not { Total: 2, Commit: 4 }) throw new InvalidDataException("Long-run medians");
        }
        finally { folder.Delete(); }
        Console.WriteLine("Leak detector checked with 1,440 synthetic windows, separate working set and commit medians verified.");
        return 0;
    }

    // Compare three non-overlapping blocks of per-minute medians. This
    // intentionally ignores brief spikes, which still fail the peak budget.
    private sealed class LeakTrend
    {
        private readonly List<Sample> minutes = [];
        private readonly Dictionary<string, int> streak = [];
        private readonly HashSet<string> alarms = [];
        private readonly Dictionary<string, double> growth = [], recent = [];
        private const int Warm = 5, Block = 5;
        internal bool Ready => minutes.Count >= Warm + 3 * Block;
        internal bool Alarm => alarms.Count > 0;
        internal object Summary => new
        {
            fullMinutes = minutes.Count, ready = Ready, alarm = Alarm,
            growth, recent, suspect = streak.Where(p => p.Value > 0).Select(p => p.Key).ToArray(),
            alarms = alarms.ToArray()
        };
        internal void Push(Sample sample)
        {
            minutes.Add(sample);
            if (!Ready) return;
            void Observe(string key, Func<Sample, long> read, long threshold, long scale = 1)
            {
                long MedianAt(int i) => minutes.GetRange(i, Block).Select(read).Order().ElementAt(Block / 2);
                long start = MedianAt(Warm), middle = MedianAt((Warm + minutes.Count - Block) / 2);
                long end = MedianAt(minutes.Count - Block);
                growth[key] = Math.Round((end - start) / (double)scale, 3);
                long from = MedianAt(minutes.Count - 3 * Block);
                recent[key] = Math.Round((end - from) / (double)scale, 3);
                bool Climbing(long a, long b) => end - a >= threshold && b - a >= threshold / 4 && end - b >= threshold / 4;
                bool rising = Climbing(start, middle) || Climbing(from, MedianAt(minutes.Count - 2 * Block));
                streak[key] = rising ? streak.GetValueOrDefault(key) + 1 : 0;
                if (streak[key] >= 3) alarms.Add(key);
            }
            Observe("workingSetMiB", s => s.Total, 4 * MB, MB);
            Observe("commitMiB", s => s.Commit, 4 * MB, MB);
            Observe("handles", s => s.Handles, 64);
            Observe("gdi", s => s.Gdi, 16);
            Observe("user", s => s.User, 16);
        }
    }
}
