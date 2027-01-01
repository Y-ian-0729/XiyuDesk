using System.Net.Http;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Windows.Forms;
using static XiyuDesk.PersonalLibrary;

namespace XiyuDesk;

// One native client per host. The server still owns authorization, identity,
// conflict resolution, write-ahead recovery and the peer outbox.
internal sealed class NativePersonalLinks : IDisposable
{
    internal sealed class Channel
    {
        internal JsonObject Meta = new();
        internal JsonObject? Conflict;
        internal string? Issue;
        internal bool Deferred, TemporaryFailure;
        internal bool Enabled => (bool?)Meta["enabled"] == true;
        internal string Scope => S(Meta, "scope");
        internal string Bound => S(Meta, "bound");
        internal bool Mismatch => (bool?)Meta["mismatch"] == true;
        internal bool Pending => (bool?)Meta["pending"] == true;
        internal string? Error => Issue ?? (string?)Meta["error"];
        internal (string Peer, long Library, long Tasks)? Last;
    }

    private readonly WindowSettings settings;
    private readonly Func<Control, Task<(Uri, string)>> connect;
    private readonly Func<NativeBoard?> board;
    private readonly Dictionary<string, Channel> channels = [];
    private readonly System.Windows.Forms.Timer wake = new();
    private readonly CancellationTokenSource shutdown = new();
    private HttpClient? client;
    private readonly HttpMessageHandler? transport;
    private int epoch;
    private bool disposed;
    // While a link is enabled the same lease spans polling gaps, UI stalls
    // and retry backoff. A disabled link must never keep the worker alive.
    private Control? lease;
    private void Release()
    {
        lease?.Dispose();
        lease = null;
    }
    internal bool Busy { get; private set; }
    internal bool WithTasks { get; private set; }
    internal static NativePersonalLinks? Current { get; private set; }
    internal event Action? Changed;
    internal Channel? Status(string id) => channels.GetValueOrDefault(id);

    internal NativePersonalLinks(WindowSettings settings, Func<Control, Task<(Uri, string)>> connect, Func<NativeBoard?> board,
        HttpMessageHandler? transport = null)
    {
        this.settings = settings;
        this.connect = connect;
        this.board = board;
        this.transport = transport;
        wake.Tick += (_, _) => _ = Check();
        Current = this;
    }
    internal void SetInstalled(IEnumerable<string> ids)
    {
        if (disposed) return;
        string[] next = ids.Where(id => id is "moyi" or "kmp").Distinct().ToArray();
        if (WithTasks == ids.Contains("tasks") && channels.Count == next.Length && next.All(channels.ContainsKey)) return;
        epoch++;
        wake.Stop();
        WithTasks = ids.Contains("tasks");
        foreach (var id in channels.Keys.Except(next).ToArray()) channels.Remove(id);
        foreach (var kind in next)
        {
            if (channels.TryGetValue(kind, out var existing))
            {
                existing.Last = null;
                existing.Conflict = null;
                continue;
            }
            var channel = channels[kind] = new();
            if (settings.ResumePersonal(kind)) channel.Meta["enabled"] = true;
        }
        if (channels.Values.Any(c => c.Enabled))
        {
            wake.Interval = 1800;
            wake.Start();
        }
        else Release();
        Changed?.Invoke();
    }
    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        if (Current == this) Current = null;
        epoch++;
        shutdown.Cancel();
        Release();
        client?.Dispose();
        shutdown.Dispose();
        wake.Dispose();
        channels.Clear();
        Changed = null;
    }

    private async Task<JsonObject> Send((Uri Root, string Key) endpoint, JsonObject request)
    {
        if (endpoint.Root.Scheme != Uri.UriSchemeHttp || !endpoint.Root.IsLoopback || endpoint.Root.UserInfo.Length != 0 ||
            endpoint.Key.Length != 64 || !endpoint.Key.All(char.IsAsciiHexDigitLower)) throw new InvalidDataException();
        using var message = new HttpRequestMessage(HttpMethod.Post, new Uri(endpoint.Root, "/api/links"));
        message.Headers.Add("Origin", endpoint.Root.GetLeftPart(UriPartial.Authority));
        message.Headers.Add("x-xiyu-links", endpoint.Key);
        byte[] bytes = JsonSerializer.SerializeToUtf8Bytes(request, Json);
        if (bytes.Length > 6 * 1024 * 1024) throw new PersonalIssue("同步请求过大，请减少条目。");
        message.Content = new ByteArrayContent(bytes);
        message.Content.Headers.ContentType = new("application/json");
        client ??= new(transport ?? new HttpClientHandler { AllowAutoRedirect = false, UseProxy = false, UseCookies = false })
        {
            MaxResponseContentBufferSize = 6 * 1024 * 1024, Timeout = TimeSpan.FromSeconds(8)
        };
        using var response = await client.SendAsync(message, shutdown.Token);
        using var stream = await response.Content.ReadAsStreamAsync(shutdown.Token);
        var result = JsonNode.Parse(stream, documentOptions: new() { AllowDuplicateProperties = false, MaxDepth = 20 })?.AsObject()
            ?? throw new InvalidDataException();
        if (!response.IsSuccessStatusCode)
            throw new PersonalIssue((string?)result["error"] ?? "无法连接本机同步服务。");
        return result;
    }
    private bool Ready(string kind, int revision) => !disposed && revision == epoch &&
        NativePersonal.Ready(kind) && !(kind == "moyi" && WithTasks && board()?.Item("tasks") is NativeCard { EnteringTask: true });
    private (string, long, long) StampFor(string kind, Channel slot) =>
        ($"{slot.Scope}/{S(slot.Meta, "rev")}/{S(slot.Meta, "ack")}", settings.PersonalStamp(kind),
            kind == "moyi" && WithTasks ? settings.PersonalStamp("tasks") : -1);

    internal async Task Check(string? kind = null, string? action = null, string? expected = null)
    {
        if (disposed || Busy || channels.Count == 0 || (kind != null && !channels.ContainsKey(kind))) return;
        int revision = epoch;
        Busy = true;
        wake.Stop();
        bool failed = false;
        try
        {
            var endpoint = await connect(lease ??= new Control());
            if (disposed || revision != epoch) return;
            bool resolve = action is "local" or "remote" or "both";
            if (kind != null)
            {
                var slot = channels[kind];
                slot.Issue = null;
                slot.TemporaryFailure = false;
                slot.Last = null;
                if (resolve && (expected == null || expected != (string?)slot.Conflict?["token"]))
                    throw new PersonalIssue("冲突内容已变化，请重新核对。");
                if (action is "enable" or "pause" or "forget")
                {
                    if (action == "enable" && (slot.Scope.Length == 0 || slot.Scope != expected || slot.Mismatch) ||
                        action == "forget" && (slot.Enabled || slot.Bound != expected))
                        throw new PersonalIssue("来源已变化，请重新核对。");
                    await Send(endpoint, new JsonObject { ["action"] = action, ["kind"] = kind, ["scope"] = expected });
                    if (disposed || revision != epoch) return;
                    slot.Conflict = null;
                }
            }
            string[] kinds = [..channels.Keys];
            var probe = await Send(endpoint, new JsonObject
            {
                ["action"] = "probe", ["kinds"] = JsonSerializer.SerializeToNode(kinds), ["entriesOnly"] = !WithTasks
            });
            foreach (string name in kinds)
            {
                if (disposed || revision != epoch) break;
                var slot = channels[name];
                var meta = probe[name]?.AsObject() ?? throw new InvalidDataException();
                if (S(slot.Meta, "rev") != S(meta, "rev") || S(slot.Meta, "scope") != S(meta, "scope"))
                {
                    slot.Conflict = null;
                    slot.Last = null;
                    slot.Issue = null;
                }
                if (slot.TemporaryFailure) { slot.Issue = null; slot.TemporaryFailure = false; }
                slot.Meta = meta;
                slot.Deferred = false;
                if (!slot.Enabled || slot.Mismatch || slot.Pending || slot.Scope == "" || slot.Error != null) continue;
                try
                {
                    if (name == kind && resolve && expected != (string?)slot.Conflict?["token"])
                        throw new PersonalIssue("冲突内容已变化，请重新核对。");
                    await Exchange(name, slot, endpoint, revision, name == kind && resolve ? action : null);
                }
                catch (Exception e)
                {
                    slot.Issue = (e as PersonalIssue)?.Message ?? "未完成同步。请检查来源、空间和本机记录，随后重试。";
                    slot.Conflict = null;
                    slot.Last = null;
                }
            }
        }
        catch (Exception e)
        {
            failed = true;
            foreach (var pair in channels)
                if (kind == null || kind == pair.Key)
                {
                    pair.Value.Issue = (e as PersonalIssue)?.Message ?? "连接失败，请检查来源应用后重试。";
                    pair.Value.TemporaryFailure = e is not PersonalIssue;
                }
        }
        finally
        {
            Busy = false;
            if (!disposed && revision == epoch)
            {
                if (channels.Values.Any(c => c.Enabled))
                {
                    wake.Interval = failed ? 6000 : 1500;
                    wake.Start();
                }
                else Release();
                Changed?.Invoke();
            }
        }
    }

    private async Task Exchange(string kind, Channel slot, (Uri Root, string Key) endpoint, int revision, string? choice)
    {
        bool syncTasks = kind == "moyi" && WithTasks;
        if (!Ready(kind, revision)) { slot.Deferred = true; return; }
        var before = StampFor(kind, slot);
        if (choice == null && slot.Last == before) return;
        var store = new PersonalLibrary(settings, kind);
        store.Read();
        var tasks = syncTasks ? new NativeCardStore(settings, "tasks") : null;
        tasks?.Load();
        JsonObject local = new() { [store.Field] = store.Rows.DeepClone() };
        JsonArray missing = [];
        if (store.Missing) missing.Add(store.Field);
        if (syncTasks)
        {
            if (tasks!.Current == null) missing.Add("tasks");
            local["tasks"] = tasks.Current?["items"]?.DeepClone() ?? new JsonArray();
        }
        var request = new JsonObject
        {
            ["action"] = "plan", ["kind"] = kind, ["local"] = local, ["missing"] = missing,
            ["entriesOnly"] = kind == "moyi" && !WithTasks
        };
        if (choice != null)
        {
            request["choice"] = choice;
            request["token"] = S(slot.Conflict!, "token");
        }
        var plan = await Send(endpoint, request);
        if (!Ready(kind, revision) || before != StampFor(kind, slot) || (bool?)plan["retry"] == true) return;
        slot.Conflict = null;
        if ((int?)plan["count"] > 0)
        {
            slot.Conflict = plan;
            slot.Last = before;
            return;
        }
        if ((bool?)plan["clean"] == true) { slot.Last = before; return; }
        if (!store.Current()) throw new PersonalIssue("本机记录已变化，请重试。");
        if (plan["next"] is JsonObject next)
        {
            var entries = next[store.Field]?.AsArray() ?? throw new InvalidDataException();
            Validate(entries, store.Diary);
            if (tasks != null && !JsonNode.DeepEquals(local["tasks"], next["tasks"]))
            {
                var merged = new JsonObject { ["version"] = 1, ["items"] = next["tasks"]!.DeepClone() };
                if (!tasks.Save(merged)) throw new PersonalIssue("待办已变化，暂缓同步。");
                (board()?.Item("tasks") as NativeCard)?.StudioReload();
                (board()?.Item("calendar") as NativeCard)?.StudioReload();
            }
            if (!JsonNode.DeepEquals(store.Rows, entries))
            {
                store.Save(entries);
                (board()?.Item(kind) as NativeCard)?.PersonalReload();
                NativePersonal.External(kind);
            }
        }
        if (!Ready(kind, revision)) return;
        var committed = StampFor(kind, slot);
        var reply = await Send(endpoint, new JsonObject { ["action"] = "commit", ["kind"] = kind, ["token"] = S(plan, "token") });
        if (!Ready(kind, revision) || (bool?)reply["retry"] == true || committed != StampFor(kind, slot)) return;
        slot.Meta["pending"] = (bool?)reply["pending"] == true;
        slot.Meta["last"] = DateTimeOffset.Now.ToUnixTimeMilliseconds();
        slot.Last = committed;
    }
}
