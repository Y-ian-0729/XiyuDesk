using System.Buffers.Binary;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Nodes;
using Windows.Graphics.Imaging;

namespace XiyuDesk;

internal sealed record NativeWall(string? Revision, string? File, byte[]? Data, string? Type)
{
    internal const int MaxBytes = 8 * 1024 * 1024;
    internal static readonly NativeWall Empty = new(null, null, null, null);
    internal static void Check(bool ok)
    {
        if (!ok) throw new InvalidDataException("无效的主题或壁纸数据。");
    }

    internal static byte[] ReadLocal(string file, int max)
    {
        using var handle = DesktopOrganizer.PinLocalData(file);
        using var stream = new FileStream(handle, FileAccess.Read);
        Check(stream.Length > 0 && stream.Length <= max);
        var bytes = GC.AllocateUninitializedArray<byte>((int)stream.Length);
        stream.ReadExactly(bytes);
        return bytes;
    }

    // Check dimensions, static container, and JPEG segment bounds BEFORE a
    // decoder sees an imported picture. Shared themes only accept small JPEGs.
    internal static (int Width, int Height, string Type) Header(byte[] data, bool shared = false)
    {
        Check(data.Length is > 32 and <= MaxBytes);
        static int Word(byte[] b, int i) => BinaryPrimitives.ReadUInt16BigEndian(b.AsSpan(i));
        static int Long(byte[] b, int i) => BinaryPrimitives.ReadInt32BigEndian(b.AsSpan(i));
        int width = 0, height = 0;
        bool frame = false;
        string type;
        if (Word(data, 0) == 0xffd8)
        {
            type = "image/jpeg";
            Check(Word(data, data.Length - 2) == 0xffd9);
            bool scan = false;
            for (int i = 2; i + 9 < data.Length;)
            {
                int mark = Word(data, i), size = Word(data, i + 2);
                Check(data[i] == 255 && size >= 2 && size <= data.Length - i - 2);
                if (mark == 0xffda)
                {
                    scan = frame && size == 6 + 2 * data[i + 4] && data[i + 4] > 0 && i + size + 4 < data.Length;
                    break;
                }
                if (mark is 0xffc0 or 0xffc1 or 0xffc2)
                {
                    Check(!frame && size == 8 + 3 * data[i + 9] && data[i + 9] is 1 or 3 or 4);
                    frame = true;
                    width = Word(data, i + 7);
                    height = Word(data, i + 5);
                }
                i += size + 2;
            }
            Check(scan);
        }
        else
        {
            type = "image/png";
            Check(!shared && data.AsSpan(0, 8).SequenceEqual(new byte[] {137, 80, 78, 71, 13, 10, 26, 10}));
            for (int i = 8; i + 12 <= data.Length;)
            {
                int size = Long(data, i);
                Check(size >= 0 && size <= data.Length - i - 12);
                var chunk = data.AsSpan(i + 4, 4);
                Check(!chunk.SequenceEqual("acTL"u8) && !chunk.SequenceEqual("fcTL"u8) && !chunk.SequenceEqual("fdAT"u8));
                if (i == 8)
                {
                    Check(chunk.SequenceEqual("IHDR"u8) && size == 13);
                    width = Long(data, i + 8);
                    height = Long(data, i + 12);
                }
                else Check(!chunk.SequenceEqual("IHDR"u8));
                i += size + 12;
                if (chunk.SequenceEqual("IEND"u8))
                {
                    frame = size == 0 && i == data.Length;
                    break;
                }
            }
            Check(frame);
        }
        int limit = shared ? 2560 : 8192;
        Check(width > 0 && width <= limit && height > 0 && height <= limit &&
            (long)width * height <= (shared ? 4_096_000 : 32_000_000));
        return (width, height, type);
    }

    // Let Windows scale while decoding. Never allocate a full-screen bitmap.
    // Cap the shared pixel buffer at ~4 MiB, or less for a thumbnail.
    internal static async Task<Bitmap> Decode(byte[] encoded, int edge = 1440)
    {
        var (w, h, type) = Header(encoded);
        using var bytes = new MemoryStream(encoded, false);
        using var stream = bytes.AsRandomAccessStream();
        var decoder = await BitmapDecoder.CreateAsync(type == "image/png" ?
            BitmapDecoder.PngDecoderId : BitmapDecoder.JpegDecoderId, stream);
        Check(decoder.FrameCount == 1 && decoder.PixelWidth == w && decoder.PixelHeight == h);
        var scale = Math.Min(1d, Math.Min(edge / (double)Math.Max(w, h), Math.Sqrt(1_048_576d / (w * h))));
        var transform = new BitmapTransform
        {
            ScaledWidth = (uint)Math.Max(1, Math.Round(w * scale)),
            ScaledHeight = (uint)Math.Max(1, Math.Round(h * scale)),
            InterpolationMode = BitmapInterpolationMode.Fant
        };
        var result = await decoder.GetPixelDataAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied, transform,
            ExifOrientationMode.RespectExifOrientation, ColorManagementMode.DoNotColorManage);
        var raw = result.DetachPixelData();
        bool swap = decoder.OrientedPixelWidth != w;
        int x = (int)(swap ? transform.ScaledHeight : transform.ScaledWidth);
        int y = (int)(swap ? transform.ScaledWidth : transform.ScaledHeight);
        Check(raw.Length == x * y * 4);
        var bitmap = new Bitmap(x, y, PixelFormat.Format32bppPArgb);
        try
        {
            var target = bitmap.LockBits(new Rectangle(0, 0, x, y), ImageLockMode.WriteOnly, PixelFormat.Format32bppPArgb);
            try { Marshal.Copy(raw, 0, target.Scan0, raw.Length); }
            finally { bitmap.UnlockBits(target); }
            return bitmap;
        }
        catch { bitmap.Dispose(); throw; }
    }

    internal static byte[] Unpack(string text)
    {
        const string prefix = "data:image/jpeg;base64,";
        Check(text.Length <= 1_600_000 && text.StartsWith(prefix, StringComparison.Ordinal) && !text.Any(char.IsWhiteSpace));
        var data = Convert.FromBase64String(text[prefix.Length..]);
        Header(data, true);
        return data;
    }

    // Flatten to a fresh, bounded JPEG without EXIF, GPS, path or source name.
    internal static async Task<string> Export(byte[] encoded)
    {
        using var image = await Decode(encoded, 1366);
        using var target = new MemoryStream();
        image.Save(target, ImageFormat.Jpeg);
        Check(target.Length < 1_199_900);
        return "data:image/jpeg;base64," + Convert.ToBase64String(target.GetBuffer(), 0, (int)target.Length);
    }
}

internal sealed partial class WindowSettings
{
    internal NativeWall Wallpaper(int slot, bool includeImage = true)
    {
        NativeWall.Check(slot is >= 0 and <= 2);
        Validate(background);
        if (!Directory.Exists(directory)) return NativeWall.Empty;
        using var parent = DesktopOrganizer.PinLocalData(directory, true);
        string root = Path.Combine(directory, "media-v1");
        if (!Directory.Exists(root)) return NativeWall.Empty;
        using var folder = DesktopOrganizer.PinLocalData(root, true);
        return ReadWall(root, slot, includeImage);
    }

    private static NativeWall ReadWall(string root, int slot, bool includeImage)
    {
        string path = Path.Combine(root, $"wall{slot}.json");
        if (!ExistsForDocument(path)) return NativeWall.Empty;
        var text = Utf8.GetString(CheckedBytes(path, 8192, 0, null));
        using var data = JsonDocument.Parse(text, new() { AllowDuplicateProperties = false, MaxDepth = 4 });
        var doc = data.RootElement;
        NativeWall.Check(doc.EnumerateObject().All(p => p.Name is "files" or "index" or "position"));
        var files = doc.GetProperty("files");
        if (files.GetArrayLength() == 0) return NativeWall.Empty with { Revision = text };
        NativeWall.Check(files.GetArrayLength() == 1);
        var file = files[0];
        var id = file.GetProperty("id").GetString() ?? "";
        var type = file.GetProperty("type").GetString();
        var n = file.GetProperty("size").GetInt32();
        NativeWall.Check(file.EnumerateObject().Count() == 4 && file.GetProperty("name").GetString() is { Length: > 0 and <= 255 } &&
            n is > 0 and <= NativeWall.MaxBytes && type is "image/png" or "image/jpeg" &&
            Guid.TryParseExact(id, "D", out var guid) && guid.ToString("D") == id && id[14] == '4' && "89ab".Contains(id[19]));
        string name = $"wall{slot}-{id}.bin";
        if (!includeImage) return new(text, name, null, type);
        byte[] photo = NativeWall.ReadLocal(Path.Combine(root, name), n);
        NativeWall.Check(photo.Length == n && NativeWall.Header(photo).Type == type);
        return new(text, name, photo, type);
    }

    // Keep the old image intact until a new immutable blob has been flushed
    // and the existing manifest has been compared and atomically replaced.
    internal NativeWall SetWallpaper(int slot, string? expected, byte[]? data)
    {
        NativeWall.Check(slot is >= 0 and <= 2);
        var type = data == null ? null : NativeWall.Header(data).Type;
        Validate(background);
        Directory.CreateDirectory(directory);
        using var home = DesktopOrganizer.PinLocalData(directory, true);
        var root = Path.Combine(directory, "media-v1");
        Directory.CreateDirectory(root);
        using var folder = DesktopOrganizer.PinLocalData(root, true);
        var old = ReadWall(root, slot, false);
        if (old.Revision != expected) throw new IOException("壁纸已在其他窗口更新。");
        string manifest = Path.Combine(root, $"wall{slot}.json");
        string id = Guid.NewGuid().ToString("D");
        string? blob = data == null ? null : $"wall{slot}-{id}.bin";
        var files = data == null ? Array.Empty<object>() :
            [new { id, name = type == "image/png" ? "wall.png" : "wall.jpg", size = data.Length, type }];
        var bytes = JsonSerializer.SerializeToUtf8Bytes(new { files, index = 0, position = 0 });
        if (blob != null) WriteAtomic(Path.Combine(root, blob), data!, false);
        try { WriteAtomic(manifest, bytes, old.Revision != null); }
        catch
        {
            if (blob != null) RemoveBlob(blob);
            throw;
        }
        if (old.File != null) RemoveBlob(old.File);
        return new(Utf8.GetString(bytes), blob, data, type);

        void RemoveBlob(string name)
        {
            try
            {
                var path = Path.Combine(root, name);
                DesktopOrganizer.PinLocalData(path).Dispose();
                File.Delete(path);
            }
            catch (Exception ex) when (ex is IOException or InvalidDataException or UnauthorizedAccessException) { }
        }
    }
}
