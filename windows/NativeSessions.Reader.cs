using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace XiyuDesk;

// The local reader has no control channel. A session using grants always goes
// through the established host. Never mix two sources' selection identifiers.
internal sealed partial class NativeSessions
{
    private LocalIndex? localIndex;
    private bool hasRemote;
    private CancellationTokenSource? localRead;
    private void ReleaseReader() { localRead?.Cancel(); localIndex = null; hasRemote = false; }

    private async Task<Snapshot?> ReadLocal(string? selected, string? version)
    {
        if (hasRemote) return null;
        using var scope = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        localRead = scope;
        var token = scope.Token;
        try
        {
            var index = localIndex ??= new(LocalIndex.SessionRoot());
            var next = await Task.Run(() => index.Read(selected, version, token), token);
            token.ThrowIfCancellationRequested();
            return next;
        }
        catch (Exception e) when (!token.IsCancellationRequested && LocalIndex.Unsupported(e))
        {
            // Compressed frames, unavailable paths, other schemas, unreadable
            // catalogues and mixed-version installations retain legacy behavior.
            localIndex = null;
            return null;
        }
        finally { if (localRead == scope) localRead = null; }
    }

    private sealed partial class LocalIndex(string root)
    {
        internal static bool Unsupported(Exception e) => e is IOException or UnauthorizedAccessException or
            InvalidDataException or JsonException or ArgumentException or OverflowException or
            NotSupportedException or FormatException or InvalidOperationException or System.Security.SecurityException;

        internal static string SessionRoot()
        {
            string? custom = Environment.GetEnvironmentVariable("XIYU_DSH_SESSIONS");
            if (!string.IsNullOrEmpty(custom)) return LocalPath(custom);
            string home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            string? dsh = Environment.GetEnvironmentVariable("DSH_HOME");
            if (string.IsNullOrWhiteSpace(dsh)) dsh = Path.Combine(home, ".dsh");
            else if (dsh == "~" || dsh.StartsWith(@"~\") || dsh.StartsWith("~/"))
                dsh = Path.Combine(home, dsh.Length == 1 ? "" : dsh[2..]);
            return LocalPath(Path.Combine(dsh, "sessions"));
        }

        private sealed record Entry(string Key, string Path, Stamp Stamp, bool Pinned);
        private sealed record Cached(Stamp Stamp, Project? Meta);
        private Dictionary<string, Cached> cache = new(StringComparer.Ordinal);
        private static string Fresh() => Guid.NewGuid().ToString("D");
        private static string Star(string key) => Convert.ToHexStringLower(
            SHA256.HashData(Encoding.UTF8.GetBytes("xiyu.star.v1\0" + key)));

        internal Snapshot? Read(string? selected, string? version, CancellationToken token)
        {
            var files = Catalog(token);
            if (files.Count == 0) return null;
            var next = new Dictionary<string, Cached>(StringComparer.Ordinal);
            var items = new List<Project>();
            var watch = Stopwatch.StartNew();
            History? detail = null;
            int loaded = 0, remaining = 0;
            var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            foreach (var file in files.OrderByDescending(f =>
                selected != null && cache.GetValueOrDefault(f.Key)?.Meta?.Id == selected))
            {
                token.ThrowIfCancellationRequested();
                if (next.ContainsKey(file.Key)) throw new InvalidDataException();
                var old = cache.GetValueOrDefault(file.Key);
                bool active = selected != null && old?.Meta?.Id == selected;
                bool changed = old?.Stamp != file.Stamp;
                if (changed || (active && old?.Meta?.Version != version))
                {
                    if (loaded >= 16 || (loaded != 0 && watch.ElapsedMilliseconds > 700))
                    {
                        remaining++;
                        if (old != null) next.Add(file.Key, old);
                        continue;
                    }
                    loaded++;
                    var result = ProjectLog(file, old?.Meta?.Id ?? Fresh(),
                        changed ? Fresh() : old!.Meta!.Version, active, token);
                    if (active) detail = result.Detail;
                    old = new(file.Stamp, result.Meta);
                }
                next.Add(file.Key, old!);
            }
            // Selection affects which log is read first but not display order.
            foreach (var file in files)
            {
                if (next.GetValueOrDefault(file.Key)?.Meta is not { } p) continue;
                bool busy = p.State == 1 && now - p.Modified < 600_000;
                items.Add(p with { Pinned = file.Pinned, Busy = busy, State = p.State == 1 && !busy ? 0 : p.State });
            }
            token.ThrowIfCancellationRequested();
            cache = next;
            return new(items.OrderByDescending(p => p.Pinned).ThenByDescending(p => p.Modified).ToArray(),
                detail, null, remaining, 0, "disk");
        }
    }
}
