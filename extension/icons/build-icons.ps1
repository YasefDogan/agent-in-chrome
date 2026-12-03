Add-Type -AssemblyName System.Drawing

function New-RoundedPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
  $p = [System.Drawing.Drawing2D.GraphicsPath]::new()
  $d = $r * 2
  $p.AddArc($x, $y, $d, $d, 180, 90)
  $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $p.CloseFigure()
  return $p
}

$dir = $PSScriptRoot
foreach ($size in 16, 48, 128) {
  $bitmap = [System.Drawing.Bitmap]::new($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $graphics.ScaleTransform($size / 128.0, $size / 128.0)

  $tile = New-RoundedPath 3 3 122 122 34
  $tileBrush = [System.Drawing.Drawing2D.LinearGradientBrush]::new(
    [System.Drawing.Point]::new(12, 8), [System.Drawing.Point]::new(116, 120),
    [System.Drawing.Color]::FromArgb(255, 16, 39, 71), [System.Drawing.Color]::FromArgb(255, 7, 17, 31))
  $graphics.FillPath($tileBrush, $tile)
  $graphics.DrawPath([System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(125, 91, 215, 255), 1.5), $tile)

  $window = New-RoundedPath 19 27 90 74 14
  $glass = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(230, 10, 38, 65))
  $graphics.FillPath($glass, $window)
  $graphics.DrawPath([System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(220, 108, 220, 255), 2), $window)
  $graphics.DrawLine([System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(125, 108, 220, 255), 2), 20, 45, 108, 45)
  foreach ($x in 30, 39, 48) {
    $color = if ($x -eq 30) { [System.Drawing.Color]::FromArgb(255, 140, 236, 255) } else { [System.Drawing.Color]::FromArgb(205, 112, 202, 255) }
    $graphics.FillEllipse([System.Drawing.SolidBrush]::new($color), $x - 2.5, 33.5, 5, 5)
  }
  $graphics.DrawArc([System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(125, 84, 216, 255), 1.6), 35, 44, 60, 48, 205, 270)

  $spark = [System.Drawing.Drawing2D.GraphicsPath]::new()
  $sparkPoints = [System.Drawing.PointF[]]@(
    [System.Drawing.PointF]::new(64, 49), [System.Drawing.PointF]::new(69, 64),
    [System.Drawing.PointF]::new(84, 69), [System.Drawing.PointF]::new(69, 74),
    [System.Drawing.PointF]::new(64, 89), [System.Drawing.PointF]::new(59, 74),
    [System.Drawing.PointF]::new(44, 69), [System.Drawing.PointF]::new(59, 64))
  $spark.AddPolygon($sparkPoints)
  $sparkBrush = [System.Drawing.Drawing2D.LinearGradientBrush]::new(
    [System.Drawing.Point]::new(48, 48), [System.Drawing.Point]::new(81, 88),
    [System.Drawing.Color]::FromArgb(255, 198, 247, 255), [System.Drawing.Color]::FromArgb(255, 67, 135, 255))
  $graphics.FillPath($sparkBrush, $spark)
  $graphics.FillEllipse([System.Drawing.SolidBrush]::new([System.Drawing.Color]::White), 60.2, 65.2, 7.6, 7.6)

  $bitmap.Save((Join-Path $dir "icon$size.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $graphics.Dispose(); $bitmap.Dispose(); $tile.Dispose(); $window.Dispose(); $spark.Dispose()
  $tileBrush.Dispose(); $glass.Dispose(); $sparkBrush.Dispose()
}
