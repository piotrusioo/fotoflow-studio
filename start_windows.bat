@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo ========================================================
echo   jeżyk — Uruchamianie (Windows 11)
echo ========================================================

where py >nul 2>nul
if %errorlevel%==0 (
    set "PY_CMD=py -3"
) else (
    where python >nul 2>nul
    if not errorlevel 1 (
        set "PY_CMD=python"
    ) else (
        echo [BLAD] Nie znaleziono Pythona 3.11+.
        echo Pobierz Pythona ze strony https://www.python.org/downloads/
        echo Podczas instalacji zaznacz "Add python.exe to PATH".
        pause
        exit /b 1
    )
)

if not exist ".venv\Scripts\python.exe" (
    echo [1/3] Tworzenie srodowiska wirtualnego...
    %PY_CMD% -m venv .venv
    if errorlevel 1 (
        echo [BLAD] Nie udalo sie utworzyc .venv.
        pause
        exit /b 1
    )
    echo [2/3] Instalacja zaleznosci ^(tylko za pierwszym razem^)...
    ".venv\Scripts\python.exe" -m pip install --upgrade pip
    ".venv\Scripts\python.exe" -m pip install -r requirements.txt
    if errorlevel 1 (
        echo [BLAD] Blad instalacji pakietow.
        pause
        exit /b 1
    )
    echo [3/3] Instalacja natywnego okna aplikacji ^(pywebview^)...
    ".venv\Scripts\python.exe" -m pip install pywebview
)

".venv\Scripts\python.exe" -c "import webview" >nul 2>nul
if errorlevel 1 (
    echo Instalacja natywnego okna aplikacji ^(pywebview^)...
    ".venv\Scripts\python.exe" -m pip install pywebview
)

echo Uruchamianie jeżyk...
start "" ".venv\Scripts\pythonw.exe" run.py --desktop
exit /b 0
