// Compile with the .NET Framework compiler shipped with Windows. All application
// code runs on the private x64 runtimes, including on a PC with no SDK or PATH.
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

[assembly: AssemblyTitle("汐屿桌面")]
[assembly: AssemblyProduct("XiyuDesk")]
[assembly: AssemblyVersion("0.27.0.0")]

internal static class Launcher
{
    private static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;

    private static int Start(string executable, string arguments)
    {
        var options = new ProcessStartInfo(Path.Combine(Root, executable), arguments);
        options.WorkingDirectory = Root;
        options.UseShellExecute = false;
        options.CreateNoWindow = true;
        var env = options.EnvironmentVariables;
        foreach (var key in new[] { "NODE_OPTIONS", "NODE_PATH", "DOTNET_STARTUP_HOOKS",
            "DOTNET_ADDITIONAL_DEPS", "DOTNET_SHARED_STORE", "DEEPSEEK_API_KEY",
            "XIYU_DESKTOP_TOKEN", "XIYU_SYNC_TOKEN", "DOTNET_ROLL_FORWARD" }) env.Remove(key);
        if (!arguments.StartsWith("server/start.js ", StringComparison.Ordinal)) env.Remove("XIYU_TUTOR_API_KEY");
        if (arguments.StartsWith("server/start.js ", StringComparison.Ordinal))
        {
            options.Arguments = "--max-semi-space-size=1 " + arguments;
            if (String.IsNullOrEmpty(env["UV_THREADPOOL_SIZE"]))
                env["UV_THREADPOOL_SIZE"] = env["XIYU_PRIVATE_POOL"] = "1";
        }
        env["DOTNET_ROOT"] = env["DOTNET_ROOT_X64"] = Path.Combine(Root, @"runtime\dotnet");
        env["DOTNET_MULTILEVEL_LOOKUP"] = "0";
        env["DOTNET_DISABLE_GUI_ERRORS"] = "1";
        env["PATH"] = Path.Combine(Root, "runtime") + ";" + env["DOTNET_ROOT"] + ";" + env["PATH"];
        using (var child = Process.Start(options))
        {
            child.WaitForExit();
            return child.ExitCode;
        }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        var check = args.Length == 1 && args[0] == "--check";
        var automatic = args.Length == 1 && args[0] == "--autostart";
        if (args.Length > 0 && !check && !automatic) return 2;
        var result = 1;
        try
        {
            if (check)
            {
                if (Start(@"runtime\node.exe", @"--input-type=module -e ""import './server/http.js'""") != 0) return 3;
                return Start(@"windows\XiyuDesk.exe", "--check");
            }
            result = Start(@"runtime\node.exe", "server/start.js --desktop" + (automatic ? " --autostart" : ""));
        }
        catch (Exception) { result = 1; }
        if (result != 0 && !check && !automatic)
            MessageBox.Show("启动失败。请确认已完整解压 Windows x64 发行包，检查 WebView2 运行时，或重新运行 install.cmd 修复安装。",
                "汐屿桌面", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        return result;
    }
}
