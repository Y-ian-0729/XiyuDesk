using System.Text.Json;

namespace XiyuDesk;

internal static class HardwareChecks
{
    public static void Run()
    {
        int count = 0;
        void Check(bool pass, string message)
        {
            if (!pass) throw new InvalidOperationException(message);
            count++;
        }

        Check(HardwareMetrics.IsPhysical(6, 5, 1), "active Ethernet");
        Check(HardwareMetrics.IsPhysical(71, 1, 1), "active Wi-Fi");
        Check(!HardwareMetrics.IsPhysical(24, 1, 1), "exclude loopback");
        Check(!HardwareMetrics.IsPhysical(131, 1, 1), "exclude tunnel");
        Check(!HardwareMetrics.IsPhysical(6, 0, 1), "exclude virtual adapters");
        Check(!HardwareMetrics.IsPhysical(6, 3, 1), "exclude filter interfaces");
        Check(!HardwareMetrics.IsPhysical(6, 1, 2), "exclude offline interfaces");

        Dictionary<ulong, HardwareMetrics.Octets> a = new() { [1] = new(20, 30), [2] = new(120, 80) };
        Dictionary<ulong, HardwareMetrics.Octets> b = new() { [1] = new(70, 80), [2] = new(270, 180) };
        Check(HardwareMetrics.Traffic(null, a, 1000) == default, "first sample");
        Check(HardwareMetrics.Traffic(a, null, 1000) == default, "missing network");
        Check(HardwareMetrics.Traffic(new(), new(), 1000) == default, "no physical interfaces");
        Check(HardwareMetrics.Traffic(a, a, 1000) == (0, 0), "idle network");
        Check(HardwareMetrics.Traffic(a, b, 2000) == (100, 75), "counter deltas over actual elapsed time");
        Check(HardwareMetrics.Traffic(a, b, 0) == default, "invalid time delta");
        Check(HardwareMetrics.Traffic(a, b, 15001) == default, "no extrapolation after sleep");
        Check(HardwareMetrics.Traffic(b, a, 1000) == default, "counter reset");
        b.Remove(1);
        Check(HardwareMetrics.Traffic(a, b, 1000) == default, "interface removed");
        b.Add(3, new(1000, 1000));
        Check(HardwareMetrics.Traffic(a, b, 1000) == default, "same count but new interface");
        a = new() { [1] = new(ulong.MaxValue - 1, ulong.MaxValue - 3) };
        b = new() { [1] = new(ulong.MaxValue, ulong.MaxValue) };
        Check(HardwareMetrics.Traffic(a, b, 1000) == (1, 3), "subtract before converting to double");

        Dictionary<string, double> engines = new();
        Dictionary<int, Dictionary<string, double>> owners = new();
        bool Add(int pid, int adapter, int engine, double utilization) =>
            HardwareMetrics.Accumulate(engines, owners,
                $"pid_{pid}_luid_0x00000000_0x{adapter:x8}_phys_0_eng_{engine}_engtype_3D", utilization);
        Check(Add(4, 1, 0, 22.1) && Add(8, 1, 0, 27.9) && Add(9, 1, 2, 35), "recognize engine instances");
        Check(engines.Count == 2 && engines.Values.Max() == 50, "sum by engine, then take maximum");
        Check(owners[4].Values.Single() == 22.1 && owners[8].Values.Single() == 27.9, "retain process attribution");
        Check(Add(4, 2, 0, 35) && engines.Count == 3 && owners[4].Count == 2,
            "same engine number on a different adapter");
        Check(Add(4, 1, 0, 80) && engines.Values.Max() == 100, "cap rounding noise");
        Check(!Add(8, 1, 0, double.NaN) && !Add(8, 1, 0, -1), "ignore bad values");
        Check(!HardwareMetrics.Accumulate(engines, owners, "_Total", 33) &&
            !HardwareMetrics.Accumulate(engines, owners, "pid_a_luid_1_eng_1", 5) &&
            !HardwareMetrics.Accumulate(engines, owners, "pid_5_luid_1_eng_x", 5), "reject malformed counters");

        var descriptor = new byte[56];
        descriptor[4] = 56;
        descriptor[12] = 2;
        descriptor[26] = 43;
        descriptor[40] = 1;
        descriptor[42] = 49;
        Check(HardwareMetrics.DeviceTemperature(descriptor) == 43, "prefer composite storage reading");
        descriptor[26] = 0;
        descriptor[27] = 128;
        Check(HardwareMetrics.DeviceTemperature(descriptor) == 49, "ignore unavailable sentinel");
        descriptor[42] = 0;
        Check(HardwareMetrics.DeviceTemperature(descriptor) == null, "unsupported temperature");
        Check(HardwareMetrics.DeviceTemperature(descriptor.AsSpan(0, 42)) == null, "truncated descriptor");
        descriptor[12] = 3;
        Check(HardwareMetrics.DeviceTemperature(descriptor) == null, "invalid number of sensors");

        var fake = new HardwareMetrics.Reading(null, null, null, null, null, 40, 100, 200, 60, 40)
        { Processes = owners };
        var doc = JsonSerializer.SerializeToElement(fake, DesktopRequest.Json);
        Check(doc.EnumerateObject().Count() == 10 && !doc.TryGetProperty("processes", out _) &&
            doc.GetProperty("gpuMemory").GetDouble() == 100, "system sample never exposes GPU process map");
        using var monitor = new HardwareMetrics();
        var first = monitor.Sample();
        Check(first.Download == null && first.Upload == null && first.DiskActive == null &&
            first.DiskRead == null && first.DiskWrite == null && first.Gpu == null && first.Processes == null,
            "do not show zeros during counter warmup");
        Thread.Sleep(800);
        var second = monitor.Sample();
        static bool Valid(double? n, double max = double.MaxValue) =>
            n == null || double.IsFinite(n.Value) && n.Value >= 0 && n.Value <= max;
        Check(Valid(second.Download) && Valid(second.Upload), "live network counters");
        Check(Valid(second.Gpu, 100) && Valid(second.GpuMemory) && Valid(second.GpuShared), "live GPU counters");
        Check(Valid(second.GpuTemperature, 150) && Valid(second.DiskTemperature, 150), "live thermal readings");
        Check(Valid(second.DiskRead) && Valid(second.DiskWrite) && Valid(second.DiskActive, 100), "live disk counters");
        monitor.Dispose();
        monitor.Dispose();
        Console.WriteLine($"Passed {count} hardware sampler checks.");
    }
}
