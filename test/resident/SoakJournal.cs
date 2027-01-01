using System.Text.Json;

namespace XiyuDesk;

internal static partial class TreeSampler
{
    private const long MB = 1048576L;
    private const int WorkingSetLimit = 70, CommitLimit = 85;
    private static double MiB(long bytes) => Math.Round(bytes / (double)MB, 3);
    private static int Budget(string phase) => phase switch { "home" or "activated" => 30, "common" => 40, _ => WorkingSetLimit };

    // Keep the audit trail outside the host. For an extended run only one
    // minute of raw samples is retained in memory. Every sample contributes
    // to peaks, error counters and the process composition check.
    private sealed class Stats
    {
        internal long WorkingSet, Commit;
        internal int Samples, Retries, GuiPending, Incomplete, MaxGdi, MaxUser, MaxHandles, MaxProcesses, WithNode;
        internal bool Browser;
        internal void Add(Sample? s, bool retry)
        {
            if (retry) Retries++;
            if (s == null) { Incomplete++; return; }
            Samples++;
            if (s.GuiPending) GuiPending++;
            WorkingSet = Math.Max(WorkingSet, s.Total);
            Commit = Math.Max(Commit, s.Commit);
            MaxGdi = Math.Max(MaxGdi, s.Gdi);
            MaxUser = Math.Max(MaxUser, s.User);
            MaxHandles = Math.Max(MaxHandles, s.Handles);
            MaxProcesses = Math.Max(MaxProcesses, s.Count);
            Browser |= s.WebView > 0;
            if (s.Node > 0) WithNode++;
        }
    }

    private static Sample Median(List<Sample> rows)
    {
        var mid = rows.Count / 2;
        var chosen = rows.OrderBy(s => s.Total).ElementAt(mid);
        return chosen with
        {
            Commit = rows.OrderBy(s => s.Commit).ElementAt(mid).Commit,
            Handles = rows.OrderBy(s => s.Handles).ElementAt(mid).Handles,
            Gdi = rows.OrderBy(s => s.Gdi).ElementAt(mid).Gdi,
            User = rows.OrderBy(s => s.User).ElementAt(mid).User
        };
    }

    // Two Int64 fields per complete sample (~13 MiB for a 24h run) in
    // disposable storage. Compute the two steady medians independently using
    // the exact latter half of chronological samples even on long runs.
    private sealed class Trace(string folder) : IDisposable
    {
        private readonly BinaryWriter writer = new(new FileStream(Path.Combine(folder, "counter-series"),
            FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 65536, FileOptions.DeleteOnClose));
        private readonly Dictionary<long, Sample> example = [];
        internal void Push(Sample sample)
        {
            writer.Write(sample.Total);
            writer.Write(sample.Commit);
            example.TryAdd(sample.Total, sample);
        }
        internal Sample Steady(int count)
        {
            writer.Flush();
            var file = writer.BaseStream;
            if (file.Length != count * 16L) throw new InvalidDataException("Unexpected counter series length");
            file.Position = (count / 2) * 16L;
            using var reader = new BinaryReader(file, System.Text.Encoding.UTF8, true);
            Dictionary<long, int> sets = [], commits = [];
            for (int i = count / 2; i < count; i++)
            {
                long set = reader.ReadInt64(), commit = reader.ReadInt64();
                sets[set] = sets.GetValueOrDefault(set) + 1;
                commits[commit] = commits.GetValueOrDefault(commit) + 1;
            }
            long Middle(Dictionary<long, int> buckets)
            {
                int rank = (count - count / 2) / 2;
                foreach (var value in buckets.Keys.Order())
                    if ((rank -= buckets[value]) < 0) return value;
                throw new InvalidDataException("Missing counter sample");
            }
            return example[Middle(sets)] with { Commit = Middle(commits) };
        }
        public void Dispose() => writer.Dispose();
    }

    private sealed class Stage(string name, long start)
    {
        internal readonly string Name = name;
        internal readonly long Start = start;
        internal readonly Stats Stats = new();
        internal readonly List<Sample> Rows = [];
        internal int LastBadIndex = -1;
        internal long MaxGap;
    }

    private sealed class Journal
    {
        private readonly Scenario run;
        private readonly HashSet<string> expected;
        private readonly DateTimeOffset began = DateTimeOffset.UtcNow;
        private readonly Stats total = new();
        private readonly HashSet<string> errors = [];
        private readonly List<Sample> minuteRows = [];
        private readonly LeakTrend trend = new();
        private Stats minute = new();
        private Stage? stage;
        private Trace? trace;
        private long combinedMs, hostCombinedMs;
        private long last, lastProgress = -10000, lastControl = -1000, minuteStart, lastPulse, maxGap;
        private int pulses, windows;
        private bool extended => run.Hold > 180;
        internal string Current => stage?.Name ?? "startup";

        internal Journal(Scenario run)
        {
            this.run = run;
            expected = [run.All ? "all" : "home"];
            if (run.Board) expected.UnionWith(["library", "common", "desktop", "advanced", "screens", "flow", "messages", "reopened"]);
            if (run.Turns > 0) expected.UnionWith(["history", "combined"]);
            if (run.Resources) expected.Add("monitor");
            if (run.Activate) expected.Add("activated");
            if (run.Cycles > 0) expected.Add("afterCycles");
            if (run.Switch) expected.UnionWith(["project", "restored"]);
        }

        private void Append(string file, string json)
        {
            if (run.Report != null) File.AppendAllText(Path.Combine(run.Report, file), json + "\n");
        }

        private string? InputModules() => run.Activate ? Marker(Path.Combine(run.Folder, "input"), "") : null;

        private void Progress(long now, string status)
        {
            if (run.Report == null) return;
            var json = JsonSerializer.Serialize(new
            {
                status, beganUtc = began, utc = DateTimeOffset.UtcNow, elapsedMs = now, phase = Current,
                phaseElapsedMs = now - (stage?.Start ?? 0), holdSeconds = run.Hold, turns = run.Turns,
                combinedMs = Current == "combined" ? now - stage!.Start : combinedMs, hostCombinedMs, disk = run.Disk,
                width = run.Width, height = run.Height, strict = run.EnforceCommit, intervalMs = IntervalMs,
                workingSetLimitMiB = WorkingSetLimit, commitLimitMiB = CommitLimit,
                inputModules = InputModules(), samples = total.Samples, incomplete = total.Incomplete, retries = total.Retries, guiPendingSamples = total.GuiPending, maxGapMs = maxGap, windows,
                peakPrivateWorkingSetMiB = MiB(total.WorkingSet), peakPrivateCommitMiB = MiB(total.Commit),
                peakHandles = total.MaxHandles, peakGdi = total.MaxGdi, peakUser = total.MaxUser,
                maxProcesses = total.MaxProcesses, samplesWithNode = total.WithNode,
                uiPulses = pulses, browser = total.Browser, errors = errors.ToArray(),
                trend = trend.Summary, missingPhases = expected.ToArray()
            });
            var path = Path.Combine(run.Report, "progress.json");
            var next = Path.Combine(run.Report, "progress.new");
            File.WriteAllText(next, json + "\n");
            // A reader on Windows may briefly open progress.json without
            // FILE_SHARE_DELETE. A blocked read must not tear the last checkpoint.
            try { File.Move(next, path, true); }
            catch (IOException) when (File.Exists(path)) { }
            if (status != "running")
            {
                var result = Path.Combine(run.Report, "result.json");
                File.WriteAllText(result + ".new", json + "\n");
                File.Move(result + ".new", result);
            }
            lastProgress = now;
        }

        internal void Record(string name, Sample? sample, long now, string pulseFile, bool retry)
        {
            var gap = now - last;
            maxGap = Math.Max(maxGap, gap);
            if (gap > 5000) errors.Add("sampling-gap");
            last = now;
            var changed = stage?.Name != name;
            if (changed)
            {
                CloseStage(now);
                stage = new(name, now);
                minuteStart = lastPulse = now;
            }
            var active = stage!;
            active.MaxGap = Math.Max(active.MaxGap, gap);
            active.Stats.Add(sample, retry);
            total.Add(sample, retry);
            if (sample == null) errors.Add("incomplete");
            else
            {
                if (sample.WebView > 0) errors.Add("webview");
                if (run.Enforce && sample.Total > WorkingSetLimit * MB) errors.Add("working-set");
                if (run.EnforceCommit && sample.Commit > CommitLimit * MB) errors.Add("commit");
                // The disk fixture must exercise the native v4 path. The
                // alternate run has no disk data and must use the mock bridge.
                bool nodeOk = name switch
                {
                    "library" => sample.Node > 0,
                    "history" or "combined" => (sample.Node != 0) != run.Disk,
                    _ => sample.Node == 0
                };
                if (!nodeOk || sample.Native == 0 || run.Launcher && sample.Launcher == 0)
                    active.LastBadIndex = active.Stats.Samples - 1;
                if (name == "combined" && extended) (trace ??= new(run.Folder)).Push(sample);
                else active.Rows.Add(sample);
            }
            if (name == "combined")
            {
                minute.Add(sample, retry);
                if (sample != null) minuteRows.Add(sample);
                if (now - minuteStart >= 60000) CloseWindow(now);
            }
            if (changed || now - lastControl >= 1000)
            {
                if (run.Report != null && File.Exists(Path.Combine(run.Report, "STOP"))) throw new OperationCanceledException();
                if (name == "combined" && run.Hold >= 20)
                {
                    if (int.TryParse(Marker(pulseFile, ""), out var seen) && seen > pulses)
                    {
                        lastPulse = now;
                        pulses = seen;
                    }
                    if (now - lastPulse > 45000) throw new TimeoutException("UI heartbeat lost");
                }
                lastControl = now;
            }
            if (changed || now - lastProgress >= 5000) Progress(now, "running");
        }

        private void CloseWindow(long now)
        {
            if (minute.Samples + minute.Incomplete == 0) return;
            long duration = now - minuteStart;
            bool full = duration >= 59000;
            var mid = minuteRows.Count > 0 ? Median(minuteRows) : null;
            if (full)
            {
                if (minute.Incomplete > 0 || minute.GuiPending > 0 || minute.Samples < 4 * duration / 1000) errors.Add("window-coverage");
                else if (mid != null) trend.Push(mid);
            }
            if (trend.Alarm) errors.Add("leak-trend");
            windows++;
            Append("windows.jsonl", JsonSerializer.Serialize(new
            {
                window = windows, utc = DateTimeOffset.UtcNow, combinedMs = now - stage!.Start, durationMs = duration,
                full, samples = minute.Samples, incomplete = minute.Incomplete, retries = minute.Retries, guiPendingSamples = minute.GuiPending, uiPulses = pulses,
                peakPrivateWorkingSetMiB = MiB(minute.WorkingSet), peakPrivateCommitMiB = MiB(minute.Commit),
                medianPrivateWorkingSetMiB = mid == null ? (double?)null : MiB(mid.Total),
                medianPrivateCommitMiB = mid == null ? (double?)null : MiB(mid.Commit),
                peakHandles = minute.MaxHandles, peakGdi = minute.MaxGdi, peakUser = minute.MaxUser,
                medianHandles = mid?.Handles, medianGdi = mid?.Gdi, medianUser = mid?.User,
                samplesWithNode = minute.WithNode, trend = trend.Summary
            }));
            minuteRows.Clear();
            minute = new();
            minuteStart = now;
        }

        private void CloseStage(long now)
        {
            if (stage == null) return;
            string name = stage.Name;
            if (name == "combined")
            {
                if (int.TryParse(Marker(Path.Combine(run.Folder, "pulse"), ""), out int count)) pulses = Math.Max(pulses, count);
                combinedMs = now - stage.Start;
                if (run.Hold >= 20 && (!long.TryParse(Marker(Path.Combine(run.Folder, "combined-duration"), ""),
                    out hostCombinedMs) || hostCombinedMs < run.Hold * 1000L)) errors.Add("hold-incomplete");
                CloseWindow(now);
            }
            var stats = stage.Stats;
            if (stats.Samples == 0) { errors.Add("empty:" + name); return; }
            bool stable = expected.Remove(name);
            Sample mid;
            if (trace != null)
            {
                using (trace) mid = trace.Steady(stats.Samples);
                trace = null;
            }
            else mid = Median(stage.Rows.Skip(stage.Rows.Count / 2).ToList());
            bool valid = stats.Samples >= run.Duration(name) * 4 && stats.Incomplete == 0 &&
                stage.LastBadIndex < stats.Samples / 2;
            if (stable && !valid) errors.Add("composition-or-coverage:" + name);
            int target = Budget(name);
            if (stable && run.Enforce && mid.Total > target * MB) errors.Add("steady:" + name);
            bool? withinBudget = stats.Incomplete == 0 ? stats.WorkingSet <= WorkingSetLimit * MB : null;
            bool? commitWithinBudget = stats.Incomplete == 0 ? stats.Commit <= CommitLimit * MB : null;
            var json = JsonSerializer.Serialize(new
            {
                phase = name, steadyTargetMiB = target, samples = stats.Samples, incomplete = stats.Incomplete, retries = stats.Retries, guiPendingSamples = stats.GuiPending,
                intervalMs = IntervalMs, maxGapMs = stage.MaxGap, durationMs = now - stage.Start,
                inputModules = InputModules(),
                maxProcesses = stats.MaxProcesses, samplesWithNode = stats.WithNode, peakPrivateWorkingSetMiB = MiB(stats.WorkingSet),
                steadyPrivateWorkingSetMiB = stable ? MiB(mid.Total) : (double?)null,
                launcherMiB = MiB(mid.Launcher), nodeMiB = MiB(mid.Node), hostMiB = MiB(mid.Native),
                webViewMiB = MiB(mid.WebView), otherMiB = MiB(mid.Other),
                peakPrivateCommitMiB = MiB(stats.Commit),
                nodeCommitMiB = MiB(mid.NodeCommit), hostCommitMiB = MiB(mid.NativeCommit),
                steadyPrivateCommitMiB = stable ? MiB(mid.Commit) : (double?)null,
                peakHandles = stats.MaxHandles, peakGdi = stats.MaxGdi, peakUser = stats.MaxUser,
                within70MiB = withinBudget, commitWithin85MiB = commitWithinBudget
            });
            Append("phases.jsonl", json);
            Console.WriteLine(json);
        }

        internal int Finish(long now, string? failure)
        {
            CloseStage(now);
            if (failure != null) errors.Add(failure);
            if (expected.Count != 0) errors.Add("missing-phases");
            if (run.Hold >= 20 && pulses == 0) errors.Add("missing-ui-pulses");
            if (run.Hold >= 1800 && !trend.Ready) errors.Add("missing-trend");
            string state = failure == "stopped" ? "stopped" : errors.Count == 0 ? "passed" : "failed";
            Progress(now, state);
            if (errors.Count != 0) Console.Error.WriteLine("Resident probe: " + string.Join(", ", errors));
            return state == "passed" ? 0 : state == "stopped" ? 2 : 1;
        }
    }
}
