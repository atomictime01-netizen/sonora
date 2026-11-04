# Runs the public SONORA engine on this PC for the hosted website.
#
#   powershell -ExecutionPolicy Bypass -File deploy\local-engine\start-engine.ps1
#
# The website on Vercel talks to this engine through Tailscale Funnel
# (https://<this-pc>.<tailnet>.ts.net). It is a separate instance from your personal
# SONORA on port 8000: its own data folder, public mode (each visitor only sees their own
# analyses, audio deleted ~15 min after analysis, results after 6 h). Visitors' libraries
# live in their own browsers. Stop it with Ctrl+C; the website then shows the engine as
# unreachable until you start it again.

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$python = Join-Path $root "backend\.venv\Scripts\python.exe"
if (-not (Test-Path $python)) { throw "Backend virtual environment not found at $python (see README: Quick start)." }

$env:SONORA_PUBLIC = "true"
$env:SONORA_TRUST_PROXY = "true"
$env:SONORA_DATA_DIR = Join-Path $root "backend\data-public"
$env:SONORA_EPHEMERAL_TTL_MINUTES = "360"
$env:SONORA_AUDIO_RETENTION_MINUTES = "15"
$env:SONORA_UPLOADS_PER_HOUR = "20"
$env:SONORA_MAX_ACTIVE_PER_CLIENT = "2"
$env:SONORA_MAX_DURATION_S = "600"
$env:SONORA_MAX_UPLOAD_MB = "100"
$env:SONORA_CORS_ORIGINS = "http://localhost:3000"
$env:SONORA_CORS_ORIGIN_REGEX = "https://sonora[a-z0-9-]*[.]vercel[.]app"

$tailscale = (Get-Command tailscale -ErrorAction SilentlyContinue).Source
if (-not $tailscale) { $tailscale = "C:\Program Files\Tailscale\tailscale.exe" }
if (Test-Path $tailscale) {
    & $tailscale funnel --bg 8001 | Out-Host
} else {
    Write-Warning "Tailscale not found; the engine will only be reachable from this PC."
}

Write-Host "SONORA public engine on http://127.0.0.1:8001 (Ctrl+C to stop)"
& $python -m uvicorn sonora.main:app --app-dir (Join-Path $root "backend") --host 127.0.0.1 --port 8001 `
    --proxy-headers --forwarded-allow-ips 127.0.0.1
