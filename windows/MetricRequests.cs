using System.Text.Json;

namespace XiyuDesk;

// One broker belongs to the shared DesktopService, across all displays. A slow
// provider cannot block the shell STA, the UI, or either of the other providers.
internal sealed class MetricRequests : IDisposable
{
    // Replies contain nested process detail rows, one level deeper than
    // permitted for incoming commands. Do not relax request validation.
    private static readonly JsonSerializerOptions Output = new(JsonSerializerDefaults.Web) { MaxDepth = 8 };
    private readonly Source<ProcessMetrics> apps;
    private readonly Source<ProcessMetrics> desk = new(() => new(true), s => s.Sample());
    private readonly Source<HardwareMetrics> hardware = new(() => new(), s => s.Sample());

    internal MetricRequests()
    {
        apps = new(() => new(false), async sampler =>
        {
            HardwareMetrics.Reading? reading = null;
            // Use the same engine snapshot as the hardware panel. Slow, missing
            // or broken GPU counters must not suppress the process list.
            try
            {
                var result = await hardware.Collect().WaitAsync(TimeSpan.FromMilliseconds(300)).ConfigureAwait(false);
                reading = (HardwareMetrics.Reading)result;
            }
            catch (Exception) { }
            return sampler.Sample(reading?.Processes);
        });
    }

    internal Task<string> Handle(DesktopRequest request) => request.Method switch
    {
        "system.apps" => apps.Handle(request.Id),
        "system.desk" => desk.Handle(request.Id),
        "system.hardware" => hardware.Handle(request.Id),
        _ => throw new InvalidOperationException()
    };

    public void Dispose()
    {
        apps.Dispose();
        desk.Dispose();
        hardware.Dispose();
    }

    // Only one collection per source can be in flight. Reuse responses across
    // screens, but always return the request's own correlation ID. The timer
    // releases idle state and native handles once. It never takes samples.
    internal sealed class Source<T>(Func<T> create, Func<T, ValueTask<object>> sample) : IDisposable where T : class
    {
        internal Source(Func<T> create, Func<T, object> sample) :
            this(create, source => ValueTask.FromResult(sample(source))) { }

        private readonly object gate = new();
        private const int HoldMs = 750, IdleMs = 15000, MaxClients = 12;
        private int clients;
        private long lastUse, sampledAt;
        private Task<object>? pending;
        private T? source;
        private System.Threading.Timer? idle;
        private bool closed, reading;

        private static string Error(string id, string error) => JsonSerializer.Serialize(new { id, error });

        internal Task<object> Collect()
        {
            lock (gate)
            {
                ObjectDisposedException.ThrowIf(closed, this);
                lastUse = Environment.TickCount64;
                if (pending == null || pending.IsCompleted && lastUse - sampledAt >= HoldMs)
                {
                    sampledAt = lastUse;
                    reading = true;
                    pending = Task.Run(Read);
                }
                return pending;
            }
        }

        internal Task<string> Handle(string id)
        {
            lock (gate)
            {
                if (closed) return Task.FromResult(Error(id, "监控已停止。"));
                if (clients >= MaxClients) return Task.FromResult(Error(id, "采样请求过多，请稍后重试。"));
                clients++;
                var captured = Collect();
                return Task.Run(async () =>
                {
                    try
                    {
                        var result = await captured.WaitAsync(TimeSpan.FromSeconds(4)).ConfigureAwait(false);
                        return JsonSerializer.Serialize(new { id, result }, Output);
                    }
                    catch (Exception) { return Error(id, "资源读数暂不可用，请稍后重试。"); }
                    finally { lock (gate) clients--; }
                });
            }
        }

        private async Task<object> Read()
        {
            try
            {
                lock (gate) ObjectDisposedException.ThrowIf(closed, this);
                return await sample(source ??= create()).ConfigureAwait(false);
            }
            finally
            {
                T? release = null;
                lock (gate)
                {
                    reading = false;
                    if (closed) release = Take();
                    else
                    {
                        idle ??= new System.Threading.Timer(Expire);
                        idle.Change(IdleMs, Timeout.Infinite);
                    }
                }
                (release as IDisposable)?.Dispose();
            }
        }

        private T? Take()
        {
            idle?.Dispose();
            idle = null;
            pending = null;
            var previous = source;
            source = null;
            return previous;
        }

        private void Expire(object? state)
        {
            T? release;
            lock (gate)
            {
                if (closed || reading || pending == null) return;
                var remaining = IdleMs - (Environment.TickCount64 - lastUse);
                if (remaining > 0)
                {
                    idle?.Change((int)remaining, Timeout.Infinite);
                    return;
                }
                release = Take();
            }
            (release as IDisposable)?.Dispose();
        }

        public void Dispose()
        {
            T? release = null;
            lock (gate)
            {
                if (closed) return;
                closed = true;
                if (!reading) release = Take();
            }
            (release as IDisposable)?.Dispose();
        }
    }
}
