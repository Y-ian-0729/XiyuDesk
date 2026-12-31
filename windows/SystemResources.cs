using System.Runtime.InteropServices;

namespace XiyuDesk;

// Called only on the serialized desktop worker and only while the widget is
// visible. Nothing is persisted. No process list, volume name or path is sent.
internal sealed class SystemResources : IDisposable
{
    internal sealed record Reading(double? Cpu, ulong MemoryUsed, ulong MemoryTotal, long DiskFree, long DiskTotal);
    internal readonly record struct Times(ulong Idle, ulong Kernel, ulong User);
    private Times? previous;
    private long last;
    private Reading? cached;
    private nint query, counter;

    public Reading Sample()
    {
        long now = Environment.TickCount64;
        if (cached != null && now - last < 500) return cached;
        var memory = new MemoryStatus { Length = (uint)Marshal.SizeOf<MemoryStatus>() };
        if (!GlobalMemoryStatusEx(ref memory) || memory.Available > memory.Total || memory.Total == 0)
            throw new InvalidOperationException();
        var drive = new DriveInfo(Path.GetPathRoot(Environment.SystemDirectory) ?? throw new IOException());
        var free = drive.TotalFreeSpace;
        var size = drive.TotalSize;
        var cpu = ReadCpu();
        // Discard the first delta across long periods of inactivity.
        if (cached == null || now - last > 15000) cpu = null;
        last = now;
        return cached = new Reading(cpu, memory.Total - memory.Available, memory.Total, free, size);
    }

    internal static double? Usage(Times before, Times after)
    {
        if (before.Idle > after.Idle || before.Kernel > after.Kernel || before.User > after.User)
            return null;
        // Windows includes idle time in kernel time.
        double total = (after.Kernel - before.Kernel) + (double)(after.User - before.User);
        double idle = after.Idle - before.Idle;
        return total <= 0 || idle > total ? null : Math.Round(100 * (total - idle) / total, 1);
    }

    private double? ReadCpu()
    {
        if (GetActiveProcessorGroupCount() > 1) return AllGroups();
        if (!GetSystemTimes(out var idle, out var kernel, out var user))
        {
            previous = null;
            return null;
        }
        var current = new Times(idle, kernel, user);
        var result = previous is Times first ? Usage(first, current) : null;
        previous = current;
        return result;
    }

    // On large machines GetSystemTimes can only see the calling thread's
    // processor group. Ask the language-neutral all-groups counter instead.
    private double? AllGroups()
    {
        if (query == 0)
        {
            if (PdhOpenQueryW(0, 0, out query) != 0) return null;
            if (PdhAddEnglishCounterW(query, @"\Processor Information(_Total)\% Processor Time", 0, out counter) != 0)
            {
                Dispose();
                return null;
            }
        }
        if (PdhCollectQueryData(query) != 0)
        {
            Dispose();
            return null;
        }
        const uint formatDouble = 0x200;
        if (PdhGetFormattedCounterValue(counter, formatDouble, 0, out var sample) != 0 ||
            sample.Status > 1 || !double.IsFinite(sample.Value)) return null;
        return Math.Round(Math.Clamp(sample.Value, 0, 100), 1);
    }

    public void Dispose()
    {
        if (query != 0) PdhCloseQuery(query);
        query = counter = 0;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MemoryStatus
    {
        public uint Length, Load;
        public ulong Total, Available, PageTotal, PageAvailable, VirtualTotal, VirtualAvailable, Extended;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct CounterValue
    {
        public uint Status;
        public double Value;
    }

    [DllImport("kernel32.dll")] private static extern bool GlobalMemoryStatusEx(ref MemoryStatus memory);
    [DllImport("kernel32.dll")] private static extern bool GetSystemTimes(out ulong idle, out ulong kernel, out ulong user);
    [DllImport("kernel32.dll")] private static extern ushort GetActiveProcessorGroupCount();

    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("pdh.dll", ExactSpelling = true)]
    private static extern uint PdhOpenQueryW(nint source, nuint data, out nint query);
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("pdh.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
    private static extern uint PdhAddEnglishCounterW(nint query, string path, nuint data, out nint counter);
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("pdh.dll", ExactSpelling = true)]
    private static extern uint PdhCollectQueryData(nint query);
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("pdh.dll", ExactSpelling = true)]
    private static extern uint PdhGetFormattedCounterValue(nint counter, uint format, nint type, out CounterValue value);
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("pdh.dll", ExactSpelling = true)]
    private static extern uint PdhCloseQuery(nint query);
}
