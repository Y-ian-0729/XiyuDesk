using System.Text;
using System.Text.Json;

namespace XiyuDesk;

// The page validates the contents of each extension and layout. The host
// accepts only a bounded v1 envelope, and never accepts a destination path.
internal sealed class MarketPackage
{
    private const int Limit = 2 * 1024 * 1024;
    private readonly byte[] data;
    private readonly bool theme;
    private readonly string extension;

    private MarketPackage(byte[] data, bool theme)
    {
        this.data = data;
        this.theme = theme;
        extension = theme ? ".xiyu.json" : ".widget.json";
    }

    internal static MarketPackage? Read(string? kind, string? value)
    {
        if (kind is not ("theme" or "widget") || value is not { Length: > 0 and <= Limit } ||
            Encoding.UTF8.GetByteCount(value) > Limit) return null;
        var bytes = Encoding.UTF8.GetBytes(value);
        using var document = JsonDocument.Parse(bytes, new JsonDocumentOptions
        {
            AllowDuplicateProperties = false, MaxDepth = 24
        });
        var root = document.RootElement;
        bool Field(string name, JsonValueKind expected) =>
            root.TryGetProperty(name, out var field) && field.ValueKind == expected;
        bool Text(string name) => Field(name, JsonValueKind.String);
        if (root.ValueKind != JsonValueKind.Object || root.EnumerateObject().Count() != 8 ||
            !Field("version", JsonValueKind.Number) || !root.GetProperty("version").TryGetInt32(out var v) ||
            v != 1 || !Text("name") || !Text("author") || !Text("description")) return null;
        if (kind == "theme")
        {
            if (!Text("format") || root.GetProperty("format").GetString() != "xiyu-theme" ||
                !Field("profile", JsonValueKind.Object) || !Field("extensions", JsonValueKind.Object) ||
                !(Field("wallpaper", JsonValueKind.Null) || Text("wallpaper") &&
                    root.GetProperty("wallpaper").GetString()!.StartsWith("data:image/jpeg;base64,", StringComparison.Ordinal)))
                return null;
        }
        else if (!Text("id") || !Text("accent") || !Field("config", JsonValueKind.Object) ||
            !Text("type") || root.GetProperty("type").GetString() is not ("world-clock" or "timer" or "checklist"))
            return null;
        return new MarketPackage(bytes, kind == "theme");
    }

    private bool Allowed(string path)
    {
        if (!path.EndsWith(extension, StringComparison.OrdinalIgnoreCase) ||
            !Path.IsPathFullyQualified(path) || !char.IsAsciiLetter(path[0]) ||
            path[1] != ':' || path[2] != '\\' || path.AsSpan(2).Contains(':') ||
            !string.Equals(path, Path.GetFullPath(path), StringComparison.Ordinal)) return false;
        var name = Path.GetFileName(path);
        var stem = name.Split('.')[0].TrimEnd().ToUpperInvariant();
        if (name.Length <= extension.Length || name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
            stem is "AUX" or "PRN" or "CON" or "NUL" or "CONIN$" or "CONOUT$") return false;
        return !(stem.Length == 4 && stem[..3] is "COM" or "LPT" && "0123456789¹²³".Contains(stem[3]));
    }

    internal string? Choose(IWin32Window owner)
    {
        var title = theme ? "汐屿主题" : "汐屿组件";
        using var dialog = new SaveFileDialog
        {
            Title = "导出" + title,
            Filter = $"{title} (*{extension})|*{extension}",
            DefaultExt = extension[1..],
            FileName = title + extension,
            AddExtension = true,
            SupportMultiDottedExtensions = true,
            CheckPathExists = true,
            OverwritePrompt = true,
            DereferenceLinks = false,
            RestoreDirectory = true,
            AddToRecent = false
        };
        dialog.FileOk += (_, args) =>
        {
            if (Allowed(dialog.FileName)) return;
            args.Cancel = true;
            MessageBox.Show($"请在本机选择一个以 {extension} 结尾的文件名。", "汐屿桌面",
                MessageBoxButtons.OK, MessageBoxIcon.Information);
        };
        return dialog.ShowDialog(owner) == DialogResult.OK ? dialog.FileName : null;
    }

    // The only caller supplies the result of the native Save As dialog.
    internal bool Write(string? path)
    {
        if (path == null) return false;
        if (!Allowed(path) || new DriveInfo(path).DriveType is not (DriveType.Fixed or DriveType.Removable))
            throw new InvalidDataException();
        using var parent = DesktopOrganizer.PinExportFolder(Path.GetDirectoryName(path)!);
        WindowSettings.WriteDocument(path, data);
        return true;
    }
}
