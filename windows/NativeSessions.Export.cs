using System.IO.Compression;
using System.Text;
using System.Text.Json;

namespace XiyuDesk;

internal sealed partial class NativeSessions
{
    private sealed partial class LocalIndex
    {
        // Exports may omit the final newline, version and physical ID.
        // Keep full visible messages, including long untruncated text, but
        // never save provider input or attachments with the projected archive.
        internal static MemoryStream ProjectExport(Stream source, CancellationToken token)
        {
            var projection = new Projection(true, export: true);
            long remaining = source.Length;
            Require(remaining is > 0 and <= LogLimit);
            var buffer = new byte[Math.Min(65536, (int)remaining)];
            int tail = 0, lines = 0;
            bool header = false;
            while (remaining > 0)
            {
                token.ThrowIfCancellationRequested();
                if (tail == buffer.Length) Array.Resize(ref buffer, Math.Min(LogLimit, tail * 2));
                int length = source.Read(buffer.AsSpan(tail, (int)Math.Min(buffer.Length - tail, remaining)));
                Require(length > 0);
                remaining -= length;
                int used = tail + length, pos = 0;
                while (pos < used)
                {
                    int end = Array.IndexOf(buffer, (byte)10, pos, used - pos);
                    if (end < 0 && remaining > 0) break;
                    if (end < 0) end = used;
                    var line = buffer.AsMemory(pos, end - pos);
                    pos = end + 1;
                    if (!header && line.Span.StartsWith(Encoding.UTF8.Preamble)) line = line[3..];
                    if (line.Span.IndexOfAnyExcept((byte)32, (byte)13, (byte)9) < 0)
                    {
                        if (header) lines++;
                        continue;
                    }
                    Require(++lines <= 20000 && System.Text.Unicode.Utf8.IsValid(line.Span));
                    using var row = JsonDocument.Parse(line, Strict);
                    if (!header)
                    {
                        Require(Text(row.RootElement, "type") == "session" && !Hidden(row.RootElement));
                        header = true;
                    }
                    else projection.Add(row.RootElement);
                }
                tail = Math.Max(0, used - pos);
                if (tail > 0 && pos > 0) Buffer.BlockCopy(buffer, pos, buffer, 0, tail);
            }
            var (project, history) = projection.Finish("", "", "", 0, false);
            if (project == null || history == null) throw new InvalidDataException();
            var result = new MemoryStream();
            using (var gzip = new GZipStream(result, CompressionLevel.Fastest, true))
            using (var json = new Utf8JsonWriter(gzip, new JsonWriterOptions {
                Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping }))
            {
                json.WriteStartObject();
                json.WritePropertyName("project");
                JsonSerializer.Serialize(json, project with { Model = "DSH" }, Json);
                json.WriteStartObject("detail");
                json.WriteString("summary", history.Events.Any(x => x.Kind == "ai") ? "" : history.Summary);
                json.WritePropertyName("rounds");
                JsonSerializer.Serialize(json, history.Rounds, Json);
                json.WriteStartArray("nodes");
                foreach (var node in history.Nodes)
                {
                    json.WriteStartArray();
                    json.WriteStringValue(node.Title);
                    json.WriteStringValue(node.Icon);
                    json.WriteNumberValue(node.State);
                    json.WriteStringValue(node.Status);
                    json.WriteStringValue(Prefix(node.Body, 512));
                    json.WriteEndArray();
                }
                json.WriteEndArray();
                json.WriteStartArray("events");
                foreach (var row in history.Events)
                {
                    token.ThrowIfCancellationRequested();
                    json.WriteStartArray();
                    json.WriteStringValue(row.Time);
                    json.WriteStringValue(row.Kind);
                    json.WriteNumberValue(row.Node);
                    json.WriteStringValue(row.Body);
                    json.WriteStringValue(row.Hint);
                    json.WriteStringValue(row.Output);
                    json.WriteEndArray();
                    if (json.BytesPending > 32768) json.Flush();
                }
                json.WriteEndArray();
                json.WriteEndObject();
                json.WriteEndObject();
            }
            result.Position = 0;
            return result;
        }
    }
}
