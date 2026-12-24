#!/bin/bash
set -euo pipefail

export PATH="/Library/Frameworks/Python.framework/Versions/3.12/bin:/Library/Frameworks/Python.framework/Versions/3.13/bin:/Library/Frameworks/Python.framework/Versions/3.11/bin:/Library/Frameworks/Python.framework/Versions/3.14/bin:/opt/homebrew/opt/python@3.12/bin:/opt/homebrew/bin:/usr/local/opt/python@3.12/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
export PIP_PREFER_BINARY=1
export PIP_DISABLE_PIP_VERSION_CHECK=1
export PIP_NO_INPUT=1

APP_DIR="$(cd "$(dirname "$0")" && pwd)"
DESKTOP_DIR="$HOME/Desktop"
APP_BUNDLE="$DESKTOP_DIR/jeżyk.app"
SKIP_DEPS=0

for arg in "$@"; do
  if [ "$arg" = "--skip-deps" ]; then
    SKIP_DEPS=1
  fi
done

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
echo "  jeżyk — Instalator aplikacji macOS (.app)"
echo "========================================================"

cd "$APP_DIR"
xattr -cr "$APP_DIR" >/dev/null 2>&1 || true

if [ "$SKIP_DEPS" -eq 0 ]; then
  PY_CMD="$(find_python || true)"
  if [ -z "$PY_CMD" ]; then
    echo "[BŁĄD] Nie znaleziono Pythona 3.11+."
    echo "Uruchom pełny instalator (pobierze Pythona 3.12 automatycznie):"
    echo "  curl -fsSL https://raw.githubusercontent.com/piotrusioo/jezyk/main/install_macos.sh | bash"
    exit 1
  fi

  if [ ! -x ".venv/bin/python" ]; then
    echo "[1/3] Tworzenie środowiska wirtualnego ($PY_CMD)..."
    "$PY_CMD" -m venv .venv
  fi

  if ! ".venv/bin/python" -c "import fastapi, uvicorn, websockets, certifi, rawpy, cv2, PIL" >/dev/null 2>&1; then
    echo "[2/3] Instalacja bibliotek (tylko gotowe pakiety binarne, ok. 1-2 min)..."
    ".venv/bin/python" -m pip install --prefer-binary --upgrade pip wheel certifi || true
    ".venv/bin/python" -m pip install --prefer-binary --only-binary="$HEAVY_BINARY_PKGS" -r requirements.txt
  fi

  if ! ".venv/bin/python" -c "import webview, AppKit, WebKit, PyObjCTools.AppHelper" >/dev/null 2>&1; then
    echo "[3/3] Instalacja natywnego okna aplikacji (pywebview)..."
    ".venv/bin/python" -m pip install --prefer-binary --only-binary="$PYOBJC_BINARY_PKGS" pywebview || true
  fi
fi

echo "Tworzenie natywnej aplikacji „jeżyk.app” na Biurku..."
LAUNCH_SCRIPT="$APP_DIR/.launch_macos.sh"
cat > "$LAUNCH_SCRIPT" <<EOF
#!/bin/bash
export PATH="/Library/Frameworks/Python.framework/Versions/3.12/bin:/Library/Frameworks/Python.framework/Versions/3.13/bin:/Library/Frameworks/Python.framework/Versions/3.11/bin:/Library/Frameworks/Python.framework/Versions/3.14/bin:/opt/homebrew/opt/python@3.12/bin:/opt/homebrew/bin:/usr/local/opt/python@3.12/bin:/usr/local/bin:\$HOME/.local/bin:\$PATH"
APP_DIR="$APP_DIR"
LOG_FILE="\$APP_DIR/.fotoflow_cache/macos_app.log"
mkdir -p "\$APP_DIR/.fotoflow_cache"
cd "\$APP_DIR" || exit 1

PORT="8765"
if [ -f "\$APP_DIR/.fotoflow_cache/runtime_port" ]; then
  SAVED_PORT="\$(tr -dc '0-9' < "\$APP_DIR/.fotoflow_cache/runtime_port" 2>/dev/null || true)"
  if [ -n "\$SAVED_PORT" ]; then
    PORT="\$SAVED_PORT"
  fi
fi

focus_or_open() {
  local p="\$1"
  local focus_out
  focus_out="\$(curl -fsS --max-time 2 -X POST "http://127.0.0.1:\${p}/api/app/focus" 2>/dev/null || true)"
  case "\$focus_out" in
    *'"focused":true'*|*'"focused": true'*) exit 0 ;;
  esac
  open "http://127.0.0.1:\${p}"
  exit 0
}

if curl -fsS --max-time 1 "http://127.0.0.1:\${PORT}/api/system" >/dev/null 2>&1; then
  focus_or_open "\$PORT"
fi

# Zapobiegaj uruchomieniu drugiej kopii, jeśli pierwsza właśnie startuje po dwukliku
if pgrep -f "\$APP_DIR/run\.py" >/dev/null 2>&1; then
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    sleep 0.5
    if [ -f "\$APP_DIR/.fotoflow_cache/runtime_port" ]; then
      SAVED_PORT="\$(tr -dc '0-9' < "\$APP_DIR/.fotoflow_cache/runtime_port" 2>/dev/null || true)"
      if [ -n "\$SAVED_PORT" ]; then
        PORT="\$SAVED_PORT"
      fi
    fi
    if curl -fsS --max-time 1 "http://127.0.0.1:\${PORT}/api/system" >/dev/null 2>&1; then
      focus_or_open "\$PORT"
    fi
  done
  exit 0
fi

if [ -x "\$APP_DIR/.venv/bin/python" ] && "\$APP_DIR/.venv/bin/python" -c "import fastapi, uvicorn" >/dev/null 2>&1; then
  echo "=== \$(date '+%Y-%m-%d %H:%M:%S') Start jeżyk ===" >> "\$LOG_FILE"
  nohup "\$APP_DIR/.venv/bin/python" "\$APP_DIR/run.py" --desktop >> "\$LOG_FILE" 2>&1 </dev/null &
  exit 0
else
  open -a Terminal "\$APP_DIR/start_macos.command"
  exit 0
fi
EOF
chmod 755 "$LAUNCH_SCRIPT"

mkdir -p "$DESKTOP_DIR"

TMP_WORK="$(mktemp -d /tmp/jezyk_applet.XXXXXX)"
trap 'rm -rf "$TMP_WORK"' EXIT

# Zbuduj i podpisz paczkę .app w lokalnym /tmp (omija wyścigi iCloud Drive na ~/Desktop przy codesign!)
TMP_APP="$TMP_WORK/jeżyk.app"
TMP_CONTENTS="$TMP_APP/Contents"
TMP_RES="$TMP_CONTENTS/Resources"

TMP_SCPT="$TMP_WORK/jezyk_applet.applescript"
ESC_LAUNCH="${LAUNCH_SCRIPT//\\/\\\\}"
ESC_LAUNCH="${ESC_LAUNCH//\"/\\\"}"
ESC_LAUNCH="${ESC_LAUNCH//\'/\'\\\'\'}"
printf 'do shell script "/bin/bash '\''%s'\'' </dev/null >/dev/null 2>&1 &"\n' "$ESC_LAUNCH" > "$TMP_SCPT"
/usr/bin/osacompile -o "$TMP_APP" "$TMP_SCPT"

# Usuń domyślny Assets.car z osacompile (na macOS Sonoma/Sequoia potrafi nadpisać własną ikonę .icns!)
rm -f "$TMP_RES/Assets.car" "$TMP_RES/applet.icns"

# Zbuduj natywną ikonę .icns ze złotego logo web/logo.png (icon_512x512@2x.png MUSI mieć 1024x1024!)
ICON_BUILT=0
if [ -f "$APP_DIR/web/logo.png" ] && command -v sips >/dev/null 2>&1 && command -v iconutil >/dev/null 2>&1; then
  TMP_ICONSET="$TMP_WORK/AppIcon.iconset"
  mkdir -p "$TMP_ICONSET" "$TMP_RES"
  sips -s format png -z 16 16     "$APP_DIR/web/logo.png" --out "$TMP_ICONSET/icon_16x16.png" >/dev/null
  sips -s format png -z 32 32     "$APP_DIR/web/logo.png" --out "$TMP_ICONSET/icon_16x16@2x.png" >/dev/null
  sips -s format png -z 32 32     "$APP_DIR/web/logo.png" --out "$TMP_ICONSET/icon_32x32.png" >/dev/null
  sips -s format png -z 64 64     "$APP_DIR/web/logo.png" --out "$TMP_ICONSET/icon_32x32@2x.png" >/dev/null
  sips -s format png -z 128 128   "$APP_DIR/web/logo.png" --out "$TMP_ICONSET/icon_128x128.png" >/dev/null
  sips -s format png -z 256 256   "$APP_DIR/web/logo.png" --out "$TMP_ICONSET/icon_128x128@2x.png" >/dev/null
  sips -s format png -z 256 256   "$APP_DIR/web/logo.png" --out "$TMP_ICONSET/icon_256x256.png" >/dev/null
  sips -s format png -z 512 512   "$APP_DIR/web/logo.png" --out "$TMP_ICONSET/icon_256x256@2x.png" >/dev/null
  sips -s format png -z 512 512   "$APP_DIR/web/logo.png" --out "$TMP_ICONSET/icon_512x512.png" >/dev/null
  sips -s format png -z 1024 1024 "$APP_DIR/web/logo.png" --out "$TMP_ICONSET/icon_512x512@2x.png" >/dev/null
  if iconutil -c icns "$TMP_ICONSET" -o "$TMP_RES/applet.icns"; then
    ICON_BUILT=1
  fi
fi

# Awaryjne generowanie applet.icns przez Pillow, jeśli iconutil zawiedzie
if [ "$ICON_BUILT" -eq 0 ] && [ -f "$APP_DIR/web/logo.png" ] && [ -x "$APP_DIR/.venv/bin/python" ]; then
  if "$APP_DIR/.venv/bin/python" -c '
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert("RGBA").resize((1024, 1024), Image.LANCZOS)
im.save(sys.argv[2], format="ICNS")
' "$APP_DIR/web/logo.png" "$TMP_RES/applet.icns" >/dev/null 2>&1; then
    ICON_BUILT=1
  fi
fi

if [ "$ICON_BUILT" -eq 1 ] && [ -s "$TMP_RES/applet.icns" ]; then
  cp "$TMP_RES/applet.icns" "$TMP_RES/AppIcon.icns" 2>/dev/null || true
  echo "[OK] Zbudowano złotą ikonę jeżyk (applet.icns)."
else
  echo "[UWAGA] Nie udało się wygenerować applet.icns — sprawdź web/logo.png."
fi

if [ -x /usr/libexec/PlistBuddy ] && [ -f "$TMP_CONTENTS/Info.plist" ]; then
  /usr/libexec/PlistBuddy -c "Set :CFBundleName jeżyk" "$TMP_CONTENTS/Info.plist" >/dev/null 2>&1 || /usr/libexec/PlistBuddy -c "Add :CFBundleName string jeżyk" "$TMP_CONTENTS/Info.plist" >/dev/null 2>&1 || true
  /usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName jeżyk" "$TMP_CONTENTS/Info.plist" >/dev/null 2>&1 || /usr/libexec/PlistBuddy -c "Add :CFBundleDisplayName string jeżyk" "$TMP_CONTENTS/Info.plist" >/dev/null 2>&1 || true
  /usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier pl.jezyk.studio" "$TMP_CONTENTS/Info.plist" >/dev/null 2>&1 || /usr/libexec/PlistBuddy -c "Add :CFBundleIdentifier string pl.jezyk.studio" "$TMP_CONTENTS/Info.plist" >/dev/null 2>&1 || true
  /usr/libexec/PlistBuddy -c "Set :CFBundleIconFile applet" "$TMP_CONTENTS/Info.plist" >/dev/null 2>&1 || /usr/libexec/PlistBuddy -c "Add :CFBundleIconFile string applet" "$TMP_CONTENTS/Info.plist" >/dev/null 2>&1 || true
  /usr/libexec/PlistBuddy -c "Delete :CFBundleIconName" "$TMP_CONTENTS/Info.plist" >/dev/null 2>&1 || true
  /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString 1.1.0" "$TMP_CONTENTS/Info.plist" >/dev/null 2>&1 || /usr/libexec/PlistBuddy -c "Add :CFBundleShortVersionString string 1.1.0" "$TMP_CONTENTS/Info.plist" >/dev/null 2>&1 || true
  /usr/libexec/PlistBuddy -c "Set :CFBundleVersion 1.1.0" "$TMP_CONTENTS/Info.plist" >/dev/null 2>&1 || /usr/libexec/PlistBuddy -c "Add :CFBundleVersion string 1.1.0" "$TMP_CONTENTS/Info.plist" >/dev/null 2>&1 || true
  /usr/libexec/PlistBuddy -c "Set :NSHighResolutionCapable true" "$TMP_CONTENTS/Info.plist" >/dev/null 2>&1 || /usr/libexec/PlistBuddy -c "Add :NSHighResolutionCapable bool true" "$TMP_CONTENTS/Info.plist" >/dev/null 2>&1 || true
fi

chmod 755 "$APP_DIR/start_macos.command" "$APP_DIR/utworz_skrot_macos.command" "$LAUNCH_SCRIPT" 2>/dev/null || true
if [ -f "$APP_DIR/install_macos.sh" ]; then
  chmod 755 "$APP_DIR/install_macos.sh" 2>/dev/null || true
fi

# Wyczyść rozszerzone atrybuty i podpisz paczkę lokalnie w /tmp, potem przenieś atomowo na Biurko
xattr -cr "$APP_DIR" >/dev/null 2>&1 || true
xattr -cr "$TMP_APP" >/dev/null 2>&1 || true
codesign --force --deep --sign - "$TMP_APP" >/dev/null 2>&1 || true

rm -rf "$APP_BUNDLE"
mv "$TMP_APP" "$APP_BUNDLE"

xattr -dr com.apple.quarantine "$APP_BUNDLE" >/dev/null 2>&1 || true
if ! codesign --verify --deep --strict "$APP_BUNDLE" >/dev/null 2>&1; then
  xattr -cr "$APP_BUNDLE" >/dev/null 2>&1 || true
  codesign --force --deep --sign - "$APP_BUNDLE" >/dev/null 2>&1 || true
fi
touch "$APP_BUNDLE"

LSREG="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
if [ -x "$LSREG" ]; then
  "$LSREG" -f "$APP_BUNDLE" >/dev/null 2>&1 || true
fi

echo ""
echo "Gotowe! Aplikacja „jeżyk.app” ze złotą ikoną jest na Biurku."
echo "Możesz ją otwierać dwuklikiem z Biurka lub przeciągnąć do Docka."
