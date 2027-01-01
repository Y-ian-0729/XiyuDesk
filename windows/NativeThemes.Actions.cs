using System.Text.Json;
using System.Text.Json.Nodes;
using static XiyuDesk.ThemeFormat;

namespace XiyuDesk;

internal sealed partial class NativeThemes
{
    private sealed record Recovery(NativeLook Saved, int[] Before, NativeWall OldWall, string? Revision, bool Photo,
        JsonObject OldRegistry, JsonObject NewRegistry, JsonObject BeforeBoard, JsonObject AfterBoard);
    private Recovery? previous;

    private JsonObject Snapshot()
    {
        var node = Capture?.Invoke();
        if (node?.ValueKind != JsonValueKind.Object) return new JsonObject();
        var value = ObjectOf(JsonNode.Parse(node.Value.GetRawText(),documentOptions: Limits));
        var result = new JsonObject();
        foreach (var key in new[] { "frames","forms" })
            if (value[key] != null) result[key] = value[key]!.DeepClone();
        return result;
    }
    private static JsonElement AsElement(JsonObject value) => JsonSerializer.SerializeToElement(value, NativeLook.Json);

    private void CreateDraft() => Run(async () =>
    {
        if (failed) throw new IOException();
        var look = NativeLook.Load(settings,displayId,ActiveScene);
        var profile = NativeLook.Options(look.Values);
        foreach (var (key, value) in Snapshot()) profile[key] = value!.DeepClone();
        string? picture = null;
        if (embed.Checked && settings.Wallpaper(look.Slot).Data is { } bytes)
        {
            picture = await Task.Run(() => NativeWall.Export(bytes));
            if (disposed) return;
        }
        imported = Make(profile,store.Registry,
            string.IsNullOrWhiteSpace(title.Text) ? "我的桌面" : title.Text,
            string.IsNullOrWhiteSpace(author.Text) ? "本地创作" : author.Text,
            description.Text, picture);
        localDraft = true;
        embed.Checked = false;
        editor.Visible = false;
        SelectView(View.Preview);
        status.Text = "分享内容包含署名、介绍、兼容组件布局及引用的扩展定义" +
            (picture == null ? "。未包含个人图片。" : "，也包含重新编码的图片。");
    });

    private void Import(bool clipboard) => Run(async () =>
    {
        string? text;
        if (clipboard) text = Clipboard.GetText();
        else
        {
            string? path = NativeThemeUi.SelectFile(this, dialogOwner, "汐屿主题或扩展|*.json;*.txt");
            if (path == null || disposed) return;
            text = await Task.Run(() => Utf8.GetString(NativeWall.ReadLocal(path, MaxPackage)));
        }
        if (disposed) return;
        var item = Decode(text);
        if (extensionsOnly && item.ContainsKey("format"))
        {
            status.Text = "此处仅支持扩展定义，请在主题市场中导入桌面。";
            return;
        }
        imported = item;
        localDraft = false;
        SelectView(View.Preview);
    });
    private Task Export(bool clipboard)
    {
        if (Current == null) return Task.CompletedTask;
        bool theme = Current.Item.ContainsKey("format");
        var data = JsonSerializer.SerializeToUtf8Bytes(Current.Item,NativeLook.Json);
        var prefix = clipboard && theme ? Prefix : "";
        NativeWall.Check(data.Length + prefix.Length <= MaxPackage);
        if (clipboard)
        {
            Clipboard.SetText(prefix + Utf8.GetString(data));
            status.Text = "已复制，可在其他桌面选择「粘贴」预览。";
        }
        else
        {
            using var owner = dialogOwner();
            using var dialog = new SaveFileDialog
            {
                FileName = theme ? "汐屿桌面.xiyu.json" : "汐屿扩展.widget.json",
                Filter = "JSON 文件|*.json", AddToRecent = false, RestoreDirectory = true,
                CheckPathExists = true, DereferenceLinks = false
            };
            if (dialog.ShowDialog((IWin32Window?)owner ?? this) != DialogResult.OK || disposed) return Task.CompletedTask;
            var path = dialog.FileName;
            using var parent = DesktopOrganizer.PinLocalData(Path.GetDirectoryName(path)!, true);
            using var file = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None);
            file.Write(data);
            file.Flush(true);
            status.Text = "已导出到新文件。";
        }
        return Task.CompletedTask;
    }
    private Task Favorite()
    {
        if (Current is not Entry current) return Task.CompletedTask;
        if ((View)page == View.Saved) store.Store(remove: current.Index);
        else
        {
            if (store.Favorites.Any(it => JsonNode.DeepEquals(current.Item,it)))
            {
                status.Text = "此方案已经收藏。";
                return Task.CompletedTask;
            }
            if (store.Favorites.Count >= 32) throw new InvalidDataException("最多收藏 32 个主题。");
            store.Store(add: current.Item);
        }
        SelectView(View.Saved);
        return Task.CompletedTask;
    }

    private void Submit() => Run(async () =>
    {
        if (!Connected || !localDraft || (View)page != View.Preview || imported == null ||
            imported["wallpaper"] != null || Current?.Item != imported) return;
        if (confirm != imported)
        {
            confirm = imported;
            status.Text = "将公开署名、介绍、布局及引用的扩展定义。再次点击「提交社区审核」确认发送。";
            return;
        }
        confirm = null;
        await SendCommunity(imported);
        if (!disposed) { localDraft = false; status.Text = "已送交审核，审核通过后可在社区中查看。"; }
    });

    private Task ChangeExtension(Entry entry)
    {
        var registry = store.Registry.DeepClone().AsObject();
        if (entry.Slot == null) Install(registry,entry.Item);
        else
        {
            if (!JsonNode.DeepEquals(registry[entry.Slot], entry.Item)) throw new IOException();
            registry.Remove(entry.Slot);
        }
        store.Store(registry);
        SelectView(View.Installed);
        status.Text = entry.Slot == null ? "已安装。请在扩展组件中使用。" : "扩展已卸载。";
        changed();
        return Task.CompletedTask;
    }

    private async Task Use()
    {
        if (Current is not Entry current || failed) return;
        var theme = current.Item;
        if (!theme.ContainsKey("format")) { await ChangeExtension(current); return; }
        if (extensionsOnly) return;
        var registry = store.Registry.DeepClone().AsObject();
        var beforeRegistry = store.Registry;
        var profile = Apply == null ? ObjectOf(theme["profile"]) : Resolve(registry,theme);
        var changedRegistry = !JsonNode.DeepEquals(registry,beforeRegistry);
        var look = NativeLook.Load(settings,displayId,ActiveScene);
        var wall = settings.Wallpaper(look.Slot,false);
        bool photo = theme["wallpaper"] != null || wall.File != null;
        if ((changedRegistry || photo) && (confirmApply != theme || confirmSlot != look.Slot || confirmRevision != wall.Revision))
        {
            confirmApply = theme;
            confirmSlot = look.Slot;
            confirmRevision = wall.Revision;
            status.Text = (changedRegistry ? $"将安装 {registry.Count - beforeRegistry.Count} 个扩展。" : "") +
                (photo ? "将替换当前场景的图片。" : "") + "再次点击「" + apply.Text + "」确认。";
            return;
        }
        confirmApply = null;
        byte[]? image = null;
        if (theme["wallpaper"] is JsonNode encoded)
        {
            image = NativeWall.Unpack(encoded.GetValue<string>());
            using var verify = await Task.Run(() => NativeWall.Decode(image, 320));
            if (disposed) return;
        }
        var oldWall = photo ? settings.Wallpaper(look.Slot) : wall;
        if (oldWall.Revision != wall.Revision ||
            NativeLook.Load(settings,displayId,ActiveScene).Slot != look.Slot) throw new IOException();
        var backup = Snapshot();
        NativeLook? saved = null;
        NativeWall? replaced = null;
        bool updated = false;
        try
        {
            saved = look.Save(settings, NativeLook.Code(profile));
            if (photo) replaced = settings.SetWallpaper(look.Slot, oldWall.Revision,image);
            if (changedRegistry) { store.Store(registry); updated = true; }
            if (Apply != null && !Apply(AsElement(profile))) throw new InvalidOperationException();
        }
        catch
        {
            try { if (updated) store.Store(beforeRegistry); }
            finally
            {
                try { if (replaced != null) settings.SetWallpaper(look.Slot,replaced.Revision,oldWall.Data); }
                finally { if (saved != null) saved.Save(settings,look.Values); }
            }
            throw;
        }
        previous = new(saved, look.Values, oldWall, replaced?.Revision, photo, beforeRegistry, registry, backup,Snapshot());
        status.Text = "已套用到当前屏幕。离开此页面前可撤销。";
        changed();
    }

    private JsonObject? confirmApply;
    private int confirmSlot;
    private string? confirmRevision;
    private Task Restore()
    {
        var old = previous;
        if (old == null) return Task.CompletedTask;
        if (NativeLook.Load(settings,displayId,ActiveScene).Slot != old.Saved.Slot ||
            !JsonNode.DeepEquals(Snapshot(),old.AfterBoard) ||
            !JsonNode.DeepEquals(store.Registry,old.NewRegistry)) throw new IOException();
        var wall = old.Photo ? settings.Wallpaper(old.Saved.Slot) : NativeWall.Empty;
        if (old.Photo && wall.Revision != old.Revision) throw new IOException();
        NativeLook? saved = null;
        NativeWall? replaced = null;
        bool updated = false;
        try
        {
            saved = old.Saved.Save(settings,old.Before);
            if (old.Photo) replaced = settings.SetWallpaper(saved.Slot,old.Revision,old.OldWall.Data);
            if (!JsonNode.DeepEquals(old.NewRegistry, old.OldRegistry)) { store.Store(old.OldRegistry); updated = true; }
            if (Apply != null && !Apply(AsElement(old.BeforeBoard))) throw new InvalidOperationException();
        }
        catch
        {
            try { if (updated) store.Store(old.NewRegistry); }
            finally
            {
                try { if (replaced != null) settings.SetWallpaper(old.Saved.Slot,replaced.Revision,wall.Data); }
                finally { if (saved != null) saved.Save(settings,old.Saved.Values); }
            }
            throw;
        }
        previous = null;
        status.Text = "已恢复套用前的桌面。";
        changed();
        return Task.CompletedTask;
    }
}
