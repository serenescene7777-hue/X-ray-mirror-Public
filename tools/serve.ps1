# X-Ray Mirror local launcher (Windows). Serves this folder at http://localhost:<port>/ and opens the app.
# Browsers allow the webcam on localhost, and the bundled libraries/models load from here (works offline).
# Nothing is reachable from other computers: it listens on localhost only. Close this window to stop.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$types = @{
  '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript'; '.mjs' = 'text/javascript'
  '.wasm' = 'application/wasm'; '.json' = 'application/json'; '.css' = 'text/css'
  '.png' = 'image/png'; '.jpg' = 'image/jpeg'; '.svg' = 'image/svg+xml'; '.md' = 'text/plain; charset=utf-8'
  '.task' = 'application/octet-stream'; '.obj' = 'text/plain'; '.glb' = 'model/gltf-binary'
}

$listener = $null
foreach ($port in 8787..8799) {
  try {
    $l = New-Object System.Net.HttpListener
    $l.Prefixes.Add("http://localhost:$port/")
    $l.Start(); $listener = $l; break
  } catch { }
}
if (-not $listener) { Write-Host 'Could not open a local port (8787-8799). Close other copies and try again.'; Read-Host 'Press Enter to close'; exit 1 }

$url = "http://localhost:$port/x-ray-mirror.html"
Write-Host ''
Write-Host '  X-Ray Mirror is running at' $url
Write-Host '  Leave this window open while you use it. Close it to stop.'
Write-Host ''
Start-Process $url

while ($listener.IsListening) {
  try { $ctx = $listener.GetContext() } catch { break }
  $res = $ctx.Response
  try {
    $rel = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath).TrimStart('/')
    if ($rel -eq '') { $rel = 'x-ray-mirror.html' }
    $path = [IO.Path]::GetFullPath((Join-Path $root $rel))
    if ($path.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $path -PathType Leaf)) {
      $bytes = [IO.File]::ReadAllBytes($path)
      $ext = [IO.Path]::GetExtension($path).ToLower()
      $res.ContentType = $(if ($types.ContainsKey($ext)) { $types[$ext] } else { 'application/octet-stream' })
      $res.Headers.Add('Cache-Control', 'no-cache')
      $res.ContentLength64 = $bytes.Length
      $res.OutputStream.Write($bytes, 0, $bytes.Length)
    } else {
      $res.StatusCode = 404
    }
  } catch {
    try { $res.StatusCode = 500 } catch { }
  } finally {
    try { $res.Close() } catch { }
  }
}
