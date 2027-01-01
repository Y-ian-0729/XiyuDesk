using System.Text.Json;

namespace XiyuDesk;

internal sealed partial class WindowSettings
{
    // A paused or absent link must not start the optional service. Only read
    // the leading status fields, without loading the user's merge baseline.
    internal bool ResumePersonal(string kind)
    {
        if (kind is not ("moyi" or "kmp")) return false;
        try
        {
            if (!ExistsForDocument(directory)) return false;
            using var parent = DesktopOrganizer.PinLocalData(directory, directory: true);
            var folder = Path.Combine(directory, "links-v1");
            if (!ExistsForDocument(folder)) return false;
            using var links = DesktopOrganizer.PinLocalData(folder, directory: true);
            string file = Path.Combine(folder, kind + ".state.json");
            if (!ExistsForDocument(file)) return false;
            using var handle = DesktopOrganizer.PinLocalData(file);
            Span<byte> bytes = stackalloc byte[1024];
            int length = RandomAccess.Read(handle, bytes, 0);
            var json = new Utf8JsonReader(bytes[..length], isFinalBlock: false, state: default);
            while (json.Read())
                if (json.TokenType == JsonTokenType.PropertyName && json.CurrentDepth == 1 && json.ValueTextEquals("enabled"u8))
                    return json.Read() && json.TokenType == JsonTokenType.True;
        }
        catch (Exception e) when (NativeCardStore.DataError(e) || e is System.ComponentModel.Win32Exception) { }
        return false;
    }
    internal long PersonalStamp(string kind)
    {
        var file = kind switch { "tasks" => widgets, "moyi" or "kmp" => Path.Combine(directory, kind + "-v1.json"),
            _ => throw new ArgumentException(nameof(kind)) };
        Validate(file);
        return ExistsForDocument(file) ? File.GetLastWriteTimeUtc(file).Ticks : 0;
    }
}

internal sealed partial class NativeCard
{
    internal bool EnteringTask => id == "tasks" && editor?.TextLength > 0;
    internal void PersonalReload()
    {
        if (!disposed && running && id is "moyi" or "kmp") TickCard();
    }
}
