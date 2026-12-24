"""Punkt startowy aplikacji jeżyk (Windows 11, macOS, Linux).

Uruchamia lokalny serwer FastAPI oraz otwiera natywne okno aplikacji (jeśli zainstalowano
`pywebview`) lub automatycznie otwiera domyślną przeglądarkę.
"""

from __future__ import annotations

import argparse
import os
import socket
import sys
import threading
import time
import webbrowser
from pathlib import Path

from fotoflow.config import APP_NAME, BASE_DIR, WORK_DIR


def _ensure_stdio_for_pythonw() -> None:
    """Pod Windows pythonw.exe sys.stdout/stderr są None — przekieruj je do pliku logu."""
    if sys.stdout is None or sys.stderr is None:
        try:
            WORK_DIR.mkdir(parents=True, exist_ok=True)
            log_file = open(WORK_DIR / "app.log", "a", encoding="utf-8", buffering=1)
            if sys.stdout is None:
                sys.stdout = log_file
            if sys.stderr is None:
                sys.stderr = log_file
        except Exception:
            devnull = open(os.devnull, "w", encoding="utf-8")
            if sys.stdout is None:
                sys.stdout = devnull
            if sys.stderr is None:
                sys.stderr = devnull


def _set_windows_app_id() -> None:
    """Ustawia AppUserModelID na Windows 11, aby pasek zadań używał złotej ikony jeżyka."""
    if sys.platform == "win32":
        try:
            import ctypes

            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("pl.jezyk.studio")
        except Exception:
            pass


def _macos_activate_and_set_icon(logo_path: Path) -> None:
    """Na macOS podmienia ikonę Pythona w Docku na złotego jeżyka i wyciąga okno na wierzch."""
    if sys.platform != "darwin":
        return
    try:
        from AppKit import NSApplication, NSImage  # type: ignore

        app = NSApplication.sharedApplication()
        if logo_path.exists():
            img = NSImage.alloc().initWithContentsOfFile_(str(logo_path))
            if img is not None:
                app.setApplicationIconImage_(img)
        app.activateIgnoringOtherApps_(True)
    except Exception:
        pass


def _find_free_port(preferred: int = 8765) -> int:
    for port in (preferred, *range(8766, 8820)):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    return preferred


def _wait_for_server(host: str, port: int, timeout: float = 15.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with socket.create_connection((host, port), timeout=0.2):
                return True
        except OSError:
            time.sleep(0.15)
    return False


def main() -> None:
    _ensure_stdio_for_pythonw()
    _set_windows_app_id()

    import uvicorn

    parser = argparse.ArgumentParser(description=f"Uruchom {APP_NAME}")
    parser.add_argument("--host", default="127.0.0.1", help="Adres nasłuchu (domyślnie 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8765, help="Port serwera (domyślnie 8765)")
    parser.add_argument("--no-browser", action="store_true", help="Nie otwieraj okna/przeglądarki automatycznie")
    parser.add_argument("--desktop", action="store_true", help="Spróbuj uruchomić w natywnym oknie PyWebView")
    args = parser.parse_args()

    port = _find_free_port(args.port)
    url = f"http://{args.host}:{port}"

    config = uvicorn.Config("fotoflow.server:app", host=args.host, port=port, log_level="info")
    server = uvicorn.Server(config)

    if args.desktop and not args.no_browser:
        os.environ["JEZYK_DESKTOP_MODE"] = "1"
        try:
            import webview  # type: ignore

            server.install_signal_handlers = lambda: None
            t = threading.Thread(target=server.run, daemon=True)
            t.start()
            if not _wait_for_server(args.host, port, timeout=15.0):
                raise RuntimeError("Serwer nie wystartował w czasie 15s")
            try:
                webview.create_window(
                    APP_NAME,
                    url,
                    width=1440,
                    height=900,
                    min_size=(1024, 680),
                    background_color="#111110",
                )
            except TypeError:
                webview.create_window(APP_NAME, url, width=1440, height=900, min_size=(1024, 680))

            ico_path = BASE_DIR / "web" / "icon.ico"
            logo_path = BASE_DIR / "web" / "logo.png"
            if sys.platform == "win32" and ico_path.exists():
                try:
                    webview.start(icon=str(ico_path))
                except TypeError:
                    webview.start()
            elif sys.platform == "darwin":
                try:
                    webview.start(lambda: _macos_activate_and_set_icon(logo_path))
                except TypeError:
                    webview.start()
            else:
                webview.start()

            server.should_exit = True
            time.sleep(0.3)
            try:
                from fotoflow.db import checkpoint_and_close

                checkpoint_and_close()
            except Exception:
                pass
            os._exit(0)
        except Exception as exc:
            print(f"[INFO] Tryb natywnego okna niedostępny ({exc}) — otwieram przeglądarkę.")

    if not args.no_browser:
        def _open_later() -> None:
            _wait_for_server(args.host, port, timeout=10.0)
            webbrowser.open(url)

        threading.Thread(target=_open_later, daemon=True).start()

    print(f"\n  {APP_NAME} działa pod adresem: {url}\n  Aby zamknąć aplikację, naciśnij Ctrl+C.\n")
    server.run()


if __name__ == "__main__":
    main()
