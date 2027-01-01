using Microsoft.Win32.SafeHandles;
using System.Runtime.InteropServices;

namespace XiyuDesk;

// One instance per shared desktop sampler. Called serially, never from the UI
// thread. No polling thread, disk writes or monitoring session of its own.
internal sealed class HardwareMetrics : IDisposable
{
    internal sealed record Reading(double? Download, double? Upload, double? DiskRead, double? DiskWrite,
        double? DiskActive, double? Gpu, double? GpuMemory, double? GpuShared, double? GpuTemperature,
        double? DiskTemperature)
    {
        // Used only by the application snapshot. Never expose PID data from
        // system.hardware or mutate a dictionary after its snapshot is returned.
        [System.Text.Json.Serialization.JsonIgnore]
        internal Dictionary<int, Dictionary<string, double>>? Processes { get; init; }
    }

    private long last, gpuProbe, diskProbe;
    private Reading? cached;
    private Dictionary<ulong, Octets>? network;
    private readonly Counters counters = new();
    private double? gpuTemperature, diskTemperature;

    internal Reading Sample()
    {
        long now = Environment.TickCount64;
        if (cached != null && now - last is >= 0 and < 750) return cached;
        bool reset = cached == null || now - last is <= 0 or > 15000;
        if (reset) counters.Dispose();

        var next = ReadNetwork();
        var traffic = Traffic(network, next, now - last);
        network = next;
        var perf = counters.Sample();
        // Temperature probes are optional and much slower than a delta read.
        // Recheck missing devices infrequently and never report stale values on resume.
        if (reset || now - gpuProbe >= (gpuTemperature.HasValue ? 5000 : 60000))
        {
            gpuProbe = now;
            gpuTemperature = Graphics.Temperature();
        }
        if (reset || now - diskProbe >= (diskTemperature.HasValue ? 15000 : 60000))
        {
            diskProbe = now;
            diskTemperature = Storage.Temperature();
        }
        last = now;
        return cached = new(traffic.Down, traffic.Up, perf.Read, perf.Write, perf.Active, perf.Gpu,
            perf.Dedicated, perf.Shared, gpuTemperature, diskTemperature) { Processes = perf.Processes };
    }

    public void Dispose()
    {
        counters.Dispose();
        network = null;
        cached = null;
    }

    internal readonly record struct Octets(ulong In, ulong Out);

    internal static (double? Down, double? Up) Traffic(Dictionary<ulong, Octets>? previous,
        Dictionary<ulong, Octets>? current, long milliseconds)
    {
        // Never subtract unrelated adapters, interpolate a reset or count traffic
        // from before a hot-plug. Take a fresh baseline if topology changed.
        if (previous == null || current == null || current.Count == 0 ||
            previous.Count != current.Count || milliseconds is <= 0 or > 15000) return default;
        double input = 0, output = 0;
        foreach (var (id, now) in current)
        {
            if (!previous.TryGetValue(id, out var then) || now.In < then.In || now.Out < then.Out) return default;
            input += now.In - then.In;
            output += now.Out - then.Out;
        }
        return (input * 1000 / milliseconds, output * 1000 / milliseconds);
    }

    // Offsets from the Windows SDK netioapi.h MIB_IF_ROW2 layout. Read only
    // counters and interface state. No addresses, aliases or descriptions.
    private const int RowSize = 1352, TypeOffset = 1128, FlagsOffset = 1152,
        StatusOffset = 1156, InOffset = 1208, OutOffset = 1280;

    internal static bool IsPhysical(uint type, byte flags, uint status) =>
        status == 1 && (flags & 3) == 1 && type is not (24 or 131); // up, hardware, no filters/loopback/tunnel

    private static Dictionary<ulong, Octets>? ReadNetwork()
    {
        if (GetIfTable2(out var table) != 0 || table == 0) return null;
        try
        {
            int count = Marshal.ReadInt32(table);
            if (count is < 1 or > 65536) return null;
            Dictionary<ulong, Octets> result = new();
            for (int i = 0; i < count; i++)
            {
                nint row = table + 8 + i * RowSize;
                if (IsPhysical((uint)Marshal.ReadInt32(row, TypeOffset), Marshal.ReadByte(row, FlagsOffset),
                    (uint)Marshal.ReadInt32(row, StatusOffset)))
                    result[(ulong)Marshal.ReadInt64(row)] = new((ulong)Marshal.ReadInt64(row, InOffset),
                        (ulong)Marshal.ReadInt64(row, OutOffset));
            }
            return result;
        }
        finally { FreeMibTable(table); }
    }

    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("iphlpapi.dll")] private static extern uint GetIfTable2(out nint table);
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("iphlpapi.dll")] private static extern void FreeMibTable(nint table);

    // The same engine appears in one counter per process. Sum those values
    // before selecting the busiest engine; never add independent GPU engines.
    internal static bool Accumulate(Dictionary<string, double> engines,
        Dictionary<int, Dictionary<string, double>> processes, string name, double utilization)
    {
        if (!double.IsFinite(utilization) || utilization < 0) return false;
        var adapter = name.IndexOf("luid_", StringComparison.Ordinal);
        if (adapter <= 5 || !name.StartsWith("pid_", StringComparison.Ordinal) ||
            name[adapter - 1] != '_' ||
            !int.TryParse(name.AsSpan(4, adapter - 5), System.Globalization.NumberStyles.None,
                System.Globalization.CultureInfo.InvariantCulture, out int pid)) return false;
        var engine = name.IndexOf("_eng_", adapter, StringComparison.Ordinal);
        if (engine < 0) return false;
        int end = engine + 5;
        while (end < name.Length && char.IsAsciiDigit(name[end])) end++;
        if (end == engine + 5) return false;
        var key = name[adapter..end];
        if (!processes.TryGetValue(pid, out var own)) processes.Add(pid, own = new());
        own[key] = Math.Min(100, own.GetValueOrDefault(key) + utilization);
        engines[key] = Math.Min(100, engines.GetValueOrDefault(key) + utilization);
        return true;
    }

    private sealed class Counters : IDisposable
    {
        internal readonly record struct Sampled(double? Read, double? Write, double? Active,
            double? Gpu, double? Dedicated, double? Shared,
            Dictionary<int, Dictionary<string, double>>? Processes);

        private const uint Format = 0x00000200 | 0x00001000 | 0x00008000; // double, no scaling or cap
        private const uint MoreData = 0x800007D2;
        private nint query, read, write, idle, gpu, dedicated, shared, buffer;
        private uint capacity;
        private bool ready;
        private long retryAfter;
        private readonly Dictionary<string, double> engines = new();

        internal Sampled Sample()
        {
            if (query == 0)
            {
                // A disabled or damaged performance registry can make opening a
                // query expensive. Keep network and sensor sampling available.
                if (Environment.TickCount64 < retryAfter) return default;
                if (PdhOpenQueryW(0, 0, out var opened) != 0)
                {
                    retryAfter = Environment.TickCount64 + 30000;
                    return default;
                }
                query = opened;
                read = Add(@"\PhysicalDisk(_Total)\Disk Read Bytes/sec");
                write = Add(@"\PhysicalDisk(_Total)\Disk Write Bytes/sec");
                idle = Add(@"\PhysicalDisk(_Total)\% Idle Time");
                gpu = Add(@"\GPU Engine(*)\Utilization Percentage");
                dedicated = Add(@"\GPU Adapter Memory(*)\Dedicated Usage");
                shared = Add(@"\GPU Adapter Memory(*)\Shared Usage");
            }
            if (PdhCollectQueryData(query) != 0)
            {
                Dispose();
                retryAfter = Environment.TickCount64 + 30000;
                return default;
            }
            bool baseline = ready;
            ready = true;
            double? active = baseline && Single(idle) is double value ? Math.Clamp(100 - value, 0, 100) : null;
            var processes = baseline && gpu != 0 ? new Dictionary<int, Dictionary<string, double>>() : null;
            double? busy = processes != null ? All(gpu, processes) : null;
            return new(baseline ? Single(read) : null, baseline ? Single(write) : null, active,
                busy, All(dedicated), All(shared), busy.HasValue ? processes : null);
        }

        private nint Add(string path) =>
            PdhAddEnglishCounterW(query, path, 0, out var result) == 0 ? result : 0;

        private static double? Single(nint counter) =>
            counter != 0 && PdhGetFormattedCounterValue(counter, Format, 0, out var v) == 0 &&
            v.Valid ? v.Number : null;

        private double? All(nint counter, Dictionary<int, Dictionary<string, double>>? processes = null)
        {
            if (counter == 0) return null;
            // One bounded shared buffer across GPU arrays. Counter counts can
            // grow between reads if another process starts using the GPU.
            uint size = 0;
            if (PdhGetFormattedCounterArrayW(counter, Format, ref size, out _, 0) != MoreData ||
                size is 0 or > 4 * 1024 * 1024) return null;
            if (size > capacity)
            {
                nint next = Marshal.AllocHGlobal((int)size);
                Marshal.FreeHGlobal(buffer);
                buffer = next;
                capacity = size;
            }
            size = capacity;
            if (PdhGetFormattedCounterArrayW(counter, Format, ref size, out var count, buffer) != 0)
                return null;
            int stride = Marshal.SizeOf<Item>();
            if (count > capacity / stride) return null;
            if (processes != null) engines.Clear();
            bool valid = false;
            double sum = 0;
            for (int i = 0; i < count; i++)
            {
                // There may be thousands of PID × engine rows. Read the
                // counters in place, without boxing every idle pair.
                nint row = buffer + i * stride;
                if ((uint)Marshal.ReadInt32(row, StatusOffset) > 1) continue;
                double value = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(row, ValueOffset));
                if (value < 0 || !double.IsFinite(value)) continue;
                if (processes == null) sum += value;
                else if (value > 0 && !Accumulate(engines, processes,
                    Marshal.PtrToStringUni(Marshal.ReadIntPtr(row)) ?? "", value)) return null;
                valid = true;
            }
            if (!valid || !double.IsFinite(sum)) return null;
            return processes != null && engines.Count != 0 ? engines.Values.Max() : sum;
        }

        public void Dispose()
        {
            if (query != 0) PdhCloseQuery(query);
            Marshal.FreeHGlobal(buffer);
            query = buffer = 0;
            capacity = 0;
            ready = false;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct Value
        {
            public uint Status;
            public double Number;
            public readonly bool Valid => Status <= 1 && Number >= 0 && double.IsFinite(Number);
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct Item { public nint Name; public Value Value; }

        private static readonly int StatusOffset = (int)Marshal.OffsetOf<Item>(nameof(Item.Value));
        private static readonly int ValueOffset = StatusOffset + (int)Marshal.OffsetOf<Value>(nameof(Value.Number));

        [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
        [DllImport("pdh.dll")] private static extern uint PdhOpenQueryW(nint source, nuint data, out nint query);
        [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
        [DllImport("pdh.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
        private static extern uint PdhAddEnglishCounterW(nint query, string path, nuint data, out nint counter);
        [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
        [DllImport("pdh.dll")] private static extern uint PdhCollectQueryData(nint query);
        [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
        [DllImport("pdh.dll")] private static extern uint PdhGetFormattedCounterValue(nint counter,
            uint format, nint type, out Value value);
        [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
        [DllImport("pdh.dll")] private static extern uint PdhGetFormattedCounterArrayW(nint counter,
            uint format, ref uint size, out uint count, nint data);
        [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
        [DllImport("pdh.dll")] private static extern uint PdhCloseQuery(nint query);
    }

    private static class Graphics
    {
        // d3dkmthk.h D3DKMT_ADAPTER_PERFDATA. Values are reported in tenths
        // of a degree by the display driver. No vendor DLLs are loaded.
        [StructLayout(LayoutKind.Sequential)]
        private struct Adapters { public uint Count; public nint Entries; }
        [StructLayout(LayoutKind.Sequential)]
        private struct Adapter { public uint Handle, LuidLow, LuidHigh, Sources, Precise; }
        [StructLayout(LayoutKind.Sequential)]
        private struct Request { public uint Handle, Type; public nint Data; public uint Size; }
        [StructLayout(LayoutKind.Explicit, Size = 64)]
        private struct Performance
        {
            [FieldOffset(0)] public uint Index;
            [FieldOffset(56)] public uint DeciCelsius;
        }

        internal static double? Temperature()
        {
            const int maxAdapters = 16;
            int stride = Marshal.SizeOf<Adapter>();
            int bytes = Marshal.SizeOf<Performance>();
            nint memory = Marshal.AllocHGlobal(maxAdapters * stride + bytes);
            try
            {
                Adapters list = new() { Count = maxAdapters, Entries = memory };
                if (D3DKMTEnumAdapters2(ref list) != 0) return null;
                int count = (int)Math.Min(list.Count, maxAdapters);
                try
                {
                    double? highest = null;
                    for (int i = 0; i < count; i++)
                    {
                        var adapter = Marshal.PtrToStructure<Adapter>(memory + i * stride);
                        var request = new Request
                        {
                            Handle = adapter.Handle, Type = 62, // KMTQAITYPE_ADAPTERPERFDATA
                            Data = memory + maxAdapters * stride, Size = (uint)bytes
                        };
                        Marshal.StructureToPtr(default(Performance), request.Data, false);
                        if (D3DKMTQueryAdapterInfo(ref request) != 0) continue;
                        var value = Marshal.PtrToStructure<Performance>(request.Data);
                        if (value.DeciCelsius is > 0 and <= 1500)
                            highest = Math.Max(highest ?? 0, value.DeciCelsius / 10d);
                    }
                    return highest;
                }
                finally
                {
                    // Enumeration already opens every returned adapter.
                    for (int i = 0; i < count; i++)
                    {
                        uint handle = Marshal.PtrToStructure<Adapter>(memory + i * stride).Handle;
                        if (handle != 0) D3DKMTCloseAdapter(ref handle);
                    }
                }
            }
            catch (Exception e) when (e is EntryPointNotFoundException or DllNotFoundException) { return null; }
            finally { Marshal.FreeHGlobal(memory); }
        }

        [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
        [DllImport("gdi32.dll")] private static extern int D3DKMTEnumAdapters2(ref Adapters list);
        [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
        [DllImport("gdi32.dll")] private static extern int D3DKMTQueryAdapterInfo(ref Request request);
        [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
        [DllImport("gdi32.dll")] private static extern int D3DKMTCloseAdapter(ref uint handle);
    }

    // STORAGE_TEMPERATURE_DATA_DESCRIPTOR. Prefer the device's composite
    // reading. Reject unavailable sentinels and truncated descriptors.
    internal static double? DeviceTemperature(ReadOnlySpan<byte> descriptor)
    {
        if (descriptor.Length < 40) return null;
        uint size = BitConverter.ToUInt32(descriptor[4..]);
        int count = BitConverter.ToUInt16(descriptor[12..]);
        if (size > descriptor.Length || count == 0 || size < 24 + count * 16) return null;
        double? highest = null;
        for (int i = 0; i < count; i++)
        {
            var item = descriptor[(24 + i * 16)..];
            int value = BitConverter.ToInt16(item[2..]);
            if (value is <= 0 or > 150) continue;
            if (BitConverter.ToUInt16(item) == 0) return value;
            highest = Math.Max(highest ?? value, value);
        }
        return highest;
    }

    private static class Storage
    {
        internal static double? Temperature()
        {
            // Query metadata only, with zero read/write access. Never scan
            // drive letters or rely on a user-supplied drive identifier.
            var root = Path.GetPathRoot(Environment.SystemDirectory);
            if (root == null || root.Length != 3 || !char.IsAsciiLetter(root[0])) return null;
            using var volume = Open(@"\\.\" + root[..2]);
            var number = new byte[12];
            if (volume.IsInvalid || !DeviceIoControl(volume, 0x002D1080, null, 0, number,
                number.Length, out var length, 0) || length != 12 || BitConverter.ToUInt32(number) != 7) return null;
            uint id = BitConverter.ToUInt32(number, 4);
            if (id > 65535) return null;
            using var physical = Open(@"\\.\PhysicalDrive" + id);
            byte[] query = new byte[12];
            query[0] = 52; // StorageDeviceTemperatureProperty, PropertyStandardQuery
            var data = new byte[1024];
            return !physical.IsInvalid && DeviceIoControl(physical, 0x002D1400, query, query.Length,
                data, data.Length, out length, 0) && length > 0 && length <= data.Length ?
                DeviceTemperature(data.AsSpan(0, length)) : null;
        }

        private static SafeFileHandle Open(string path) => CreateFileW(path, 0, 3, 0, 3, 0, 0);
        [DllImport("kernel32.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
        private static extern SafeFileHandle CreateFileW(string path, int access, int share, nint security,
            int mode, int flags, nint template);
        [DllImport("kernel32.dll")]
        private static extern bool DeviceIoControl(SafeFileHandle handle, int code, byte[]? input,
            int inputLength, [Out] byte[] output, int outputLength, out int bytes, nint overlapped);
    }
}
