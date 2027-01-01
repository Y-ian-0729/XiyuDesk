using System.Diagnostics;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.Win32.SafeHandles;

namespace XiyuDesk;

// A separate observer launches a clean service. Include every descendant without
// executable-name heuristics. Only aggregate byte counts leave the observer.
internal static partial class TreeSampler
{
    private const int IntervalMs = 100;
    private sealed record Sample(long Launcher, long Node, long Native, long WebView, long Other, long Commit, long NodeCommit, long NativeCommit, int Count, int Handles, int Gdi, int User, bool GuiPending = false)
    {
        internal long Total => Launcher + Node + Native + WebView + Other;
    }
    internal static int Observe(string node, string entry, Scenario run)
    {
        var info = new ProcessStartInfo(run.Launcher ? Path.Combine(run.Folder, "XiyuDesk.exe") : Environment.ProcessPath!)
        {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardError = !run.Launcher
        };
        info.Environment["XIYU_PROBE_NODE"] = run.Launcher ? Path.Combine(run.Folder, "runtime", "node.exe") : node;
        info.Environment["XIYU_PROBE_ENTRY"] = entry;
        using var service = run.Activate ? IsolatedActivation.Start(info) : new Process { StartInfo = info };
        service.ErrorDataReceived += (_, e) => { if (e.Data != null) Console.Error.WriteLine(e.Data); };
        var phaseFile = Path.Combine(run.Folder, "phase");
        var pulseFile = Path.Combine(run.Folder, "pulse");
        var failed = Path.Combine(run.Folder, "failed");
        var tracked = new Dictionary<int, long>();
        var journal = new Journal(run);
        if (!run.Activate)
        {
            service.Start();
            if (!run.Launcher) service.BeginErrorReadLine();
        }
        string? failure = null;
        var watch = Stopwatch.StartNew();
        try
        {
            while (!service.HasExited)
            {
                long start = watch.ElapsedMilliseconds;
                string name = Marker(phaseFile, journal.Current);
                if (name == "complete") break;
                var sample = ReadTree(service.Id, run.Launcher, ref tracked);
                // A transient worker can exit as Toolhelp enumerates it. Retry
                // within this tick and count both retries and lost ticks.
                bool retry = sample == null;
                while (sample == null && watch.ElapsedMilliseconds - start < IntervalMs / 2)
                {
                    Thread.Sleep(5);
                    sample = ReadTree(service.Id, run.Launcher, ref tracked);
                }
                // A process may be created during enumeration. Attribute its
                // cost to the new action, keeping the whole transient peak.
                string after = Marker(phaseFile, name);
                if (after != name && after is "openProject" or "openAll" or "activate" or "mount" or "unloadLibrary" or "unloadAll")
                    name = after;
                journal.Record(name, sample, start, pulseFile, retry);
                if (start > 150000L + 24000L * run.Seconds + 1000L * run.Hold)
                    throw new TimeoutException("Run exceeded deadline");
                service.WaitForExit(Math.Max(1, IntervalMs - (int)(watch.ElapsedMilliseconds - start)));
            }
            if (!service.WaitForExit(12000)) throw new TimeoutException("Host did not close");
            service.WaitForExit();
            if (service.ExitCode != 0 || Marker(phaseFile, "") != "complete" || File.Exists(failed))
                failure = "host";
        }
        catch (OperationCanceledException) { failure = "stopped"; }
        catch (Exception ex)
        {
            failure = ex is TimeoutException ? "timeout" : "observer";
            Console.Error.WriteLine(ex);
        }
        finally
        {
            if (!service.HasExited)
            {
                try { service.Kill(entireProcessTree: true); }
                catch (InvalidOperationException) when (service.HasExited) { }
                service.WaitForExit(12000);
            }
        }
        if (File.Exists(failed)) Console.Error.WriteLine(File.ReadAllText(failed));
        return journal.Finish(watch.ElapsedMilliseconds, failure);
    }

    private static string Marker(string path, string fallback)
    {
        if (!File.Exists(path)) return fallback;
        using var file = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        using var reader = new StreamReader(file);
        return reader.ReadToEnd() is { Length: > 0 } text ? text : fallback;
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
        int handles = 0, gdi = 0, user = 0;
        bool guiPending = false;
        Dictionary<int, long> births = [];
        bool Read(int pid, long parentTime, Role role, long priorBirth = 0)
        {
            using var process = OpenProcess(0x1000, false, pid);
            if (process.IsInvalid || !GetProcessTimes(process, out long birth, out _, out _, out _)) return false;
            if (birth < parentTime || (priorBirth != 0 && birth != priorBirth)) return true;
            var m = new Memory { Size = Marshal.SizeOf<Memory>(), PrivateSet = nuint.MaxValue };
            if (!K32GetProcessMemoryInfo(process, ref m, m.Size)) return false;
            if (m.PrivateSet > m.WorkingSet) throw new NotSupportedException("Private working set unavailable");
            if (!GetProcessHandleCount(process, out int count)) return false;
            handles += count;
            // GUI accounting isn't available in the first few milliseconds
            // of process creation. Preserve its memory and handle sample,
            // flag the GUI reading explicitly and reject persistent errors.
            bool Pending(int error)
            {
                if (error != 87 || DateTime.UtcNow.ToFileTimeUtc() - birth is < 0 or > 2500000) return false;
                guiPending = true;
                return true;
            }
            var gdiCount = GetGuiResources(process, 0);
            if (gdiCount == 0 && Marshal.GetLastWin32Error() is int eg and not 0 && !Pending(eg)) return false;
            var userCount = GetGuiResources(process, 1);
            if (userCount == 0 && Marshal.GetLastWin32Error() is int eu and not 0 && !Pending(eu)) return false;
            gdi += gdiCount;
            user += userCount;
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
        return new(launcher, node, native, webView, other, commit, nodeCommit, nativeCommit, births.Count, handles, gdi, user, guiPending);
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
    [DllImport("kernel32.dll")]
    private static extern bool GetProcessHandleCount(SafeProcessHandle process, out int handles);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern int GetGuiResources(SafeProcessHandle process, int type);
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
