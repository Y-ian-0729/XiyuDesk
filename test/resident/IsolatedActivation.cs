using System.Diagnostics;
using System.Runtime.InteropServices;

namespace XiyuDesk;

// Create an unshown desktop before the STA exists. No keyboard injection,
// AttachThreadInput, SwitchDesktop or activation on the user's input queue.
internal static class IsolatedActivation
{
    internal static Process Start(ProcessStartInfo info)
    {
        string desktopName = "Xiyu-input-" + Guid.NewGuid().ToString("N");
        nint desktop = CreateDesktop(desktopName, 0, 0, 0, 0x87, 0);
        if (desktop == 0) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
        // The observer exits with the test. Hold the desktop until then so
        // the launcher can delay-create its first UI thread.
        var startup = new StartupInfo { Size = Marshal.SizeOf<StartupInfo>(), Desktop = desktopName };
        Environment.SetEnvironmentVariable("XIYU_PROBE_DESKTOP", desktopName);
        Environment.SetEnvironmentVariable("XIYU_PROBE_NODE", info.Environment["XIYU_PROBE_NODE"]);
        Environment.SetEnvironmentVariable("XIYU_PROBE_ENTRY", info.Environment["XIYU_PROBE_ENTRY"]);
        if (!CreateProcess(info.FileName, 0, 0, 0, false, 0x08000000, 0, null, ref startup, out var child))
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
        try
        {
            var service = Process.GetProcessById(child.ProcessId);
            _ = service.SafeHandle; // retain the exit status after the pid disappears
            return service;
        }
        finally { CloseHandle(child.Process); CloseHandle(child.Thread); }
    }

    private static bool IsIsolated()
    {
        var text = new System.Text.StringBuilder(128);
        return GetUserObjectInformation(GetThreadDesktop(GetCurrentThreadId()), 2, text, 256, out _) &&
            text.ToString() == Environment.GetEnvironmentVariable("XIYU_PROBE_DESKTOP") &&
            text.ToString().StartsWith("Xiyu-input-", StringComparison.Ordinal);
    }

    internal static bool Enter(Scenario run)
    {
        if (IsIsolated()) return true;
        File.WriteAllText(Path.Combine(run.Folder, "failed"), "Could not verify isolated desktop");
        return false;
    }

    internal static void Focus(Form host, TextBox editor)
    {
        if (!IsIsolated()) throw new InvalidOperationException("No isolated desktop");
        SetActiveWindow(host.Handle);
        if (!editor.Focus()) throw new InvalidOperationException("Input could not be focused");
    }

    internal static void Verify(Form host, TextBox editor, Scenario run)
    {
        if (!editor.Focused || GetActiveWindow() != host.Handle || GetFocus() != editor.Handle)
            throw new InvalidOperationException("Activation was lost");
        var modules = new[] { "imm32.dll", "msctf.dll", "TextInputFramework.dll" }.Where(name => GetModuleHandle(name) != 0);
        File.WriteAllText(Path.Combine(run.Folder, "input"), string.Join(",", modules));
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct StartupInfo
    {
        internal int Size;
        internal nint Reserved;
        internal string Desktop;
        internal nint Title;
        internal int X, Y, Width, Height, XChars, YChars, Fill, Flags;
        internal ushort ShowWindow, ReservedSize;
        internal nint Reserved2, Input, Output, Error;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInfo { internal nint Process, Thread; internal int ProcessId, ThreadId; }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcess(string app, nint command, nint processAttributes, nint threadAttributes,
        bool inherit, uint flags, nint environment, string? directory, ref StartupInfo startup, out ProcessInfo info);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(nint handle);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern nint CreateDesktop(string name, nint device, nint devMode, uint flags, uint access, nint security);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern bool GetUserObjectInformation(nint desktop,
        int index, System.Text.StringBuilder text, uint length, out uint needed);
    [DllImport("user32.dll")] private static extern nint GetThreadDesktop(uint threadId);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] private static extern nint SetActiveWindow(nint window);
    [DllImport("user32.dll")] private static extern nint GetActiveWindow();
    [DllImport("user32.dll")] private static extern nint GetFocus();
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern nint GetModuleHandle(string file);
}
