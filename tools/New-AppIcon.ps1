# Regenerate the seven native Windows icon frames. No external images or fonts.
[CmdletBinding()]
param([string]$OutputPath)
if (!$OutputPath) { $OutputPath = Join-Path $PSScriptRoot '..\windows\XiyuDesk.ico' }

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

function New-XiyuGradient([int]$Top, [int]$Bottom, [float]$Angle) {
    $box = [Drawing.RectangleF]::new(0, 0, 256, 256)
    return [Drawing.Drawing2D.LinearGradientBrush]::new($box,
        [Drawing.Color]::FromArgb(255, ($Top -shr 16), (($Top -shr 8) -band 255), ($Top -band 255)),
        [Drawing.Color]::FromArgb(255, ($Bottom -shr 16), (($Bottom -shr 8) -band 255), ($Bottom -band 255)),
        $Angle)
}

function New-XiyuFrame([int]$Size) {
    # Supersample the vector art. Slightly increase the stroke weights at tray sizes.
    $large = [Drawing.Bitmap]::new(1024, 1024)
    $small = [Drawing.Bitmap]::new($Size, $Size)
    $g = [Drawing.Graphics]::FromImage($large)
    $down = [Drawing.Graphics]::FromImage($small)
    $png = [IO.MemoryStream]::new()
    $tile = [Drawing.Drawing2D.GraphicsPath]::new()
    $island = [Drawing.Drawing2D.GraphicsPath]::new()
    $face = [Drawing.Drawing2D.GraphicsPath]::new()
    $sky = New-XiyuGradient 0x1b4f70 0x07152c 58
    $ridge = New-XiyuGradient 0xeaffff 0x60f1d2 90
    $slope = New-XiyuGradient 0x60e5dc 0x2588da 28
    $sun = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(255, 220, 157))
    $rim = [Drawing.Pen]::new([Drawing.Color]::FromArgb(70, 136, 218, 255), 2.0)
    try {
        $g.SmoothingMode = 'AntiAlias'
        $g.ScaleTransform(4, 4)
        $tile.AddBezier(128, 5, 50, 5, 5, 1, 5, 87)
        $tile.AddLine(5, 87, 5, 169)
        $tile.AddBezier(5, 169, 5, 255, 50, 251, 128, 251)
        $tile.AddBezier(128, 251, 206, 251, 251, 255, 251, 169)
        $tile.AddLine(251, 169, 251, 87)
        $tile.AddBezier(251, 87, 251, 1, 206, 5, 128, 5)
        $tile.CloseFigure()
        $g.FillPath($sky, $tile)
        $g.DrawPath($rim, $tile)

        $g.FillEllipse($sun, 54, 62, 34, 34)
        $island.AddBezier(75, 118, 105, 99, 118, 53, 141, 53)
        $island.AddBezier(141, 53, 162, 53, 176, 99, 203, 112)
        $island.AddBezier(203, 112, 180, 111, 164, 94, 136, 94)
        $island.AddBezier(136, 94, 108, 94, 99, 110, 75, 118)
        $island.CloseFigure()
        $g.FillPath($ridge, $island)
        if ($Size -ge 32) {
            $face.AddBezier(141, 53, 162, 53, 176, 99, 203, 112)
            $face.AddBezier(203, 112, 180, 111, 164, 94, 136, 94)
            $face.AddLine(136, 94, 153, 83)
            $face.AddLine(153, 83, 141, 53)
            $g.FillPath($slope, $face)
        }

        # Three crests echo the workbench mark: mint, sky blue and periwinkle.
        $weight = if ($Size -le 24) { 22.0 } else { 18.0 }
        $colors = @(0x69f2d7, 0x5fcaff, 0xa595ff)
        for ($i = 0; $i -lt $colors.Count; $i++) {
            $wave = [Drawing.Drawing2D.GraphicsPath]::new()
            $paint = New-XiyuGradient $colors[$i] ($colors[$i] + 0x140000) 0
            $pen = [Drawing.Pen]::new($paint, $weight)
            try {
                $offset = $i * 34
                $wave.AddBezier(45, (149 + $offset), 88, (149 + $offset), 96, (115 + $offset), 136, (115 + $offset))
                $wave.AddBezier(136, (115 + $offset), 169, (115 + $offset), 179, (133 + $offset), 211, (133 + $offset))
                $pen.StartCap = $pen.EndCap = 'Round'
                $g.DrawPath($pen, $wave)
            }
            finally { $pen.Dispose(); $paint.Dispose(); $wave.Dispose() }
        }
        $down.InterpolationMode = 'HighQualityBicubic'
        $down.PixelOffsetMode = 'HighQuality'
        $down.CompositingMode = 'SourceCopy'
        $down.DrawImage($large, [Drawing.Rectangle]::new(0, 0, $Size, $Size))
        $small.Save($png, [Drawing.Imaging.ImageFormat]::Png)
        return ,$png.ToArray()
    }
    finally {
        foreach ($item in @($rim,$sun,$slope,$ridge,$sky,$face,$island,$tile,$png,$g,$down,$small,$large)) {
            $item.Dispose()
        }
    }
}

$sizes = @(16, 24, 32, 48, 64, 128, 256)
$frames = foreach ($size in $sizes) { New-XiyuFrame $size }
$buffer = [IO.MemoryStream]::new()
$writer = [IO.BinaryWriter]::new($buffer)
try {
    $writer.Write([uint16]0)
    $writer.Write([uint16]1)
    $writer.Write([uint16]$sizes.Count)
    $offset = 6 + 16 * $sizes.Count
    for ($i = 0; $i -lt $sizes.Count; $i++) {
        $side = [byte]($sizes[$i] % 256)
        $writer.Write($side)
        $writer.Write($side)
        $writer.Write([uint16]0)
        $writer.Write([uint16]1)
        $writer.Write([uint16]32)
        $writer.Write([uint32]$frames[$i].Length)
        $writer.Write([uint32]$offset)
        $offset += $frames[$i].Length
    }
    foreach ($bytes in $frames) { $writer.Write([byte[]]$bytes) }
    [IO.File]::WriteAllBytes($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath),
        $buffer.ToArray())
}
finally { $writer.Dispose(); $buffer.Dispose() }
