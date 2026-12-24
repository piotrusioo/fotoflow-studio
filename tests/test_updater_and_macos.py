"""Testy auto-aktualizatora (Git + ZIP + SSL certifi + restart), run.py i skryptów instalacyjnych macOS."""

from __future__ import annotations

import io
import json
import shutil
import ssl
import subprocess
import sys
import urllib.error
import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from fotoflow.server import app
from fotoflow import updater


class _FakeUrlResponse:
    def __init__(self, payload: bytes):
        self._payload = payload

    def read(self) -> bytes:
        return self._payload

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


def test_updater_ssl_context_uses_certifi_and_env(tmp_path: Path, monkeypatch):
    """Sprawdza, że _build_ssl_context korzysta z certifi (naprawa SSL na macOS python.org)."""
    import certifi

    monkeypatch.delenv("SSL_CERT_FILE", raising=False)
    ctx = updater._build_ssl_context()
    assert isinstance(ctx, ssl.SSLContext)
    assert Path(certifi.where()).is_file()

    called_cafile: list[str] = []
    real_create = ssl.create_default_context

    def spy_create(*args, **kwargs):
        if kwargs.get("cafile"):
            called_cafile.append(str(kwargs["cafile"]))
        return real_create(*args, **kwargs)

    monkeypatch.setattr(ssl, "create_default_context", spy_create)
    updater._build_ssl_context()
    assert called_cafile and Path(called_cafile[0]).resolve() == Path(certifi.where()).resolve()


def test_updater_zip_check_and_apply_end_to_end(tmp_path: Path, monkeypatch):
    """Sprawdza pełny cykl ZIP: check_for_updates + apply_update (3-krotka API, SSL context, ochrona plików, pip)."""
    app_root = tmp_path / "jezyk_zip"
    app_root.mkdir()
    (app_root / ".venv").mkdir()
    (app_root / ".venv" / "marker.txt").write_text("KEEP_VENV", encoding="utf-8")
    (app_root / ".local_brand_kit").mkdir()
    (app_root / ".local_brand_kit" / "brand.txt").write_text("KEEP_BRAND", encoding="utf-8")
    (app_root / ".gdrive").mkdir()
    (app_root / ".gdrive" / "token.json").write_text("KEEP_GD", encoding="utf-8")
    (app_root / ".fotoflow_cache").mkdir()
    (app_root / ".fotoflow_cache" / "runtime_port").write_text("8765", encoding="utf-8")
    (app_root / ".launch_macos.sh").write_text("#!/bin/bash\necho KEEP_LAUNCH\n", encoding="utf-8")
    (app_root / "run.py").write_text("# OLD RUN", encoding="utf-8")
    (app_root / "requirements.txt").write_text("fastapi>=0.115.0\n", encoding="utf-8")

    remote_sha = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678"
    commit_json = json.dumps(
        {
            "sha": remote_sha,
            "commit": {
                "message": "Naprawa macOS i aktualizacji\n\nSzczegóły",
                "committer": {"date": "2026-12-24T17:00:00Z"},
            },
        }
    ).encode("utf-8")

    zip_buf = io.BytesIO()
    with zipfile.ZipFile(zip_buf, "w") as zf:
        zf.writestr("jezyk-main/run.py", "# NEW RUN")
        zf.writestr("jezyk-main/requirements.txt", "fastapi>=0.115.0\ncertifi>=2024.8.30\n")
        zf.writestr("jezyk-main/.venv/marker.txt", "CORRUPT")
        zf.writestr("jezyk-main/.local_brand_kit/brand.txt", "CORRUPT")
        zf.writestr("jezyk-main/.gdrive/token.json", "CORRUPT")
        zf.writestr("jezyk-main/.launch_macos.sh", "CORRUPT")
        zf.writestr("jezyk-main/.version_sha", "WRONG_SHA")
    zip_bytes = zip_buf.getvalue()

    seen_contexts: list[object] = []

    def fake_urlopen(req, timeout=10, context=None):
        seen_contexts.append(context)
        url = req.full_url if hasattr(req, "full_url") else str(req)
        if "api.github.com" in url:
            return _FakeUrlResponse(commit_json)
        return _FakeUrlResponse(zip_bytes)

    pip_calls: list[tuple[list[str], dict]] = []
    real_run = updater.subprocess.run

    def fake_run(cmd, *args, **kwargs):
        if isinstance(cmd, list) and len(cmd) >= 3 and cmd[1:3] == ["-m", "pip"]:
            pip_calls.append((list(cmd), dict(kwargs.get("env") or {})))
            return subprocess.CompletedProcess(cmd, 0, stdout="Successfully installed", stderr="")
        return real_run(cmd, *args, **kwargs)

    monkeypatch.setattr(updater.urllib.request, "urlopen", fake_urlopen)
    monkeypatch.setattr(updater.subprocess, "run", fake_run)

    # 1. Przed aktualizacją: brak .version_sha -> update_available=True
    chk1 = updater.check_for_updates(app_root)
    assert chk1["mode"] == "zip"
    assert chk1["update_available"] is True
    assert chk1["remote_commit"] == remote_sha[:7]
    assert chk1["remote_date"] == "2026-12-24"
    assert chk1["latest_message"] == "Naprawa macOS i aktualizacji"

    # 2. Zastosowanie aktualizacji (nie może wybuchnąć przy rozpakowywaniu 3-krotki!)
    res = updater.apply_update(app_root)
    assert res["updated"] is True
    assert res["mode"] == "zip"
    assert res["commit"] == remote_sha[:7]
    assert res["deps_updated"] is True

    # Wszystkie wywołania HTTPS otrzymały jawny SSLContext
    assert len(seen_contexts) >= 3
    assert all(isinstance(c, ssl.SSLContext) for c in seen_contexts)

    # Pip został uruchomiony z --prefer-binary, --only-binary=... i PIP_NO_INPUT=1
    assert len(pip_calls) == 1
    pip_cmd, pip_env = pip_calls[0]
    assert "--prefer-binary" in pip_cmd
    assert "--disable-pip-version-check" in pip_cmd
    only_bin_args = [a for a in pip_cmd if a.startswith("--only-binary=")]
    assert len(only_bin_args) == 1
    for pkg in ("rawpy", "numpy", "cryptography", "websockets"):
        assert pkg in only_bin_args[0]
    assert pip_env.get("PIP_NO_INPUT") == "1"

    # Pliki aplikacji zaktualizowane, pliki użytkownika i .launch_macos.sh nietknięte
    assert (app_root / "run.py").read_text(encoding="utf-8") == "# NEW RUN"
    assert (app_root / ".version_sha").read_text(encoding="utf-8").strip() == remote_sha
    assert (app_root / ".venv" / "marker.txt").read_text(encoding="utf-8") == "KEEP_VENV"
    assert (app_root / ".local_brand_kit" / "brand.txt").read_text(encoding="utf-8") == "KEEP_BRAND"
    assert (app_root / ".gdrive" / "token.json").read_text(encoding="utf-8") == "KEEP_GD"
    assert "KEEP_LAUNCH" in (app_root / ".launch_macos.sh").read_text(encoding="utf-8")

    # 3. Po aktualizacji: .version_sha zgadza się z remote_sha -> update_available=False
    chk2 = updater.check_for_updates(app_root)
    assert chk2["update_available"] is False
    assert chk2["local_commit"] == remote_sha[:7]


def test_updater_zip_rejects_zipslip(tmp_path: Path):
    """Sprawdza ochronę przed path traversal (ZipSlip) przy rozpakowywaniu aktualizacji ZIP."""
    app_root = tmp_path / "app"
    app_root.mkdir()
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("../escape.txt", "BAD")

    with pytest.raises(ValueError, match="Niebezpieczna ścieżka"):
        updater._apply_zip_archive(buf.getvalue(), app_root)


def test_updater_rate_limit_friendly_error(tmp_path: Path, monkeypatch):
    """Sprawdza przyjazny komunikat błędu dla HTTP 403/429 z GitHub API."""
    def fake_urlopen(req, timeout=10, context=None):
        raise urllib.error.HTTPError(
            url="https://api.github.com/repos/piotrusioo/jezyk/commits/main",
            code=403,
            msg="Forbidden",
            hdrs=None,
            fp=None,
        )

    monkeypatch.setattr(updater.urllib.request, "urlopen", fake_urlopen)
    res = updater.check_for_updates(tmp_path)
    assert res["update_available"] is False
    assert "limit" in res["error"].lower()


def test_updater_zip_apply_uses_zip_comment_sha_when_api_rate_limited(tmp_path: Path, monkeypatch):
    """Gdy GitHub API zwraca 403, apply_update ZIP nadal pobiera archiwum i odczytuje SHA z komentarza ZIP."""
    app_root = tmp_path / "jezyk_rl"
    app_root.mkdir()
    (app_root / "run.py").write_text("# OLD", encoding="utf-8")

    comment_sha = "0123456789abcdef0123456789abcdef01234567"
    zip_buf = io.BytesIO()
    with zipfile.ZipFile(zip_buf, "w") as zf:
        zf.comment = comment_sha.encode("ascii")
        zf.writestr("jezyk-main/run.py", "# UPDATED_WITHOUT_API")
    zip_bytes = zip_buf.getvalue()

    def fake_urlopen(req, timeout=10, context=None):
        url = req.full_url if hasattr(req, "full_url") else str(req)
        if "api.github.com" in url:
            raise urllib.error.HTTPError(url=url, code=403, msg="Forbidden", hdrs=None, fp=None)
        return _FakeUrlResponse(zip_bytes)

    monkeypatch.setattr(updater.urllib.request, "urlopen", fake_urlopen)
    res = updater.apply_update(app_root)
    assert res["updated"] is True
    assert res["commit"] == comment_sha[:7]
    assert (app_root / ".version_sha").read_text(encoding="utf-8").strip() == comment_sha
    assert (app_root / "run.py").read_text(encoding="utf-8") == "# UPDATED_WITHOUT_API"


def test_updater_has_working_git_rejects_broken_binary(monkeypatch):
    """Sprawdza, że _has_working_git odrzuca niedziałający binarny git (np. uszkodzony CLT po aktualizacji macOS)."""
    monkeypatch.setattr(updater.shutil, "which", lambda name: "/opt/broken/git")
    monkeypatch.setattr(
        updater.subprocess,
        "run",
        lambda *a, **kw: subprocess.CompletedProcess(a[0], 1, stdout="", stderr="invalid active developer path"),
    )
    assert updater._has_working_git() is False


@pytest.mark.skipif(shutil.which("git") is None, reason="Brak git w środowisku testowym")
def test_updater_git_mode_real_repo_and_dirty_autostash(tmp_path: Path, monkeypatch):
    """Sprawdza aktualizację w trybie Git na prawdziwym lokalnym repozytorium (w tym autostash bez user.name)."""
    origin = tmp_path / "origin.git"
    seed = tmp_path / "seed"
    clone_dir = tmp_path / "app_clone"

    git_env = {
        **{k: v for k, v in __import__("os").environ.items() if not k.startswith("GIT_")},
        "GIT_CONFIG_NOSYSTEM": "1",
        "HOME": str(tmp_path / "empty_home"),
    }
    (tmp_path / "empty_home").mkdir()

    def run_git(cwd: Path, *args: str, with_identity: bool = True) -> None:
        cmd = ["git"]
        if with_identity:
            cmd.extend(["-c", "user.name=Test", "-c", "user.email=test@example.com"])
        cmd.extend(args)
        subprocess.run(cmd, cwd=str(cwd), env=git_env, check=True, capture_output=True, text=True)

    origin.mkdir()
    run_git(origin, "init", "--bare", "-b", "main")
    run_git(tmp_path, "clone", str(origin), str(seed))
    (seed / "run.py").write_text("# v1\n", encoding="utf-8")
    (seed / "notes.txt").write_text("v1\n", encoding="utf-8")
    run_git(seed, "add", ".")
    run_git(seed, "commit", "-m", "Initial commit")
    run_git(seed, "push", "-u", "origin", "main")

    run_git(tmp_path, "clone", str(origin), str(clone_dir))

    # Dodaj nowy commit w origin/main
    (seed / "run.py").write_text("# v2\n", encoding="utf-8")
    run_git(seed, "add", "run.py")
    run_git(seed, "commit", "-m", "Aktualizacja v2")
    run_git(seed, "push", "origin", "main")

    # Symuluj brak globalnego user.name/user.email oraz lokalną modyfikację w innym pliku (uruchomi autostash!)
    (clone_dir / "notes.txt").write_text("v1 local tweak\n", encoding="utf-8")
    monkeypatch.setenv("GIT_CONFIG_NOSYSTEM", "1")
    monkeypatch.setenv("HOME", str(tmp_path / "empty_home"))

    chk1 = updater.check_for_updates(clone_dir)
    assert chk1["mode"] == "git"
    assert chk1["update_available"] is True
    assert chk1["behind"] == 1
    assert chk1["latest_message"] == "Aktualizacja v2"

    res = updater.apply_update(clone_dir)
    assert res["updated"] is True
    assert res["mode"] == "git"
    assert (clone_dir / "run.py").read_text(encoding="utf-8") == "# v2\n"
    assert (clone_dir / ".version_sha").exists()

    chk2 = updater.check_for_updates(clone_dir)
    assert chk2["update_available"] is False


def test_updater_restart_command_matrix(tmp_path: Path):
    """Sprawdza budowanie polecenia restartu dla macOS/Windows, desktop/browser i zachowania portu."""
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    fake_py = fake_bin / "python.exe"
    fake_pyw = fake_bin / "pythonw.exe"
    fake_py.write_text("", encoding="utf-8")
    fake_pyw.write_text("", encoding="utf-8")

    # macOS desktop
    cmd_mac_desk = updater._build_restart_command(tmp_path, "/opt/py/python", True, 8765, platform_name="darwin")
    assert cmd_mac_desk == ["/opt/py/python", str(tmp_path / "run.py"), "--port", "8765", "--desktop"]

    # macOS browser (nie otwiera duplikatu karty — używa --no-browser!)
    cmd_mac_web = updater._build_restart_command(tmp_path, "/opt/py/python", False, 8770, platform_name="darwin")
    assert cmd_mac_web == ["/opt/py/python", str(tmp_path / "run.py"), "--port", "8770", "--no-browser"]

    # Windows desktop (przełącza na pythonw.exe)
    cmd_win_desk = updater._build_restart_command(tmp_path, str(fake_py), True, 8765, platform_name="win32")
    assert cmd_win_desk == [str(fake_pyw), str(tmp_path / "run.py"), "--port", "8765", "--desktop"]


def test_run_py_helpers_and_webview_compat(monkeypatch):
    """Sprawdza pomocniki run.py: _find_free_port, _can_use_desktop_webview, _ensure_macos_ssl_certs i _start_webview_compat."""
    import run as run_mod

    port = run_mod._find_free_port(8790)
    assert 8765 <= port <= 8820

    # Symulacja braku AppKit na macOS
    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setitem(sys.modules, "webview", object())
    monkeypatch.setitem(sys.modules, "AppKit", None)
    ok, reason = run_mod._can_use_desktop_webview()
    assert ok is False
    assert "Cocoa" in reason or "WebKit" in reason

    # _ensure_macos_ssl_certs ustawia SSL_CERT_FILE na certifi.where() na macOS
    import certifi

    monkeypatch.delenv("SSL_CERT_FILE", raising=False)
    monkeypatch.delenv("REQUESTS_CA_BUNDLE", raising=False)
    run_mod._ensure_macos_ssl_certs()
    assert Path(run_mod.os.environ["SSL_CERT_FILE"]).resolve() == Path(certifi.where()).resolve()

    # Kompatybilność _start_webview_compat: wywołuje start() DOKŁADNIE RAZ tylko z akceptowanymi parametrami
    calls: list[dict] = []

    class _OlderWebview:
        def start(self, func=None):
            calls.append({"func": func})

    cb = lambda: None
    run_mod._start_webview_compat(_OlderWebview(), func=cb, icon="logo.png")
    assert calls == [{"func": cb}]

    # Runtime TypeError wewnątrz start() NIE powoduje ponownego uruchomienia GUI
    runtime_calls = 0

    class _BrokenRuntimeWebview:
        def start(self, func=None, icon=None, private_mode=True):
            nonlocal runtime_calls
            runtime_calls += 1
            raise TypeError("internal cocoa type error")

    with pytest.raises(TypeError, match="internal cocoa type error"):
        run_mod._start_webview_compat(_BrokenRuntimeWebview(), func=cb, icon="logo.png")
    assert runtime_calls == 1


def test_api_app_focus_and_boot_id_endpoints(monkeypatch):
    """Sprawdza boot_id w /api/system oraz POST /api/app/focus (w tym odminimalizowanie okna macOS)."""
    client = TestClient(app)
    sys_r = client.get("/api/system")
    assert sys_r.status_code == 200
    assert sys_r.json().get("boot_id")

    r = client.post("/api/app/focus")
    assert r.status_code == 200
    body = r.json()
    assert "focused" in body and "desktop" in body

    # Symulacja macOS desktop ze zminimalizowanym oknem
    events: list[str] = []

    class _FakeWin:
        def isMiniaturized(self):
            return True

        def deminiaturize_(self, sender):
            events.append("deminiaturize")

        def makeKeyAndOrderFront_(self, sender):
            events.append("front")

    class _FakeNSApp:
        def __init__(self, wins):
            self._wins = wins

        def windows(self):
            return self._wins

        def activateIgnoringOtherApps_(self, flag):
            events.append("activate")

    class _FakeAppKit:
        NSApplication = type("NSApplication", (), {"sharedApplication": staticmethod(lambda: _FakeNSApp([_FakeWin()]))})

    class _FakeAppHelper:
        @staticmethod
        def callAfter(fn, *args, **kwargs):
            fn(*args, **kwargs)

    fake_pyobjc = type("PyObjCTools", (), {"AppHelper": _FakeAppHelper})
    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setenv("JEZYK_DESKTOP_MODE", "1")
    monkeypatch.setitem(sys.modules, "AppKit", _FakeAppKit)
    monkeypatch.setitem(sys.modules, "PyObjCTools", fake_pyobjc)

    r_ok = client.post("/api/app/focus")
    assert r_ok.status_code == 200
    assert r_ok.json() == {"focused": True, "desktop": True}
    assert events == ["activate", "deminiaturize", "front"]

    # Gdy Cocoa ma 0 okien -> focused=False (launcher otworzy przeglądarkę!)
    _FakeAppKit.NSApplication = type("NSApplication", (), {"sharedApplication": staticmethod(lambda: _FakeNSApp([]))})
    r_empty = client.post("/api/app/focus")
    assert r_empty.status_code == 200
    assert r_empty.json() == {"focused": False, "desktop": True}


def test_macos_scripts_lf_no_blocking_read_and_valid_structure():
    """Weryfikuje czystość LF, brak blokujących read -p, poprawną ikonę 1024x1024 i składnię bash -n."""
    repo_root = Path(__file__).resolve().parent.parent
    scripts = [
        repo_root / "install_macos.sh",
        repo_root / "start_macos.command",
        repo_root / "utworz_skrot_macos.command",
    ]

    for sc in scripts:
        assert sc.exists(), f"Brak skryptu {sc.name}"
        raw = sc.read_bytes()
        assert b"\r\n" not in raw, f"Wykryto CRLF w {sc.name}"
        assert b"\r" not in raw, f"Wykryto CR w {sc.name}"
        text = raw.decode("utf-8")
        assert text.startswith("#!/bin/bash\n"), f"Brak shebanga #!/bin/bash w {sc.name}"
        assert "read -p" not in text, f"Blokujące read -p w {sc.name} (uszkodzony klawisz Enter na Macu!)"

    shortcut_txt = (repo_root / "utworz_skrot_macos.command").read_text(encoding="utf-8")
    assert "sips -s format png -z 1024 1024" in shortcut_txt
    assert 'icon_512x512@2x.png' in shortcut_txt
    assert 'cp "$APP_DIR/web/logo.png"' not in shortcut_txt
    assert "Assets.car" in shortcut_txt
    assert "CFBundleIconName" in shortcut_txt
    assert "codesign --force --deep --sign -" in shortcut_txt
    assert "/api/app/focus" in shortcut_txt
    assert "TMP_APP=" in shortcut_txt
    assert "format=\"ICNS\"" in shortcut_txt
    assert "pgrep -f" in shortcut_txt
    assert "pyobjc-framework-Quartz" in shortcut_txt
    assert "pyobjc-framework-UniformTypeIdentifiers" in shortcut_txt

    install_txt = (repo_root / "install_macos.sh").read_text(encoding="utf-8")
    assert "xcode-select -p" in install_txt
    assert "--only-binary=" in install_txt
    assert "pyobjc-framework-Quartz" in install_txt
    assert "pyobjc-framework-UniformTypeIdentifiers" in install_txt
    assert "cryptography" in install_txt
    assert "checkout -f -B" in install_txt
    assert ".version_sha" in install_txt
    assert ".launch_macos.sh" in install_txt
    assert ".local_brand_kit" in install_txt
    assert "studio.db" in install_txt
    assert "utworz_skrot_macos.command" in install_txt

    start_txt = (repo_root / "start_macos.command").read_text(encoding="utf-8")
    assert "pyobjc-framework-Quartz" in start_txt
    assert '"$APP_DIR/run.py"' in start_txt

    bash_bin = shutil.which("bash")
    if bash_bin:
        for sc in scripts:
            proc = subprocess.run([bash_bin, "-n", str(sc)], capture_output=True, text=True, check=False)
            assert proc.returncode == 0, f"Błąd składni bash -n w {sc.name}: {proc.stderr}"
