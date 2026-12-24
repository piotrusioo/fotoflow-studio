#!/bin/bash
set -euo pipefail

export PATH="/Library/Frameworks/Python.framework/Versions/3.12/bin:/Library/Frameworks/Python.framework/Versions/3.13/bin:/Library/Frameworks/Python.framework/Versions/3.11/bin:/Library/Frameworks/Python.framework/Versions/3.14/bin:/opt/homebrew/opt/python@3.12/bin:/opt/homebrew/bin:/usr/local/opt/python@3.12/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
export PIP_PREFER_BINARY=1
export PIP_DISABLE_PIP_VERSION_CHECK=1
export PIP_NO_INPUT=1

APP_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$APP_DIR"
xattr -cr "$APP_DIR" >/dev/null 2>&1 || true

HEAVY_BINARY_PKGS="numpy,scipy,opencv-python-headless,Pillow,rawpy,pydantic-core,websockets,protobuf,cffi,cryptography"
PYOBJC_BINARY_PKGS="pyobjc-core,pyobjc-framework-Cocoa,pyobjc-framework-Quartz,pyobjc-framework-WebKit,pyobjc-framework-Security,pyobjc-framework-UniformTypeIdentifiers"

is_usable_python() {
  local cand="$1"
  [ -x "$cand" ] || return 1
  if [ "$cand" = "/usr/bin/python3" ]; then
    xcode-select -p >/dev/null 2>&1 || return 1
  fi
  "$cand" -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 11) else 1)' >/dev/null 2>&1
}

find_python() {
  local cand resolved
  for cand in \
    /Library/Frameworks/Python.framework/Versions/3.12/bin/python3.12 \
    /opt/homebrew/opt/python@3.12/bin/python3.12 \
    /usr/local/opt/python@3.12/bin/python3.12 \
    /Library/Frameworks/Python.framework/Versions/3.13/bin/python3.13 \
    /opt/homebrew/opt/python@3.13/bin/python3.13 \
    /usr/local/opt/python@3.13/bin/python3.13 \
    /Library/Frameworks/Python.framework/Versions/3.11/bin/python3.11 \
    /opt/homebrew/opt/python@3.11/bin/python3.11 \
    /usr/local/opt/python@3.11/bin/python3.11 \
    /Library/Frameworks/Python.framework/Versions/3.14/bin/python3.14; do
    if is_usable_python "$cand"; then
      echo "$cand"
      return 0
    fi
  done
  for cand in python3.12 python3.13 python3.11 python3.14 python3; do
    resolved="$(command -v "$cand" 2>/dev/null || true)"
    if [ -n "$resolved" ] && is_usable_python "$resolved"; then
      echo "$resolved"
      return 0
    fi
  done
  return 1
}

echo "========================================================"
echo "  jeżyk — Uruchamianie (macOS)"
echo "========================================================"

if [ ! -x ".venv/bin/python" ] || ! ".venv/bin/python" -c "import fastapi, uvicorn, websockets, certifi, rawpy, cv2, PIL" >/dev/null 2>&1; then
  PY_CMD="$(find_python || true)"
  if [ -z "$PY_CMD" ]; then
    echo "[BŁĄD] Nie znaleziono Pythona 3.11+."
    echo "Uruchom pełną naprawę jedną komendą:"
    echo "  curl -fsSL https://raw.githubusercontent.com/piotrusioo/jezyk/main/install_macos.sh | bash"
    exit 1
  fi

  if [ ! -x ".venv/bin/python" ]; then
    echo "[1/3] Tworzenie środowiska wirtualnego ($PY_CMD)..."
    "$PY_CMD" -m venv .venv
  fi
  echo "[2/3] Instalacja zależności (tylko gotowe pakiety binarne)..."
  ".venv/bin/python" -m pip install --prefer-binary --upgrade pip wheel certifi || true
  ".venv/bin/python" -m pip install --prefer-binary --only-binary="$HEAVY_BINARY_PKGS" -r requirements.txt
  echo "[3/3] Instalacja natywnego okna aplikacji (pywebview)..."
  ".venv/bin/python" -m pip install --prefer-binary --only-binary="$PYOBJC_BINARY_PKGS" pywebview || true
fi

echo "Uruchamianie jeżyk..."
exec "$APP_DIR/.venv/bin/python" "$APP_DIR/run.py" --desktop
