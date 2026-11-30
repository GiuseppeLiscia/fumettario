@echo off
chcp 65001 >nul
set PYTHONIOENCODING=utf-8
cd /d "%~dp0backend"

echo Aggiornamento dell'indice dei codici a barre (GCD)...
echo.

if "%~1"=="" (
  ".venv\Scripts\python.exe" build_gcd_index.py
) else (
  ".venv\Scripts\python.exe" build_gcd_index.py "%~1"
)
if errorlevel 1 goto fine

echo.
choice /c SN /m "Preparo anche i file per la pubblicazione (cartella release\gcd-index)"
if errorlevel 2 goto fine
".venv\Scripts\python.exe" package_gcd_index.py

:fine
echo.
pause