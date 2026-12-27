$ErrorActionPreference = "Stop"

$Repo = "ve3dy/flydigi-open-station"
$InstallDir = Join-Path $env:LOCALAPPDATA "FlydigiOpenStation"
$CompanionUrl = "https://github.com/$Repo/releases/latest/download/flydigi-companion-windows-x64.exe"
$CliUrl = "https://github.com/$Repo/releases/latest/download/flydigi-windows-x64.exe"

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

$CompanionExe = Join-Path $InstallDir "flydigi-companion.exe"
$CliExe = Join-Path $InstallDir "flydigi.exe"

# Stop running instances cleanly before replacing binaries
Get-Process -Name "flydigi-companion","flydigi" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 300

Write-Host "Downloading Flydigi Open Station companion..." -ForegroundColor Cyan
Invoke-WebRequest -Uri $CompanionUrl -OutFile $CompanionExe -UseBasicParsing
Invoke-WebRequest -Uri $CliUrl -OutFile $CliExe -UseBasicParsing

# Register background auto-start for current user
$RunKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
Set-ItemProperty -Path $RunKey -Name "FlydigiOpenStation" -Value "`"$CompanionExe`" --no-open"

# Add install dir to User PATH if missing
$UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (-not $UserPath -or ($UserPath -split ";" | Where-Object { $_ -eq $InstallDir }).Count -eq 0) {
    $NewPath = if ($UserPath) { "$UserPath;$InstallDir" } else { $InstallDir }
    [Environment]::SetEnvironmentVariable("Path", $NewPath, "User")
}

Write-Host "Starting Flydigi Open Station companion in the background..." -ForegroundColor Cyan
Start-Process -FilePath $CompanionExe -ArgumentList "--no-open"

Write-Host ""
Write-Host "All set! Return to https://openflydigi.pages.dev - your controller will connect automatically." -ForegroundColor Green
