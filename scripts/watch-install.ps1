param(
    [string]$Serial,
    [switch]$Once,
    [switch]$SkipCurrent
)

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$apkPath = Join-Path $repoRoot 'app\build\outputs\apk\debug\app-debug.apk'
$adbCommand = Get-Command adb -ErrorAction SilentlyContinue
$adbPath = if ($adbCommand) { $adbCommand.Source } else { $null }

if (-not $adbPath) {
    $sdkDir = $env:ANDROID_HOME
    if (-not $sdkDir) { $sdkDir = $env:ANDROID_SDK_ROOT }
    $localProperties = Join-Path $repoRoot 'local.properties'
    if (-not $sdkDir -and (Test-Path -LiteralPath $localProperties)) {
        $line = Get-Content -LiteralPath $localProperties | Where-Object { $_ -match '^sdk\.dir=' } | Select-Object -First 1
        if ($line) { $sdkDir = ($line -split '=', 2)[1].Replace('\:', ':').Replace('\\', '\') }
    }
    if ($sdkDir) {
        $candidate = Join-Path $sdkDir 'platform-tools\adb.exe'
        if (Test-Path -LiteralPath $candidate) { $adbPath = $candidate }
    }
}

if (-not $adbPath) { throw 'adb was not found. Install Android SDK Platform Tools or set ANDROID_HOME.' }

$connected = @(& $adbPath devices | Where-Object { $_ -match '^\S+\s+device$' } | ForEach-Object { ($_ -split '\s+')[0] })
if (-not $Serial) {
    if ($connected.Count -eq 0) { throw 'No authorized phone is connected. Pair Wireless debugging, then run adb connect.' }
    if ($connected.Count -gt 1) { throw 'More than one device is connected. Pass -Serial with the device ID from adb devices.' }
    $Serial = $connected[0]
} elseif ($Serial -notin $connected) {
    throw "Device $Serial is not connected or authorized. Check adb devices."
}

if ($Once -and -not (Test-Path -LiteralPath $apkPath)) { throw 'No debug APK exists. Run .\gradlew.bat assembleDebug first.' }
if ($Once -and $SkipCurrent) { throw '-Once and -SkipCurrent cannot be used together.' }
if ($Once) { Write-Host "Installing current APK on $Serial..." }
else { Write-Host "Watching APK for $Serial. Press Ctrl+C to stop." }
$lastInstalledHash = if ($SkipCurrent -and (Test-Path -LiteralPath $apkPath)) {
    (Get-FileHash -LiteralPath $apkPath -Algorithm SHA256).Hash
} else { '' }
$lastAttempt = [DateTime]::MinValue
do {
    if (Test-Path -LiteralPath $apkPath) {
        $hash = (Get-FileHash -LiteralPath $apkPath -Algorithm SHA256).Hash
        if ($hash -ne $lastInstalledHash -and ((Get-Date) - $lastAttempt).TotalSeconds -ge 10) {
            $lastAttempt = Get-Date
            Start-Sleep -Milliseconds 700
            $stableHash = (Get-FileHash -LiteralPath $apkPath -Algorithm SHA256).Hash
            if ($hash -eq $stableHash) {
                Write-Host 'Installing new build on the phone...'
                $installOutput = & $adbPath -s $Serial install -r $apkPath 2>&1
                $installOutput | ForEach-Object { Write-Host $_ }
                if ($LASTEXITCODE -eq 0 -and ($installOutput -join "`n") -match '(?m)^Success\s*$') {
                    $lastInstalledHash = $hash
                    Write-Host 'Installed. App data was preserved.'
                } else {
                    if ($Once) {
                        throw 'Install failed. Check the ADB connection and signing key.'
                    }
                    Write-Warning 'Install failed. Check the ADB connection and signing key.'
                }
            }
        }
    }
    if (-not $Once) { Start-Sleep -Seconds 2 }
} until ($Once)
