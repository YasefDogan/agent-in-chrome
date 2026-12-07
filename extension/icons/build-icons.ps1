Add-Type -AssemblyName System.Drawing

# Agent in Chrome brand mark: blue gradient tile, white chat bubble, blue spark.
# Geometry mirrors extension/icons/agent-in-chrome.svg (128x128 grid).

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

  # tile
  $tile = New-RoundedPath 3 3 122 122 34
  $tileBrush = [System.Drawing.Drawing2D.LinearGradientBrush]::new(
    [System.Drawing.Point]::new(12, 8), [System.Drawing.Point]::new(116, 120),
    [System.Drawing.Color]::FromArgb(255, 59, 130, 246), [System.Drawing.Color]::FromArgb(255, 30, 64, 175))
  $graphics.FillPath($tileBrush, $tile)
  $graphics.DrawPath([System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(72, 255, 255, 255), 1.5), $tile)

  # chat bubble + tail
  $bubble = New-RoundedPath 26 32 76 50 15
  $white = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::White)
  $graphics.FillPath($white, $bubble)
  $tail = [System.Drawing.Drawing2D.GraphicsPath]::new()
  $tail.AddPolygon([System.Drawing.PointF[]]@(
    [System.Drawing.PointF]::new(46, 74), [System.Drawing.PointF]::new(64, 74), [System.Drawing.PointF]::new(40, 99)))
  $graphics.FillPath($white, $tail)

  # spark (four-point star, bezier curves)
  $spark = [System.Drawing.Drawing2D.GraphicsPath]::new()
  $spark.AddBezier(
    [System.Drawing.PointF]::new(64, 39), [System.Drawing.PointF]::new(66, 51),
    [System.Drawing.PointF]::new(71, 55), [System.Drawing.PointF]::new(82, 57))
  $spark.AddBezier(
    [System.Drawing.PointF]::new(82, 57), [System.Drawing.PointF]::new(71, 59),
    [System.Drawing.PointF]::new(66, 63), [System.Drawing.PointF]::new(64, 75))
  $spark.AddBezier(
    [System.Drawing.PointF]::new(64, 75), [System.Drawing.PointF]::new(62, 63),
    [System.Drawing.PointF]::new(57, 59), [System.Drawing.PointF]::new(46, 57))
  $spark.AddBezier(
    [System.Drawing.PointF]::new(46, 57), [System.Drawing.PointF]::new(57, 55),
    [System.Drawing.PointF]::new(62, 51), [System.Drawing.PointF]::new(64, 39))
  $spark.CloseFigure()
  $sparkBrush = [System.Drawing.Drawing2D.LinearGradientBrush]::new(
    [System.Drawing.Point]::new(46, 39), [System.Drawing.Point]::new(82, 75),
    [System.Drawing.Color]::FromArgb(255, 96, 165, 250), [System.Drawing.Color]::FromArgb(255, 29, 78, 216))
  $graphics.FillPath($sparkBrush, $spark)

  $bitmap.Save((Join-Path $dir "icon$size.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $graphics.Dispose(); $bitmap.Dispose(); $tile.Dispose(); $bubble.Dispose(); $tail.Dispose(); $spark.Dispose()
  $tileBrush.Dispose(); $white.Dispose(); $sparkBrush.Dispose()
}