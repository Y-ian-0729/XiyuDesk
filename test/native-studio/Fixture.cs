using System.Text.Json;

namespace XiyuDesk;

// Entirely in-memory fixtures. No real settings, app, directory, session or media calls.
internal sealed class WindowSettings
{
    internal string? Widgets;
    internal string? LoadWidgets() => Widgets;
    internal string? ReadForOverview() => null;
    internal string? LoadWorkspace() => null;
    internal byte[]? ReadExtensionBytes() => null;
    internal bool SaveWorkspace(JsonElement value) => throw new NotSupportedException();
    internal bool SaveWidgets(JsonElement value)
    {
        Widgets = value.GetProperty("value").GetString();
        return true;
    }
}
internal sealed class NativeBoard : Panel
{
    internal bool Editing => false;
    internal bool Islands => true;
    internal bool ContainsId(string id) => Controls.ContainsKey(id);
    internal Control? Item(string id) => Controls[id];
    internal bool SwitchScene(int slot) => true;
    internal bool ConfigureTile(string id, string? size, string? position, string? shape, string? fit, int? scale, string? aspect) => true;
}
internal sealed class NativeCard : Control
{
    internal bool CanLeave => true;
    internal void StudioReload() { }
    internal static (double Lat, double Lon)? AuthorizedPlace(System.Text.Json.Nodes.JsonObject? data) => null;
}
internal sealed class NativeMusic : Control
{
    internal bool StudioPlayback(bool start) => true;
}
internal sealed class NativeSoftware : Control
{
    internal void StudioSelect(string key) { }
    internal void ReloadBindings() { }
}
internal static class NativeUi
{
    internal static readonly Color Top = Color.Navy, Accent = Color.Turquoise;
    internal static readonly Font Face = SystemFonts.DefaultFont;
    internal static Button Button(string title, int width, Action action, bool bright = false)
    {
        var btn = new Button { Text = title, Width = width };
        btn.Click += (_, _) => action();
        return btn;
    }
}
