"""Integracja z Google Drive API (OAuth2 desktop flow, wybór folderu, upload z paskiem postępu)."""

from __future__ import annotations

import json
import logging
import time
from pathlib import Path
from typing import Any, Callable, Optional

from .config import GDRIVE_DIR
from .raw_io import natural_sort_key

logger = logging.getLogger(__name__)

SCOPES = [
    "https://www.googleapis.com/auth/drive.file",
    "https://www.googleapis.com/auth/drive.metadata.readonly",
]

CREDENTIALS_FILE = GDRIVE_DIR / "credentials.json"
TOKEN_FILE = GDRIVE_DIR / "token.json"


def has_credentials_file() -> bool:
    return CREDENTIALS_FILE.exists() and CREDENTIALS_FILE.stat().st_size > 10


def save_credentials_json(content: bytes) -> None:
    parsed = json.loads(content.decode("utf-8"))
    if "installed" not in parsed and "web" not in parsed:
        raise ValueError("Plik credentials.json nie wygląda jak klucz OAuth2 z Google Cloud Console.")
    GDRIVE_DIR.mkdir(parents=True, exist_ok=True)
    CREDENTIALS_FILE.write_bytes(content)


def _load_valid_creds():
    from google.auth.transport.requests import Request
    from google.oauth2.credentials import Credentials

    if not TOKEN_FILE.exists():
        return None
    try:
        creds = Credentials.from_authorized_user_file(str(TOKEN_FILE), SCOPES)
        if creds and creds.expired and creds.refresh_token:
            creds.refresh(Request())
            TOKEN_FILE.write_text(creds.to_json(), encoding="utf-8")
        if creds and creds.valid:
            return creds
    except Exception as exc:
        logger.warning("Nie udało się odświeżyć tokenu Google Drive: %s", exc)
    return None


def get_gdrive_status() -> dict[str, Any]:
    """Zwraca stan połączenia z Dyskiem Google (gotowy / wymaga logowania / brak credentials.json)."""
    creds_present = has_credentials_file()
    creds = _load_valid_creds()
    if not creds:
        return {
            "connected": False,
            "has_credentials_file": creds_present,
            "user_email": None,
            "user_name": None,
        }
    try:
        from googleapiclient.discovery import build

        service = build("drive", "v3", credentials=creds, cache_discovery=False)
        about = service.about().get(fields="user(displayName,emailAddress)").execute()
        user = about.get("user", {})
        return {
            "connected": True,
            "has_credentials_file": creds_present,
            "user_email": user.get("emailAddress"),
            "user_name": user.get("displayName"),
        }
    except Exception as exc:
        logger.warning("Błąd sprawdzania konta Google Drive: %s", exc)
        return {
            "connected": False,
            "has_credentials_file": creds_present,
            "user_email": None,
            "user_name": None,
            "error": str(exc),
        }


def connect_gdrive_oauth() -> dict[str, Any]:
    """Uruchamia jednorazowe logowanie OAuth2 w lokalnej przeglądarce i zapisuje token."""
    if not has_credentials_file():
        raise FileNotFoundError(
            "Brak pliku credentials.json. Najpierw wgraj plik OAuth2 Desktop z Google Cloud Console."
        )
    from google_auth_oauthlib.flow import InstalledAppFlow

    flow = InstalledAppFlow.from_client_secrets_file(str(CREDENTIALS_FILE), SCOPES)
    creds = flow.run_local_server(port=0, prompt="consent", open_browser=True)
    GDRIVE_DIR.mkdir(parents=True, exist_ok=True)
    TOKEN_FILE.write_text(creds.to_json(), encoding="utf-8")
    return get_gdrive_status()


def disconnect_gdrive() -> None:
    if TOKEN_FILE.exists():
        TOKEN_FILE.unlink(missing_ok=True)


def list_gdrive_folders(limit: int = 60) -> list[dict[str, str]]:
    """Zwraca listę folderów na podłączonym Dysku Google (Dysk docelowy #2)."""
    creds = _load_valid_creds()
    if not creds:
        raise RuntimeError("Konto Google Drive nie jest połączone.")
    from googleapiclient.discovery import build

    service = build("drive", "v3", credentials=creds, cache_discovery=False)
    query = "mimeType='application/vnd.google-apps.folder' and trashed=false"
    res = (
        service.files()
        .list(
            q=query,
            spaces="drive",
            fields="files(id, name, webViewLink)",
            orderBy="modifiedTime desc",
            pageSize=limit,
        )
        .execute()
    )
    folders = [{"id": "root", "name": "Mój dysk (katalog główny)", "url": "https://drive.google.com/drive/my-drive"}]
    for f in res.get("files", []):
        folders.append(
            {
                "id": f["id"],
                "name": f["name"],
                "url": f.get("webViewLink", f"https://drive.google.com/drive/folders/{f['id']}"),
            }
        )
    return folders


def upload_folder_to_gdrive(
    local_folder: Path,
    parent_folder_id: Optional[str] = None,
    subfolder_name: Optional[str] = None,
    progress_cb: Optional[Callable[[int, int, str], None]] = None,
) -> dict[str, Any]:
    """Wysyła wszystkie wyeksportowane JPG-i z folderu lokalnego na Dysk Google z ponawianiem."""
    creds = _load_valid_creds()
    if not creds:
        raise RuntimeError("Konto Google Drive nie jest połączone. Zaloguj się w ustawieniach Dysku Google.")

    from googleapiclient.discovery import build
    from googleapiclient.http import MediaFileUpload

    service = build("drive", "v3", credentials=creds, cache_discovery=False)
    jpg_files = sorted(
        [
            p
            for p in local_folder.rglob("*")
            if p.is_file()
            and p.suffix.lower() in (".jpg", ".jpeg")
            and not any(
                part.lower() == "00_zajawka_socialmedia"
                or (part.lower().startswith("web_") and part.lower().endswith("px"))
                for part in p.relative_to(local_folder).parts[:-1]
            )
        ],
        key=lambda p: natural_sort_key(p.name),
    )
    if not jpg_files:
        raise ValueError("Brak plików JPG do wysłania na Dysk Google.")

    target_parent = parent_folder_id if parent_folder_id and parent_folder_id != "root" else None
    folder_title = (subfolder_name or local_folder.name).strip()

    folder_meta: dict[str, Any] = {
        "name": folder_title,
        "mimeType": "application/vnd.google-apps.folder",
    }
    if target_parent:
        folder_meta["parents"] = [target_parent]

    created = service.files().create(body=folder_meta, fields="id, webViewLink").execute()
    dest_folder_id = created["id"]
    dest_url = created.get("webViewLink", f"https://drive.google.com/drive/folders/{dest_folder_id}")

    total = len(jpg_files)
    uploaded = 0
    for idx, jpg_path in enumerate(jpg_files, start=1):
        media = MediaFileUpload(str(jpg_path), mimetype="image/jpeg", resumable=True, chunksize=4 * 1024 * 1024)
        file_meta = {"name": jpg_path.name, "parents": [dest_folder_id]}

        for attempt in range(3):
            try:
                req = service.files().create(body=file_meta, media_body=media, fields="id")
                response = None
                while response is None:
                    _status, response = req.next_chunk()
                uploaded += 1
                break
            except Exception as exc:
                if attempt == 2:
                    raise RuntimeError(f"Nie udało się wysłać pliku {jpg_path.name}: {exc}") from exc
                time.sleep(1.5 * (attempt + 1))

        if progress_cb:
            progress_cb(idx, total, f"Wysyłanie na Dysk Google ({idx}/{total}): {jpg_path.name}")

    return {
        "folder_id": dest_folder_id,
        "folder_url": dest_url,
        "uploaded_count": uploaded,
    }
