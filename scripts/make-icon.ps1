# Draw the Resume Builder icons used by the desktop shortcuts.
#
# Two outputs:
#   ResumeBuilder.ico            multi-size icon for the .lnk shortcuts
#   ResumeBuilder-Shortcut.svg   the same mark as a vector, for the repo/README
#
# The mark is the app's own: brand indigo (#3c2bd9) rounded tile with the document glyph used
# in the sidebar. Windows selects an image per context — 16px in the taskbar up to 256px in
# large-icon view — so every size is drawn at its own resolution rather than scaled by the
# shell, which keeps small variants crisp.
#
# Usage:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\make-icon.ps1 -OutDir <folder>

param([string]$OutDir = "$PSScriptRoot\..\desktop")

Add-Type -AssemblyName System.Drawing

$brand = [System.Drawing.Color]::FromArgb(60, 43, 217)      # #3c2bd9, the app's --brand
$white = [System.Drawing.Color]::White
$sizes = @(16, 24, 32, 48, 64, 128, 256)

function New-IconBitmap([int]$size) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.Clear([System.Drawing.Color]::Transparent)

  # Rounded tile. The radius is proportional so it looks the same at every size.
  $radius = [double]$size * 0.22
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $radius * 2
  $w = $size - 1
  $path.AddArc(0, 0, $d, $d, 180, 90)
  $path.AddArc($w - $d, 0, $d, $d, 270, 90)
  $path.AddArc($w - $d, $w - $d, $d, $d, 0, 90)
  $path.AddArc(0, $w - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  $brush = New-Object System.Drawing.SolidBrush($brand)
  $g.FillPath($brush, $path)

  # Document glyph from the sidebar: a page with a folded corner and two text rules, drawn
  # into a 24x24 box scaled to this size and centred.
  $scale = [double]$size * 0.62 / 24.0
  $offX = ([double]$size - 24.0 * $scale) / 2.0
  $offY = $offX
  $penW = [Math]::Max(1.2, 1.9 * $scale)
  $pen = New-Object System.Drawing.Pen($white, $penW)
  $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $pen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round

  function P([double]$x, [double]$y) {
    New-Object System.Drawing.PointF(($offX + $x * $scale), ($offY + $y * $scale))
  }

  # Page outline with the folded corner.
  $page = New-Object System.Drawing.Drawing2D.GraphicsPath
  $page.AddLine((P 6 3.5), (P 14.5 3.5))
  $page.AddLine((P 14.5 3.5), (P 19 8))
  $page.AddLine((P 19 8), (P 19 20.5))
  $page.AddLine((P 19 20.5), (P 6 20.5))
  $page.CloseFigure()
  $g.DrawPath($pen, $page)
  # The fold.
  $g.DrawLine($pen, (P 14.5 3.5), (P 14.5 8))
  $g.DrawLine($pen, (P 14.5 8), (P 19 8))
  # Text rules.
  $g.DrawLine($pen, (P 9 13), (P 16 13))
  $g.DrawLine($pen, (P 9 16.5), (P 13.5 16.5))

  $pen.Dispose(); $path.Dispose(); $brush.Dispose(); $g.Dispose()
  return $bmp
}

# ---- multi-size .ico --------------------------------------------------------
# The ICO container is assembled by hand so each size keeps its own bitmap; Bitmap.Save on an
# Icon would flatten it to a single resolution.
$pngs = @()
foreach ($s in $sizes) {
  $bmp = New-IconBitmap $s
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $pngs += , @{ Size = $s; Bytes = $ms.ToArray() }
  $ms.Dispose(); $bmp.Dispose()
}

$icoPath = Join-Path $OutDir "ResumeBuilder.ico"
$fs = [System.IO.File]::Create($icoPath)
$bw = New-Object System.IO.BinaryWriter($fs)
$bw.Write([UInt16]0)                 # reserved
$bw.Write([UInt16]1)                 # type: icon
$bw.Write([UInt16]$pngs.Count)       # image count

$offset = 6 + 16 * $pngs.Count
foreach ($p in $pngs) {
  $s = $p.Size
  # 256 is encoded as 0 in the directory; that is how the format marks it.
  $bw.Write([Byte]($(if ($s -ge 256) { 0 } else { $s })))
  $bw.Write([Byte]($(if ($s -ge 256) { 0 } else { $s })))
  $bw.Write([Byte]0)                 # palette colours
  $bw.Write([Byte]0)                 # reserved
  $bw.Write([UInt16]1)               # colour planes
  $bw.Write([UInt16]32)              # bits per pixel
  $bw.Write([UInt32]$p.Bytes.Length) # payload size
  $bw.Write([UInt32]$offset)         # payload offset
  $offset += $p.Bytes.Length
}
foreach ($p in $pngs) { $bw.Write($p.Bytes) }
$bw.Flush(); $bw.Dispose(); $fs.Dispose()

# ---- vector version ---------------------------------------------------------
$svg = @'
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48" role="img" aria-label="Resume Builder">
  <rect width="48" height="48" rx="10.5" fill="#3c2bd9"/>
  <g fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
    <path d="M15 9h12l5 5v16H15z"/>
    <path d="M27 9v5h5"/>
    <path d="M19 22h10"/>
    <path d="M19 27h6.5"/>
  </g>
</svg>
'@
$svgPath = Join-Path $OutDir "ResumeBuilder-Shortcut.svg"
Set-Content -Path $svgPath -Value $svg -Encoding UTF8

Write-Output "Wrote $icoPath ($($pngs.Count) sizes: $($sizes -join ', '))"
Write-Output "Wrote $svgPath"
