# Local/LAN development launcher. Press Ctrl+C to stop services started here.
[CmdletBinding()]
param([string]$PythonPath = "")

$ErrorActionPreference = "Stop"
$projectRoot = $PSScriptRoot
$backendRoot = Join-Path $projectRoot "backend"
$frontendRoot = Join-Path $projectRoot "frontend"
$logRoot = Join-Path $projectRoot ".local"
$startedProcesses = @()

function Test-ApiReady {
    try {
        $options = Invoke-RestMethod "http://127.0.0.1:8000/api/auth/login-options/" -TimeoutSec 2
        return $null -ne $options.login_verification_required
    } catch { return $false }
}

function Test-PortListening([int]$Port) {
    return [bool](Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)
}

function Wait-ServiceReady([scriptblock]$Check, $Process, [string]$LogPath) {
    $deadline = (Get-Date).AddSeconds(30)
    while ((Get-Date) -lt $deadline) {
        if (& $Check) { return }
        if ($Process.HasExited) { break }
        Start-Sleep -Milliseconds 500
    }
    if (Test-Path -LiteralPath $LogPath) { Get-Content -LiteralPath $LogPath -Tail 15 | Write-Host }
    throw "Service failed to start. See $LogPath"
}

try {
    New-Item -ItemType Directory -Path $logRoot -Force | Out-Null
    if (-not (Test-ApiReady)) {
        if (Test-PortListening 8000) { throw "Port 8000 is in use, but the MediCENA API is not responding. Check the existing backend." }
        if (-not $PythonPath) {
            $PythonPath = Join-Path $backendRoot "venv\Scripts\python.exe"
            if (-not (Test-Path -LiteralPath $PythonPath)) { $PythonPath = (Get-Command python.exe).Source }
        }
        $backendError = Join-Path $logRoot "backend-error.log"
        $backend = Start-Process -FilePath $PythonPath -WorkingDirectory $backendRoot -WindowStyle Hidden -PassThru `
            -ArgumentList @("-u", "manage.py", "runserver", "127.0.0.1:8000", "--noreload") `
            -RedirectStandardOutput (Join-Path $logRoot "backend.log") -RedirectStandardError $backendError
        $startedProcesses += $backend
        Wait-ServiceReady { Test-ApiReady } $backend $backendError
        Write-Host "Backend ready on port 8000."
    } else { Write-Host "Using the running MediCENA backend."
    }

    if (-not (Test-PortListening 5173)) {
        $nodePath = (Get-Command node.exe).Source
        Push-Location $frontendRoot
        try {
            & $nodePath "scripts/prepare-ocr.mjs"
            if ($LASTEXITCODE -ne 0) { throw "OCR asset preparation failed. Run npm install in frontend." }
        } finally { Pop-Location }
        $frontendError = Join-Path $logRoot "frontend-error.log"
        $frontend = Start-Process -FilePath $nodePath -WorkingDirectory $frontendRoot -WindowStyle Hidden -PassThru `
            -ArgumentList @("node_modules/vite/bin/vite.js") `
            -RedirectStandardOutput (Join-Path $logRoot "frontend.log") -RedirectStandardError $frontendError
        $startedProcesses += $frontend
        Wait-ServiceReady { Test-PortListening 5173 } $frontend $frontendError
    } else { Write-Host "Using the running frontend on port 5173."
    }

    Write-Host "`nOpen MediCENA on this computer: http://localhost:5173"
    Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.AddressState -eq "Preferred" -and $_.IPAddress -notmatch '^(127\.|169\.254\.)' } |
        ForEach-Object { Write-Host "Same Wi-Fi/LAN ($($_.InterfaceAlias)): http://$($_.IPAddress):5173" }
    if ($startedProcesses.Count -gt 0) {
        Write-Host "`nKeep this launcher running. Press Ctrl+C to stop the services it started."
    } else {
        Write-Host "`nBoth services are already running; keep their existing terminals open."
    }
    Write-Host "Restart it after switching Wi-Fi or editing backend code. Logs: $logRoot"
    while ($startedProcesses.Count -gt 0) {
        foreach ($service in $startedProcesses) {
            if ($service.HasExited) { throw "A service stopped unexpectedly. Check the logs in $logRoot" }
        }
        Start-Sleep -Seconds 2
    }
} finally {
    foreach ($service in $startedProcesses) {
        if (-not $service.HasExited) { Stop-Process -Id $service.Id -ErrorAction SilentlyContinue }
    }
}
