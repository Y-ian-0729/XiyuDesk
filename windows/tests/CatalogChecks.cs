using System.Runtime.InteropServices;
using System.Text.Json;

namespace XiyuDesk;

internal static class CatalogChecks
{
    public static void Run()
    {
        var count = 0;
        void Check(bool result, string description)
        {
            ++count;
            if (!result) throw new InvalidOperationException(description);
        }

        int opened = 0, read = 0, released = 0;
        var first = new AppCatalog.Source("private-key", " 测试终端 ", () => opened++,
            () => { read++; return "synthetic-icon"; }, () => released++);
        var second = first with
        {
            Key = "other-key",
            Open = () => throw new COMException(),
            Icon = () => throw new COMException()
        };
        AppCatalog.Source[] set = [first, first, second, first with { Name = "\n" }, first with { Key = "" }];
        bool broken = false;
        IEnumerable<AppCatalog.Source> Enumerate()
        {
            foreach (var source in set) yield return source;
            if (broken) throw new COMException();
        }
        using var catalog = new AppCatalog(Enumerate);
        Check(!catalog.Launch(first.Key), "no launches before enumeration");
        var apps = catalog.Scan();
        Check(apps.Length == 2 && released == 3, "deduplicate IDs and skip invalid records");
        Check(apps.All(a => a.Name == "测试终端" && a.Category == "开发工具"), "normalize and categorize");
        Check(apps[0].Id != apps[1].Id && apps.All(a => a.Id.Length == 64), "different IDs for duplicate names");
        Check(!JsonSerializer.Serialize(apps).Contains("private-key"), "no shell identifier exposed");
        Check(read == 0 && opened == 0, "scan never extracts icons or launches apps");
        Check(!catalog.Launch(first.Key) && !catalog.Launch(@"C:\fake.exe") && catalog.Icon("https://example.invalid/") == null,
            "no arbitrary target accepted");
        var valid = apps.Single(a => catalog.Icon(a.Id) == "synthetic-icon");
        var stale = apps.Single(a => a.Id != valid.Id);
        Check(catalog.Icon(valid.Id) == "synthetic-icon" && read == 1, "lazy icon cache");
        Check(catalog.Icon(stale.Id) == null && !catalog.Launch(stale.Id), "unavailable shell items");
        Check(catalog.Launch(valid.Id) && opened == 1, "invoke only the selected shell item");
        set = [first with { Name = "未知应用" }];
        broken = true;
        try { catalog.Scan(); throw new InvalidOperationException("failed scan accepted"); }
        catch (COMException) { }
        Check(released == 4 && catalog.Launch(valid.Id), "failed refresh preserves previous snapshot");
        broken = false;
        var refreshed = catalog.Scan().Single();
        Check(refreshed.Id == valid.Id && refreshed.Category == "其他应用", "IDs stable across renames");
        Check(catalog.Icon(valid.Id) != null && read == 2 && released == 6, "refresh clears icon cache and releases old entries");
        set = [];
        catalog.Scan();
        Check(!catalog.Launch(valid.Id) && catalog.Icon(valid.Id) == null, "removed ID rejected");
        catalog.Dispose();
        Check(released == 7 && !catalog.Launch(valid.Id), "no launches after disposal");
        // Replaying small or missing items cannot grow the native cache
        // without a bound. Access order wins over insertion order.
        int hits = 0;
        using var loads = new AppCatalog(() => Enumerable.Range(0, 100).Select(i => new AppCatalog.Source(
            "record-" + i, i.ToString("D3"), () => { }, () => { hits++; return null; }, () => { })));
        var ids = loads.Scan().Select(x => x.Id).ToArray();
        foreach (var id in ids.Take(96)) loads.Icon(id);
        loads.Icon(ids[0]);
        loads.Icon(ids[96]);
        loads.Icon(ids[0]);
        Check(hits == 97, "retained hot negative lookup");
        loads.Icon(ids[1]);
        Check(hits == 98, "least recently used item evicted by count");
        hits = 0;
        using var large = new AppCatalog(() => Enumerable.Range(0, 4).Select(i => new AppCatalog.Source(
            "large-" + i, i.ToString(), () => { }, () => { hits++; return new string('x', (i == 3 ? 400 : 192) * 1024); }, () => { })));
        ids = large.Scan().Select(x => x.Id).ToArray();
        foreach (var id in ids.Take(3)) large.Icon(id);
        large.Icon(ids[0]);
        Check(hits == 4, "least recently used item evicted by byte budget");
        large.Icon(ids[3]);
        large.Icon(ids[3]);
        large.Icon(ids[0]);
        Check(hits == 6, "oversized image is returned without polluting the cache");
        Console.WriteLine($"Passed {count} application catalog checks.");
    }
}
