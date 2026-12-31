using System.Text.Json;
using System.Text.Json.Nodes;

namespace XiyuDesk;

internal static class OrganizerChecks
{
    public static void Run()
    {
        var count = 0;
        void Check(bool ok, string name)
        {
            if (!ok) throw new InvalidOperationException(name);
            count++;
        }
        void Reject(Action operation, string name)
        {
            try { operation(); }
            catch (InvalidOperationException) { count++; return; }
            throw new InvalidOperationException(name);
        }

        const string prefix = "xiyu-sort-test-";
        string root = Directory.CreateTempSubdirectory(prefix).FullName;
        string desktop = Path.Combine(root, "desktop");
        string state = Path.Combine(root, "state");
        string journal = Path.Combine(state, "organizer-v1.json");
        string sorted = Path.Combine(desktop, "汐屿整理");
        string Top(string name) => Path.Combine(desktop, name);
        string Output(string category, string name) => Path.Combine(sorted, category, name);
        var organizer = new DesktopOrganizer(desktop, state);
        try
        {
            Directory.CreateDirectory(Top("subfolder"));
            File.WriteAllText(Path.Combine(Top("subfolder"), "nested.txt"), "nested");
            foreach (var name in new[] { "试稿.txt", "image.JpG", "same.pdf", "held.zip", "after.pdf", "replaced.xlsx",
                "hidden.pdf", "system.pdf", "browser.lnk", "site.url", "run.exe", "run.cmd", "test.ps1", "info.xyz", "~$lock.docx" })
                File.WriteAllText(Top(name), name);
            File.SetAttributes(Top("hidden.pdf"), FileAttributes.Hidden);
            File.SetAttributes(Top("system.pdf"), FileAttributes.System);
            using var held = new FileStream(Top("held.zip"), FileMode.Open, FileAccess.ReadWrite, FileShare.None);

            Reject(() => new DesktopOrganizer(desktop, Top("bad-state")).Preview(), "state must be outside desktop");
            Check(!Directory.Exists(Top("bad-state")), "preview does not create state on desktop");
            var first = organizer.Preview();
            Check(first.Files.Count == 5 && first.Skipped == 11 && first.Undo == null, "preview excludes unsupported and busy files");
            Check(!Directory.Exists(sorted), "preview never edits the desktop");
            Check(first.Files.Single(f => f.Name == "image.JpG").Category == "图片", "case insensitive category");
            Check(!JsonSerializer.Serialize(first).Contains("desktop", StringComparison.OrdinalIgnoreCase), "no absolute paths");
            {
                string id = first.Files[0].Id;
                Reject(() => organizer.Apply("bad", [id]), "wrong token");
                Reject(() => organizer.Apply(first.Token, [id, id]), "duplicate id");
                Reject(() => organizer.Apply(first.Token, [id, @"..\outside.txt"]), "unknown id");
                Reject(() => organizer.Apply(first.Token, []), "empty selection");
                organizer.Preview();
                Reject(() => organizer.Apply(first.Token, [id]), "stale plan");
            }

            Directory.CreateDirectory(Path.Combine(sorted, "文档"));
            File.WriteAllText(Output("文档", "same.pdf"), "keep");
            var plan = organizer.Preview();
            File.AppendAllText(Top("after.pdf"), " changed");
            var replaced = Top("replaced.xlsx");
            var date = File.GetLastWriteTimeUtc(replaced);
            File.Move(replaced, Path.Combine(root, "old.xlsx"));
            File.WriteAllText(replaced, "replaced.xlsx");
            File.SetLastWriteTimeUtc(replaced, date);

            var all = plan.Files.Select(f => f.Id).ToArray();
            var applied = organizer.Apply(plan.Token, all);
            Check(applied is { Moved: 2, Skipped: 3, Undo.Count: 2 }, "changed files and collisions skipped");
            Reject(() => organizer.Apply(plan.Token, all), "single-use preview");
            Check(File.ReadAllText(Output("文档", "same.pdf")) == "keep" && File.Exists(Top("same.pdf")), "no overwrite");
            Check(File.ReadAllText(Output("文档", "试稿.txt")) == "试稿.txt" && !File.Exists(Top("试稿.txt")), "document moved");
            Check(File.Exists(Output("图片", "image.JpG")) && File.Exists(replaced), "image moved and replacement retained");

            var restarted = new DesktopOrganizer(desktop, state);
            var second = restarted.Preview();
            Check(second.Undo == applied.Undo, "history survives restart");
            var another = restarted.Apply(second.Token, [second.Files.Single(f => f.Name == "after.pdf").Id]);
            Check(another.Moved == 1 && File.Exists(replaced), "only selected files moved");
            Reject(() => restarted.Undo(applied.Undo!.Token), "LIFO protection");
            var prior = restarted.Undo(another.Undo!.Token);
            Check(prior.Moved == 1 && prior.Undo == applied.Undo, "previous batch retained");

            File.WriteAllText(Top("试稿.txt"), "new");
            var partial = restarted.Undo(prior.Undo!.Token);
            Check(partial is { Moved: 1, Skipped: 1, Undo.Count: 1 } && File.Exists(Top("image.JpG")), "partial restore");
            Check(File.ReadAllText(Top("试稿.txt")) == "new" && File.Exists(Output("文档", "试稿.txt")), "undo preserves conflict");
            var interrupted = File.ReadAllBytes(journal);
            File.Move(Top("试稿.txt"), Path.Combine(root, "preserved.txt"));
            var retry = organizer.Undo(partial.Undo!.Token);
            Check(retry is { Moved: 1, Skipped: 0, Undo: null } && File.Exists(Top("试稿.txt")), "undo retry");
            // Simulate interruption between a rename and journal commit.
            File.WriteAllBytes(journal, interrupted);
            Check(new DesktopOrganizer(desktop, state).Preview().Undo == null, "reconcile returned file on restart");

            string outside = Path.Combine(root, "outside");
            Directory.CreateDirectory(outside);
            string link = Path.Combine(sorted, "表格");
            var linked = false;
            try { Directory.CreateSymbolicLink(link, outside); linked = true; }
            catch (Exception e) when (e is UnauthorizedAccessException or IOException) { }
            if (linked)
            {
                try
                {
                    var linkPlan = organizer.Preview();
                    var blocked = organizer.Apply(linkPlan.Token, [linkPlan.Files.Single(i => i.Name == "replaced.xlsx").Id]);
                    Check(blocked is { Moved: 0, Skipped: 1 } && !Directory.EnumerateFileSystemEntries(outside).Any(),
                        "linked destinations rejected");
                }
                finally
                {
                    if (Directory.ResolveLinkTarget(link, false)?.FullName == outside) Directory.Delete(link);
                }
            }

            var next = organizer.Preview();
            var latest = organizer.Apply(next.Token, [next.Files.Single(i => i.Name == "试稿.txt").Id]);
            File.AppendAllText(Output("文档", "试稿.txt"), " edited");
            Check(organizer.Undo(latest.Undo!.Token) is { Moved: 0, Skipped: 1 }, "changed target cannot be restored");
            var tampered = JsonNode.Parse(File.ReadAllText(journal))!;
            tampered["Batches"]![0]!["Entries"]![0]!["Name"] = "../escape.txt";
            File.WriteAllText(journal, tampered.ToJsonString());
            Reject(() => organizer.Preview(), "tampered history rejected");
            Check(!File.Exists(Path.Combine(root, "escape.txt")), "journal cannot choose a path");
            Console.WriteLine($"Passed {count} desktop organizer checks.");
        }
        finally
        {
            var absolute = Path.GetFullPath(root);
            if (Path.GetDirectoryName(absolute) == Path.TrimEndingDirectorySeparator(Path.GetFullPath(Path.GetTempPath())) &&
                Path.GetFileName(absolute).StartsWith(prefix, StringComparison.Ordinal) &&
                !File.GetAttributes(absolute).HasFlag(FileAttributes.ReparsePoint))
                Directory.Delete(absolute, recursive: true);
        }
    }
}
