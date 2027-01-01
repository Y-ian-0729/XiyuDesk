using System.Text.Json;
using static XiyuDesk.ProcessMetrics;

namespace XiyuDesk;

internal static class ProcessChecks
{
    private sealed class Probe : IDisposable
    {
        internal int Releases;
        public void Dispose() => Interlocked.Increment(ref Releases);
    }

    internal static void Run(LocalSite site)
    {
        int count = 0;
        void Check(bool ok, string label)
        {
            if (!ok) throw new InvalidOperationException(label);
            count++;
        }

        var ticket = new string('a', 64);
        var root = site.Root.AbsoluteUri;
        string Frame(string method, object? args) =>
            JsonSerializer.Serialize(new { id = Guid.NewGuid(), ticket, method, @params = args });
        foreach (var method in new[] { "system.apps", "system.desk", "system.hardware" })
        {
            var text = Frame(method, new { });
            Check(DesktopRequest.Read(text, root, site, ticket)?.Method == method, "specific read command");
            Check(DesktopRequest.Read(text, root + "other", site, ticket) == null, "monitor top level");
            Check(DesktopRequest.Read(text, root, site, null) == null, "monitor needs ticket");
            Check(DesktopRequest.Read(text, root, site, new string('f', 64)) == null, "monitor session isolation");
            foreach (object? args in new object?[] { null, 42, false, new[] { 1 }, new { pid = 1 },
                new { name = "app" }, new { path = "a.exe" }, new { allUsers = true }, new { close = true } })
                Check(DesktopRequest.Read(Frame(method, args), root, site, ticket) == null, "empty parameters only");
        }

        var sampler = new ProcessMetrics(false);
        Raw Row(int pid, long start, long cpu, long read, long write, string key = "sample") =>
            new(new(pid, 0, "app.exe"), start, key, cpu, 1024 * pid, read, write);
        var one = Row(1, 53, 5, 0, 0);
        var two = Row(2, 75, 15, 20, 40);
        var initial = sampler.Measure([one, one, two], [], null, 8).Single();
        Check(initial.Cpu == null && initial.Read == null && initial.Write == null &&
            initial.Gpu == null, "no synthetic activity at startup");
        Check(initial.Memory == 3072 && initial.Processes.Length == 2, "one contribution per pid");
        var gpu = new Dictionary<int, Dictionary<string, double>>
        {
            [1] = new() { ["A"] = 31, ["B"] = 12 },
            [2] = new() { ["A"] = 7, ["B"] = 32 },
            [3] = new() { ["A"] = 60 }
        };
        var moved = sampler.Measure([Row(2, 75, 10_000_015, 420, 640),
            Row(1, 53, 30_000_005, 200, 0)], [], 2000, 8, gpu).Single();
        Check(moved.Cpu == 25 && moved.Processes[0].Cpu == 6.25, "processor-normalized elapsed time");
        Check(moved.Read == 300 && moved.Write == 300, "combined throughput across programs");
        Check(moved.Gpu == 44 && moved.Processes[0].Gpu == 32 && moved.Processes[1].Gpu == 31,
            "group by engine then take peak without charging unrelated pids");
        Check(!moved.Partial, "all processes included");
        var reused = sampler.Measure([Row(2, 80, 20_000_000, 2000, 700),
            Row(1, 53, 30_000_005, 200, 0)], [], 1000, 8, gpu).Single();
        Check(reused.Processes[0] is { Cpu: null, Read: null, Write: null, Gpu: null }, "PID reuse");
        Check(reused is { Partial: true, Cpu: 0, Read: 0, Write: 0, Gpu: 31 }, "idle and missing are distinct");
        var reset = sampler.Measure([Row(2, 80, 1, 2, 3)], [], 1000, 8).Single();
        Check(reset is { Cpu: null, Read: null, Write: null }, "rollover is unavailable");
        var resumed = sampler.Measure([Row(2, 80, 10, 11, 12)], [], 15001, 8).Single();
        Check(resumed.Cpu == null && resumed.Read == null && resumed.Write == null, "resume resets rate");
        var split = sampler.Measure([Row(1, 99, 0, 0, 0, "a"), Row(2, 88, 0, 0, 0, "b")], [], 1000, 8);
        Check(split.Length == 2, "equal display names do not imply shared identities");
        var entries = new Entry[]
        {
            new(10, 0, "XiyuDesk.exe"), new(11, 10, "node.exe"), new(12, 11, "XiyuDesk.exe"),
            new(14, 13, "msedgewebview2.exe"), new(13, 12, "msedgewebview2.exe"),
            new(15, 12, "other.exe"), new(16, 15, "msedgewebview2.exe"),
            new(17, 11, "other.exe"), new(18, 12, "msedgewebview2.exe")
        }.ToDictionary(r => r.Pid);
        var desk = DeskIds(entries, 12, (parent, child) => child != 18);
        Check(desk.SetEquals([10, 11, 12, 13, 14]), "launcher, node and WebView subtree only");
        Check(DeskIds(entries, 12, (_, _) => false).SetEquals([12]), "invalid ancestry not charged");
        var grouped = sampler.Measure(entries.Keys.Select(id => Row(id, 2, 3, 4, 5)), desk, null, 12);
        Check(grouped.Single(g => g.Id == "desk").Processes.Length == 5 &&
            grouped.Sum(g => g.Processes.Length) == entries.Count, "desk total not duplicated");

        var direct = new Entry[] { new(1,0,"XiyuDesk.exe"), new(2,1,"XiyuDesk.exe"),
            new(3,2,"node.exe"), new(4,2,"node.exe") }.ToDictionary(r => r.Pid);
        ProcessMetrics.LocalWorker = 3;
        Check(DeskIds(direct, 2, (_, _) => true).SetEquals([1,2,3]), "native worker excludes launched software");
        ProcessMetrics.LocalWorker = 0;
        Check(DeskIds(direct, 2, (_, _) => true).SetEquals([1,2]), "idle worker released");

        // Bound concurrent requests, coalesce readers, and release even when
        // the last window closes in the middle of a sample.
        var provider = new Probe();
        using var started = new ManualResetEventSlim(false);
        using var finish = new ManualResetEventSlim(false);
        int samples = 0;
        using (var source = new MetricRequests.Source<Probe>(() => provider, x =>
        {
            Interlocked.Increment(ref samples);
            started.Set();
            if (!finish.Wait(5000)) throw new TimeoutException();
            return new { number = 23 };
        }))
        {
            var callers = Enumerable.Range(1, 12).Select(i => source.Handle(i.ToString())).ToArray();
            Check(started.Wait(3000), "shared sampler started");
            Check(source.Handle("overflow").Result.Contains("\"error\""), "capacity enforced");
            Check(samples == 1, "one collection for concurrent readers");
            source.Dispose();
            Check(provider.Releases == 0 && source.Handle("late").Result.Contains("\"error\""), "shutdown while busy");
            finish.Set();
            Check(Task.WaitAll(callers, 4000), "bounded sample lifetime");
            Check(callers.Select((t, i) =>
            {
                var json = JsonSerializer.Deserialize<JsonElement>(t.Result);
                return json.GetProperty("id").GetString() == (i + 1).ToString() &&
                    json.GetProperty("result").GetProperty("number").GetInt32() == 23;
            }).All(x => x), "request ids survive fan out");
        }
        Check(provider.Releases == 1, "close provider exactly once");

        // Only aggregate test outcomes are logged. No executable name, path,
        // profile, window contents or application argument is written to disk.
        using var service = new DesktopService("", () => throw new InvalidOperationException(), () => new AppCatalog(() => []));
        JsonElement Request(string method)
        {
            var request = DesktopRequest.Read(Frame(method, new { }), root, site, ticket)!;
            var payload = service.Handle(request).WaitAsync(TimeSpan.FromSeconds(8)).GetAwaiter().GetResult();
            var reply = JsonSerializer.Deserialize<JsonElement>(payload);
            Check(reply.GetProperty("id").GetString() == request.Id, "matching id");
            return reply.GetProperty("result");
        }
        var own = Request("system.desk");
        Check(!own.TryGetProperty("apps", out _) &&
            own.GetProperty("desk").GetProperty("processes").EnumerateArray()
                .Any(p => p.GetProperty("pid").GetInt32() == Environment.ProcessId), "own processes only");
        var list = Request("system.apps");
        var groups = list.GetProperty("apps").EnumerateArray().ToArray();
        var processes = groups.SelectMany(g => g.GetProperty("processes").EnumerateArray()).ToArray();
        Check(groups.Count(g => g.GetProperty("id").GetString() == "desk") == 1, "desktop included once");
        Check(list.GetProperty("memoryKind").GetString() is "privateWorkingSet" or "workingSet" &&
            list.GetProperty("desk").GetProperty("memory").GetInt64() > 0, "memory available and labelled");
        Check(processes.All(p => p.EnumerateObject().Count() == 7 &&
            p.GetProperty("name").GetString()!.IndexOfAny(['/', '\\']) < 0 &&
            p.GetProperty("cpu").ValueKind == JsonValueKind.Null), "limited first-sample fields");
        Check(processes.Select(p => p.GetProperty("pid").GetInt32()).Distinct().Count() == processes.Length,
            "no duplicate process attributed");
        Check(!Request("system.hardware").TryGetProperty("processes", out _), "hardware view hides process data");
        Thread.Sleep(800);
        var later = Request("system.apps");
        Check(later.GetProperty("intervalMs").GetInt64() >= 750 &&
            later.GetProperty("desk").GetProperty("cpu").GetDouble() is >= 0 and <= 100,
            "measured process rates");
        Console.WriteLine($"Passed {count} resource monitor, process accounting and concurrency checks.");
    }
}
