#!/bin/bash
# Jednokomendowy instalator i narzędzie naprawcze dla jeżyk na macOS.
# Użycie:
#   curl -fsSL https://raw.githubusercontent.com/piotrusioo/jezyk/main/install_macos.sh | bash
set -euo pipefail

export PATH="/Library/Frameworks/Python.framework/Versions/3.12/bin:/Library/Frameworks/Python.framework/Versions/3.13/bin:/Library/Frameworks/Python.framework/Versions/3.11/bin:/Library/Frameworks/Python.framework/Versions/3.14/bin:/opt/homebrew/opt/python@3.12/bin:/opt/homebrew/bin:/usr/local/opt/python@3.12/bin:/usr/local/bin:$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
export PIP_PREFER_BINARY=1
export PIP_DISABLE_PIP_VERSION_CHECK=1
export PIP_NO_INPUT=1
export PYTHONDONTWRITEBYTECODE=1

REPO_SLUG="piotrusioo/jezyk"
BRANCH="main"
ZIP_URL="https://github.com/${REPO_SLUG}/archive/refs/heads/${BRANCH}.zip"
API_COMMIT_URL="https://api.github.com/repos/${REPO_SLUG}/commits/${BRANCH}"

APP_DIR="$HOME/jezyk"
DESKTOP_APP="$HOME/Desktop/jeżyk.app"
HEAVY_BINARY_PKGS="numpy,scipy,opencv-python-headless,Pillow,rawpy,pydantic-core,websockets,protobuf,cffi,cryptography"
PYOBJC_BINARY_PKGS="pyobjc-core,pyobjc-framework-Cocoa,pyobjc-framework-Quartz,pyobjc-framework-WebKit,pyobjc-framework-Security,pyobjc-framework-UniformTypeIdentifiers"

TMP_WORK="$(mktemp -d /tmp/jezyk_install.XXXXXX)"
trap 'rm -rf "$TMP_WORK"' EXIT

echo "========================================================"
echo "  jeżyk — Instalacja i automatyczna naprawa (macOS)"
echo "========================================================"
echo ""

# 1. Zatrzymaj ewentualne zawieszone stare instancje jeżyk
echo "[1/7] Zatrzymywanie starych procesów jeżyk (jeśli działają)..."
pkill -f "jezyk.*/run\.py" >/dev/null 2>&1 || true
pkill -f "fotoflow-studio.*/run\.py" >/dev/null 2>&1 || true
pkill -f "\.venv/bin/python.*run\.py" >/dev/null 2>&1 || true
rm -f "$APP_DIR/.fotoflow_cache/runtime_port" >/dev/null 2>&1 || true
sleep 1

has_real_git() {
  local g
  g="$(command -v git 2>/dev/null || true)"
  [ -n "$g" ] || return 1
  if [ "$g" = "/usr/bin/git" ]; then
    xcode-select -p >/dev/null 2>&1 || return 1
  fi
  "$g" --version >/dev/null 2>&1
}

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

# 2. Przygotuj katalog docelowy i zachowaj ewentualne ustawienia z wcześniejszych folderów
mkdir -p "$APP_DIR"
for old_dir in \
  "$HOME/Downloads/jezyk-main" \
  "$HOME/Downloads/jezyk" \
  "$HOME/Desktop/jezyk-main" \
  "$HOME/Desktop/jezyk" \
  "$HOME/fotoflow-studio"; do
  if [ -d "$old_dir" ] && [ "$old_dir" != "$APP_DIR" ]; then
    for keep_sub in ".local_brand_kit" ".gdrive"; do
      if [ -d "$old_dir/$keep_sub" ] && [ ! -d "$APP_DIR/$keep_sub" ]; then
        cp -R "$old_dir/$keep_sub" "$APP_DIR/$keep_sub" 2>/dev/null || true
      fi
    done
    if [ -f "$old_dir/.fotoflow_cache/studio.db" ] && [ ! -f "$APP_DIR/.fotoflow_cache/studio.db" ]; then
      mkdir -p "$APP_DIR/.fotoflow_cache"
      cp "$old_dir/.fotoflow_cache/studio.db" "$APP_DIR/.fotoflow_cache/studio.db" 2>/dev/null || true
    fi
    if [ -d "$old_dir/profiles" ]; then
      mkdir -p "$APP_DIR/profiles"
      for pf in "$old_dir/profiles"/*.json; do
        if [ -f "$pf" ] && [ ! -f "$APP_DIR/profiles/$(basename "$pf")" ]; then
          cp "$pf" "$APP_DIR/profiles/" 2>/dev/null || true
        fi
      done
    fi
  fi
done

# 3. Pobierz / zaktualizuj najnowszą wersję z GitHub (bez wymuszania Xcode CLT)
echo "[2/7] Pobieranie najnowszej wersji jeżyk z GitHub..."
UPDATED_VIA_GIT=0
if [ -d "$APP_DIR/.git" ] && has_real_git; then
  if git -C "$APP_DIR" fetch origin "$BRANCH" --quiet 2>/dev/null && \
     git -C "$APP_DIR" checkout -f -B "$BRANCH" "origin/$BRANCH" >/dev/null 2>&1; then
    GIT_SHA="$(git -C "$APP_DIR" rev-parse HEAD 2>/dev/null || true)"
    if [ -n "$GIT_SHA" ]; then
      printf '%s\n' "$GIT_SHA" > "$APP_DIR/.version_sha"
    fi
    UPDATED_VIA_GIT=1
    echo "      Zaktualizowano repozytorium Git (${GIT_SHA:0:7})."
  fi
fi

if [ "$UPDATED_VIA_GIT" -eq 0 ]; then
  ZIP_FILE="$TMP_WORK/jezyk.zip"
  SRC_EXTRACT="$TMP_WORK/extract"
  mkdir -p "$SRC_EXTRACT"
  curl -fsSL --retry 3 --connect-timeout 15 "$ZIP_URL" -o "$ZIP_FILE"
  if command -v unzip >/dev/null 2>&1; then
    unzip -q "$ZIP_FILE" -d "$SRC_EXTRACT"
  else
    ditto -xk "$ZIP_FILE" "$SRC_EXTRACT"
  fi

  SRC_ROOT="$SRC_EXTRACT"
  for d in "$SRC_EXTRACT"/*; do
    if [ -d "$d" ]; then
      SRC_ROOT="$d"
      break
    fi
  done

  if command -v rsync >/dev/null 2>&1; then
    rsync -a \
      --exclude='.venv/' \
      --exclude='.git/' \
      --exclude='.fotoflow_cache/' \
      --exclude='.gdrive/' \
      --exclude='.local_brand_kit/' \
      --exclude='__pycache__/' \
      --exclude='.pytest_cache/' \
      --exclude='.version_sha' \
      --exclude='.launch_macos.sh' \
      "$SRC_ROOT/" "$APP_DIR/"
  else
    for item in "$SRC_ROOT"/* "$SRC_ROOT"/.[!.]*; do
      [ -e "$item" ] || continue
      base="$(basename "$item")"
      case "$base" in
        .venv|.git|.fotoflow_cache|.gdrive|.local_brand_kit|__pycache__|.pytest_cache|.version_sha|.launch_macos.sh)
          continue
          ;;
      esac
      cp -R "$item" "$APP_DIR/"
    done
  fi

  REMOTE_SHA=""
  if curl -fsSL --max-time 15 -H "Accept: application/vnd.github+json" "$API_COMMIT_URL" -o "$TMP_WORK/commit.json" 2>/dev/null; then
    REMOTE_SHA="$(grep -oE '"sha"[[:space:]]*:[[:space:]]*"[0-9a-f]{40}"' "$TMP_WORK/commit.json" | head -n 1 | grep -oE '[0-9a-f]{40}' || true)"
  fi
  if [ -z "$REMOTE_SHA" ] && command -v unzip >/dev/null 2>&1; then
    REMOTE_SHA="$(unzip -z "$ZIP_FILE" 2>/dev/null | grep -oE '[0-9a-f]{40}' | head -n 1 || true)"
  fi
  if [ -n "$REMOTE_SHA" ]; then
    printf '%s\n' "$REMOTE_SHA" > "$APP_DIR/.version_sha"
    echo "      Pobrano najnowszą wersję (${REMOTE_SHA:0:7})."
  else
    echo "      Pobrano najnowszą wersję z gałęzi ${BRANCH}."
  fi
fi

cd "$APP_DIR"

# 4. Zdejmij kwarantannę macOS i ustaw uprawnienia skryptów
echo "[3/7] Usuwanie blokad kwarantanny macOS (Gatekeeper)..."
xattr -cr "$APP_DIR" >/dev/null 2>&1 || true
chmod 755 "$APP_DIR/start_macos.command" "$APP_DIR/utworz_skrot_macos.command" "$APP_DIR/install_macos.sh" 2>/dev/null || true

# 5. Przygotuj środowisko Python .venv bez kompilowania ze źródeł
echo "[4/7] Konfiguracja środowiska Python i bibliotek (tylko gotowe pakiety binarne)..."
VENV_PY="$APP_DIR/.venv/bin/python"

test_venv_core() {
  [ -x "$VENV_PY" ] && "$VENV_PY" -c "import fastapi, uvicorn, websockets, certifi, numpy, scipy, cv2, PIL, rawpy, httpx, fotoflow.updater" >/dev/null 2>&1
}

install_core_packages() {
  "$VENV_PY" -m pip install --prefer-binary --upgrade pip wheel certifi >/dev/null 2>&1 || true
  "$VENV_PY" -m pip install --prefer-binary --only-binary="$HEAVY_BINARY_PKGS" -r "$APP_DIR/requirements.txt"
}

provision_python312_venv() {
  echo "      Przygotowuję czystego Pythona 3.12 z gotowymi pakietami binarnymi..."
  rm -rf "$APP_DIR/.venv"

  if command -v brew >/dev/null 2>&1; then
    HOMEBREW_NO_AUTO_UPDATE=1 brew install python@3.12 >/dev/null 2>&1 || true
    for brew_py in /opt/homebrew/opt/python@3.12/bin/python3.12 /usr/local/opt/python@3.12/bin/python3.12; do
      if [ -x "$brew_py" ]; then
        "$brew_py" -m venv "$APP_DIR/.venv"
        return 0
      fi
    done
  fi

  local uv_bin
  uv_bin="$(command -v uv 2>/dev/null || true)"
  if [ -z "$uv_bin" ]; then
    echo "      Pobieram narzędzie uv do automatycznej instalacji Pythona 3.12..."
    curl -LsSf https://astral.sh/uv/install.sh | env UV_NO_MODIFY_PATH=1 sh
    export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
    uv_bin="$(command -v uv 2>/dev/null || echo "$HOME/.local/bin/uv")"
  fi

  if [ ! -x "$uv_bin" ]; then
    echo "[BŁĄD] Nie udało się automatycznie przygotować Pythona 3.12."
    echo "Zainstaluj Python 3.12 z https://www.python.org/downloads/macos/ i uruchom tę komendę ponownie."
    exit 1
  fi

  "$uv_bin" venv --python 3.12 --seed --clear "$APP_DIR/.venv"
}

DEPS_OK=0
if test_venv_core; then
  echo "      Istniejące środowisko .venv jest sprawne — sprawdzam nowe zależności..."
  if install_core_packages; then
    DEPS_OK=1
  fi
fi

if [ "$DEPS_OK" -eq 0 ]; then
  PY_CMD="$(find_python || true)"
  if [ -n "$PY_CMD" ]; then
    PY_VER="$("$PY_CMD" -c 'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}")' 2>/dev/null || echo "?")"
    echo "      Znaleziono Pythona $PY_VER ($PY_CMD) — tworzę czyste .venv..."
    rm -rf "$APP_DIR/.venv"
    if "$PY_CMD" -m venv "$APP_DIR/.venv" && install_core_packages; then
      DEPS_OK=1
    else
      echo "      Brak gotowych paczek binarnych dla Pythona $PY_VER — przełączam automatycznie na Pythona 3.12..."
    fi
  fi
fi

if [ "$DEPS_OK" -eq 0 ]; then
  provision_python312_venv
  install_core_packages
  DEPS_OK=1
fi

echo "[5/7] Instalacja natywnego okna aplikacji (pywebview — tylko binaria, bez zawieszania)..."
if ! "$VENV_PY" -c "import webview, AppKit, WebKit, PyObjCTools.AppHelper" >/dev/null 2>&1; then
  if "$VENV_PY" -m pip install --prefer-binary --only-binary="$PYOBJC_BINARY_PKGS" pywebview && \
     "$VENV_PY" -c "import webview, AppKit, WebKit, PyObjCTools.AppHelper" >/dev/null 2>&1; then
    echo "      Natywne okno PyWebView zainstalowane."
  else
    echo "      [INFO] Natywne okno PyWebView niedostępne dla tej konfiguracji — jeżyk otworzy się czysto w przeglądarce."
  fi
else
  echo "      Natywne okno PyWebView już gotowe."
fi

# 6. Zbuduj i podpisz natywną aplikację ~/Desktop/jeżyk.app ze złotą ikoną
echo "[6/7] Budowanie ikony i aplikacji „jeżyk.app” na Biurku..."
bash "$APP_DIR/utworz_skrot_macos.command" --skip-deps

# 7. Automatyczna weryfikacja końcowa (biblioteki, SSL/auto-aktualizacje, ikona, podpis)
echo "[7/7] Weryfikacja działania (importy, aktualizacje HTTPS, ikona i podpis)..."
cd "$APP_DIR"
"$VENV_PY" -c "
import fastapi, uvicorn, websockets, certifi, rawpy, cv2, PIL
from pathlib import Path
from fotoflow.updater import _build_ssl_context, check_for_updates
assert Path(certifi.where()).is_file(), 'Brak certyfikatów CA z certifi'
_build_ssl_context()
res = check_for_updates()
if res.get('error'):
    print('      [UWAGA] Chwilowy problem z GitHub API: ' + str(res['error']))
else:
    print('      [OK] Auto-aktualizacje HTTPS działają poprawnie (tryb: ' + str(res.get('mode')) + ', wersja: ' + str(res.get('local_commit')) + ').')
"

if [ -s "$DESKTOP_APP/Contents/Resources/applet.icns" ]; then
  echo "      [OK] Złota ikona jeżyk (applet.icns) obecna w ~/Desktop/jeżyk.app."
else
  echo "      [UWAGA] Brak pliku applet.icns w ~/Desktop/jeżyk.app."
fi

if codesign --verify --deep --strict "$DESKTOP_APP" >/dev/null 2>&1; then
  echo "      [OK] Podpis lokalny ~/Desktop/jeżyk.app poprawny (bez blokady Gatekeepera)."
else
  echo "      [INFO] Ponawiam podpis lokalny ~/Desktop/jeżyk.app..."
  xattr -cr "$DESKTOP_APP" >/dev/null 2>&1 || true
  codesign --force --deep --sign - "$DESKTOP_APP" >/dev/null 2>&1 || true
fi

echo ""
echo "========================================================"
echo "  GOTOWE! Wszystko naprawione i zainstalowane."
echo "  Folder programu: $APP_DIR"
echo "  Aplikacja:       $DESKTOP_APP"
echo "  Aktualizacje:    działają 1 kliknięciem w programie"
echo "========================================================"
echo "Uruchamiam jeżyk..."
open "$DESKTOP_APP" || true
