using System.Diagnostics;
using System.Text;
using System.Text.Json;

namespace XiyuDesk;

// One child for all screens. Only the owning host has the anonymous pipes.
// No URL, credentials or executable path is taken from a component document.
internal sealed class NativeBackend(string node, string entry, string? tutorSecret = null) : IDisposable
{
    internal sealed record Endpoint(string Url, string Sync, string Market, string? Tutor, string? Community, string? Live)
    {
        internal LocalSite Site => LocalSite.Parse([Url]) ?? throw new InvalidDataException();
    }
    private readonly System.Windows.Forms.Timer idle = new() { Interval = 1700 };
    private readonly HashSet<Control> consumers = [];
    private Process? process;
    private Task<Endpoint>? pending;
    private Task retiring = Task.CompletedTask;
    private bool disposed;
    internal bool Running => process is { HasExited: false };

    internal static NativeBackend Packaged()
    {
        var root = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, ".."));
        var secret = Environment.GetEnvironmentVariable("XIYU_TUTOR_API_KEY");
        Environment.SetEnvironmentVariable("XIYU_TUTOR_API_KEY", null);
        return new(Path.Combine(root, "runtime", "node.exe"), Path.Combine(root, "server", "start.js"), secret);
    }

    internal static string DefaultHome()
    {
        using var stream = typeof(NativeBackend).Assembly.GetManifestResourceStream("NativeHome.json")!;
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }

    private Process Start(bool catalogue)
    {
        var info = new ProcessStartInfo(node)
        {
            UseShellExecute = false, CreateNoWindow = true,
            WorkingDirectory = Path.GetDirectoryName(entry)!,
            RedirectStandardInput = true, RedirectStandardOutput = true,
            StandardOutputEncoding = Encoding.UTF8
        };
        foreach (var key in new[] { "NODE_OPTIONS", "NODE_PATH", "DEEPSEEK_API_KEY", "XIYU_TUTOR_API_KEY", "XIYU_PORT" })
            info.Environment.Remove(key);
        if (!catalogue && !string.IsNullOrWhiteSpace(tutorSecret)) info.Environment["XIYU_TUTOR_API_KEY"] = tutorSecret;
        info.Environment.TryAdd("UV_THREADPOOL_SIZE", "1");
        info.ArgumentList.Add("--max-semi-space-size=1");
        info.ArgumentList.Add("--v8-pool-size=1");
        info.ArgumentList.Add("--lite-mode");
        info.ArgumentList.Add("--optimize-for-size");
        info.ArgumentList.Add("--memory-saver-mode");
        info.ArgumentList.Add(entry);
        info.ArgumentList.Add(catalogue ? "--native-catalog" : "--native-service");
        return Process.Start(info) ?? throw new IOException();
    }

    internal string Bootstrap(string directory)
    {
        var home = DefaultHome();
        bool installed = false;
        try
        {
            if (Directory.Exists(directory) && Directory.EnumerateFiles(directory, "*.xiyu").Any())
            {
                // Verify existing packages before enabling their entry points.
                using var child = Start(true);
                try
                {
                    using var timeout = new CancellationTokenSource(15000);
                    string? line = child.StandardOutput.ReadLineAsync(timeout.Token).AsTask().GetAwaiter().GetResult();
                    if (line == null || !child.WaitForExit(5000) || child.ExitCode != 0) throw new InvalidDataException();
                    using var response = JsonDocument.Parse(line);
                    var raw = response.RootElement.GetProperty("home").GetString();
                    if (raw is not { Length: > 0 and < 8192 }) throw new InvalidDataException();
                    using var seed = JsonDocument.Parse(raw);
                    installed = seed.RootElement.GetProperty("components").EnumerateArray().Any(x => x.GetString() == "crossScreen");
                    home = raw;
                }
                finally { if (!child.HasExited) child.Kill(); }
            }
        }
        catch (Exception ex) when (ex is IOException or InvalidDataException or JsonException or
            UnauthorizedAccessException or OperationCanceledException or InvalidOperationException or
            System.ComponentModel.Win32Exception or KeyNotFoundException) { }
        Environment.SetEnvironmentVariable("XIYU_SCREEN_COMPONENT", installed ? "1" : "0");
        Environment.SetEnvironmentVariable("XIYU_COMPONENT_ROOT", directory);
        return home;
    }

    private async Task<Endpoint> Connect()
    {
        // A rapid reopen must never run two service processes concurrently.
        await retiring;
        ObjectDisposedException.ThrowIf(disposed, this);
        var child = process = Start(false);
        ProcessMetrics.LocalWorker = child.Id;
        using var timeout = new CancellationTokenSource(15000);
        var line = await child.StandardOutput.ReadLineAsync(timeout.Token);
        if (line == null || disposed || child != process || child.HasExited) throw new IOException();
        var ep = JsonSerializer.Deserialize<Endpoint>(line, JsonSerializerOptions.Web);
        if (ep == null || !DesktopRequest.Token(ep.Sync) || !DesktopRequest.Token(ep.Market)) throw new InvalidDataException();
        _ = ep.Site;
        return ep;
    }

    internal async Task<Endpoint> Get()
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        idle.Stop();
        if (!Running && pending?.IsCompleted == true) Stop();
        var work = pending ??= Connect();
        try { return await work; }
        catch { if (pending == work) Stop(); throw; }
        finally { ScheduleIdle(); }
    }

    internal void Watch(Control control)
    {
        if (control.IsDisposed || disposed || !consumers.Add(control)) return;
        idle.Stop();
        control.Disposed += OnRelease;
    }
    private void OnRelease(object? sender, EventArgs e)
    {
        if (sender is not Control control) return;
        control.Disposed -= OnRelease;
        consumers.Remove(control);
        ScheduleIdle();
    }
    private void ScheduleIdle()
    {
        if (disposed || consumers.Count != 0 || process == null) return;
        idle.Tick -= Idle;
        idle.Tick += Idle;
        idle.Start();
    }
    private void Idle(object? sender, EventArgs e) { if (consumers.Count == 0) Stop(); }

    private void Stop()
    {
        idle.Stop();
        pending = null;
        var child = process;
        process = null;
        ProcessMetrics.LocalWorker = 0;
        if (child != null) retiring = Shutdown(child);
    }
    private static async Task Shutdown(Process child)
    {
        using (child)
        {
            try
            {
                child.StandardInput.Close();
                using var timeout = new CancellationTokenSource(4000);
                await child.WaitForExitAsync(timeout.Token).ConfigureAwait(false);
            }
            catch (Exception e) when (e is IOException or OperationCanceledException or InvalidOperationException)
            {
                try { if (!child.HasExited) child.Kill(); }
                catch (Exception ex) when (ex is InvalidOperationException or System.ComponentModel.Win32Exception) { }
            }
        }
    }
    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        Stop();
        idle.Dispose();
    }
}
