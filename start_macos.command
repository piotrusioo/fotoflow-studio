#!/bin/bash
set -e
export PATH="/Library/Frameworks/Python.framework/Versions/3.12/bin:/Library/Frameworks/Python.framework/Versions/3.11/bin:/Library/Frameworks/Python.framework/Versions/3.13/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$(dirname "$0")"

find_python() {
  for cand in python3.12 python3.11 python3.13 python3; do
    if command -v "$cand" >/dev/null 2>&1; then
      if "$cand" -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 11) else 1)' >/dev/null 2>&1; then
        command -v "$cand"
        return 0
      fi
    fi
  done
  return 1
}

echo "========================================================"
echo "  jeżyk — Uruchamianie (macOS)"
echo "========================================================"

PY_CMD="$(find_python || true)"
if [ -z "$PY_CMD" ]; then
  echo "[BŁĄD] Nie znaleziono Pythona 3.11+."
  echo "Zainstaluj Pythona 3.12 z https://www.python.org/downloads/macos/ (albo: brew install python@3.12)"
  read -p "Naciśnij Enter, aby zamknąć..."
  exit 1
fi

if [ ! -x ".venv/bin/python" ]; then
  echo "[1/3] Tworzenie środowiska wirtualnego ($PY_CMD)..."
  "$PY_CMD" -m venv .venv
  echo "[2/3] Instalacja zależności (tylko przy pierwszym uruchomieniu)..."
  ".venv/bin/python" -m pip install --upgrade pip
  ".venv/bin/python" -m pip install --prefer-binary -r requirements.txt
  echo "[3/3] Instalacja natywnego okna aplikacji (pywebview)..."
  ".venv/bin/python" -m pip install --prefer-binary pywebview || true
elif ! ".venv/bin/python" -c "import fastapi" >/dev/null 2>&1; then
  echo "[2/3] Dokańczanie przerwanej instalacji zależności..."
  ".venv/bin/python" -m pip install --prefer-binary -r requirements.txt
  ".venv/bin/python" -m pip install --prefer-binary pywebview || true
fi

echo "Uruchamianie jeżyk..."
".venv/bin/python" run.py --desktop
