using System.Diagnostics;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.Win32.SafeHandles;

namespace XiyuDesk;

// A separate observer launches a clean service. Include every descendant without
// executable-name heuristics. Only aggregate byte counts leave the observer.
internal static class TreeSampler
{
    private const int IntervalMs = 100;
    private sealed record Sample(long Launcher, long Node, long Native, long WebView, long Other, long Commit, long NodeCommit, long NativeCommit, int Count)
    {
        internal long Total => Launcher + Node + Native + WebView + Other;
    }
    private sealed class Stage(string name)
    {
        internal string Name => name;
        internal List<Sample> Samples { get; } = [];
        internal int Incomplete;
    }

    internal static int Observe(string node, string entry, Scenario run)
    {
        var info = new ProcessStartInfo(run.Launcher ? Path.Combine(run.Folder, "XiyuDesk.exe") : Environment.ProcessPath!)
        {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardError = !run.Launcher
        };
        info.Environment["XIYU_PROBE_NODE"] = run.Launcher ? Path.Combine(run.Folder, "runtime", "node.exe") : node;
        info.Environment["XIYU_PROBE_ENTRY"] = entry;
        using var service = new Process { StartInfo = info };
        service.ErrorDataReceived += (_, e) => { if (e.Data != null) Console.Error.WriteLine(e.Data); };
        var phaseFile = Path.Combine(run.Folder, "phase");
        string Phase(string fallback)
        {
            if (File.Exists(phaseFile))
            {
                using var file = File.Open(phaseFile, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
                using var reader = new StreamReader(file);
                if (reader.ReadToEnd() is { Length: > 0 } name) return name;
            }
            return fallback;
        }
        service.Start();
        if (!run.Launcher) service.BeginErrorReadLine();
        var stages = new List<Stage>();
        var tracked = new Dictionary<int, long>();
        var watch = Stopwatch.StartNew();
        try
        {
            while (!service.HasExited)
            {
                var start = watch.ElapsedMilliseconds;
                string name = Phase(stages.Count == 0 ? "startup" : stages[^1].Name);
                if (name == "complete") break;
                if (stages.Count == 0 || stages[^1].Name != name) stages.Add(new(name));
                var sample = ReadTree(service.Id, run.Launcher, ref tracked);
                // Process creation may cross the phase marker during enumeration.
                // Retain the sample and its peaks, but attribute the transition to
                // the newly requested action, not the preceding idle screen.
                var after = Phase(name);
                if (after != name && after is "openProject" or "openAll" or "activate" or "mount" or "unloadLibrary" or "unloadAll")
                    stages.Add(new(after));
                if (sample != null) stages[^1].Samples.Add(sample);
                else stages[^1].Incomplete++;
                if (start > 150000 + 24000 * run.Seconds + 1000 * run.Hold) throw new TimeoutException();
                service.WaitForExit(Math.Max(1, IntervalMs - (int)(watch.ElapsedMilliseconds - start)));
            }
            if (!service.WaitForExit(12000)) throw new TimeoutException();
            service.WaitForExit();
        }
        finally
        {
            if (!service.HasExited) service.Kill(entireProcessTree: true);
        }

        static double MiB(long bytes) => Math.Round(bytes / 1048576d, 3);
        var valid = service.ExitCode == 0 && Phase("") == "complete" &&
            !File.Exists(Path.Combine(run.Folder, "failed"));
        var expected = new List<string> { run.All ? "all" : "home" };
        if (run.Board) expected.AddRange(["library", "common", "desktop", "advanced", "screens", "flow", "messages", "reopened"]);
        if (run.Turns > 0) expected.AddRange(["history", "combined"]);
        if (run.Resources) expected.Add("monitor");
        if (run.Cycles > 0) expected.Add("afterCycles");
        if (run.Switch) expected.AddRange(["project", "restored"]);
        foreach (var stage in stages)
        {
            var rows = stage.Samples;
            if (rows.Count == 0)
            {
                valid = false;
                Console.Error.WriteLine($"No complete process-tree samples in {stage.Name}");
                continue;
            }
            // Steady estimate is the median of the final half in chronological order.
            var steady = rows.Skip(rows.Count / 2).OrderBy(s => s.Total).ToArray();
            var mid = steady[steady.Length / 2];
            var peak = rows.MaxBy(s => s.Total)!;
            bool stable = expected.Remove(stage.Name);
            bool network = stage.Name is "library" or "flow" or "messages" or "history" or "project" or "combined";
            bool consistent = rows.Count >= run.Duration(stage.Name) * 4 && stage.Incomplete == 0 &&
                steady.All(s => (s.Node > 0) == network && s.Native > 0 && (!run.Launcher || s.Launcher > 0));
            if (rows.Any(s => s.WebView != 0)) valid = false;
            int target = stage.Name switch { "home" => 50, "common" => 70, _ => 100 };
            if (stable && run.Enforce && mid.Total > target * 1048576L) valid = false;
            if (stable && !consistent)
            {
                valid = false;
                Console.Error.WriteLine($"Insufficient samples or unexpected process composition in {stage.Name}");
            }
            bool? withinBudget = stage.Incomplete == 0 ? peak.Total <= 100L * 1048576 : null;
            long peakCommit = rows.Max(x => x.Commit);
            bool? commitWithinBudget = stage.Incomplete == 0 ? peakCommit <= 100L * 1048576 : null;
            if (run.Enforce && withinBudget != true) valid = false;
            if (run.EnforceCommit && commitWithinBudget != true) valid = false;
            Console.WriteLine(JsonSerializer.Serialize(new
            {
                phase = stage.Name, steadyTargetMiB = target, samples = rows.Count, incomplete = stage.Incomplete, intervalMs = IntervalMs,
                maxProcesses = rows.Max(x => x.Count), peakPrivateWorkingSetMiB = MiB(peak.Total),
                steadyPrivateWorkingSetMiB = stable ? MiB(mid.Total) : (double?)null,
                launcherMiB = MiB(mid.Launcher), nodeMiB = MiB(mid.Node), hostMiB = MiB(mid.Native),
                webViewMiB = MiB(mid.WebView), otherMiB = MiB(mid.Other),
                peakPrivateCommitMiB = MiB(peakCommit),
                nodeCommitMiB = MiB(mid.NodeCommit), hostCommitMiB = MiB(mid.NativeCommit),
                steadyPrivateCommitMiB = stable ? MiB(steady.OrderBy(x => x.Commit).ElementAt(steady.Length / 2).Commit) : (double?)null,
                within100MiB = withinBudget,
                commitWithin100MiB = commitWithinBudget,
            }));
        }
        if (!valid && File.Exists(Path.Combine(run.Folder, "failed")))
            Console.Error.WriteLine(File.ReadAllText(Path.Combine(run.Folder, "failed")));
        return valid && expected.Count == 0 ? 0 : 1;
    }

    private enum Role { Launcher, Node, Native, WebView, Other }
    private static Sample? ReadTree(int root, bool withLauncher, ref Dictionary<int, long> tracked)
    {
        using var snapshot = CreateToolhelp32Snapshot(2, 0);
        var row = new Entry { Size = (uint)Marshal.SizeOf<Entry>() };
        if (snapshot.IsInvalid || !Process32FirstW(snapshot, ref row)) throw new InvalidDataException();
        List<(int Pid, int Parent, Role Role)> processes = [];
        do
        {
            ReadOnlySpan<char> name = MemoryMarshal.Cast<ushort, char>((ReadOnlySpan<ushort>)row.Exe);
            int end = name.IndexOf('\0');
            if (end >= 0) name = name[..end];
            var role = name.Equals("msedgewebview2.exe", StringComparison.OrdinalIgnoreCase) ? Role.WebView :
                name.Equals("XiyuDesk.exe", StringComparison.OrdinalIgnoreCase) || name.Equals("ResidentProbe.exe", StringComparison.OrdinalIgnoreCase) ? Role.Native :
                name.Equals("node.exe", StringComparison.OrdinalIgnoreCase) ? Role.Node : Role.Other;
            processes.Add((row.Id, row.Parent, role));
        } while (Process32NextW(snapshot, ref row));
        if (Marshal.GetLastWin32Error() != 18) return null; // ERROR_NO_MORE_FILES

        long launcher = 0, node = 0, native = 0, webView = 0, other = 0, commit = 0, nodeCommit = 0, nativeCommit = 0;
        Dictionary<int, long> births = [];
        bool Read(int pid, long parentTime, Role role, long priorBirth = 0)
        {
            using var process = OpenProcess(0x1000, false, pid);
            if (process.IsInvalid || !GetProcessTimes(process, out long birth, out _, out _, out _)) return false;
            if (birth < parentTime || (priorBirth != 0 && birth != priorBirth)) return true;
            var m = new Memory { Size = Marshal.SizeOf<Memory>(), PrivateSet = nuint.MaxValue };
            if (!K32GetProcessMemoryInfo(process, ref m, m.Size)) return false;
            if (m.PrivateSet > m.WorkingSet) throw new NotSupportedException("Private working set unavailable");
            births.Add(pid, birth);
            switch (role)
            {
                case Role.Launcher: launcher += (long)m.PrivateSet; break;
                case Role.Node: nodeCommit += (long)m.PrivateBytes; node += (long)m.PrivateSet; break;
                case Role.Native: nativeCommit += (long)m.PrivateBytes; native += (long)m.PrivateSet; break;
                case Role.WebView: webView += (long)m.PrivateSet; break;
                default: other += (long)m.PrivateSet; break;
            }
            commit += (long)m.PrivateBytes;
            return true;
        }
        if (!Read(root, 0, withLauncher ? Role.Launcher : Role.Native)) return null;
        // A renderer can outlive its immediate browser parent. Keep charging
        // it until it exits. A reused PID with a different birth time is new.
        foreach (var (pid, _, role) in processes)
            if (pid != root && tracked.TryGetValue(pid, out long birth) &&
                !Read(pid, 0, role, birth)) return null;
        int count;
        do
        {
            count = births.Count;
            foreach (var (pid, parent, role) in processes)
                if (!births.ContainsKey(pid) && births.TryGetValue(parent, out long oldest) &&
                    !Read(pid, oldest, role)) return null;
        } while (count != births.Count);
        tracked = births;
        return new(launcher, node, native, webView, other, commit, nodeCommit, nativeCommit, births.Count);
    }

    // Do not marshal process names, paths or window titles into managed strings.
    [InlineArray(260)]
    private struct ImageName { private ushort first; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Entry
    {
        public uint Size, Usage;
        public int Id;
        public nuint Heap;
        public uint Module, Threads;
        public int Parent, Priority;
        public uint Flags;
        public ImageName Exe;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct Memory
    {
        public int Size;
        public uint PageFaults;
        public nuint PeakSet, WorkingSet, PeakPaged, Paged, PeakNonpaged, Nonpaged, Pagefile,
            PeakPagefile, PrivateBytes, PrivateSet;
        public ulong Shared;
    }
    [DllImport("kernel32.dll")] private static extern SafeFileHandle CreateToolhelp32Snapshot(int flags, int pid);
    [DllImport("kernel32.dll", ExactSpelling = true)]
    private static extern bool Process32FirstW(SafeFileHandle handle, ref Entry row);
    [DllImport("kernel32.dll", ExactSpelling = true, SetLastError = true)]
    private static extern bool Process32NextW(SafeFileHandle handle, ref Entry row);
    [DllImport("kernel32.dll")] private static extern SafeProcessHandle OpenProcess(int access, bool inherit, int pid);
    [DllImport("kernel32.dll")]
    private static extern bool GetProcessTimes(SafeProcessHandle handle, out long start, out long exit,
        out long kernel, out long user);
    [DllImport("kernel32.dll")]
    private static extern bool K32GetProcessMemoryInfo(SafeProcessHandle handle, ref Memory m, int size);
}
