# Starts the Percepta engine and the ngrok tunnel on this PC.
# Usage (from the engine folder):  powershell -ExecutionPolicy Bypass -File .\start-engine.ps1
$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

if (-not (Test-Path ".\.venv\Scripts\python.exe")) {
    Write-Host "No .venv found in the engine folder. Set it up first (see DEPLOYMENT.md, section 2)." -ForegroundColor Red
    exit 1
}

$domain = $null
if (Test-Path ".\.env") {
    $line = Get-Content ".\.env" | Where-Object { $_ -match '^\s*NGROK_DOMAIN\s*=' } | Select-Object -First 1
    if ($line) { $domain = ($line -split '=', 2)[1].Trim().Trim('"') }
}
if (-not $domain) {
    Write-Host "Add NGROK_DOMAIN=your-name.ngrok-free.app to engine\.env first." -ForegroundColor Red
    exit 1
}
if (-not (Get-Command ngrok -ErrorAction SilentlyContinue)) {
    Write-Host "ngrok is not installed. Run: winget install ngrok.ngrok  (then reopen PowerShell)" -ForegroundColor Red
    exit 1
}

Write-Host "Opening the ngrok tunnel in a new window: https://$domain" -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-Command", "ngrok http --url=$domain 8000"

Write-Host "Starting the engine on port 8000. Keep this window open; press Ctrl+C to stop." -ForegroundColor Cyan
Write-Host "Check: https://$domain/healthz should show {""status"":""ok""}" -ForegroundColor Cyan
& ".\.venv\Scripts\python.exe" -m uvicorn percepta.api:app --port 8000
