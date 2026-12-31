using System.Text.Json;
using System.Text.RegularExpressions;

namespace XiyuDesk;

// Local app-owned state, not a shell. A press posts one expiring, named intent.
// No paths, executable code, arguments or URLs cross the WebView boundary.
internal sealed class WidgetPorts(string local)
{
    internal sealed record Button(string Id, string Label);
    internal sealed record Snapshot(int Version, string Revision, string Title, string Status,
        int? Progress, Button[] Actions);
    internal sealed record Report(Snapshot State, bool Pending, long Modified);

    private static bool Key(string? name) =>
        name is { Length: <= 48 } && Regex.IsMatch(name, @"\A[a-z][a-z0-9_-]{0,47}\z", RegexOptions.CultureInvariant);
    private static bool Label(string? s, int limit) =>
        !string.IsNullOrWhiteSpace(s) && s.Length <= limit && !s.Any(char.IsControl);
    private static string? Get(JsonElement args, string name) => args.GetProperty(name).GetString();

    internal static bool Valid(JsonElement args, bool command)
    {
        if (args.ValueKind != JsonValueKind.Object) return false;
        string[] fields = command ? ["id", "action", "revision", "label"] : ["id"];
        return args.EnumerateObject().Count() == fields.Length &&
            fields.All(f => args.TryGetProperty(f, out var v) && v.ValueKind == JsonValueKind.String) &&
            Key(Get(args, "id")) && (!command ||
            (Key(Get(args, "action")) && Label(Get(args, "revision"), 64) && Label(Get(args, "label"), 22)));
    }

    private string Folder(string id)
    {
        if (local.Length == 0 || !Key(id)) throw new InvalidDataException();
        string path = local;
        foreach (var segment in new[] { "XiyuDesk", "Ports", "app-" + id })
        {
            path = Path.Combine(path, segment);
            var info = new DirectoryInfo(path);
            if (!info.Exists || info.Attributes.HasFlag(FileAttributes.ReparsePoint))
                throw new InvalidDataException();
        }
        return path;
    }

    internal Report Read(string id)
    {
        var folder = Folder(id);
        var info = new FileInfo(Path.Combine(folder, "state.json"));
        if (!info.Exists || info.Attributes.HasFlag(FileAttributes.ReparsePoint) || info.Length > 16384)
            throw new InvalidDataException();
        using var stream = File.Open(info.FullName, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
        if (stream.Length > 16384) throw new InvalidDataException();
        var state = JsonSerializer.Deserialize<Snapshot>(stream, DesktopRequest.Json);
        if (state == null || state.Version != 1 || !Label(state.Revision, 64) || !Label(state.Title, 64)
            || !Label(state.Status, 150) || state.Progress is < 0 or > 100 ||
            state.Actions is not { Length: <= 4 } buttons ||
            buttons.Any(b => b is null || !Key(b.Id) || !Label(b.Label, 22)) ||
            buttons.Select(b => b.Id).Distinct().Count() != buttons.Length)
            throw new InvalidDataException();
        return new Report(state, File.Exists(Path.Combine(folder, "request.json")),
            new DateTimeOffset(info.LastWriteTimeUtc).ToUnixTimeMilliseconds());
    }

    internal bool Send(JsonElement args)
    {
        if (!Valid(args, true)) return false;
        string id = Get(args, "id")!;
        string folder = Folder(id);
        var sample = Read(id);
        if (sample.Pending || sample.State.Revision != Get(args, "revision") ||
            !sample.State.Actions.Contains(new Button(Get(args, "action")!, Get(args, "label")!))) return false;
        string nonce = Guid.NewGuid().ToString("N");
        string temp = Path.Combine(folder, nonce + ".part");
        try
        {
            using (var file = File.Open(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                JsonSerializer.Serialize(file, new { version = 1, nonce, revision = sample.State.Revision,
                    action = Get(args, "action"), expires = DateTimeOffset.UtcNow.AddSeconds(30).ToUnixTimeMilliseconds() });
            File.Move(temp, Path.Combine(folder, "request.json"), false);
            return true;
        }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }
}
