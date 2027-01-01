using System.Globalization;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace XiyuDesk;

// The component file is shared with web/widget-store.js. Keep just our own
// slot in memory and merge it with a fresh document on each committed edit.
internal sealed class NativeCardStore(WindowSettings settings, string slot)
{
    private static readonly JsonSerializerOptions Json = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
    internal JsonObject? Current { get; private set; }
    internal int FocusMinutes { get; private set; } = 25;
    internal int RestMinutes { get; private set; } = 5;
    internal static DateOnly Today => DateOnly.FromDateTime(DateTime.Today);
    internal static string Iso(DateOnly date) => date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    internal static DateOnly Day(JsonNode? value) => DateOnly.ParseExact((string?)value ?? "", "yyyy-MM-dd", CultureInfo.InvariantCulture);

    internal static bool DataError(Exception e) => e is IOException or UnauthorizedAccessException or
        JsonException or InvalidDataException or InvalidOperationException or FormatException or
        ArgumentException or OverflowException or System.Security.SecurityException;

    private string? Read() => slot == "clock" ? settings.LoadWorkspace() ?? settings.ReadForOverview() : settings.LoadWidgets();

    private JsonObject Document(string? text)
    {
        if (text == null)
            return slot == "clock"
                ? new JsonObject { ["version"] = 1, ["active"] = 0, ["profiles"] = new JsonArray(new JsonObject()) }
                : new JsonObject { ["version"] = 1 };
        var doc = JsonNode.Parse(text, documentOptions: new() { AllowDuplicateProperties = false })!.AsObject();
        if (slot == "clock")
        {
            if ((int?)doc["version"] is not (1 or 2)) throw new InvalidDataException();
        }
        else if ((int?)doc["version"] != 1 ||
            doc.Any(p => p.Key != "version" &&
                (p.Key is not ("notes" or "tasks" or "weather" or "countdown") || p.Value is not JsonObject)))
            throw new InvalidDataException();
        return doc;
    }

    private static bool TaskValid(JsonNode? item)
    {
        if (item is not JsonObject || (string?)item["title"] is not { Length: > 0 and <= 100 } title ||
            string.IsNullOrWhiteSpace(title) || title.Any(c => c < ' ') || (bool?)item["done"] == null) return false;
        return Day(item["date"]).Year is >= 1900 and <= 2099;
    }

    private static bool GoalValid(JsonNode? goal) => goal is JsonObject &&
        (string?)goal["title"] is { Length: > 0 and <= 32 } title && !string.IsNullOrWhiteSpace(title) &&
        Day(goal["date"]).Year > 0 && (goal["since"] == null || Day(goal["since"]).Year > 0);

    private JsonObject? Check(JsonObject? data)
    {
        if (data == null) return null;
        bool valid = slot switch
        {
            "tasks" => (int?)data["version"] == 1 && data["items"] is JsonArray { Count: <= 60 } tasks && tasks.All(TaskValid),
            "notes" => (int?)data["index"] is >= 0 and <= 2 && data["pages"] is JsonArray { Count: 3 } pages &&
                pages.All(p => (string?)p is { Length: <= 1500 } text && !text.Contains('\0')),
            "countdown" => GoalValid(data) &&
                (data["others"] == null || data["others"] is JsonArray { Count: <= 7 } goals && goals.All(GoalValid)),
            "clock" => FocusClock.Valid(data),
            "weather" => true,
            _ => false
        };
        return valid ? data : throw new InvalidDataException();
    }

    internal void Load()
    {
        var doc = Document(Read());
        if (slot == "clock")
        {
            if ((int?)doc["minutes"] is int m and >= 1 and <= 120) FocusMinutes = m;
            if ((int?)doc["rest"] is int r and >= 1 and <= 30) RestMinutes = r;
        }
        Current = Check(doc[slot]?.AsObject())?.DeepClone().AsObject();
    }

    internal bool Save(JsonObject next)
    {
        if (slot == "weather") throw new InvalidOperationException();
        return Write(next);
    }

    internal bool SaveLocation(JsonObject next)
    {
        if (slot != "weather" || next.Count != 0 && NativeCard.AuthorizedPlace(next) == null)
            throw new InvalidOperationException();
        return Write(next);
    }

    private bool Write(JsonObject next)
    {
        Check(next);
        lock (settings)
        {
            string? latest = Read();
            var doc = Document(latest);
            if (!JsonNode.DeepEquals(doc[slot], Current)) return false;
            doc[slot] = next.DeepClone();
            var value = doc.ToJsonString(Json);
            if (Read() != latest) return false;
            bool ok = slot == "clock"
                ? settings.SaveWorkspace((int?)doc["version"] == 2
                    ? JsonSerializer.SerializeToElement(new { version = 2, value })
                    : JsonSerializer.SerializeToElement(new { value }))
                : settings.SaveWidgets(JsonSerializer.SerializeToElement(new { value }));
            if (ok) Current = next;
            return ok;
        }
    }
}

// Matches web/focus.js. Sleeping, hiding or moving a window never "ticks"
// a stored counter. Only phase transitions change the persisted deadline.
internal readonly record struct FocusClock(bool Rest, long Duration, long Remaining, long Until, int Count, int Day)
{
    private static int Date(long timestamp)
    {
        var date = DateTimeOffset.FromUnixTimeMilliseconds(timestamp).LocalDateTime;
        return date.Year * 10000 + date.Month * 100 + date.Day;
    }

    internal static bool Valid(JsonObject o) =>
        (string?)o["phase"] is "rest" or "focus" &&
        (long?)o["duration"] is long duration and >= 0 && duration <= ((string?)o["phase"] == "rest" ? 30 : 120) * 60000 &&
        (long?)o["remaining"] is long remaining and >= 0 && remaining <= duration &&
        (long?)o["until"] is long until and >= 0 and <= 253402300799999 &&
        (duration == 0 ? until == 0 : (until == 0) != (remaining == 0)) &&
        (int?)o["day"] is >= 0 and <= 99991231 && (int?)o["count"] is >= 0 and <= 9999;

    internal static FocusClock Read(JsonObject? o, long now) => new((string?)o?["phase"] == "rest",
        (long?)o?["duration"] ?? 0, (long?)o?["remaining"] ?? 0, (long?)o?["until"] ?? 0,
        (int?)o?["day"] == Date(now) ? (int?)o?["count"] ?? 0 : 0, Date(now));

    internal FocusClock Change(string command, long now, int minutes)
    {
        int today = Date(now), count = Day == today ? Count : 0;
        var clock = this with { Count = count, Day = today };
        if (Until > 0 && Until <= now)
        {
            bool finished = !Rest && Date(Until) == today;
            return new(finished, 0, 0, 0, finished ? Math.Min(count + 1, 9999) : count, today);
        }
        if (command == "reset") return new(Rest, 0, 0, 0, count, today);
        if (command == "phase" && Duration == 0) return clock with { Rest = !Rest };
        if (command != "toggle") return clock;
        if (Until != 0) return clock with { Remaining = Math.Min(Duration, Until - now), Until = 0 };
        long duration = Duration > 0 ? Duration : minutes * 60000L;
        return clock with { Until = now + (Remaining > 0 ? Remaining : duration), Remaining = 0, Duration = duration };
    }

    internal JsonObject Write(JsonObject? original)
    {
        var o = original?.DeepClone().AsObject() ?? new JsonObject();
        o["phase"] = Rest ? "rest" : "focus";
        o["duration"] = Duration;
        o["remaining"] = Remaining;
        o["until"] = Until;
        o["count"] = Count;
        o["day"] = Day;
        return o;
    }
}
