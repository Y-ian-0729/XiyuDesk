using System.Net.Http;
using System.Text.Json;
using System.Text.Json.Nodes;
using static XiyuDesk.NativeCardStore;

namespace XiyuDesk;

internal sealed partial class NativeCard
{
    private SystemResources? sampler;
    private SystemResources.Reading? reading;
    private bool sampling;

    private void ReleaseSampler()
    {
        var old = sampler;
        sampler = null;
        if (!sampling) old?.Dispose();
        reading = null;
    }

    private async void Sample()
    {
        if (sampling) return;
        var reader = sampler ??= new SystemResources();
        sampling = true;
        SystemResources.Reading? next = null;
        try { next = await Task.Run(reader.Sample); }
        catch (Exception e) when (DataError(e) || e is System.ComponentModel.Win32Exception or NotSupportedException)
        { /* Counter or volume unavailable. Don't show a stale reading. */ }
        finally
        {
            sampling = false;
            if (reader != sampler) reader.Dispose();
        }
        if (!running) return;
        if (reader == sampler) reading = next;
        Invalidate();
        Schedule(reader == sampler ? 2000 : 100);
    }

    private void DrawResources(Graphics g)
    {
        if (reading == null) { Center(g, sampling ? "正在采集…" : "暂时无法采集", 8, 0, W - 16, H - 35, Quiet); }
        else
        {
            bool tall = H >= 135;
            int row = (H - 34) / 3;
            void Meter(string title, double? percent, int i, Color color, string? extra = null)
            {
                int y = 3 + i * row;
                int h = row - (tall ? 10 : 1);
                TextAt(g, title, 12, y, 54, h, color);
                if (W >= 260 && extra != null) TextAt(g, extra, 68, y, W - 152, h, Quiet, small);
                TextAt(g, percent == null ? "采样中" : $"{percent:F1}%", W - 82, y, 70, h, Ink, strong, TextFormatFlags.Right);
                if (tall) Bar(g, y + h + 1, percent.GetValueOrDefault() / 100, color);
            }
            const double gib = 1073741824d;
            Meter("CPU", reading.Cpu, 0, Mint);
            Meter("内存", 100d * reading.MemoryUsed / reading.MemoryTotal, 1, Blue,
                $"{reading.MemoryUsed / gib:F1} / {reading.MemoryTotal / gib:F1} GiB");
            Meter("系统盘", reading.DiskTotal == 0 ? null : 100d * (reading.DiskTotal - reading.DiskFree) / reading.DiskTotal,
                2, Lilac, $"可用 {reading.DiskFree / gib:F1} GiB");
        }
        Chip(g, "应用与组件用量  ›", 8, H - 29, W - 16, "details");
    }

    private const string Consent = "MET-2026-11-05";
    private const int Hour = 3600000;
    private (double Lat, double Lon)? place;
    private CancellationTokenSource? weatherRequest;
    private long retryAt;
    private Forecast[]? forecast;
    private bool stale;
    internal sealed record Forecast(long At, double Temp, string Code, double? Wind, double? Humidity);

    internal static (double Lat, double Lon)? AuthorizedPlace(JsonObject? data)
    {
        if ((string?)data?["consent"] != Consent || (double?)data?["lat"] is not double lat ||
            (double?)data?["lon"] is not double lon || Math.Abs(lat) > 90 || Math.Abs(lon) > 180 ||
            Math.Round(lat, 4) != lat || Math.Round(lon, 4) != lon) return null;
        return (lat, lon);
    }

    private void ReadPlace()
    {
        var next = AuthorizedPlace(store!.Current);
        if (next == place) return;
        place = next;
        CancelWeather();
        forecast = null;
        retryAt = 0;
    }

    private void CancelWeather()
    {
        var request = weatherRequest;
        weatherRequest = null;
        request?.Cancel();
    }

    internal static bool CanRequest(Uri root, string? token) => root.IsAbsoluteUri && root.Scheme == "http" &&
        root.Host == "127.0.0.1" && root.UserInfo == "" && root.Query == "" && root.Fragment == "" &&
        root.AbsolutePath == "/" && token is { Length: 64 } && token.All(c => char.IsAsciiHexDigitLower(c));

    internal static (Forecast[] Rows, long Next, bool Stale) DecodeWeather(byte[] bytes)
    {
        using var doc = JsonDocument.Parse(bytes, new() { MaxDepth = 6, AllowDuplicateProperties = false });
        var data = doc.RootElement;
        var next = data.GetProperty("next").GetInt64();
        var rows = data.GetProperty("rows");
        if (rows.GetArrayLength() > 72) throw new InvalidDataException();
        var output = new Forecast[rows.GetArrayLength()];
        int i = 0;
        long last = 0;
        foreach (var row in rows.EnumerateArray())
        {
            var at = row.GetProperty("t").GetInt64();
            var temp = row.GetProperty("temp").GetDouble();
            if (at <= last || at > 253402300799999 || temp is < -110 or > 90) throw new InvalidDataException();
            output[i++] = new(at, temp, row.GetProperty("code").GetString() ?? "",
                row.TryGetProperty("wind", out var wind) && wind.ValueKind == JsonValueKind.Number ? wind.GetDouble() : null,
                row.TryGetProperty("humidity", out var hum) && hum.ValueKind == JsonValueKind.Number ? hum.GetDouble() : null);
            last = at;
        }
        return (output, next, data.TryGetProperty("reason", out var reason) && !string.IsNullOrEmpty(reason.GetString()));
    }

    internal Func<Control, Task<(Uri Site, string Key)>>? WeatherService = null;
    private async void RefreshForecast()
    {
        if (weatherRequest != null || WeatherService == null && !CanRequest(root, token)) return;
        if (retryAt <= Now)
        {
            // The desktop bridge is the only network destination, and its
            // consent must still exist on disk at request time.
            Reload();
            if (unreadable || place is not { } target) return;
            using var cancel = weatherRequest = new CancellationTokenSource();
            try
            {
                using var lease = new Control();
                var (host, key) = WeatherService == null ? (root, token) : await WeatherService(lease);
                cancel.Token.ThrowIfCancellationRequested();
                if (!CanRequest(host, key)) throw new IOException();
                using var client = new HttpClient(new HttpClientHandler
                    { UseProxy = false, UseCookies = false, AllowAutoRedirect = false })
                    { Timeout = TimeSpan.FromSeconds(14), MaxResponseContentBufferSize = 32768 };
                using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(host, "/api/weather"));
                request.Headers.Add("Origin", host.GetLeftPart(UriPartial.Authority));
                request.Headers.Add("X-Xiyu-Weather", key);
                request.Content = new ByteArrayContent(JsonSerializer.SerializeToUtf8Bytes(new { consent = Consent, lat = target.Lat, lon = target.Lon }));
                request.Content.Headers.ContentType = new("application/json");
                using var reply = await client.SendAsync(request, cancel.Token);
                var bytes = await reply.EnsureSuccessStatusCode().Content.ReadAsByteArrayAsync(cancel.Token);
                if (!running || weatherRequest != cancel) return;
                (forecast, retryAt, stale) = DecodeWeather(bytes);
                retryAt = Math.Clamp(retryAt, Now + 1500, Now + 86400000);
            }
            catch (Exception ex) when (DataError(ex) || ex is OperationCanceledException or HttpRequestException or KeyNotFoundException)
            {
                if (!running || weatherRequest != cancel) return;
                stale = true;
                retryAt = Now + 300000;
            }
            finally { if (weatherRequest == cancel) weatherRequest = null; }
        }
        if (!running || place == null) return;
        long now = Now;
        Schedule(Math.Min(retryAt - now, Hour - now % Hour + 100));
        Invalidate();
    }

    private static string Condition(string code)
    {
        if (code.Contains("thunder")) return "雷雨";
        if (code.Contains("sleet")) return "雨夹雪";
        if (code.Contains("snow")) return "有雪";
        if (code.Contains("rain")) return code.Contains("heavy") ? "大雨" : code.Contains("light") ? "小雨" : "有雨";
        if (code.Contains("fog")) return "有雾";
        if (code.StartsWith("cloudy", StringComparison.Ordinal)) return "阴";
        if (code.StartsWith("clearsky", StringComparison.Ordinal)) return "晴";
        return code.Contains("partlycloudy") || code.Contains("fair") ? "多云" : "预报";
    }

    private void DrawWeather(Graphics g)
    {
        if (place == null) { Message(g, "尚未授权天气数据", "设置地点"); return; }
        if (WeatherService == null && !CanRequest(root, token)) { Message(g, "天气服务不可用", "查看设置"); return; }
        long now = Now;
        var current = forecast?.LastOrDefault(row => row.At <= now && now - row.At < Hour);
        if (current == null)
        {
            Message(g, weatherRequest != null ? "正在读取天气…" : "当前时段暂无预报", "查看设置");
            return;
        }
        TextAt(g, $"{current.Temp:0}°", 12, 1, 100, 44, Blue, figure);
        TextAt(g, Condition(current.Code), 113, 3, W - 183, 36, Ink, strong);
        Chip(g, "地点", W - 60, 8, 52, "details");
        if (current.Humidity != null && current.Wind != null)
            TextAt(g, $"湿度 {current.Humidity:0}%   ·   风速 {current.Wind:F1} m/s", 12, 43, W - 24, 24, Quiet, small);
        if (H >= 144)
        {
            int w = (W - 16) / 4, y = (H - 144) / 2 + 70;
            for (int i = 0; i < 4; i++)
            {
                var next = forecast!.FirstOrDefault(row => row.At == current.At + (i + 1) * 3L * Hour);
                if (next == null) continue;
                int x = 8 + i * w;
                Fill(g, x, y, w - 3, 46, Panel);
                Center(g, DateTimeOffset.FromUnixTimeMilliseconds(next.At).ToLocalTime().ToString("HH:mm"), x, y, w - 3, 22, Quiet, small);
                Center(g, $"{next.Temp:0}°", x, y + 22, w - 3, 22, Ink, strong);
            }
        }
        Center(g, (stale ? "缓存 · " : "") + "MET Norway · CC BY 4.0", 4, H - 24, W - 8, 20, Quiet, small);
    }

    // Only aggregate the local projections. Do not retain diary or learning
    // content on the pinned desktop. Editing and conflict handling stay in
    // the existing full editor.
    private int total, todayCount, monthCount;
    private bool personalError;
    private bool Diary => id.StartsWith("moyi", StringComparison.Ordinal);

    private void ReadPersonal()
    {
        total = todayCount = monthCount = 0;
        personalError = false;
        try
        {
            string kind = Diary ? "moyi" : "kmp";
            var text = settings.LoadPersonal(JsonSerializer.SerializeToElement(new { kind }));
            if (text == null) return;
            using var doc = JsonDocument.Parse(text);
            var entries = doc.RootElement.GetProperty(Diary ? "entries" : "cards");
            string today = Iso(Today);
            var dates = new HashSet<string>();
            foreach (var entry in entries.EnumerateArray())
            {
                total++;
                if (Diary)
                {
                    var stamp = entry.GetProperty("at").GetString();
                    if (stamp is not { Length: >= 10 }) throw new InvalidDataException();
                    if (stamp.StartsWith(today, StringComparison.Ordinal)) todayCount++;
                    if (stamp.AsSpan(0, 7).SequenceEqual(today.AsSpan(0, 7))) dates.Add(stamp[..10]);
                }
                else
                {
                    if (string.CompareOrdinal(entry.GetProperty("due").GetString(), today) <= 0) todayCount++;
                    if (entry.GetProperty("last").GetString() == today) monthCount++;
                }
            }
            if (Diary) monthCount = dates.Count;
        }
        catch (Exception ex) when (DataError(ex) || ex is KeyNotFoundException) { personalError = true; }
    }

    private void DrawPersonal(Graphics g)
    {
        if (personalError) { Message(g, "本机记录暂不可用", "重新读取", "reload"); return; }
        TextAt(g, Diary ? "今日记录" : "待复习", 12, 0, W - 100, 25, Diary ? Amber : Lilac, strong);
        Chip(g, "刷新", W - 56, 0, 48, "reload");
        TextAt(g, todayCount.ToString(), 12, H / 2 - 26, W / 2 - 12, 44, Ink, figure);
        TextAt(g, Diary ? $"本月 {monthCount} 天" : $"今日已学 {monthCount} 张", W / 2, H / 2 - 27, W / 2 - 8, 23, Ink, small);
        TextAt(g, Diary ? $"共 {total} 篇" : $"共 {total} 张", W / 2, H / 2 - 6, W / 2 - 8, 23, Quiet, small);
        Chip(g, Diary ? "打开日记" : "打开卡盒", 8, H - 30, W - 16, "details", h: 26);
    }
}
