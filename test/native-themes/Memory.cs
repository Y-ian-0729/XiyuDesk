using System.Runtime.InteropServices;
using System.IO.Compression;
using System.Buffers.Binary;

namespace XiyuDesk;

// Generate a synthetic PNG a row at a time. Neither the fixture nor the
// destination contains a full-size drawing surface.
internal static class NativeThemeMemory
{
    [StructLayout(LayoutKind.Sequential)]
    private struct Counters
    {
        public int Size;
        public uint Faults;
        public nuint PeakSet, WorkingSet, PeakPaged, Paged, PeakNonpaged, Nonpaged, Pagefile,
            PeakPagefile, PrivateBytes, PrivateSet;
        public ulong Shared;
    }
    [DllImport("kernel32.dll")] private static extern bool K32GetProcessMemoryInfo(nint process,ref Counters result,int size);

    private static byte[] Fixture(int w, int h)
    {
        using var png = new MemoryStream();
        png.Write([137,80,78,71,13,10,26,10]);
        void Chunk(ReadOnlySpan<byte> type, ReadOnlySpan<byte> data)
        {
            Span<byte> n = stackalloc byte[4];
            BinaryPrimitives.WriteInt32BigEndian(n,data.Length);
            png.Write(n);
            png.Write(type);
            png.Write(data);
            uint crc = uint.MaxValue;
            foreach (var b in png.GetBuffer().AsSpan((int)png.Length - data.Length - 4, data.Length + 4))
            {
                crc ^= b;
                for (int i = 0; i < 8; ++i) crc = (crc & 1) == 0 ? crc >> 1 : (crc >> 1) ^ 0xedb88320;
            }
            BinaryPrimitives.WriteUInt32BigEndian(n,~crc);
            png.Write(n);
        }
        Span<byte> dims = stackalloc byte[13];
        dims.Clear();
        BinaryPrimitives.WriteInt32BigEndian(dims, w);
        BinaryPrimitives.WriteInt32BigEndian(dims[4..],h);
        dims[8] = 8;
        dims[9] = 2;
        Chunk("IHDR"u8,dims);
        using var pixels = new MemoryStream();
        using (var zlib = new ZLibStream(pixels, CompressionLevel.Fastest,true))
        {
            var scanline = new byte[w*3+1];
            for (int i = 0; i < h; ++i) zlib.Write(scanline);
        }
        Chunk("IDAT"u8,pixels.ToArray());
        Chunk("IEND"u8,[]);
        return png.ToArray();
    }

    internal static async Task Run()
    {
        static void Report(string label)
        {
            Counters result = new() { Size = Marshal.SizeOf<Counters>() };
            if (!K32GetProcessMemoryInfo(-1, ref result, result.Size)) throw new Exception();
            Console.WriteLine($"{label}  private WS {result.PrivateSet/1048576d:F2}, commit {result.PrivateBytes/1048576d:F2}, peak commit {result.PeakPagefile/1048576d:F2} MiB");
        }
        var bytes = Fixture(7680,4096);
        using var band = new Bitmap(3840,64);
        using var g = Graphics.FromImage(band);
        g.TranslateTransform(0,-2096);
        var frame = new Rectangle(0,0,3840,2160);
        var clip = new Rectangle(0,2096,3840,64);
        int[] look = [..NativeLook.Standard];
        Report("Before");
        for (int i = 0; i < 480; ++i)
        {
            look[1] = i % 4;
            NativeBackdrop.Paint(g,frame,clip,look,null,i*40);
        }
        Report("480 animated bands");
        using var picture = await Task.Run(() => NativeWall.Decode(bytes));
        Report("7680x4096 PNG decoded");
        for (int i = 0; i < 36; ++i) NativeBackdrop.Paint(g,frame,clip,look,picture);
        Report("4K photo bands");
    }
}
