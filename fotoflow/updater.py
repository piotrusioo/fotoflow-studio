"""Auto-aktualizator aplikacji jeżyk (obsługuje zarówno klon Git, jak i pobranie z ZIP bez gita)."""

from __future__ import annotations

import hashlib
import io
import json
import logging
import os
import re
import shutil
import ssl
import subprocess
import sys
import tempfile
import threading
import urllib.error
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath
from typing import Any, Optional

from . import __release_date__, __version__
from .config import BASE_DIR, WORK_DIR

logger = logging.getLogger(__name__)

GITHUB_REPO = "piotrusioo/jezyk"
GITHUB_BRANCH = "main"
GITHUB_API_COMMIT = f"https://api.github.com/repos/{GITHUB_REPO}/commits/{GITHUB_BRANCH}"
GITHUB_ZIP_URL = f"https://github.com/{GITHUB_REPO}/archive/refs/heads/{GITHUB_BRANCH}.zip"
VERSION_SHA_FILE = BASE_DIR / ".version_sha"

_PROTECTED_TOP_DIRS = {
    ".venv",
    ".git",
    ".fotoflow_cache",
    ".gdrive",
    ".local_brand_kit",
    "__pycache__",
    ".pytest_cache",
}
_PROTECTED_FILES = {".version_sha", ".launch_macos.sh"}
_HEAVY_BINARY_PKGS = (
    "numpy,scipy,opencv-python-headless,Pillow,rawpy,pydantic-core,"
    "websockets,protobuf,cffi,cryptography"
)
_SHA40_RE = re.compile(r"^[0-9a-f]{40}$")


def _build_ssl_context() -> ssl.SSLContext:
    """Buduje kontekst SSL z certifi (naprawia brak systemowych certyfikatów CA w python.org na macOS)."""
    env_ca = os.environ.get("SSL_CERT_FILE")
    if env_ca and Path(env_ca).is_file():
        try:
            return ssl.create_default_context(cafile=env_ca)
        except Exception:
            pass
    try:
        import certifi  # type: ignore

        cafile = certifi.where()
        if cafile and Path(cafile).is_file():
            return ssl.create_default_context(cafile=cafile)
    except Exception:
        pass
    return ssl.create_default_context()


def _sha256_file(path: Path) -> str:
    if not path.exists() or not path.is_file():
        return ""
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _has_working_git() -> bool:
    """Sprawdza czy istnieje działający git (na macOS omija stub /usr/bin/git bez Xcode CLT)."""
    git_bin = shutil.which("git")
    if not git_bin:
        return False
    if sys.platform == "darwin":
        try:
            if Path(git_bin).resolve() == Path("/usr/bin/git"):
                res = subprocess.run(
                    ["xcode-select", "-p"],
                    capture_output=True,
                    timeout=3,
                    check=False,
                )
                if res.returncode != 0:
                    return False
        except Exception:
            return False
    try:
        ver = subprocess.run(
            [git_bin, "--version"],
            capture_output=True,
            timeout=3,
            check=False,
        )
        return ver.returncode == 0
    except Exception:
        return False


def _is_git_repo(base_dir: Path) -> bool:
    return (base_dir / ".git").exists() and _has_working_git()


def _read_saved_sha(base_dir: Path) -> str:
    p = base_dir / ".version_sha"
    if not p.exists():
        return ""
    try:
        return p.read_text(encoding="utf-8").strip()
    except Exception:
        return ""


def _write_saved_sha(base_dir: Path, sha: str) -> None:
    if not sha:
        return
    try:
        (base_dir / ".version_sha").write_text(sha.strip(), encoding="utf-8")
    except Exception as exc:
        logger.debug("Nie udało się zapisać .version_sha: %s", exc)


def _fix_posix_script_permissions(root: Path) -> None:
    """Nadaje uprawnienia +x skryptom macOS/Linux i zdejmuje atrybut kwarantanny na macOS."""
    if sys.platform == "win32":
        return
    for name in ("start_macos.command", "utworz_skrot_macos.command", "install_macos.sh", ".launch_macos.sh"):
        p = root / name
        if p.exists() and p.is_file():
            try:
                os.chmod(p, 0o755)
            except Exception:
                pass
    if sys.platform == "darwin" and shutil.which("xattr"):
        try:
            subprocess.run(
                ["xattr", "-dr", "com.apple.quarantine", str(root)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=10,
                check=False,
            )
        except Exception:
            pass


def get_runtime_release_info(base_dir: Path = BASE_DIR) -> dict[str, str]:
    """Zwraca numer wersji, datę oraz skrócony hash aktualnego commita (Git lub fallback dla ZIP)."""
    release_date = __release_date__
    commit_sha = _read_saved_sha(base_dir)[:7]
    if _is_git_repo(base_dir):
        try:
            proc = subprocess.run(
                ["git", "-C", str(base_dir), "log", "-1", "--format=%cs|%h"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=3,
                check=False,
            )
            out = (proc.stdout or "").strip()
            if proc.returncode == 0 and "|" in out:
                cs, sha = out.split("|", 1)
                cs = cs.strip()
                sha = sha.strip()
                if cs:
                    release_date = cs
                if sha:
                    commit_sha = sha[:7]
        except Exception as exc:
            logger.debug("Nie udało się odczytać daty/hasha z git: %s", exc)
    return {
        "version": __version__,
        "release_date": release_date,
        "commit_sha": commit_sha,
    }


def _fetch_remote_commit_api(timeout: int = 10) -> tuple[str, str, str]:
    req = urllib.request.Request(
        GITHUB_API_COMMIT,
        headers={
            "User-Agent": f"jezyk-app/{__version__}",
            "Accept": "application/vnd.github+json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=_build_ssl_context()) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        if exc.code in (403, 429):
            raise RuntimeError("Przekroczono chwilowy limit zapytań GitHub API — spróbuj ponownie za kilka minut.") from exc
        raise RuntimeError(f"GitHub API zwrócił błąd HTTP {exc.code}.") from exc
    sha = str(data.get("sha") or "").strip()
    commit = data.get("commit") or {}
    msg = str(commit.get("message") or "").splitlines()[0].strip() if commit else ""
    commit_date = str((commit.get("committer") or {}).get("date") or "")[:10]
    return sha, msg, commit_date


def check_for_updates(base_dir: Optional[Path] = None) -> dict[str, Any]:
    """Sprawdza, czy na GitHubie jest nowsza wersja programu (Git lub API dla instalacji ZIP)."""
    root = Path(base_dir) if base_dir is not None else BASE_DIR
    rel = get_runtime_release_info(root)
    if _is_git_repo(root):
        try:
            fetch_res = subprocess.run(
                ["git", "-C", str(root), "fetch", "origin", "--quiet"],
                timeout=15,
                check=False,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            if fetch_res.returncode != 0:
                raise RuntimeError(f"git fetch zakończył się kodem {fetch_res.returncode}")
            local = subprocess.check_output(
                ["git", "-C", str(root), "rev-parse", "HEAD"], text=True, timeout=5
            ).strip()
            remote = subprocess.check_output(
                ["git", "-C", str(root), "rev-parse", f"origin/{GITHUB_BRANCH}"], text=True, timeout=5
            ).strip()
            behind_str = subprocess.check_output(
                ["git", "-C", str(root), "rev-list", "--count", f"HEAD..origin/{GITHUB_BRANCH}"],
                text=True,
                timeout=5,
            ).strip()
            behind = int(behind_str) if behind_str.isdigit() else 0
            latest_msg = ""
            remote_date = ""
            if behind > 0:
                latest_msg = subprocess.check_output(
                    ["git", "-C", str(root), "log", "-1", "--pretty=%s", f"origin/{GITHUB_BRANCH}"],
                    text=True,
                    timeout=5,
                ).strip()
                remote_date = subprocess.check_output(
                    ["git", "-C", str(root), "log", "-1", "--pretty=%cs", f"origin/{GITHUB_BRANCH}"],
                    text=True,
                    timeout=5,
                ).strip()
            return {
                "update_available": behind > 0,
                "behind": behind,
                "current_version": rel["version"],
                "release_date": rel["release_date"],
                "local_commit": local[:7],
                "remote_commit": remote[:7],
                "remote_date": remote_date,
                "latest_message": latest_msg,
                "mode": "git",
            }
        except Exception as exc:
            logger.debug("Błąd sprawdzania aktualizacji przez Git, próbuję API: %s", exc)

    # Tryb ZIP (lub fallback bez gita)
    try:
        remote_sha, remote_msg, remote_date = _fetch_remote_commit_api(timeout=10)
        local_sha = _read_saved_sha(root) or rel.get("commit_sha", "")
        is_newer = bool(remote_sha and (not local_sha or not remote_sha.startswith(local_sha[:7])))
        return {
            "update_available": is_newer,
            "behind": 1 if is_newer else 0,
            "current_version": rel["version"],
            "release_date": rel["release_date"],
            "local_commit": local_sha[:7] if local_sha else "zip",
            "remote_commit": remote_sha[:7],
            "remote_date": remote_date,
            "latest_message": remote_msg,
            "mode": "zip",
        }
    except Exception as exc:
        return {
            "update_available": False,
            "behind": 0,
            "current_version": rel["version"],
            "release_date": rel["release_date"],
            "error": str(exc),
            "mode": "zip",
        }


def _safe_extract_zip(zf: zipfile.ZipFile, dest_dir: Path) -> None:
    """Rozpakowuje archiwum ZIP z ochroną przed path traversal (ZipSlip)."""
    dest_resolved = dest_dir.resolve()
    for info in zf.infolist():
        pure = PurePosixPath(info.filename.replace("\\", "/"))
        if pure.is_absolute() or ".." in pure.parts:
            raise ValueError(f"Niebezpieczna ścieżka w archiwum ZIP: {info.filename}")
        target = (dest_resolved / Path(*pure.parts)).resolve()
        try:
            target.relative_to(dest_resolved)
        except ValueError as exc:
            raise ValueError(f"Ścieżka wychodzi poza katalog docelowy: {info.filename}") from exc
    zf.extractall(dest_resolved)


def _extract_sha_from_zip_comment(zip_bytes: bytes) -> str:
    """Odczytuje 40-znakowy hash commita z komentarza archiwum ZIP generowanego przez GitHub."""
    try:
        with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
            comment = (zf.comment or b"").decode("ascii", errors="ignore").strip().lower()
            if _SHA40_RE.match(comment):
                return comment
    except Exception:
        pass
    return ""


def _apply_zip_archive(zip_bytes: bytes, root: Path) -> int:
    """Bezpiecznie rozpakowuje archiwum GitHub ZIP nad katalogiem aplikacji, chroniąc dane użytkownika."""
    copied = 0
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
            _safe_extract_zip(zf, tmp_path)

        subdirs = [d for d in tmp_path.iterdir() if d.is_dir()]
        src_root = subdirs[0] if len(subdirs) == 1 else tmp_path

        for src_item in src_root.rglob("*"):
            if not src_item.is_file():
                continue
            rel = src_item.relative_to(src_root)
            if not rel.parts:
                continue
            if (
                rel.parts[0] in _PROTECTED_TOP_DIRS
                or rel.parts[0].startswith("brand_kit_")
                or rel.name in _PROTECTED_FILES
            ):
                continue
            dst_item = root / rel
            dst_item.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src_item, dst_item)
            if sys.platform != "win32" and dst_item.suffix in (".command", ".sh"):
                try:
                    os.chmod(dst_item, 0o755)
                except Exception:
                    pass
            copied += 1
    return copied


def apply_update(base_dir: Optional[Path] = None) -> dict[str, Any]:
    """Pobiera i instaluje najnowszą wersję z GitHuba oraz doinstalowuje nowe zależności z requirements.txt."""
    root = Path(base_dir) if base_dir is not None else BASE_DIR
    req_file = root / "requirements.txt"
    req_hash_before = _sha256_file(req_file)
    mode = "git"
    new_sha = ""
    output_msg = ""

    if _is_git_repo(root):
        fetch_res = subprocess.run(
            ["git", "-C", str(root), "fetch", "origin", GITHUB_BRANCH],
            capture_output=True,
            text=True,
            timeout=45,
        )
        if fetch_res.returncode != 0:
            raise RuntimeError(
                f"Nie udało się pobrać zmian przez Git: {(fetch_res.stderr or fetch_res.stdout).strip()[:240]}"
            )
        merge_res = subprocess.run(
            ["git", "-C", str(root), "merge", "--ff-only", f"origin/{GITHUB_BRANCH}"],
            capture_output=True,
            text=True,
            timeout=45,
        )
        if merge_res.returncode != 0:
            # Jeśli drzewo robocze ma lokalne zmiany (np. chmod +x), użyj tymczasowej tożsamości git dla autostash
            merge_res = subprocess.run(
                [
                    "git",
                    "-C",
                    str(root),
                    "-c",
                    "user.name=jezyk",
                    "-c",
                    "user.email=jezyk@local",
                    "pull",
                    "--ff-only",
                    "--autostash",
                    "origin",
                    GITHUB_BRANCH,
                ],
                capture_output=True,
                text=True,
                timeout=45,
            )
        if merge_res.returncode != 0:
            raise RuntimeError(
                f"Nie udało się zaktualizować przez Git: {(merge_res.stderr or merge_res.stdout).strip()[:240]}"
            )
        new_sha = subprocess.check_output(
            ["git", "-C", str(root), "rev-parse", "HEAD"], text=True, timeout=5
        ).strip()
        output_msg = (merge_res.stdout or "").strip()
        _write_saved_sha(root, new_sha)
        _fix_posix_script_permissions(root)
    else:
        mode = "zip"
        remote_sha = ""
        try:
            remote_sha, _msg, _remote_date = _fetch_remote_commit_api(timeout=15)
        except Exception as exc:
            logger.debug("GitHub API niedostępne przy apply_update ZIP (użyję komentarza ZIP): %s", exc)
        req = urllib.request.Request(GITHUB_ZIP_URL, headers={"User-Agent": f"jezyk-app/{__version__}"})
        with urllib.request.urlopen(req, timeout=60, context=_build_ssl_context()) as resp:
            zip_bytes = resp.read()
        if not remote_sha:
            remote_sha = _extract_sha_from_zip_comment(zip_bytes)
        copied = _apply_zip_archive(zip_bytes, root)
        new_sha = remote_sha
        _write_saved_sha(root, new_sha)
        _fix_posix_script_permissions(root)
        output_msg = f"Zaktualizowano {copied} plików."

    req_hash_after = _sha256_file(req_file)
    deps_updated = False
    if req_hash_after and req_hash_after != req_hash_before and req_file.exists():
        pip_env = {
            **os.environ,
            "PIP_PREFER_BINARY": "1",
            "PIP_DISABLE_PIP_VERSION_CHECK": "1",
            "PIP_NO_INPUT": "1",
        }
        pip_res = subprocess.run(
            [
                sys.executable,
                "-m",
                "pip",
                "install",
                "--prefer-binary",
                f"--only-binary={_HEAVY_BINARY_PKGS}",
                "--disable-pip-version-check",
                "-r",
                str(req_file),
            ],
            capture_output=True,
            text=True,
            timeout=240,
            env=pip_env,
        )
        if pip_res.returncode != 0:
            err_tail = ((pip_res.stderr or pip_res.stdout) or "").strip().splitlines()[-3:]
            raise RuntimeError(
                "Nie udało się zaktualizować bibliotek Python: " + " | ".join(err_tail)[:260]
            )
        deps_updated = True

    return {
        "updated": True,
        "restarting": True,
        "commit": new_sha[:7] if new_sha else "",
        "deps_updated": deps_updated,
        "mode": mode,
        "output": output_msg,
    }


def _build_restart_command(
    base_dir: Path,
    exe: str,
    is_desktop: bool,
    port: int,
    platform_name: Optional[str] = None,
) -> list[str]:
    """Buduje polecenie ponownego uruchomienia aplikacji z zachowaniem portu i trybu okna."""
    plat = platform_name or sys.platform
    launch_exe = exe
    if plat == "win32" and is_desktop:
        candidate = Path(exe).with_name("pythonw.exe")
        if candidate.exists():
            launch_exe = str(candidate)

    args = [launch_exe, str(base_dir / "run.py"), "--port", str(int(port))]
    if is_desktop:
        args.append("--desktop")
    else:
        args.append("--no-browser")
    return args


def schedule_self_restart(delay_sec: float = 0.8) -> None:
    """Planuje czysty restart procesu po wysłaniu odpowiedzi HTTP."""
    is_desktop = os.environ.get("JEZYK_DESKTOP_MODE") == "1"
    try:
        current_port = int(os.environ.get("JEZYK_SERVER_PORT") or "8765")
    except ValueError:
        current_port = 8765
    old_pid = os.getpid()
    exe = sys.executable

    launch_args = _build_restart_command(BASE_DIR, exe, is_desktop=is_desktop, port=current_port)
    log_path = str(WORK_DIR / ("macos_app.log" if sys.platform == "darwin" else "app.log"))

    if sys.platform == "win32":
        helper_code = (
            "import subprocess, time; "
            "time.sleep(1.6); "
            f"subprocess.Popen({launch_args!r}, cwd={str(BASE_DIR)!r})"
        )
    else:
        # Czekaj aż stary proces faktycznie zwolni port (maks. 10s), potem uruchom nową instancję w nowej sesji
        helper_code = (
            "import os, subprocess, time; "
            f"old_pid = {old_pid!r}; "
            "deadline = time.time() + 10.0\n"
            "while time.time() < deadline:\n"
            "    try:\n"
            "        os.kill(old_pid, 0)\n"
            "        time.sleep(0.15)\n"
            "    except OSError:\n"
            "        break\n"
            "time.sleep(0.35)\n"
            f"os.makedirs({str(WORK_DIR)!r}, exist_ok=True)\n"
            f"log_f = open({log_path!r}, 'a', encoding='utf-8')\n"
            f"subprocess.Popen({launch_args!r}, cwd={str(BASE_DIR)!r}, "
            "stdin=subprocess.DEVNULL, stdout=log_f, stderr=log_f, start_new_session=True)\n"
        )

    kwargs: dict[str, Any] = {
        "cwd": str(BASE_DIR),
        "stdin": subprocess.DEVNULL,
        "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL,
    }
    if sys.platform == "win32":
        flags = getattr(subprocess, "DETACHED_PROCESS", 0x00000008) | getattr(
            subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200
        )
        kwargs["creationflags"] = flags
    else:
        kwargs["start_new_session"] = True

    try:
        subprocess.Popen([exe, "-c", helper_code], **kwargs)
    except Exception as exc:
        logger.warning("Nie udało się uruchomić procesu restartu: %s", exc)
        return

    def _exit() -> None:
        try:
            runtime_port_file = WORK_DIR / "runtime_port"
            if runtime_port_file.exists():
                runtime_port_file.unlink()
        except Exception:
            pass
        try:
            from .db import checkpoint_and_close

            checkpoint_and_close()
        except Exception:
            pass
        os._exit(0)

    t = threading.Timer(delay_sec, _exit)
    t.daemon = True
    t.start()
