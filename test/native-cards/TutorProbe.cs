using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json;

namespace XiyuDesk;

internal sealed partial class NativeTutor
{
    private const string TestVersion = "5ee8152a-0123-4eb9-8bb8-e41bf6aabf26";
    private const string Info = """{"host":"test.invalid","model":"synthetic","local":false,"version":"5ee8152a-0123-4eb9-8bb8-e41bf6aabf26"}""";
    private static readonly Uri TestHost = new("http://127.0.0.1:32108/");
    private static readonly string TutorToken = new('a', 64);

    private static void AssertTutor(bool value, string message)
    {
        if (!value) throw new InvalidOperationException("Tutor: " + message);
    }

    private sealed class LocalOnly : HttpMessageHandler
    {
        internal readonly List<JsonElement> Calls = [];
        internal string Reply = """{"text":"回答"}""" + "\n" + """{"done":true}""" + "\n";
        internal HttpStatusCode Code = HttpStatusCode.OK;
        internal bool Wait;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            AssertTutor(request.RequestUri == new Uri(TestHost, "/api/tutor") && request.Method == HttpMethod.Post &&
                request.Headers.GetValues("Origin").Single() == TestHost.GetLeftPart(UriPartial.Authority) &&
                request.Headers.GetValues("X-Xiyu-Tutor").Single() == TutorToken &&
                request.Content!.Headers.ContentType!.ToString() == "application/json" &&
                request.Headers.Authorization == null && !request.Headers.Contains("X-Xiyu-Sync") &&
                !request.Headers.Contains("X-Xiyu-Setup"), "tutor endpoint and headers");
            var args = JsonSerializer.Deserialize<JsonElement>(await request.Content!.ReadAsByteArrayAsync(token));
            Calls.Add(args);
            if (Wait) await Task.Delay(Timeout.Infinite, token);
            bool info = args.GetProperty("action").GetString() == "info";
            return new HttpResponseMessage(Code)
            {
                Content = new StringContent(info ? Info : Reply, Encoding.UTF8, info ? "application/json" : "application/x-ndjson")
            };
        }
    }

    internal static void VerifyTutor(Form host)
    {
        static void Drain(NativeTutor view)
        {
            for (int i = 0; i < 120 && view.pending != null; i++)
            {
                Application.DoEvents();
                Thread.Sleep(5);
            }
            AssertTutor(view.pending == null, "completion");
        }
        NativeTutor Mount(string id, LocalOnly fake)
        {
            var view = new NativeTutor(id, TestHost, TutorToken, () => { }, fake) { Size = new(320, 336) };
            host.Controls.Add(view);
            view.BringToFront();
            Drain(view);
            AssertTutor(view.connected && fake.Calls.Count == 1 && fake.Calls[0].EnumerateObject().Count() == 1, "local info only");
            return view;
        }

        var fake = new LocalOnly();
        using var tutor = Mount("explain", fake);
        tutor.excerpt.Text = "token: secret";
        tutor.submit.PerformClick();
        AssertTutor(fake.Calls.Count == 1 && !tutor.CanLeave, "reject credentials");
        tutor.excerpt.Text = "显式输入";
        AssertTutor(fake.Calls.Count == 1, "no implicit submissions");
        tutor.mode.PerformClick();
        tutor.submit.PerformClick();
        Drain(tutor);
        AssertTutor(tutor.CanLeave && tutor.history.Count == 1 && tutor.output.Text == "回答", "successful answer");
        var sent = fake.Calls[^1];
        AssertTutor(sent.GetProperty("text").GetString() == "显式输入" && sent.GetProperty("mode").GetString() == "举例" &&
            sent.GetProperty("version").GetString() == TestVersion, "send explicit text and version");
        for (int i = 1; i <= 5; i++)
        {
            tutor.question.Text = "第" + i + "次追问";
            tutor.submit.PerformClick();
            Drain(tutor);
            AssertTutor(fake.Calls[^1].GetProperty("history").GetArrayLength() == Math.Min(i, 3), "limited history");
        }
        using (var picture = new Bitmap(320, 336)) tutor.DrawToBitmap(picture, tutor.ClientRectangle);
        AssertTutor(tutor.Controls.Cast<Control>().Where(c => c.Visible).All(c => tutor.ClientRectangle.Contains(c.Bounds)), "minimum size");
        fake.Reply = """{"text":"截断"}""" + "\n";
        tutor.question.Text = "保留问题";
        tutor.submit.PerformClick();
        Drain(tutor);
        AssertTutor(tutor.output.Text == "回答" && tutor.question.Text == "保留问题" && !tutor.CanLeave, "truncated stream");
        fake.Wait = true;
        tutor.submit.PerformClick();
        AssertTutor(tutor.pending != null && !tutor.CanLeave, "busy");
        tutor.SetPaused(true);
        Drain(tutor);
        tutor.SetPaused(false);
        fake.Wait = false;
        fake.Code = HttpStatusCode.Conflict;
        tutor.submit.PerformClick();
        Drain(tutor);
        AssertTutor(!tutor.connected && !tutor.submit.Enabled && tutor.question.Text == "保留问题", "stale context");
        tutor.clear.PerformClick();
        AssertTutor(tutor.CanLeave && tutor.history.Count == 0, "clear private context");

        var other = new LocalOnly();
        using var translation = Mount("translation", other);
        translation.excerpt.Text = "Link https://example.org/page";
        translation.submit.PerformClick();
        AssertTutor(other.Calls.Count == 1, "deny technical translation");
        translation.excerpt.Text = "The sky looks bright today.";
        translation.submit.PerformClick();
        Drain(translation);
        AssertTutor(translation.CanLeave && other.Calls.Count == 2 &&
            other.Calls[^1].GetProperty("action").GetString() == "translate" &&
            !other.Calls[^1].TryGetProperty("history", out _), "isolated translation");
        Console.WriteLine("Tutor verified with a synthetic HTTP handler.");
    }
}
