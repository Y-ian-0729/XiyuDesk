using System.Text.Json;

namespace XiyuDesk;

internal sealed partial class NativeSessions
{
    private static async Task CheckLocalDisk(Form form, Uri serviceRoot, string key)
    {
        var temp = Path.GetFullPath(Environment.GetEnvironmentVariable("LOCALAPPDATA")!);
        var root = Path.Combine(temp, "sessions");
        Require(string.Equals(Path.GetDirectoryName(temp), Path.TrimEndingDirectorySeparator(Path.GetTempPath()),
                StringComparison.OrdinalIgnoreCase) &&
            Path.GetFileName(temp).StartsWith("xiyu-native-sessions-", StringComparison.Ordinal) &&
            Environment.GetEnvironmentVariable("XIYU_DSH_SESSIONS") == root &&
            LocalIndex.SessionRoot() == root, "temporary session directory");
        TestLocalBoundaries(temp);
        Snapshot Reference(string name) =>
            JsonSerializer.Deserialize<Snapshot>(File.ReadAllBytes(Path.Combine(temp, name + ".json")), Json)!;

        int remote = 0;
        using var panel = new NativeSessions(() => { }, () => { }) { NativeReads = true };
        panel.ResolveService = _ =>
        {
            remote++;
            throw new InvalidOperationException("unexpected remote fallback");
        };
        form.Controls.Add(panel);
        Require(panel.localIndex == null && !panel.Connected, "native reads require consent");
        panel.read.PerformClick();
        await panel.Wait(() => !panel.reading && panel.projects.Length == 2, "native disk index");
        Require(panel.projects[0].Partial && panel.projects[0].Pinned && !panel.projects[1].Pinned,
            "pin ahead of newer project, torn tail");
        var selected = panel.projects[0];
        panel.Pick(selected);
        await panel.Wait(() => !panel.reading && panel.history != null, "native detail");
        panel.timer.Stop();
        panel.CompareDisk(Reference("before"));
        var original = panel.history!;
        var unchanged = panel.localIndex!.Read(selected.Id, selected.Version, CancellationToken.None);
        Require(unchanged is { Detail: null } && unchanged.Items.SequenceEqual(panel.projects), "unchanged snapshot");
        panel.ShowThread(null);
        panel.query.Text = "DO_NOT_SHOW";
        Require(panel.matches.Count == 0, "native secrets filtered");
        panel.query.Text = "公开的工具结果";
        Require(panel.matches.Count == 1, "native search result");
        panel.query.Clear();

        var file = Path.Combine(root, "--secret-location--", "alpha", "session.v4.jsonl");
        File.AppendAllText(file, "\n");
        panel.Poll();
        await panel.Wait(() => !panel.reading && panel.history?.Version != original.Version, "complete tail");
        panel.timer.Stop();
        panel.CompareDisk(Reference("after"));
        Require(panel.history!.Id == original.Id && !panel.projects[0].Partial &&
            panel.matches.Count == original.Events.Length + 1, "stable selection and single append");
        Require(panel.Ready == null && panel.client == null && remote == 0, "no grants or HTTP in local mode");
        bool left = false;
        panel.RequestLeave(() => left = true);
        await panel.Wait(() => left, "leave native disk reader");
        Require(remote == 0 && panel.localIndex == null, "release local reader without remote flush");
        Console.WriteLine("Native v4 disk projection matched Node for pinned, private and incremental history.");
        form.Controls.Remove(panel);

        // Same logical session as the bridge fixture, different projections
        // and selection IDs. A local selection must never yield a live grant.
        using var promoted = new NativeSessions(() => { }, () => { }) { NativeReads = true };
        promoted.ResolveService = lease =>
        {
            Require(lease == promoted && promoted.dual, "explicit promotion before bridge access");
            return Task.FromResult((serviceRoot, key));
        };
        form.Controls.Add(promoted);
        promoted.read.PerformClick();
        await promoted.Wait(() => promoted.projects.Length == 2, "second disk catalogue");
        var fileProject = promoted.projects[0];
        promoted.Pick(fileProject);
        await promoted.Wait(() => promoted.history != null, "promoted disk history");
        promoted.draft.Text = "本地草稿不发送";
        promoted.mode.PerformClick();
        Require(promoted.dialog.Visible && !promoted.dual && promoted.client == null, "dual opt-in");
        promoted.accept.PerformClick();
        await promoted.Wait(() => promoted.Ready != null, "authoritative service grant");
        Require(promoted.Current?.Bookmark == fileProject.Bookmark && promoted.Current.Id != fileProject.Id &&
            promoted.history?.Id == promoted.Current.Id && promoted.localIndex == null &&
            promoted.draft.Text == "本地草稿不发送", "preserve draft and bind new grant");
        promoted.draft.Clear();
        bool flushed = false;
        promoted.RequestLeave(() => flushed = true);
        await promoted.Wait(() => flushed, "release promoted session");
        Require(promoted.client == null && !promoted.hasRemote, "release promoted grant");
    }

    private static void TestLocalBoundaries(string temp)
    {
        var folder = Path.Combine(temp, "bounds");
        var id = "synthetic";
        var session = Path.Combine(folder, "_no-cwd", id);
        Directory.CreateDirectory(session);
        var path = Path.Combine(session, "session.v4.jsonl");
        var index = new LocalIndex(folder);
        void Refused(string message)
        {
            try { index.Read(null, null, CancellationToken.None); }
            catch (Exception e) when (LocalIndex.Unsupported(e)) { return; }
            throw new InvalidDataException(message);
        }
        const string header = "{\"type\":\"session\",\"version\":4,\"id\":\"synthetic\"}\n";
        File.WriteAllBytes(path, [.. System.Text.Encoding.UTF8.GetBytes(header + "{\"type\":\"other\",\"ignored\":\""),
            255, .. "\"}\n"u8]);
        Refused("Malformed UTF-8 in ignored field");
        File.WriteAllText(path, header + "{\"type\":\"x\",\"private\":true,\"private\":false}\n");
        Refused("Ambiguous visibility");
        File.WriteAllText(path, header.Replace(id, "incorrect"));
        Refused("File header disagrees with directory");
        File.WriteAllText(path, header);
        File.WriteAllText(path + ".zstd", "");
        Refused("Unverified compressed generation");
        using var stopped = new CancellationTokenSource();
        stopped.Cancel();
        try { index.Read(null, null, stopped.Token); }
        catch (OperationCanceledException) { return; }
        throw new InvalidOperationException("Stopped session read was not cancelled");
    }

    private void CompareDisk(Snapshot expected)
    {
        Require(snapshot is { Source: "disk", Skipped: 0, Remaining: 0 } &&
            projects.Length == expected.Items.Length && expected.Detail != null, "disk snapshot");
        for (var i = 0; i < projects.Length; i++)
        {
            var a = projects[i];
            var b = expected.Items[i];
            // Selection and revision UUIDs are transient. The bookmark must
            // survive a later switch to the authoritative DSH channel.
            Require(ValidId(a.Id) && ValidId(a.Version) && a.Bookmark == b.Bookmark &&
                a.Name == b.Name && a.Model == b.Model && a.Done == b.Done && a.Max == b.Max &&
                a.State == b.State && a.Status == b.Status && a.Calls == b.Calls &&
                a.Usage == b.Usage && a.Pinned == b.Pinned && a.Busy == b.Busy &&
                a.Partial == b.Partial && a.Truncated == b.Truncated, "local project metadata " + i);
        }
        var actual = history!;
        var reference = expected.Detail!;
        Require(actual.Id == projects[0].Id && actual.Version == projects[0].Version &&
            actual.Summary == reference.Summary && actual.Rounds.SequenceEqual(reference.Rounds),
            "local summary and rounds");
        Require(actual.Nodes.SequenceEqual(reference.Nodes) && actual.Nodes.Length == 4, "local graph");
        Require(actual.Events.Length == reference.Events.Length, "local visible event count");
        for (var i = 0; i < reference.Events.Length; i++)
            Require(actual.Events[i] == reference.Events[i], "local event " + i);
    }
}
