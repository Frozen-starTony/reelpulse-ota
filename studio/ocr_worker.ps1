# ReelPulse Persistent WinRT OCR Worker (local, offline, ~40ms per chat crop)
# Protocol: read image path from stdin -> write single-line JSON {ok, ms, lines:[{t,x,y,w,h}]} to stdout
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
[Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.IRandomAccessStream, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await($op, $type) {
    $t = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op))
    $t.Wait(-1) | Out-Null
    return $t.Result
}

$langTag = if ($args.Count -gt 0 -and $args[0]) { $args[0] } else { 'en-US' }
$engine = $null
try {
    $lang = New-Object Windows.Globalization.Language($langTag)
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
} catch {
    $engine = $null
}
if (-not $engine) {
    try {
        $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    } catch {
        $engine = $null
    }
}

while ($true) {
    $path = [Console]::In.ReadLine()
    if ($null -eq $path) { break }
    $path = $path.Trim()
    if ($path -eq '' -or $path -eq 'QUIT') { break }
    if (-not $engine) {
        $err = @{ ok = $false; error = "Windows OCR language pack not available ($langTag)"; lines = @() }
        [Console]::Out.WriteLine(($err | ConvertTo-Json -Compress -Depth 3))
        [Console]::Out.Flush()
        continue
    }
    try {
        $sw = [System.Diagnostics.Stopwatch]::StartNew()
        $sf = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
        $stream = Await ($sf.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
        $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $bmp = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        $res = Await ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
        $bmp.Dispose()
        $stream.Dispose()
        $sw.Stop()
        $lines = @()
        foreach ($ln in $res.Lines) {
            if ($ln.Words.Count -eq 0) { continue }
            $minX = 99999; $minY = 99999; $maxX = 0; $maxY = 0
            foreach ($wd in $ln.Words) {
                $r = $wd.BoundingRect
                if ($r.X -lt $minX) { $minX = $r.X }
                if ($r.Y -lt $minY) { $minY = $r.Y }
                if (($r.X + $r.Width) -gt $maxX) { $maxX = $r.X + $r.Width }
                if (($r.Y + $r.Height) -gt $maxY) { $maxY = $r.Y + $r.Height }
            }
            $lines += @{ t = $ln.Text; x = [int]$minX; y = [int]$minY; w = [int]($maxX - $minX); h = [int]($maxY - $minY) }
        }
        $payload = @{ ok = $true; ms = [int]$sw.ElapsedMilliseconds; lines = $lines }
        [Console]::Out.WriteLine(($payload | ConvertTo-Json -Compress -Depth 4))
    } catch {
        $err = @{ ok = $false; error = $_.Exception.Message; lines = @() }
        [Console]::Out.WriteLine(($err | ConvertTo-Json -Compress -Depth 3))
    }
    [Console]::Out.Flush()
}
