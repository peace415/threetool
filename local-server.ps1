param(
    [string]$Root = (Split-Path -Parent $MyInvocation.MyCommand.Path),
    [int]$Port = 4173,
    [int]$MaxPort = 4183,
    [switch]$OpenBrowser = $true
)

$ErrorActionPreference = 'Stop'

$mime = @{
    '.html' = 'text/html; charset=utf-8'
    '.css'  = 'text/css; charset=utf-8'
    '.js'   = 'text/javascript; charset=utf-8'
    '.mjs'  = 'text/javascript; charset=utf-8'
    '.json' = 'application/json; charset=utf-8'
    '.glb'  = 'model/gltf-binary'
    '.gltf' = 'model/gltf+json'
    '.fbx'  = 'application/octet-stream'
    '.hdr'  = 'application/octet-stream'
    '.exr'  = 'application/octet-stream'
    '.wasm' = 'application/wasm'
    '.ttf'  = 'font/ttf'
    '.otf'  = 'font/otf'
    '.png'  = 'image/png'
    '.jpg'  = 'image/jpeg'
    '.jpeg' = 'image/jpeg'
    '.svg'  = 'image/svg+xml'
    '.gif'  = 'image/gif'
    '.ico'  = 'image/x-icon'
}

function Test-PortFree([int]$p) {
    try {
        $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $p)
        $listener.Start()
        $listener.Stop()
        return $true
    } catch { return $false }
}

function Get-FreePort([int]$from, [int]$to) {
    for ($p = $from; $p -le $to; $p++) {
        if (Test-PortFree $p) { return $p }
    }
    throw "All ports $from - $to are in use"
}

$freePort = Get-FreePort $Port $MaxPort
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://127.0.0.1:$freePort/")
$listener.Start()
$url = "http://127.0.0.1:$freePort/"

Write-Host "Three.js local server started (PowerShell): $url" -ForegroundColor Green
Write-Host "Keep this window open. Close it to stop the server."

if ($OpenBrowser) { Start-Process "cmd.exe" -ArgumentList "/c start `"`" `"$url`"" -WindowStyle Hidden }

function Send-Response($ctx, [int]$code, [byte[]]$body, [string]$contentType) {
    $resp = $ctx.Response
    try {
        $resp.StatusCode = $code
        $resp.Headers.Add('Cache-Control', 'no-store')
        if ($contentType) { $resp.ContentType = $contentType }
        if ($body) {
            $resp.ContentLength64 = $body.Length
            $resp.OutputStream.Write($body, 0, $body.Length)
        } else {
            $resp.ContentLength64 = 0
        }
    } finally { $resp.OutputStream.Close() }
}

try {
    while ($listener.IsListening) {
        $ctx = $listener.GetContext()
        try {
            $reqPath = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath)
            if ($reqPath -eq '/') { $reqPath = '/index.html' }

            # Prevent directory traversal
            $clean = [System.IO.Path]::GetFullPath($reqPath.TrimStart('/'))
            $fullPath = [System.IO.Path]::GetFullPath((Join-Path $Root $clean))
            if (-not $fullPath.StartsWith($Root, [System.StringComparison]::OrdinalIgnoreCase)) {
                Send-Response $ctx 403 $null 'text/plain'
                continue
            }

            if (-not (Test-Path $fullPath -PathType Leaf)) {
                Send-Response $ctx 404 $null 'text/plain'
                continue
            }

            $ext = [System.IO.Path]::GetExtension($fullPath).ToLower()
            $ct = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' }
            $bytes = [System.IO.File]::ReadAllBytes($fullPath)
            Send-Response $ctx 200 $bytes $ct
        } catch {
            try { Send-Response $ctx 500 $null 'text/plain' } catch {}
        }
    }
} finally { $listener.Stop() }
