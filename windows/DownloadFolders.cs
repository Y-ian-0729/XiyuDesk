using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace XiyuDesk;

// Native grants are independent of studio documents. A theme, a rule, or a
// message from the page cannot grant access to a directory by supplying a path.
internal sealed class DownloadFolders(WindowSettings settings, Action<string>? showFolder = null)
{
    private const int MaxFolders = 16, ScanLimit = 2048, Results = 12;
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        PropertyNameCaseInsensitive = false,
        MaxDepth = 5
    };

    private sealed record Grant(string Path, string Identity);
    private sealed record Grants(int Version, Dictionary<string, Grant> Folders);
    internal sealed record Folder(string Id, string Name);
    internal sealed record Item(string Name, long Bytes, long Modified, bool Partial, long Growth);
    internal sealed record Snapshot(string Name, Item[] Files, bool Truncated);
    private sealed record Size(long Created, long Bytes);

    // Keep only size and creation time for the previous displayed entries.
    private readonly Dictionary<string, Dictionary<string, Size>> previous = [];

    internal static string? Choose(IWin32Window owner)
    {
        using var dialog = new FolderBrowserDialog
        {
            Description = "授权汐屿显示此文件夹第一层的文件名、大小和修改时间，重启后仍有效，可在组件设置中撤销",
            UseDescriptionForTitle = true,
            ShowNewFolderButton = false,
            AddToRecent = false
        };
        return dialog.ShowDialog(owner) == DialogResult.OK ? dialog.SelectedPath : null;
    }

    private static bool ValidPath(string? path) =>
        path is { Length: > 3 and <= 1024 } && char.IsAsciiLetter(path[0]) &&
        path[1] == ':' && path[2] == '\\' && !path.AsSpan(2).Contains(':') &&
        !path.Any(char.IsControl) && !Path.EndsInDirectorySeparator(path) &&
        Path.GetFullPath(path) == path && !path[3..].Split('\\').Any(s => s.EndsWith('.') || s.EndsWith(' '));

    private static IDisposable Pin(string path, out string identity)
    {
        if (!ValidPath(path) || new DriveInfo(path).DriveType is not (DriveType.Fixed or DriveType.Removable))
            throw new InvalidDataException();
        return DesktopOrganizer.PinFolder(path, out identity);
    }

    private Dictionary<string, Grant> Load()
    {
        var text = settings.LoadFolders();
        if (text == null) return [];
        var data = JsonSerializer.Deserialize<Grants>(text, Json);
        if (data is not { Version: 1, Folders.Count: <= MaxFolders } || data.Folders.Any(pair =>
            !Guid.TryParseExact(pair.Key, "N", out _) || pair.Value is not { Identity.Length: 24 } ||
            !pair.Value.Identity.All(char.IsAsciiHexDigit) || !ValidPath(pair.Value.Path)))
            throw new InvalidDataException();
        return data.Folders;
    }

    private void Save(Dictionary<string, Grant> grants) =>
        settings.SaveFolders(JsonSerializer.SerializeToUtf8Bytes(new Grants(1, grants), Json));

    // Listing authorizations never touches the selected drives.
    internal Folder[] List() =>
        Load().Select(pair => new Folder(pair.Key, Path.GetFileName(pair.Value.Path))).ToArray();

    internal Folder? Pick(string? selection)
    {
        if (selection == null) return null;
        var path = Path.TrimEndingDirectorySeparator(selection);
        using var pins = Pin(path, out var identity);
        var grants = Load();
        if (grants.Count >= MaxFolders) throw new InvalidDataException();
        var id = Guid.NewGuid().ToString("N");
        grants.Add(id, new Grant(path, identity));
        Save(grants);
        return new Folder(id, Path.GetFileName(path));
    }

    internal bool Forget(string id)
    {
        var grants = Load();
        if (grants.Remove(id)) Save(grants);
        previous.Remove(id);
        return true;
    }

    internal bool Open(string id)
    {
        var grant = Load()[id];
        using var pins = Pin(grant.Path, out var identity);
        if (grant.Identity != identity) throw new InvalidDataException();
        if (showFolder != null) showFolder(grant.Path);
        else Process.Start(new ProcessStartInfo(grant.Path) { UseShellExecute = true, Verb = "open" })?.Dispose();
        return true;
    }

    private static bool IsPartial(FileInfo file) =>
        file.Attributes.HasFlag(FileAttributes.Temporary) ||
        file.Name.EndsWith(".td.cfg", StringComparison.OrdinalIgnoreCase) ||
        file.Extension.ToLowerInvariant() is ".downloading" or ".crdownload" or ".part" or ".partial" or
            ".download" or ".td" or ".!qb" or ".aria2" or ".tmp" or ".temp" or ".bc!";

    // Enumerate only on a sample request while the widget is visible. Windows
    // supplies the attributes, times and sizes together. No file is opened.
    internal Snapshot Sample(string id)
    {
        var grant = Load()[id];
        using var pins = Pin(grant.Path, out var identity);
        if (grant.Identity != identity) throw new InvalidDataException();
        var directory = new DirectoryInfo(grant.Path);
        var entries = directory.EnumerateFileSystemInfos("*", new EnumerationOptions
        {
            AttributesToSkip = 0,
            IgnoreInaccessible = false,
            RecurseSubdirectories = false
        });
        const FileAttributes skip = FileAttributes.ReparsePoint | FileAttributes.Hidden |
            FileAttributes.System | FileAttributes.Offline | FileAttributes.Device;
        int seen = 0, total = 0;
        var files = new List<FileInfo>(Results + 1);
        foreach (var entry in entries)
        {
            if (++seen > ScanLimit) break;
            if (entry is not FileInfo file || (file.Attributes & skip) != 0) continue;
            total++;
            int index = files.Count;
            while (index > 0 && files[index - 1].LastWriteTimeUtc < file.LastWriteTimeUtc) index--;
            if (index == Results) continue;
            files.Insert(index, file);
            if (files.Count > Results) files.RemoveAt(Results);
        }
        previous.TryGetValue(id, out var last);
        var next = new Dictionary<string, Size>(StringComparer.Ordinal);
        var items = new List<Item>(files.Count);
        foreach (var file in files)
        {
            var name = file.Name;
            var size = new Size(file.CreationTimeUtc.Ticks, file.Length);
            next[name] = size;
            var old = last?.GetValueOrDefault(name);
            long growth = old?.Created == size.Created ? Math.Max(0, size.Bytes - old.Bytes) : 0;
            var modified = new DateTimeOffset(file.LastWriteTimeUtc).ToUnixTimeMilliseconds();
            items.Add(new Item(name, size.Bytes, modified, IsPartial(file), growth));
        }
        previous[id] = next;
        return new Snapshot(directory.Name, [.. items], seen > ScanLimit || total > Results);
    }
}
