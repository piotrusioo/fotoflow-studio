"""Punkt startowy aplikacji jeżyk (Windows 11, macOS, Linux).

Uruchamia lokalny serwer FastAPI oraz otwiera natywne okno aplikacji (jeśli zainstalowano
`pywebview`) lub automatycznie otwiera domyślną przeglądarkę.
"""

from __future__ import annotations

import argparse
import atexit
import inspect
import os
import socket
import subprocess
import sys
import threading
import time
import webbrowser
from pathlib import Path
from typing import Any, Optional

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


def _ensure_macos_ssl_certs() -> None:
    """Na macOS (instalator python.org) ustawia certifi jako domyślny plik CA dla całego procesu."""
    if sys.platform != "darwin":
        return
    if os.environ.get("SSL_CERT_FILE") and Path(os.environ["SSL_CERT_FILE"]).is_file():
        return
    try:
        import certifi  # type: ignore

        ca = certifi.where()
        if ca and Path(ca).is_file():
            os.environ["SSL_CERT_FILE"] = ca
            os.environ.setdefault("REQUESTS_CA_BUNDLE", ca)
    except Exception:
        pass


def _open_url(url: str) -> None:
    """Otwiera adres aplikacji w domyślnej przeglądarce (na macOS preferuje natywne `open`)."""
    if sys.platform == "darwin":
        try:
            subprocess.Popen(["open", url], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return
        except Exception:
            pass
    webbrowser.open(url)


def _macos_apply_icon_and_focus_on_main_thread(logo_path: Path) -> None:
    """Wywoływane wyłącznie na wątku głównym AppKit: ustawia ikonę Docka i wyciąga okno na wierzch."""
    try:
        from AppKit import NSApplication, NSImage  # type: ignore

        app = NSApplication.sharedApplication()
        try:
            app.setActivationPolicy_(0)  # NSApplicationActivationPolicyRegular
        except Exception:
            pass
        if logo_path.exists():
            img = NSImage.alloc().initWithContentsOfFile_(str(logo_path))
            if img is not None:
                app.setApplicationIconImage_(img)
        try:
            app.activateIgnoringOtherApps_(True)
        except Exception:
            pass
        try:
            for win in app.windows():
                if hasattr(win, "isMiniaturized") and win.isMiniaturized():
                    win.deminiaturize_(None)
                win.makeKeyAndOrderFront_(None)
        except Exception:
            pass
    except Exception as exc:
        print(f"[INFO] Nie udało się aktywować okna macOS: {exc}")


def _macos_activate_and_set_icon(logo_path: Path) -> None:
    """Na macOS bezpiecznie (przez wątek główny Cocoa) podmienia ikonę Docka i aktywuje okno."""
    if sys.platform != "darwin":
        return
    try:
        from PyObjCTools import AppHelper  # type: ignore

        AppHelper.callAfter(_macos_apply_icon_and_focus_on_main_thread, logo_path)
        AppHelper.callLater(0.5, _macos_apply_icon_and_focus_on_main_thread, logo_path)
    except Exception as exc:
        print(f"[INFO] PyObjCTools.AppHelper niedostępny przy aktywacji okna macOS: {exc}")


def _macos_hide_dock_icon_on_fallback() -> None:
    """Jeśli na macOS tryb PyWebView zawiedzie i przełączymy się na przeglądarkę, ukrywa pustą ikonę Pythona w Docku."""
    if sys.platform != "darwin":
        return

    def _hide() -> None:
        try:
            from AppKit import NSApplication  # type: ignore

            NSApplication.sharedApplication().setActivationPolicy_(2)  # NSApplicationActivationPolicyProhibited
        except Exception:
            pass

    if threading.current_thread() is threading.main_thread():
        _hide()
    else:
        try:
            from PyObjCTools import AppHelper  # type: ignore

            AppHelper.callAfter(_hide)
        except Exception:
            pass


def _can_use_desktop_webview() -> tuple[bool, str]:
    """Sprawdza dostępność PyWebView (i PyObjC Cocoa/WebKit na macOS) przed uruchomieniem serwera."""
    try:
        import webview  # noqa: F401
    except Exception as exc:
        return False, f"brak pywebview ({exc})"
    if sys.platform == "darwin":
        try:
            import AppKit  # noqa: F401
            import WebKit  # noqa: F401
        except Exception as exc:
            return False, f"brak bibliotek Cocoa/WebKit ({exc})"
    return True, ""


def _find_free_port(preferred: int = 8765) -> int:
    for port in (preferred, *range(8766, 8820)):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            if os.name != "nt":
                try:
                    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                except OSError:
                    pass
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


def _write_runtime_port(port: int) -> None:
    try:
        WORK_DIR.mkdir(parents=True, exist_ok=True)
        (WORK_DIR / "runtime_port").write_text(str(port), encoding="utf-8")
    except Exception:
        pass


def _clear_runtime_port() -> None:
    try:
        p = WORK_DIR / "runtime_port"
        if p.exists():
            p.unlink()
    except Exception:
        pass


def _start_webview_compat(webview_mod: Any, func: Optional[Any] = None, icon: Optional[str] = None) -> None:
    """Wywołuje webview.start dokładnie raz z obsługiwanych przez daną wersję pywebview parametrów."""
    desired: dict[str, Any] = {"private_mode": False}
    if func is not None:
        desired["func"] = func
    if icon:
        desired["icon"] = icon

    try:
        sig = inspect.signature(webview_mod.start)
        params = sig.parameters
        has_var_kw = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values())
        if has_var_kw:
            kw = desired
        else:
            kw = {k: v for k, v in desired.items() if k in params}
    except (TypeError, ValueError):
        kw = {}
        if func is not None:
            kw["func"] = func
        if icon:
            kw["icon"] = icon

    webview_mod.start(**kw)


def main() -> None:
    _ensure_stdio_for_pythonw()
    _set_windows_app_id()
    _ensure_macos_ssl_certs()

    import uvicorn

    parser = argparse.ArgumentParser(description=f"Uruchom {APP_NAME}")
    parser.add_argument("--host", default="127.0.0.1", help="Adres nasłuchu (domyślnie 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8765, help="Port serwera (domyślnie 8765)")
    parser.add_argument("--no-browser", action="store_true", help="Nie otwieraj okna/przeglądarki automatycznie")
    parser.add_argument("--desktop", action="store_true", help="Spróbuj uruchomić w natywnym oknie PyWebView")
    args = parser.parse_args()

    port = _find_free_port(args.port)
    os.environ["JEZYK_SERVER_PORT"] = str(port)
    _write_runtime_port(port)
    atexit.register(_clear_runtime_port)
    url = f"http://{args.host}:{port}"

    config = uvicorn.Config("fotoflow.server:app", host=args.host, port=port, log_level="info")
    server = uvicorn.Server(config)
    server_thread: Optional[threading.Thread] = None

    if args.desktop and not args.no_browser:
        desktop_ok, desktop_reason = _can_use_desktop_webview()
        if not desktop_ok:
            print(f"[INFO] Tryb natywnego okna niedostępny ({desktop_reason}) — otwieram przeglądarkę.")
        else:
            os.environ["JEZYK_DESKTOP_MODE"] = "1"
            try:
                import webview  # type: ignore

                server.install_signal_handlers = lambda: None
                server_thread = threading.Thread(target=server.run, daemon=True)
                server_thread.start()
                if not _wait_for_server(args.host, port, timeout=15.0):
                    raise RuntimeError("Serwer nie wystartował w czasie 15s")

                try:
                    win = webview.create_window(
                        APP_NAME,
                        url,
                        width=1360,
                        height=840,
                        min_size=(1024, 680),
                        background_color="#111110",
                    )
                except TypeError:
                    win = webview.create_window(APP_NAME, url, width=1360, height=840, min_size=(1024, 680))

                shown_event = threading.Event()
                shown_hooked = False
                if win is not None and hasattr(win, "events") and hasattr(win.events, "shown"):
                    try:
                        win.events.shown += lambda: shown_event.set()
                        shown_hooked = True
                    except Exception:
                        shown_hooked = False

                ico_path = BASE_DIR / "web" / "icon.ico"
                logo_path = BASE_DIR / "web" / "logo.png"

                if sys.platform == "win32":
                    _start_webview_compat(webview, icon=str(ico_path) if ico_path.exists() else None)
                elif sys.platform == "darwin":
                    def _on_macos_start() -> None:
                        _macos_activate_and_set_icon(logo_path)
                        if shown_hooked and not shown_event.wait(6.0):
                            print("[UWAGA] Natywne okno macOS nie pojawiło się w 6s — otwieram przeglądarkę.")
                            os.environ["JEZYK_DESKTOP_MODE"] = "0"
                            _macos_hide_dock_icon_on_fallback()
                            _open_url(url)

                    _start_webview_compat(
                        webview,
                        func=_on_macos_start,
                        icon=str(logo_path) if logo_path.exists() else None,
                    )
                else:
                    _start_webview_compat(webview)

                server.should_exit = True
                time.sleep(0.3)
                _clear_runtime_port()
                try:
                    from fotoflow.db import checkpoint_and_close

                    checkpoint_and_close()
                except Exception:
                    pass
                os._exit(0)
            except Exception as exc:
                os.environ["JEZYK_DESKTOP_MODE"] = "0"
                _macos_hide_dock_icon_on_fallback()
                print(f"[INFO] Tryb natywnego okna niedostępny ({exc}) — otwieram przeglądarkę.")

    if not args.no_browser:
        def _open_later() -> None:
            _wait_for_server(args.host, port, timeout=10.0)
            _open_url(url)

        threading.Thread(target=_open_later, daemon=True).start()

    print(f"\n  {APP_NAME} działa pod adresem: {url}\n  Aby zamknąć aplikację, naciśnij Ctrl+C.\n")
    if server_thread is not None and server_thread.is_alive():
        try:
            while server_thread.is_alive():
                server_thread.join(timeout=0.5)
        except KeyboardInterrupt:
            server.should_exit = True
            server_thread.join(timeout=3.0)
    else:
        server.run()


if __name__ == "__main__":
    main()
