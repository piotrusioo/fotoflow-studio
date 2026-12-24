#!/bin/bash
set -e
export PATH="/Library/Frameworks/Python.framework/Versions/3.12/bin:/Library/Frameworks/Python.framework/Versions/3.11/bin:/Library/Frameworks/Python.framework/Versions/3.13/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

APP_DIR="$(cd "$(dirname "$0")" && pwd)"
DESKTOP_DIR="$HOME/Desktop"
APP_BUNDLE="$DESKTOP_DIR/jeżyk.app"
CONTENTS="$APP_BUNDLE/Contents"
MACOS_DIR="$CONTENTS/MacOS"
RES_DIR="$CONTENTS/Resources"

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
echo "  jeżyk — Instalator aplikacji macOS (.app)"
echo "========================================================"

PY_CMD="$(find_python || true)"
if [ -z "$PY_CMD" ]; then
  echo "[BŁĄD] Nie znaleziono Pythona 3.11+."
  echo "Pobierz Pythona 3.12 z: https://www.python.org/downloads/macos/"
  echo "Po instalacji kliknij Install Certificates.command i uruchom ten instalator ponownie."
  read -p "Naciśnij Enter, aby zamknąć..."
  exit 1
fi

cd "$APP_DIR"
if [ ! -x ".venv/bin/python" ]; then
  echo "[1/3] Tworzenie środowiska wirtualnego ($PY_CMD)..."
  "$PY_CMD" -m venv .venv
  echo "[2/3] Instalacja bibliotek (tylko za pierwszym razem, ok. 1-2 min)..."
  ".venv/bin/python" -m pip install --upgrade pip
  ".venv/bin/python" -m pip install --prefer-binary -r requirements.txt
  echo "[3/3] Instalacja natywnego okna aplikacji (pywebview)..."
  ".venv/bin/python" -m pip install --prefer-binary pywebview || true
elif ! ".venv/bin/python" -c "import fastapi" >/dev/null 2>&1; then
  echo "[2/3] Dokańczanie przerwanej instalacji bibliotek..."
  ".venv/bin/python" -m pip install --prefer-binary -r requirements.txt
  ".venv/bin/python" -m pip install --prefer-binary pywebview || true
elif ! ".venv/bin/python" -c "import webview" >/dev/null 2>&1; then
  echo "Instalacja natywnego okna aplikacji (pywebview)..."
  ".venv/bin/python" -m pip install --prefer-binary pywebview || true
fi

echo "Tworzenie natywnej aplikacji „jeżyk.app” na Biurku..."
rm -rf "$APP_BUNDLE"
mkdir -p "$MACOS_DIR" "$RES_DIR"

# Zbuduj natywną ikonę .icns ze złotego logo web/logo.png
if [ -f "$APP_DIR/web/logo.png" ] && command -v sips >/dev/null 2>&1 && command -v iconutil >/dev/null 2>&1; then
  TMP_ICONSET="$(mktemp -d)/AppIcon.iconset"
  mkdir -p "$TMP_ICONSET"
  sips -z 16 16     "$APP_DIR/web/logo.png" --out "$TMP_ICONSET/icon_16x16.png" >/dev/null 2>&1 || true
  sips -z 32 32     "$APP_DIR/web/logo.png" --out "$TMP_ICONSET/icon_16x16@2x.png" >/dev/null 2>&1 || true
  sips -z 32 32     "$APP_DIR/web/logo.png" --out "$TMP_ICONSET/icon_32x32.png" >/dev/null 2>&1 || true
  sips -z 64 64     "$APP_DIR/web/logo.png" --out "$TMP_ICONSET/icon_32x32@2x.png" >/dev/null 2>&1 || true
  sips -z 128 128   "$APP_DIR/web/logo.png" --out "$TMP_ICONSET/icon_128x128.png" >/dev/null 2>&1 || true
  sips -z 256 256   "$APP_DIR/web/logo.png" --out "$TMP_ICONSET/icon_128x128@2x.png" >/dev/null 2>&1 || true
  sips -z 256 256   "$APP_DIR/web/logo.png" --out "$TMP_ICONSET/icon_256x256.png" >/dev/null 2>&1 || true
  sips -z 512 512   "$APP_DIR/web/logo.png" --out "$TMP_ICONSET/icon_256x256@2x.png" >/dev/null 2>&1 || true
  sips -z 512 512   "$APP_DIR/web/logo.png" --out "$TMP_ICONSET/icon_512x512.png" >/dev/null 2>&1 || true
  cp "$APP_DIR/web/logo.png" "$TMP_ICONSET/icon_512x512@2x.png" 2>/dev/null || true
  iconutil -c icns "$TMP_ICONSET" -o "$RES_DIR/AppIcon.icns" >/dev/null 2>&1 || true
  rm -rf "$(dirname "$TMP_ICONSET")"
fi

cat > "$CONTENTS/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>jeżyk</string>
  <key>CFBundleDisplayName</key>
  <string>jeżyk</string>
  <key>CFBundleIdentifier</key>
  <string>pl.jezyk.studio</string>
  <key>CFBundleVersion</key>
  <string>1.0.0</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleExecutable</key>
  <string>launcher</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>LSUIElement</key>
  <false/>
</dict>
</plist>
EOF

cat > "$MACOS_DIR/launcher" <<EOF
#!/bin/bash
export PATH="/Library/Frameworks/Python.framework/Versions/3.12/bin:/Library/Frameworks/Python.framework/Versions/3.11/bin:/Library/Frameworks/Python.framework/Versions/3.13/bin:/opt/homebrew/bin:/usr/local/bin:\$PATH"
APP_DIR="$APP_DIR"
if [ -x "\$APP_DIR/.venv/bin/python" ]; then
  mkdir -p "\$APP_DIR/.fotoflow_cache"
  cd "\$APP_DIR"
  exec "\$APP_DIR/.venv/bin/python" "\$APP_DIR/run.py" --desktop >> "\$APP_DIR/.fotoflow_cache/macos_app.log" 2>&1
else
  open -a Terminal "\$APP_DIR/start_macos.command"
fi
EOF

chmod +x "$APP_DIR/start_macos.command" "$APP_DIR/utworz_skrot_macos.command" "$MACOS_DIR/launcher"
xattr -cr "$APP_BUNDLE" >/dev/null 2>&1 || true
codesign --force --deep --sign - "$APP_BUNDLE" >/dev/null 2>&1 || true
touch "$APP_BUNDLE"

echo ""
echo "Gotowe! Aplikacja „jeżyk.app” jest na Biurku."
echo "Możesz ją przeciągnąć prosto do Docka — uruchomi się w własnym oknie bez Terminala!"
read -p "Naciśnij Enter, aby zamknąć..."
