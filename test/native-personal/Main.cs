using System.Diagnostics;
using System.Text.Json.Nodes;
using static XiyuDesk.PersonalLibrary;

namespace XiyuDesk;

internal static class NativePersonalProbe
{
    private static void Assert(bool passed, string title)
    {
        if (!passed) throw new InvalidOperationException(title);
        Console.WriteLine("✓ " + title);
    }
    private static void Wait(Task task)
    {
        var current = SynchronizationContext.Current;
        var watch = Stopwatch.StartNew();
        while (!task.IsCompleted && watch.ElapsedMilliseconds < 10000) { Application.DoEvents(); Thread.Sleep(5); }
        if (!task.IsCompleted) throw new TimeoutException();
        SynchronizationContext.SetSynchronizationContext(current);
        task.GetAwaiter().GetResult();
    }
    private static IEnumerable<Control> All(Control parent) =>
        parent.Controls.Cast<Control>().SelectMany(c => All(c).Prepend(c));
    private static void Click(Control panel, string text) =>
        All(panel).OfType<Button>().First(b => b.Text == text).PerformClick();
    private static string Id() => Guid.NewGuid().ToString();

    [STAThread]
    private static void Main()
    {
        using var context = new WindowsFormsSynchronizationContext();
        SynchronizationContext.SetSynchronizationContext(context);
        var tmp = Directory.CreateTempSubdirectory("XiyuPersonal-");
        try
        {
            var settings = new WindowSettings(tmp.FullName);
            var card = ParseMarkdown("---\ntitle: 忽略\nsource: 临时\n---\n# 概念\n\n解释\n\n---\n\n来源 · 书\n\n---\n\n<details>\n<summary>机器信息\n路径");
            Assert(S(card, "source") == "书" && S(card, "answer") == "解释" && SameCard(card, ParseMarkdown(Markdown(card))),
                "KMP text-only Markdown roundtrip");
            var today = new DateTime(2026, 12, 31);
            var grade = Grade(Grade(card, 3, today), 7, today);
            Assert((int)grade["interval"]! == 9 && S(grade, "due") == "2027-01-09", "whole-day review interval");
            var diary = JsonNode.Parse("""
                {"id":"demo","title":"旅行","text":"一行\n两行","mood":"calm","weather":"sunny","tags":["出发"],
                 "at":"2026-05-02T10:20:30.000","updated":"2026-05-02"}
                """)!.AsObject();
            var copy = ParseBackup(DiaryCopy([diary], "demo-user"))["demo-user"].Single();
            Assert(S(copy, "text") == S(diary, "text") && S(copy, "id") != "demo" && !copy.ContainsKey("userId"),
                "Moyi projection and fresh export id");

            var book = new PersonalLibrary(settings, "moyi");
            var stale = new PersonalLibrary(settings, "moyi");
            book.Read(); stale.Read();
            book.Save(new JsonArray(diary.DeepClone()));
            try { stale.Save([]); throw new InvalidOperationException("stale save"); }
            catch (PersonalIssue) { Assert(!stale.Current(), "stale personal save blocked"); }
            var deck = new PersonalLibrary(settings, "kmp");
            deck.Read();
            deck.Save(new JsonArray(card.DeepClone()));
            var linksRoot = Directory.CreateDirectory(Path.Combine(tmp.FullName, "links-v1")).FullName;
            var script = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "fixture.mjs"));
            var start = new ProcessStartInfo("node")
            {
                CreateNoWindow = true, UseShellExecute = false, RedirectStandardInput = true, RedirectStandardOutput = true
            };
            start.ArgumentList.Add(script);
            start.ArgumentList.Add(linksRoot);
            using var child = Process.Start(start)!;
            try
            {
                string line = child.StandardOutput.ReadLineAsync().WaitAsync(TimeSpan.FromSeconds(7)).GetAwaiter().GetResult()!;
                var endpoint = JsonNode.Parse(line)!.AsObject();
                var uri = new Uri(S(endpoint, "url"));
                string key = S(endpoint, "token");
                int calls = 0;
                var leases = new HashSet<Control>();
                using var links = new NativePersonalLinks(settings, lease =>
                {
                    calls++;
                    leases.Add(lease);
                    return Task.FromResult((uri, key));
                }, () => null);
                links.SetInstalled(["kmp", "moyi"]);
                Assert(calls == 0 && !settings.ResumePersonal("moyi"), "no implicit connection");
                var scope = Id();
                string path = Path.Combine(linksRoot, "moyi.peer.json");
                var remote = diary.DeepClone().AsObject();
                remote["id"] = "peer-diary";
                remote["title"] = "对端日记";
                var peer = new JsonObject
                {
                    ["version"] = 1, ["scope"] = scope, ["rev"] = Id(), ["ack"] = "",
                    ["entries"] = new JsonArray(remote),
                    ["tasks"] = new JsonArray(JsonNode.Parse("""{"id":"t1","title":"待办","priority":"medium","done":false,"date":"2026-12-01"}"""))
                };
                void Publish()
                {
                    peer["rev"] = Id();
                    File.WriteAllText(path, peer.ToJsonString());
                }
                Publish();
                Wait(links.Check("moyi"));
                var status = links.Status("moyi")!;
                Assert(status.Scope == scope && !status.Enabled && !status.Mismatch, "probe is read-only");
                Assert(leases.Single().IsDisposed, "read-only probe releases worker");
                leases.Clear();
                Wait(links.Check("moyi", "enable", scope));
                Assert(status.Enabled && status.Pending && settings.ResumePersonal("moyi"), "confirmed link starts merge");
                book.Read();
                Assert(book.Rows.Count == 2 && settings.LoadWidgets() == null, "entries-only sync leaves tasks untouched");
                var outbox = JsonNode.Parse(File.ReadAllText(Path.Combine(linksRoot, "moyi.desk.json")))!.AsObject();
                Assert(outbox["entries"]!.AsArray().Count == 2 && outbox["tasks"]!.AsArray().Count == 1,
                    "outbound merge preserves remote tasks");
                peer["ack"] = S(outbox, "op");
                peer["entries"] = outbox["entries"]!.DeepClone();
                Publish();
                Wait(links.Check("moyi"));
                Assert(!status.Pending && status.Error == null, "remote acknowledgement");
                var local = book.Rows.DeepClone().AsArray();
                local[0]!["text"] = "local edit";
                book.Save(local);
                var same = peer["entries"]!.AsArray().First(e => S(e!, "id") == S(local[0]!, "id"))!;
                same["text"] = "peer edit";
                Publish();
                Wait(links.Check("moyi"));
                Assert(status.Conflict != null && status.Error == null && book.Current(), "conflict is non-destructive");
                Wait(links.Check("moyi", "both", S(status.Conflict!, "token")));
                book.Read();
                Assert(book.Rows.Count == 3 && status.Conflict == null, "confirmed keep both");
                Assert(!leases.Single().IsDisposed, "all active exchanges reuse one worker lease");
                Wait(links.Check("moyi", "pause", scope));
                Assert(!status.Enabled && !settings.ResumePersonal("moyi"), "pause survives restart");
                Assert(leases.Single().IsDisposed, "pause releases worker");
                Wait(links.Check("moyi", "forget", scope));
                Assert(status.Bound == "" && book.Current(), "forget does not erase library");
                links.SetInstalled(["kmp", "moyi", "tasks"]);
                Wait(links.Check("moyi", "enable", scope));
                var tasks = new NativeCardStore(settings, "tasks");
                tasks.Load();
                Assert(tasks.Current?["items"]?.AsArray().Count == 1, "explicit task component enables task projection");
                Wait(links.Check("moyi", "pause", scope));
                var kmp = new JsonObject { ["version"] = 1, ["scope"] = Id(), ["rev"] = Id(), ["ack"] = "",
                    ["cards"] = new JsonArray(grade) };
                File.WriteAllText(Path.Combine(linksRoot, "kmp.peer.json"), kmp.ToJsonString());
                Wait(links.Check("kmp"));
                int saves = 0;
                using var panel = new NativePersonal(settings, "kmp", () => null, (_, _) => saves++) { Size = new Size(440, 470) };
                panel.CreateControl();
                Click(panel, "卡盒");
                Click(panel, "打开");
                var title = All(panel).OfType<TextBox>().First(t => t.PlaceholderText == "问题");
                title.Text = "草稿";
                Assert(!panel.CanLeave && !NativePersonal.Ready("kmp"), "unsaved draft defers sync");
                Wait(links.Check("kmp", "enable", S(kmp, "scope")));
                Assert(links.Status("kmp")!.Deferred && deck.Current(), "draft remained untouched");
                Click(panel, "放弃草稿");
                Click(panel, "双向同步");
                Assert(NativePersonal.Ready("kmp") && saves == 0, "draft cancelled without writing");
                Wait(links.Check("kmp"));
                Assert(links.Status("kmp")!.Conflict != null, "conflicting KMP review progress is presented");
                Click(panel, "采用来源");
                Click(panel, "确认");
                var watch = Stopwatch.StartNew();
                while ((links.Busy || !panel.CanLeave) && watch.ElapsedMilliseconds < 4000)
                {
                    Application.DoEvents();
                    Thread.Sleep(5);
                }
                deck.Read();
                Assert((int?)deck.Rows.Single()!["interval"] == 9 && links.Status("kmp")!.Conflict == null,
                    "native confirmation adopts remote review progress");
                using var journal = new NativePersonal(settings, "moyi", () => null, (_, _) => saves++) { Size = new Size(420, 480) };
                journal.CreateControl();
                Click(journal, "心情月历");
                Click(journal, "日记库");
                Click(journal, "打开");
                Assert(All(journal).OfType<TextBox>().Any(t => t.PlaceholderText.StartsWith("标题")), "calendar and editor open");
            }
            finally
            {
                child.StandardInput.Close();
                if (!child.WaitForExit(4000)) child.Kill();
            }
        }
        finally { tmp.Delete(recursive: true); }
    }
}
