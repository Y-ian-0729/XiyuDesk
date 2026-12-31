using System.Text.Json;

namespace XiyuDesk;

// Store only stable IDs, user-defined categories and a magnification preference. No command lines, paths or icons.
internal sealed record DockLayout(string[] Order, Dictionary<string, string> Groups, int Magnify = 2)
{
    public static bool IsApp(string? value) => value is { Length: 64 } &&
        value.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f');

    public bool Valid() =>
        Magnify is >= 0 and <= 3 &&
        Order is { Length: >= 1 and <= 13 } && Order.Contains("0") &&
        Order.Distinct().Count() == Order.Length &&
        Order.All(key => key is "0" or "1" or "2" or "3" or "7" or "8" || IsApp(key)) &&
        Groups is { Count: <= 2000 } && Groups.All(entry =>
            IsApp(entry.Key) && entry.Value is { Length: > 0 and <= 16 } &&
            entry.Value.Trim() == entry.Value && !entry.Value.Any(char.IsControl));
}

internal sealed class DockSettings(string directory)
{
    private readonly string path = Path.Combine(directory, "dock-v1.json");

    public DockLayout? Load()
    {
        if (!File.Exists(path)) return null;
        var file = new FileInfo(path);
        if (file.Length > 512 * 1024 || file.Attributes.HasFlag(FileAttributes.ReparsePoint))
            throw new InvalidDataException();
        var layout = JsonSerializer.Deserialize<DockLayout>(File.ReadAllBytes(path));
        return layout?.Valid() is true ? layout : throw new InvalidDataException();
    }

    public bool Save(DockLayout layout)
    {
        if (!layout.Valid()) throw new InvalidDataException();
        var parent = Directory.CreateDirectory(directory);
        if (parent.Attributes.HasFlag(FileAttributes.ReparsePoint)) throw new InvalidDataException();
        var temporary = Path.Combine(directory, $"dock-{Guid.NewGuid():N}.tmp");
        using (var file = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
        {
            JsonSerializer.Serialize(file, layout);
            file.Flush(true);
        }
        try
        {
            File.Move(temporary, path, true);
            return true;
        }
        finally
        {
            if (File.Exists(temporary)) File.Delete(temporary);
        }
    }
}
