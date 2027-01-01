using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Win32.SafeHandles;

namespace XiyuDesk;

// A snapshot is requested only while a monitor view is active. Process
// identities are scoped to this logon session. Handles are query-only and
// closed immediately; no title, argument, path, or credential crosses the RPC.
internal sealed class ProcessMetrics(bool deskOnly)
{
    internal readonly record struct Entry(int Pid, int Parent, string Name);
    internal sealed record Raw(Entry Entry, long Start, string Id, long Ticks,
        long? Memory, long? Read, long? Write);
    internal sealed record Child(int Pid, string Name, double? Cpu, long? Memory, long? Read, long? Write, double? Gpu);
    internal sealed record Group(string Id, string Name, double? Cpu, long? Memory, long? Read,
        long? Write, double? Gpu, Child[] Processes, bool Partial);
    internal sealed record Reading(long At, long? IntervalMs, string MemoryKind, Group Desk, int Unavailable,
        bool Truncated, Group[] Apps);
    private sealed record Counter(long Start, string Id, long Ticks, long? Read, long? Write);

    // Only the worker started by this process qualifies. A node.exe launched
    // via the Dock has the same parent but must be charged to its own app.
    internal static int LocalWorker { get; set; }
    private const int MaxProcesses = 2048;
    private readonly int self = Environment.ProcessId;
    private readonly int session = Session(Environment.ProcessId);
    private readonly int processors = (int)GetActiveProcessorCount(0xffff);
    private readonly bool privateSet = SupportsPrivateSet();
    private Dictionary<int, Counter> previous = [];
    private long previousAt;

    internal object Sample(Dictionary<int, Dictionary<string, double>>? gpu = null)
    {
        // Preserve the existing RPC shape. Native views consume the same
        // sample directly without a JSON round-trip or dynamic binding.
        var (at, intervalMs, memoryKind, desk, unavailable, truncated, apps) = SampleGroups(gpu);
        return deskOnly
            ? new { at, intervalMs, memoryKind, desk, unavailable, truncated }
            : new { at, intervalMs, memoryKind, desk, unavailable, truncated, apps };
    }

    internal Reading SampleGroups(Dictionary<int, Dictionary<string, double>>? gpu = null)
    {
        var at = DateTimeOffset.UtcNow;
        var now = System.Diagnostics.Stopwatch.GetTimestamp();
        var entries = Snapshot();
        if (!entries.ContainsKey(self) || session < 0) throw new InvalidDataException();
        var candidates = DeskIds(entries, self, static (_, _) => true);
        Dictionary<int, Raw> rows = [];
        int unavailable = 0;
        bool truncated = false;
        // Always include the host first, even when a very busy session reaches
        // the cap. The desk-only RPC never opens handles on other applications.
        foreach (var pid in candidates)
        {
            if (Session(pid) != session) continue;
            if (rows.Count + unavailable >= MaxProcesses) { truncated = true; break; }
            Read(entries[pid]);
        }
        if (!deskOnly)
        {
            foreach (var entry in entries.Values)
            {
                if (candidates.Contains(entry.Pid) || Session(entry.Pid) != session) continue;
                if (rows.Count + unavailable >= MaxProcesses) { truncated = true; break; }
                Read(entry);
            }
        }

        void Read(Entry entry)
        {
            var raw = ReadCounters(entry, at.UtcDateTime.ToFileTimeUtc());
            if (raw == null) unavailable++;
            else rows.Add(entry.Pid, raw);
        }

        if (!rows.ContainsKey(self)) throw new InvalidDataException();
        var deskIds = DeskIds(entries, self, (parent, child) =>
            rows.TryGetValue(parent, out var p) && rows.TryGetValue(child, out var c) && p.Start <= c.Start);
        var elapsed = (long)Math.Round(System.Diagnostics.Stopwatch.GetElapsedTime(previousAt, now).TotalMilliseconds);
        long? interval = previous.Count > 0 && elapsed >= 100 && elapsed <= 15000 ? elapsed : null;
        var groups = Measure(deskOnly ? rows.Values.Where(r => deskIds.Contains(r.Entry.Pid)) : rows.Values,
            deskIds, interval, processors, gpu);
        previousAt = now;
        var desk = groups.Single(g => g.Id == "desk");
        var memoryKind = privateSet ? "privateWorkingSet" : "workingSet";
        return new Reading(at.ToUnixTimeMilliseconds(), interval, memoryKind, desk, unavailable, truncated, groups);
    }

    internal Group[] Measure(IEnumerable<Raw> rows, HashSet<int> desk, long? elapsed, int cpuCount,
        Dictionary<int, Dictionary<string, double>>? gpu = null)
    {
        var next = new Dictionary<int, Counter>(previous.Count);
        Dictionary<string, List<Child>> groups = new(StringComparer.Ordinal);
        Dictionary<string, Dictionary<string, double>> engineTotals = [];
        foreach (var row in rows)
        {
            var pid = row.Entry.Pid;
            if (!next.TryAdd(pid, new(row.Start, row.Id, row.Ticks, row.Read, row.Write))) continue;
            double? cpu = null;
            long? read = null, write = null;
            if (elapsed is >= 100 and <= 15000 && previous.TryGetValue(pid, out var before) &&
                before.Start == row.Start && row.Start > 0)
            {
                var ms = elapsed.Value;
                if (row.Ticks >= before.Ticks && cpuCount > 0)
                {
                    // GetProcessTimes returns 100 ns units summed over threads.
                    // Normalize against all active processor groups, not affinity.
                    var load = (row.Ticks - before.Ticks) / (100.0 * ms * cpuCount);
                    cpu = Math.Clamp(load, 0, 100);
                }
                read = Rate(row.Read, before.Read, ms);
                write = Rate(row.Write, before.Write, ms);
            }
            var id = desk.Contains(pid) ? "desk" : row.Id;
            if (!groups.TryGetValue(id, out var processes)) groups.Add(id, processes = []);
            double? usage = null;
            if (gpu != null && cpu.HasValue)
            {
                usage = 0;
                if (gpu.TryGetValue(pid, out var engines))
                {
                    if (!engineTotals.TryGetValue(id, out var totals)) engineTotals[id] = totals = [];
                    foreach (var (key, value) in engines)
                    {
                        usage = Math.Max(usage.Value, value);
                        totals[key] = Math.Min(100, totals.GetValueOrDefault(key) + value);
                    }
                }
            }
            processes.Add(new Child(pid, row.Entry.Name, cpu, row.Memory, read, write, usage));
        }

        previous = next;
        return groups.Select(pair => Combine(pair.Key, pair.Value, engineTotals.GetValueOrDefault(pair.Key))).ToArray();
    }

    private static long? Rate(long? after, long? before, long ms)
    {
        if (before == null || after == null || after < before) return null;
        double bytes = (after.Value - before.Value) * (1000d / ms);
        return bytes < 9e15 ? (long)Math.Round(bytes) : null;
    }

    // Sum before rounding. A brand new or protected child must not turn an
    // unknown counter into zero. Partial measurements carry an explicit flag.
    private static Group Combine(string id, List<Child> children, Dictionary<string, double>? engines)
    {
        bool partial = false;
        long? Add(Func<Child, long?> field)
        {
            long sum = 0;
            int count = 0;
            foreach (var child in children)
            {
                if (field(child) is not long number) continue;
                if (number < 0 || sum > 9_000_000_000_000_000L - number) return null;
                sum += number;
                count++;
            }
            if (count > 0 && count != children.Count) partial = true;
            return count == 0 ? null : sum;
        }
        var count = children.Count(c => c.Cpu.HasValue);
        double? cpu = count == 0 ? null : Math.Min(100, children.Sum(c => c.Cpu ?? 0));
        if (count > 0 && count != children.Count) partial = true;
        var name = id == "desk" ? "汐屿桌面" : Path.GetFileNameWithoutExtension(children[0].Name);
        return new Group(id, name, cpu, Add(p => p.Memory), Add(p => p.Read), Add(p => p.Write),
            engines?.Count > 0 ? engines.Values.Max() : children.Any(c => c.Gpu != null) ? 0 : null,
            children.ToArray(), partial);
    }

    private static bool Is(Entry row, string name) => row.Name.Equals(name, StringComparison.OrdinalIgnoreCase);

    // Support both packaged and developer launch orders.
    internal static HashSet<int> DeskIds(Dictionary<int, Entry> entries, int self, Func<int, int, bool> valid)
    {
        var host = entries[self];
        HashSet<int> desk = [self];
        if (entries.TryGetValue(host.Parent, out var parent) && valid(parent.Pid, self))
        {
            if (Is(parent, "XiyuDesk.exe")) desk.Add(parent.Pid);
            if (Is(parent, "dotnet.exe") && entries.TryGetValue(parent.Parent, out var dev) &&
                Is(dev, "node.exe") && valid(dev.Pid, parent.Pid))
            {
                desk.Add(parent.Pid);
                parent = dev;
            }
            if (Is(parent, "node.exe"))
            {
                desk.Add(parent.Pid);
                if (entries.TryGetValue(parent.Parent, out var launcher) && Is(launcher, "XiyuDesk.exe") &&
                    valid(launcher.Pid, parent.Pid))
                    desk.Add(launcher.Pid);
            }
        }

        if (entries.TryGetValue(LocalWorker, out var worker) && worker.Parent == self &&
            Is(worker, "node.exe") && valid(self, worker.Pid)) desk.Add(worker.Pid);

        bool more;
        do
        {
            more = false;
            foreach (var row in entries.Values)
                if (Is(row, "msedgewebview2.exe") && desk.Contains(row.Parent) &&
                    (row.Parent == self || Is(entries[row.Parent], "msedgewebview2.exe")) &&
                    valid(row.Parent, row.Pid))
                    more |= desk.Add(row.Pid);
        } while (more);
        return desk;
    }

    private Raw? ReadCounters(Entry entry, long snapshotTime)
    {
        using var process = OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, entry.Pid);
        if (process.IsInvalid || !GetProcessTimes(process, out long start, out _, out long kernel, out long user) ||
            start <= 0 || start > snapshotTime || kernel < 0 || user < 0 || kernel > long.MaxValue - user ||
            !GetExitCodeProcess(process, out int code) || code != 259 /* STILL_ACTIVE */)
            return null;
        var id = deskOnly ? "desk" : previous.TryGetValue(entry.Pid, out var cached) && cached.Start == start
            ? cached.Id : ImageIdentity(process, entry, start);
        var io = GetProcessIoCounters(process, out var value);
        var m = MemoryRequest(privateSet);
        long? memory = null;
        if (K32GetProcessMemoryInfo(process, ref m, m.Size))
        {
            var bytes = (long)(privateSet ? m.PrivateSet : m.WorkingSet);
            if (bytes >= 0) memory = bytes;
        }
        return new(entry, start, id, kernel + user, memory,
            io && value.ReadBytes >= 0 ? value.ReadBytes : null,
            io && value.WriteBytes >= 0 ? value.WriteBytes : null);
    }

    private static string ImageIdentity(SafeProcessHandle process, Entry entry, long start)
    {
        // Only query a new PID + creation time once. Hash the on-disk identity
        // locally so two unrelated programs named "client.exe" remain separate.
        // Shared runtimes cannot reliably identify their hosted applications.
        if (!Is(entry, "node.exe") && !Is(entry, "python.exe") && !Is(entry, "dotnet.exe") &&
            !Is(entry, "java.exe") && !Is(entry, "javaw.exe") && !Is(entry, "rundll32.exe") &&
            !Is(entry, "msedgewebview2.exe") && !Is(entry, "svchost.exe"))
        {
            var length = 1024;
            var path = new StringBuilder(length);
            if (QueryFullProcessImageNameW(process, 0, path, ref length) && length > 0)
            {
                var bytes = Encoding.Unicode.GetBytes(path.ToString().ToUpperInvariant());
                return Convert.ToHexString(SHA256.HashData(bytes).AsSpan(0, 16));
            }
        }
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"pid-{entry.Pid:x}-{start:x}")).AsSpan(0, 16));
    }

    private static Dictionary<int, Entry> Snapshot()
    {
        using var handle = CreateToolhelp32Snapshot(2 /* TH32CS_SNAPPROCESS */, 0);
        var info = new ProcessEntry { Size = (uint)Marshal.SizeOf<ProcessEntry>() };
        if (handle.IsInvalid || !Process32FirstW(handle, ref info)) throw new InvalidDataException();
        Dictionary<int, Entry> entries = new();
        do
        {
            if (info.Id <= 0) continue;
            var name = Path.GetFileName(info.Exe);
            if (string.IsNullOrWhiteSpace(name) || name.Any(char.IsControl)) continue;
            if (name.Length > 120) name = name[..120];
            entries.TryAdd(info.Id, new(info.Id, info.Parent, name));
        } while (Process32NextW(handle, ref info));
        return entries;
    }

    private static int Session(int pid) => ProcessIdToSessionId(pid, out int value) ? value : -1;

    // Earlier Windows builds may accept an oversized structure but only fill
    // the older prefix. Probe with a sentinel instead of reporting false zero.
    private static bool SupportsPrivateSet()
    {
        using var self = OpenProcess(0x1000, false, Environment.ProcessId);
        var m = MemoryRequest(true);
        return !self.IsInvalid && K32GetProcessMemoryInfo(self, ref m, m.Size) &&
            m.PrivateSet > 0 && m.PrivateSet <= m.WorkingSet;
    }

    private static Memory MemoryRequest(bool extended) => new()
    {
        Size = extended ? Marshal.SizeOf<Memory>() : (int)Marshal.OffsetOf<Memory>(nameof(Memory.PrivateBytes)),
        PrivateSet = nuint.MaxValue
    };

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct ProcessEntry
    {
        public uint Size, Usage;
        public int Id;
        public nuint Heap;
        public uint Module, Threads;
        public int Parent, Priority;
        public uint Flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string? Exe;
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
    [StructLayout(LayoutKind.Sequential)]
    private struct Io { public long Reads, Writes, Other, ReadBytes, WriteBytes, OtherBytes; }

    [DllImport("kernel32.dll")] private static extern uint GetActiveProcessorCount(ushort group);
    [DllImport("kernel32.dll")] private static extern bool ProcessIdToSessionId(int pid, out int session);
    [DllImport("kernel32.dll")] private static extern SafeFileHandle CreateToolhelp32Snapshot(int flags, int pid);
    [DllImport("kernel32.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
    private static extern bool Process32FirstW(SafeFileHandle handle, ref ProcessEntry row);
    [DllImport("kernel32.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
    private static extern bool Process32NextW(SafeFileHandle handle, ref ProcessEntry row);
    [DllImport("kernel32.dll")] private static extern SafeProcessHandle OpenProcess(int access, bool inherit, int pid);
    [DllImport("kernel32.dll")] private static extern bool GetExitCodeProcess(SafeProcessHandle handle, out int exitCode);
    [DllImport("kernel32.dll")]
    private static extern bool GetProcessTimes(SafeProcessHandle handle, out long start, out long exit,
        out long kernel, out long user);
    [DllImport("kernel32.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
    private static extern bool QueryFullProcessImageNameW(SafeProcessHandle handle, int flags,
        StringBuilder path, ref int size);
    [DllImport("kernel32.dll")]
    private static extern bool K32GetProcessMemoryInfo(SafeProcessHandle handle, ref Memory counters, int size);
    [DllImport("kernel32.dll")] private static extern bool GetProcessIoCounters(SafeProcessHandle handle, out Io value);
}
