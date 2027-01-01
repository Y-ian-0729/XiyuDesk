using System.Text.Json;

namespace XiyuDesk;

internal sealed partial class NativeCard
{
    partial void StudioEvent(string trigger, string title, string? date) =>
        NativeStudioService.For(this)?.Emit(trigger, title, date: date);

    internal void StudioReload()
    {
        if (dirty || disposed || !running) return;
        Reload();
        TickCard();
        if (id != "calendar") peers.Notify(this);
    }
}

internal sealed partial class NativeMusic
{
    partial void StudioEnded(string name) => NativeStudioService.For(this)?.Emit("music.end", name);

    internal bool StudioPlayback(bool start)
    {
        if (start != playing) Toggle();
        return start == playing;
    }
}

internal sealed partial class NativeSessions
{
    private Dictionary<string, byte>? studioProjects;
    private int studioEpoch;
    partial void StudioProjects(bool reset)
    {
        var service = reset ? null : NativeStudioService.For(this);
        if (service == null || (!service.Wants("project.done") && !service.Wants("project.approval")))
        {
            studioProjects = null;
            return;
        }
        if (studioEpoch != service.Epoch)
        {
            studioProjects = null;
            studioEpoch = service.Epoch;
        }
        // Observe transitions only after a complete, successful snapshot.
        // Do not retain messages, prompts, grant IDs, or the control channel.
        Dictionary<string, byte> next = new(projects.Length);
        foreach (var project in projects)
        {
            byte status = LabelFor(project) == "待审批" ? (byte)1 :
                project.State == 2 && !project.Busy ? (byte)2 : (byte)0;
            next[project.Bookmark] = status;
            if (status != 0 && studioProjects?.TryGetValue(project.Bookmark, out var prior) == true && prior != status)
                service.Emit(status == 1 ? "project.approval" : "project.done", project.Name);
        }
        studioProjects = next;
    }
}

internal sealed partial class NativeSoftware
{
    private string? requestedSource;
    internal void StudioSelect(string key)
    {
        if (busy || confirming != null) return;
        if (sources.FirstOrDefault(s => s.Key == key) is { } found) SelectSource(found);
        else requestedSource = key;
    }
    partial void PreferredStudioSource(ref string? preferred)
    {
        preferred = requestedSource ?? preferred;
        requestedSource = null;
    }
    private StudioDownloads? studioDownloads;
    partial void ResetStudioFiles() => studioDownloads = null;
    partial void StudioFiles(JsonElement data, string id)
    {
        if (NativeStudioService.For(this) is not { } service || !service.Wants("download.new"))
        {
            studioDownloads = null;
            return;
        }
        if (studioDownloads?.Epoch != service.Epoch) studioDownloads = new(service.Epoch);
        studioDownloads.Sample(data, id, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            (name, key) => service.Emit("download.new", name, key));
    }
}
