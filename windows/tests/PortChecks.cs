using System.Text.Json;
using XiyuDesk;

internal static class PortChecks
{
    internal static void Run()
    {
        using var temp = new PortTestFolder();
        string folder = Directory.CreateDirectory(Path.Combine(temp.Root, "XiyuDesk", "Ports", "app-demo")).FullName;
        string file = Path.Combine(folder, "state.json");
        int count = 0;
        void Check(bool ok) { if (!ok) throw new Exception("Unexpected port result"); count++; }
        var service = new WidgetPorts(temp.Root);
        var state = new { version = 1, revision = "r1", title = "图片转换", status = "正在导出", progress = 34,
            actions = new[] { new { id = "pause", label = "暂停" } } };
        File.WriteAllText(file, JsonSerializer.Serialize(state));
        var sample = service.Read("demo");
        Check(sample.State.Progress == 34 && !sample.Pending);
        foreach (var bad in new[] { "a/..", "a.b", "d:folder", "", "opt\n", "A" })
            Check(!WidgetPorts.Valid(JsonSerializer.SerializeToElement(new { id = bad }), false));
        var press = new { id = "demo", action = "pause", revision = "r1", label = "暂停" };
        Check(!service.Send(JsonSerializer.SerializeToElement(press with { revision = "r2" })));
        Check(!service.Send(JsonSerializer.SerializeToElement(press with { action = "stop" })));
        Check(!service.Send(JsonSerializer.SerializeToElement(press with { label = "重新开始" })));
        Check(service.Send(JsonSerializer.SerializeToElement(press)));
        Check(service.Read("demo").Pending);
        Check(!service.Send(JsonSerializer.SerializeToElement(press)));
        Check(JsonDocument.Parse(File.ReadAllText(Path.Combine(folder, "request.json"))).RootElement.GetProperty("action").GetString() == "pause");
        foreach (var invalid in new[] { JsonSerializer.Serialize(state with { progress = -1 }), new string('x', 16385) })
        {
            File.WriteAllText(file, invalid);
            try { service.Read("demo"); Check(false); }
            catch (InvalidDataException) { Check(true); }
        }
        Console.WriteLine($"Passed {count} local software port checks.");
    }
    private sealed class PortTestFolder : IDisposable
    {
        public string Root { get; } = Directory.CreateTempSubdirectory("xiyu-port-test-").FullName;
        public void Dispose() => Directory.Delete(Root, true);
    }
}
