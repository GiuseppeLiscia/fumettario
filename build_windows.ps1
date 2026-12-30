# Costruisce l'installatore di Fumettario per Windows.
# Uso, dalla cartella del progetto:  .\build_windows.ps1 -Version 0.1.0
param(
    [string]$Version = "0.5.0",
    [string]$Python = "$PSScriptRoot\backend\.venv\Scripts\python.exe",
    [string]$Iscc = ""
)
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot

function Check($what) {
    if ($LASTEXITCODE -ne 0) { throw "$what non è riuscito" }
}

# Inno Setup: si cerca nei posti dove di solito viene installato
if (-not $Iscc) {
    $Iscc = @(
        "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
        "$env:ProgramFiles\Inno Setup 6\ISCC.exe",
        "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe"
    ) | Where-Object { Test-Path $_ } | Select-Object -First 1
}
if (-not $Iscc -or -not (Test-Path $Iscc)) {
    throw "Inno Setup 6 non trovato. Installalo con: winget install JRSoftware.InnoSetup (oppure indica il percorso con -Iscc)."
}

Write-Host "1/3 Interfaccia"
Push-Location "$root\frontend"
npm ci
Check "npm ci"
npm run build
Check "npm run build"
Pop-Location

Write-Host "2/3 Programma"
Push-Location "$root\backend"
& $Python -m pip install -r requirements.txt pyinstaller
Check "pip install"
# client Google incorporato (il file non va in Git): senza, chi installa deve crearsene uno
$google = @()
if (Test-Path "cloud_client.json") { $google = @('--add-data', 'cloud_client.json;.') }
else { Write-Warning "backend\cloud_client.json non trovato: installatore senza accesso Google incorporato" }
& $Python -m PyInstaller --noconfirm --clean --noconsole --name Fumettario `
    --icon "$root\installer\fumettario.ico" `
    --add-data "$root\frontend\dist;frontend\dist" `
    --add-data "$root\locales;locales" `
    --collect-submodules uvicorn `
    --hidden-import pystray._win32 `
    --hidden-import reset_password `
    @google `
    run.py
Check "PyInstaller"
Pop-Location

Write-Host "3/3 Installatore"
& $Iscc "/DAppVersion=$Version" "$root\installer\fumettario.iss"
Check "Inno Setup"
Write-Host "Fatto: $root\release\Fumettario-Setup-$Version.exe"