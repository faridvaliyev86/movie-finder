# Registers the Movie Finder ML Auto-Watcher & LAN Server as a per-user Windows logon task
# (everything stays inside d:\Repos\Personal\movie-finder\ml\) and starts it immediately.

$ErrorActionPreference = "Stop"
$RepoDir = Split-Path -Parent $PSScriptRoot
# Prefer system Python if present (already allowed on Windows Firewall); retrain subprocesses always use ml\.venv
$SysPy = "C:\Program Files\Python314\python.exe"
if (Test-Path $SysPy) {
    $PyExe = $SysPy
} else {
    $PyExe = Join-Path $PSScriptRoot ".venv\Scripts\pythonw.exe"
    if (-not (Test-Path $PyExe)) {
        $PyExe = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"
    }
}
$ScriptPath = Join-Path $PSScriptRoot "watch_and_serve.py"
$TaskName = "MovieFinder-ML-Sync"

# Stop any running instance of watch_and_serve.py first
Get-CimInstance Win32_Process -Filter "Name LIKE 'python%'" |
    Where-Object { $_.CommandLine -like "*watch_and_serve.py*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

$action = New-ScheduledTaskAction -Execute $PyExe -Argument "`"$ScriptPath`"" -WorkingDirectory $RepoDir
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -Hidden `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 3 `
    -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Write-Output "Registered Windows Scheduled Task: $TaskName (AtLogOn -> $PyExe $ScriptPath)"

# Best-effort Windows Firewall rule on Private LAN (requires admin; non-fatal if standard user)
try {
    $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
        [Security.Principal.WindowsBuiltInRole]::Administrator
    )
    if ($isAdmin) {
        if (-not (Get-NetFirewallRule -DisplayName "Movie Finder ML LAN HTTP" -ErrorAction SilentlyContinue)) {
            New-NetFirewallRule -DisplayName "Movie Finder ML LAN HTTP" -Direction Inbound -Profile Private -Protocol TCP -LocalPort 48293 -Action Allow | Out-Null
        }
        if (-not (Get-NetFirewallRule -DisplayName "Movie Finder ML LAN UDP" -ErrorAction SilentlyContinue)) {
            New-NetFirewallRule -DisplayName "Movie Finder ML LAN UDP" -Direction Inbound -Profile Private -Protocol UDP -LocalPort 48294 -Action Allow | Out-Null
        }
        Write-Output "Windows Firewall Private LAN rules configured (TCP 48293, UDP 48294)."
    } else {
        Write-Output "Note: Running without admin rights; if Phone/TV can't reach port 48293, allow pythonw.exe on Private networks."
    }
} catch {
    Write-Output "Firewall check skipped: $($_.Exception.Message)"
}

Start-ScheduledTask -TaskName $TaskName
Start-Sleep -Seconds 3
try {
    $ping = Invoke-RestMethod -Uri "http://127.0.0.1:48293/ping" -TimeoutSec 5
    Write-Output "ML LAN Server LIVE: $($ping | ConvertTo-Json -Compress)"
} catch {
    Write-Output "Watcher started (may still be initializing): $($_.Exception.Message)"
}
