@echo off
chcp 65001 >nul
setlocal
set "APP_DIR=%~dp0"
if "%APP_DIR:~-1%"=="\" set "APP_DIR=%APP_DIR:~0,-1%"

echo Tworzenie skrotu "jeżyk" na Pulpicie Windows...

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ws = New-Object -ComObject WScript.Shell; " ^
  "$desktop = [Environment]::GetFolderPath('Desktop'); " ^
  "$lnk = $ws.CreateShortcut((Join-Path $desktop 'jeżyk.lnk')); " ^
  "$lnk.TargetPath = 'wscript.exe'; " ^
  "$lnk.Arguments = '\"' + (Join-Path $env:APP_DIR 'launch_windows.vbs') + '\"'; " ^
  "$lnk.WorkingDirectory = $env:APP_DIR; " ^
  "$lnk.Description = 'jeżyk — automatyczna selekcja i obrobka RAW'; " ^
  "$lnk.IconLocation = (Join-Path $env:APP_DIR 'web\icon.ico'); " ^
  "$lnk.Save()"

if errorlevel 1 (
    echo [BLAD] Nie udalo sie utworzyc skrotu.
    pause
    exit /b 1
)

echo Gotowe! Skrot "jeżyk" zostal dodany na Pulpit.
pause
