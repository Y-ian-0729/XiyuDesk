using System.Text;
using System.Text.Json;

namespace XiyuDesk;

// Exercise the native request boundary and the leader's switch without opening
// Explorer, a real WebView, a confirmation prompt or the user's documents.
internal static class ScreenSwitchChecks
{
    internal static void Run(LocalSite site)
    {
        int count = 0;
        void Check(bool ok, string label)
        {
            if (!ok) throw new InvalidOperationException(label);
            count++;
        }
        var ticket = new string('f', 64);
        var id = Guid.NewGuid().ToString();
        var source = site.Root.AbsoluteUri;
        string Frame(object? p) => JsonSerializer.Serialize(new { ticket, id, method = "display.multi", @params = p });
        foreach (var enabled in new[] { false, true })
        {
            var text = Frame(new { enabled });
            var req = DesktopRequest.Read(text, source, site, ticket);
            Check(req != null && req.Method == "display.multi" && req.Id == id &&
                req.Params.GetProperty("enabled").GetBoolean() == enabled, "explicit switch value");
            Check(req!.Notification() == null, "not a document save");
            Check(DesktopRequest.Read(text, source + "other", site, ticket) == null, "trusted top-level page only");
            Check(DesktopRequest.Read(text, source, site, null) == null, "no preview site");
            Check(DesktopRequest.Read(text, source, site, new string('c', 64)) == null, "ticket mismatch");
        }
        foreach (var bad in new object?[] { null, true, new { }, new { enabled = 1 }, new { enabled = "true" },
            new { enabled = (object?)null }, new { enabled = new { } }, new { enabled = new[] { false } },
            new { enabled = true, skipConfirm = true }, new { enabled = false, target = "DISPLAY1" } })
            Check(DesktopRequest.Read(Frame(bad), source, site, ticket) == null, "invalid change request");
        var duplicate = Frame(new { enabled = true }).Replace("\"enabled\":true", "\"enabled\":true,\"enabled\":false");
        Check(DesktopRequest.Read(duplicate, source, site, ticket) == null, "conflicting duplicate keys");
        Check(!DisplayLayouts.ValidDocument(Encoding.UTF8.GetBytes(
            """{"version":1,"profiles":[null,null,null],"features":["shared"]}""")),
            "screen layouts cannot turn on cross-screen features");
        foreach (var asset in new[] { "components.js", "components.css", "transfer-component.js", "screen-bundle.css" })
        {
            Check(site.AllowsResource(source + asset), "same-origin dynamic asset");
            Check(!site.AllowsResource("http://127.0.0.1:51633/" + asset), "different port blocked");
        }

        var temp = Directory.CreateTempSubdirectory("xiyu-screen-switch-");
        try
        {
            var dir = Path.Combine(temp.FullName, "Screens");
            var settings = new WindowSettings(dir);
            var mode = settings.LoadScreens();
            var owner = new ScreenSwitch();
            var key = new string('a', 64);
            var other = new string('b', 64);
            var events = new List<string>();
            var allow = true;
            var save = true;
            bool Confirm() { events.Add("confirm"); return allow; }
            void Apply(bool requested)
            {
                events.Add("apply");
                if (!save) return;
                settings.SaveScreens(mode with { Enabled = requested, Anchor = key, Pins = [other] });
                mode = new WindowSettings(dir).LoadScreens();
            }
            Task Close() { events.Add("close"); return Task.CompletedTask; }
            Task Set(bool requested, Func<Task>? finish = null) => owner.Set(requested, () => mode.Enabled,
                Confirm, () => Apply(requested), flag => events.Add(flag ? "on" : "off"), () => events.Add("event"), finish ?? Close);
            void Expect(params string[] sequence)
            {
                Check(events.SequenceEqual(sequence), string.Join("/", events));
                events.Clear();
            }

            Set(false).GetAwaiter().GetResult();
            Expect("off");
            allow = false;
            Set(true).GetAwaiter().GetResult();
            Expect("confirm", "off");
            Check(!Directory.Exists(dir), "cancelled prompt does not create preferences");
            allow = true;
            save = false;
            Set(true).GetAwaiter().GetResult();
            Expect("confirm", "apply", "off");
            save = true;
            Set(true).GetAwaiter().GetResult();
            Expect("confirm", "apply", "on", "event");
            Set(true).GetAwaiter().GetResult();
            Expect("on");
            allow = false;
            Set(false).GetAwaiter().GetResult();
            Expect("confirm", "on");
            Check(settings.LoadScreens().Enabled, "cancelled shutdown leaves all workbenches enabled");
            allow = true;
            save = false;
            Set(false).GetAwaiter().GetResult();
            Expect("confirm", "apply", "on");
            save = true;

            const string content = """{"version":1,"active":2,"profiles":[null,null,null]}""";
            settings.ObserveDisplay(new(other, "Screen 2", 1440, 960, false, true, false));
            settings.SaveDisplay(JsonSerializer.SerializeToElement(new { id = other, value = content }));
            var acknowledged = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var closing = Set(false, async () => { await acknowledged.Task; events.Add("close"); });
            Expect("confirm", "apply", "off", "event");
            Check(!closing.IsCompleted, "satellite kept alive until response");
            Set(true).GetAwaiter().GetResult();
            Expect("off"); // another window cannot race a pending confirmation/close
            acknowledged.SetResult();
            closing.WaitAsync(TimeSpan.FromSeconds(3)).GetAwaiter().GetResult();
            Expect("close");
            Check(!settings.LoadScreens().Enabled && settings.LoadScreens().Pins.SequenceEqual([other]), "remember pin");
            Check(settings.LoadDisplay(JsonSerializer.SerializeToElement(new { id = other })) == content,
                "disabling does not discard layout");

            // A tray click enters the same path without a WebView response.
            owner.Set(true, () => mode.Enabled, Confirm, () => Apply(true), null, () => events.Add("event"), Close)
                .GetAwaiter().GetResult();
            Expect("confirm", "apply", "event");
            try
            {
                owner.Set(false, () => mode.Enabled, Confirm, () => Apply(false),
                    _ => throw new ObjectDisposedException("sender"), () => events.Add("event"), Close)
                    .GetAwaiter().GetResult();
                throw new InvalidOperationException("missing simulated sender failure");
            }
            catch (ObjectDisposedException) { }
            Expect("confirm", "apply", "event", "close");
            Set(true).GetAwaiter().GetResult();
            Expect("confirm", "apply", "on", "event");
        }
        finally
        {
            if (temp.Parent?.FullName == Path.TrimEndingDirectorySeparator(Path.GetTempPath()) &&
                temp.Name.StartsWith("xiyu-screen-switch-") && !temp.Attributes.HasFlag(FileAttributes.ReparsePoint))
                temp.Delete(true);
        }
        Console.WriteLine($"Passed {count} on-demand cross-screen switch checks.");
    }
}
