"""Auto-aktualizator aplikacji jeżyk (obsługuje zarówno klon Git, jak i pobranie z ZIP bez gita)."""

from __future__ import annotations

import hashlib
import io
import json
import logging
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import urllib.request
import zipfile
from pathlib import Path
from typing import Any, Optional

from . import __release_date__, __version__
from .config import BASE_DIR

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
_PROTECTED_FILES = {".version_sha"}


def _sha256_file(path: Path) -> str:
    if not path.exists() or not path.is_file():
        return ""
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _is_git_repo(base_dir: Path) -> bool:
    return (base_dir / ".git").exists() and shutil.which("git") is not None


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
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    sha = str(data.get("sha") or "").strip()
    commit = data.get("commit") or {}
    msg = str(commit.get("message") or "").splitlines()[0].strip() if commit else ""
    commit_date = str((commit.get("committer") or {}).get("date") or "")[:10]
    return sha, msg, commit_date


def check_for_updates(base_dir: Optional[Path] = None) -> dict[str, Any]:
    """Sprawdza, czy na GitHubie jest nowsza wersja programu (Git lub API dla instalacji ZIP)."""
    root = Path(base_dir) if base_dir is not None else BASE_DIR
    if _is_git_repo(root):
        try:
            subprocess.run(
                ["git", "-C", str(root), "fetch", "origin", "--quiet"],
                timeout=15,
                check=False,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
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
                "current_version": __version__,
                "release_date": __release_date__,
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
        local_sha = _read_saved_sha(root)
        is_newer = bool(remote_sha and (not local_sha or not remote_sha.startswith(local_sha[:7])))
        return {
            "update_available": is_newer,
            "behind": 1 if is_newer else 0,
            "current_version": __version__,
            "release_date": __release_date__,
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
            "current_version": __version__,
            "release_date": __release_date__,
            "error": str(exc),
            "mode": "zip",
        }


def _apply_zip_archive(zip_bytes: bytes, root: Path) -> int:
    """Bezpiecznie rozpakowuje archiwum GitHub ZIP nad katalogiem aplikacji, chroniąc dane użytkownika."""
    copied = 0
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
            zf.extractall(tmp_path)

        subdirs = [d for d in tmp_path.iterdir() if d.is_dir()]
        src_root = subdirs[0] if len(subdirs) == 1 else tmp_path

        for src_item in src_root.rglob("*"):
            if not src_item.is_file():
                continue
            rel = src_item.relative_to(src_root)
            if not rel.parts:
                continue
            if rel.parts[0] in _PROTECTED_TOP_DIRS or rel.name in _PROTECTED_FILES:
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
        res = subprocess.run(
            ["git", "-C", str(root), "pull", "--ff-only", "--autostash", "origin", GITHUB_BRANCH],
            capture_output=True,
            text=True,
            timeout=45,
        )
        if res.returncode != 0:
            raise RuntimeError(
                f"Nie udało się zaktualizować przez Git: {(res.stderr or res.stdout).strip()[:240]}"
            )
        new_sha = subprocess.check_output(
            ["git", "-C", str(root), "rev-parse", "HEAD"], text=True, timeout=5
        ).strip()
        output_msg = (res.stdout or "").strip()
        _write_saved_sha(root, new_sha)
    else:
        mode = "zip"
        remote_sha, _msg = _fetch_remote_commit_api(timeout=15)
        req = urllib.request.Request(GITHUB_ZIP_URL, headers={"User-Agent": "jezyk-app/1.0"})
        with urllib.request.urlopen(req, timeout=60) as resp:
            zip_bytes = resp.read()
        copied = _apply_zip_archive(zip_bytes, root)
        new_sha = remote_sha
        _write_saved_sha(root, new_sha)
        output_msg = f"Zaktualizowano {copied} plików."

    req_hash_after = _sha256_file(req_file)
    deps_updated = False
    if req_hash_after and req_hash_after != req_hash_before and req_file.exists():
        subprocess.check_call([sys.executable, "-m", "pip", "install", "-r", str(req_file)], timeout=180)
        deps_updated = True

    return {
        "updated": True,
        "restarting": True,
        "commit": new_sha[:7] if new_sha else "",
        "deps_updated": deps_updated,
        "mode": mode,
        "output": output_msg,
    }


def schedule_self_restart(delay_sec: float = 0.8) -> None:
    """Planuje czysty restart procesu po wysłaniu odpowiedzi HTTP."""
    run_py = BASE_DIR / "run.py"
    is_desktop = os.environ.get("JEZYK_DESKTOP_MODE") == "1"
    exe = sys.executable

    if sys.platform == "win32" and is_desktop:
        candidate = Path(sys.executable).with_name("pythonw.exe")
        if candidate.exists():
            exe = str(candidate)

    launch_args = [exe, str(run_py)]
    if is_desktop:
        launch_args.append("--desktop")

    helper_code = (
        "import subprocess, time; "
        "time.sleep(1.5); "
        f"subprocess.Popen({launch_args!r}, cwd={str(BASE_DIR)!r})"
    )

    kwargs: dict[str, Any] = {"cwd": str(BASE_DIR), "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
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
            from .db import checkpoint_and_close

            checkpoint_and_close()
        except Exception:
            pass
        os._exit(0)

    t = threading.Timer(delay_sec, _exit)
    t.daemon = True
    t.start()
