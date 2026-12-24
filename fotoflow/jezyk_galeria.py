"""Integracja 1-klik między aplikacją desktopową jeżyk a jeżyk Galeria (Cloudflare Workers + R2 + D1).

Obsługuje:
- konfigurację adresu galerii, Admin Tokena i nazwy studia w lokalnej bazie SQLite (app_settings),
- równoległy upload zdjęć (ThreadPoolExecutor) z generowaniem lekkich miniatur Web i wznawianiem po SHA-256,
- zarządzanie opublikowanymi galeriami (data utworzenia, odliczanie dni ważności, przedłużanie, usuwanie),
- pobieranie wyborów serduszek klienta do Pracowni oraz podpinanie galerii do sesji w Sesjach i Finansach.
"""

from __future__ import annotations

import hashlib
import io
import json
import logging
import re
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Optional
from urllib.parse import quote

import httpx
from PIL import Image, ImageOps

from . import db as studio_db
from .raw_io import natural_sort_key

logger = logging.getLogger(__name__)

DEFAULT_STUDIO_NAME = "Moje Studio Fotografia"
MANIFEST_FILENAME = ".jezyk_galeria_uploaded.json"
EXPORT_MANIFEST_FILENAME = ".jezyk_export_manifest.json"


def _clean_endpoint(url: str) -> str:
    return (url or "").strip().rstrip("/")


def _mask_token(token: str) -> str:
    t = (token or "").strip()
    if not t:
        return ""
    if len(t) <= 8:
        return "•" * len(t)
    return f"{t[:4]}•••{t[-3:]}"


def get_galeria_config() -> dict[str, Any]:
    settings = studio_db.get_all_settings()
    raw_exp = settings.get("galeria_default_expiry_days")
    default_expiry_days = 180 if (raw_exp is None or raw_exp == "") else max(0, int(raw_exp))
    return {
        "endpoint_url": _clean_endpoint(str(settings.get("galeria_endpoint_url") or "")),
        "admin_token": str(settings.get("galeria_admin_token") or "").strip(),
        "studio_name": str(settings.get("galeria_studio_name") or DEFAULT_STUDIO_NAME).strip() or DEFAULT_STUDIO_NAME,
        "default_expiry_days": default_expiry_days,
        "default_downloads_enabled": bool(settings.get("galeria_default_downloads_enabled", True)),
    }


def get_galeria_status() -> dict[str, Any]:
    cfg = get_galeria_config()
    configured = bool(cfg["endpoint_url"] and cfg["admin_token"])
    return {
        "configured": configured,
        "endpoint_url": cfg["endpoint_url"],
        "has_token": bool(cfg["admin_token"]),
        "token_masked": _mask_token(cfg["admin_token"]),
        "studio_name": cfg["studio_name"],
        "default_expiry_days": cfg["default_expiry_days"],
        "default_downloads_enabled": cfg["default_downloads_enabled"],
    }


def save_galeria_config(
    endpoint_url: Optional[str] = None,
    admin_token: Optional[str] = None,
    studio_name: Optional[str] = None,
    default_expiry_days: Optional[int] = None,
    default_downloads_enabled: Optional[bool] = None,
) -> dict[str, Any]:
    updates: dict[str, Any] = {}
    if endpoint_url is not None:
        updates["galeria_endpoint_url"] = _clean_endpoint(endpoint_url)
    if admin_token is not None and admin_token.strip() != "":
        updates["galeria_admin_token"] = admin_token.strip()
    if studio_name is not None:
        updates["galeria_studio_name"] = studio_name.strip() or DEFAULT_STUDIO_NAME
    if default_expiry_days is not None:
        updates["galeria_default_expiry_days"] = max(0, int(default_expiry_days))
    if default_downloads_enabled is not None:
        updates["galeria_default_downloads_enabled"] = bool(default_downloads_enabled)
    if updates:
        studio_db.set_settings(updates)
    return get_galeria_status()


def _require_credentials(
    endpoint_url: Optional[str] = None,
    admin_token: Optional[str] = None,
) -> tuple[str, str]:
    cfg = get_galeria_config()
    ep = _clean_endpoint(endpoint_url or cfg["endpoint_url"])
    tok = (admin_token or cfg["admin_token"]).strip()
    if not ep:
        raise RuntimeError(
            "Brak adresu jeżyk Galeria. Skonfiguruj URL Workera (np. http://127.0.0.1:8787 lub https://galeria.twojadomena.pl) w zakładce „Galerie & Dysk”."
        )
    if not tok:
        raise RuntimeError(
            "Brak Admin Tokena dla jeżyk Galeria. Wpisz token w zakładce „Galerie & Dysk”."
        )
    return ep, tok


def _auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _raise_for_api_error(res: httpx.Response, context: str) -> None:
    if res.status_code < 400:
        return
    try:
        detail = res.json().get("error")
    except Exception:
        detail = res.text[:240]
    raise RuntimeError(f"{context} (HTTP {res.status_code}): {detail or 'Błąd serwera galerii'}")


def test_galeria_connection(
    endpoint_url: Optional[str] = None,
    admin_token: Optional[str] = None,
) -> dict[str, Any]:
    ep, tok = _require_credentials(endpoint_url, admin_token)
    with httpx.Client(timeout=15.0) as client:
        res = client.get(f"{ep}/api/admin/ping", headers=_auth_headers(tok))
        _raise_for_api_error(res, "Błąd połączenia z jeżyk Galeria")
        data = res.json()
    return {
        "connected": True,
        "endpoint_url": ep,
        **data,
    }


def list_remote_galleries() -> list[dict[str, Any]]:
    ep, tok = _require_credentials()
    with httpx.Client(timeout=20.0) as client:
        res = client.get(f"{ep}/api/admin/galleries", headers=_auth_headers(tok))
        _raise_for_api_error(res, "Nie udało się pobrać listy galerii")
        return list(res.json().get("galleries") or [])


def update_remote_gallery(slug: str, patch: dict[str, Any]) -> dict[str, Any]:
    ep, tok = _require_credentials()
    clean_patch = {k: v for k, v in patch.items() if v is not None}
    qslug = quote(slug, safe="")
    with httpx.Client(timeout=20.0) as client:
        res = client.patch(
            f"{ep}/api/admin/galleries/{qslug}",
            headers={**_auth_headers(tok), "Content-Type": "application/json"},
            json=clean_patch,
        )
        _raise_for_api_error(res, "Nie udało się zaktualizować ustawień galerii")
        return res.json()


def delete_remote_gallery(slug: str) -> dict[str, Any]:
    ep, tok = _require_credentials()
    qslug = quote(slug, safe="")
    with httpx.Client(timeout=30.0) as client:
        res = client.delete(f"{ep}/api/admin/galleries/{qslug}", headers=_auth_headers(tok))
        _raise_for_api_error(res, "Nie udało się usunąć galerii")
        return res.json()


def get_remote_gallery_selections(slug: str) -> dict[str, Any]:
    ep, tok = _require_credentials()
    qslug = quote(slug, safe="")
    with httpx.Client(timeout=20.0) as client:
        res = client.get(f"{ep}/api/admin/galleries/{qslug}/selections", headers=_auth_headers(tok))
        _raise_for_api_error(res, "Nie udało się pobrać wyborów klienta")
        return res.json()


def get_remote_gallery_detail(slug: str) -> dict[str, Any]:
    ep, tok = _require_credentials()
    qslug = quote(slug, safe="")
    with httpx.Client(timeout=20.0) as client:
        res = client.get(f"{ep}/api/admin/galleries/{qslug}", headers=_auth_headers(tok))
        _raise_for_api_error(res, "Nie udało się pobrać szczegółów galerii")
        return res.json()


def fetch_remote_gallery_thumb(slug: str, photo_id: str) -> tuple[bytes, str]:
    ep, tok = _require_credentials()
    qslug = quote(slug, safe="")
    qpid = quote(photo_id, safe="")
    with httpx.Client(timeout=20.0) as client:
        res = client.get(f"{ep}/api/admin/galleries/{qslug}/photos/{qpid}/thumb", headers=_auth_headers(tok))
        _raise_for_api_error(res, "Nie udało się pobrać miniatury zdjęcia")
        return res.content, res.headers.get("content-type", "image/jpeg")


def get_remote_site_profile() -> dict[str, Any]:
    ep, tok = _require_credentials()
    with httpx.Client(timeout=20.0) as client:
        res = client.get(f"{ep}/api/admin/profile", headers=_auth_headers(tok))
        _raise_for_api_error(res, "Nie udało się pobrać profilu strony wizytówkowej")
        return res.json()


def update_remote_site_profile(patch: dict[str, Any]) -> dict[str, Any]:
    ep, tok = _require_credentials()
    with httpx.Client(timeout=20.0) as client:
        res = client.put(
            f"{ep}/api/admin/profile",
            headers={**_auth_headers(tok), "Content-Type": "application/json"},
            json=patch,
        )
        _raise_for_api_error(res, "Nie udało się zapisać profilu strony wizytówkowej")
        return res.json()


def upload_remote_site_asset(
    slot: str,
    raw_bytes: bytes,
    filename: str = "image.jpg",
    max_dim: int = 2400,
) -> dict[str, Any]:
    clean_slot = re.sub(r"[^a-zA-Z0-9_-]+", "-", (slot or "").strip()).strip("-_")[:64]
    if not clean_slot or not clean_slot[0].isalnum():
        raise ValueError("Nieprawidłowa nazwa zasobu.")
    with Image.open(io.BytesIO(raw_bytes)) as raw_im:
        orig_fmt = (raw_im.format or "").upper()
        has_alpha = (
            "A" in raw_im.getbands()
            or "transparency" in raw_im.info
            or raw_im.mode in ("RGBA", "LA", "PA")
        )
        preserve_png = orig_fmt == "PNG" or filename.lower().endswith(".png") or has_alpha
        im = ImageOps.exif_transpose(raw_im)
        limit = max(320, min(int(max_dim), 4096))
        buf = io.BytesIO()
        if preserve_png:
            im = im.convert("RGBA")
            im.thumbnail((limit, limit), Image.Resampling.LANCZOS)
            im.save(buf, format="PNG", optimize=True)
            out_bytes = buf.getvalue()
            safe_name = f"{clean_slot}.png"
            content_type = "image/png"
        else:
            im = im.convert("RGB")
            im.thumbnail((limit, limit), Image.Resampling.LANCZOS)
            im.save(buf, format="JPEG", quality=89, optimize=True, progressive=True)
            out_bytes = buf.getvalue()
            safe_name = f"{clean_slot}.jpg"
            content_type = "image/jpeg"

    ep, tok = _require_credentials()
    with httpx.Client(timeout=45.0) as client:
        res = client.post(
            f"{ep}/api/admin/site-assets/{quote(clean_slot, safe='')}",
            headers=_auth_headers(tok),
            files={"file": (safe_name, out_bytes, content_type)},
        )
        _raise_for_api_error(res, "Nie udało się wgrać grafiki strony wizytówkowej")
        return res.json()


def _clean_chapter_name(folder_name: str) -> str:
    cleaned = re.sub(r"^\d+[\s._-]+", "", folder_name).replace("_", " ").strip()
    return cleaned or "Galeria"


def _load_export_orig_map(local_folder: Path) -> dict[str, str]:
    mf = local_folder / EXPORT_MANIFEST_FILENAME
    if not mf.exists():
        return {}
    try:
        data = json.loads(mf.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            return {str(k): str(v) for k, v in (data.get("files") or data).items() if isinstance(v, str)}
    except Exception:
        pass
    return {}


def _collect_gallery_photos(local_folder: Path) -> list[dict[str, Any]]:
    """Zbiera pliki JPG do wysłania, wykrywa Zajawkę ★ (00_Zajawka_SocialMedia), rozdziały i mapę oryginałów."""
    export_orig_map = _load_export_orig_map(local_folder)
    teaser_stems: set[str] = set()
    teaser_dir = local_folder / "00_Zajawka_SocialMedia"
    if teaser_dir.is_dir():
        for tp in teaser_dir.iterdir():
            if tp.is_file() and tp.suffix.lower() in (".jpg", ".jpeg"):
                teaser_stems.add(tp.stem.lower())
                # Usuń prefiks numeracji np. 001_IMG_1234 -> img_1234
                parts = tp.stem.split("_", 1)
                if len(parts) == 2 and parts[0].isdigit():
                    teaser_stems.add(parts[1].lower())

    main_files = sorted(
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
        key=lambda p: (
            natural_sort_key(str(p.relative_to(local_folder).parent)),
            natural_sort_key(p.name),
        ),
    )

    # Jeśli użytkownik wskazał sam folder Zajawki albo sam folder Web, wyślij te pliki
    if not main_files:
        main_files = sorted(
            [p for p in local_folder.rglob("*") if p.is_file() and p.suffix.lower() in (".jpg", ".jpeg")],
            key=lambda p: natural_sort_key(p.name),
        )

    used_names: set[str] = set()
    out: list[dict[str, Any]] = []
    for idx, p in enumerate(main_files):
        rel = p.relative_to(local_folder)
        rel_posix = rel.as_posix()
        rel_parts = rel.parts
        chapter = _clean_chapter_name(rel_parts[0]) if len(rel_parts) > 1 else "Galeria"
        orig_name = export_orig_map.get(rel_posix) or export_orig_map.get(p.name) or p.name

        # Zabezpiecz przed kolizją nazw w różnych podfolderach (np. Scena_01/001.jpg i Scena_02/001.jpg)
        upload_name = p.name
        if upload_name.lower() in used_names:
            prefix = re.sub(r"[^a-zA-Z0-9_-]+", "_", chapter).strip("_") or f"ch{idx}"
            candidate = f"{prefix}_{p.name}"
            n = 2
            while candidate.lower() in used_names:
                candidate = f"{prefix}_{n}_{p.name}"
                n += 1
            upload_name = candidate
        used_names.add(upload_name.lower())

        stem_low = p.stem.lower()
        stem_tail = stem_low.split("_", 1)[1] if ("_" in stem_low and stem_low.split("_", 1)[0].isdigit()) else stem_low
        is_teaser = stem_low in teaser_stems or stem_tail in teaser_stems
        out.append(
            {
                "path": p,
                "filename": upload_name,
                "original_filename": orig_name,
                "chapter": chapter,
                "is_teaser": is_teaser,
                "sort_order": idx,
            }
        )
    return out


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def _prepare_thumb_and_dims(path: Path, thumb_max_dim: int = 960) -> tuple[bytes, int, int]:
    """Odczytuje wymiary oryginału (z respektowaniem EXIF Orientation) i generuje ostrą miniaturę Web JPEG (~960px)."""
    with Image.open(path) as raw_im:
        im = ImageOps.exif_transpose(raw_im)
        width, height = im.size
        rgb = im.convert("RGB")
        rgb.thumbnail((thumb_max_dim, thumb_max_dim), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        rgb.save(buf, format="JPEG", quality=84, optimize=True, progressive=True)
        return buf.getvalue(), int(width), int(height)


def _load_manifest(local_folder: Path, endpoint_url: str, slug: str) -> dict[str, str]:
    mf = local_folder / MANIFEST_FILENAME
    if not mf.exists():
        return {}
    try:
        data = json.loads(mf.read_text(encoding="utf-8"))
        if _clean_endpoint(data.get("endpoint_url", "")) == _clean_endpoint(endpoint_url) and data.get("slug") == slug:
            return dict(data.get("files") or {})
    except Exception:
        pass
    return {}


def _save_manifest(local_folder: Path, endpoint_url: str, slug: str, files_map: dict[str, str]) -> None:
    mf = local_folder / MANIFEST_FILENAME
    try:
        mf.write_text(
            json.dumps(
                {
                    "endpoint_url": _clean_endpoint(endpoint_url),
                    "slug": slug,
                    "files": files_map,
                    "updated_at": int(time.time()),
                },
                indent=2,
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
    except Exception as exc:
        logger.debug("Nie udało się zapisać manifestu jeżyk Galeria: %s", exc)


def upload_folder_to_jezyk_galeria(
    local_folder: Path,
    gallery_name: Optional[str] = None,
    gallery_password: Optional[str] = None,
    slug: Optional[str] = None,
    subtitle: str = "Reportaż fotograficzny",
    event_date: str = "",
    location: str = "",
    downloads_enabled: Optional[bool] = None,
    expiry_days: Optional[int] = None,
    session_id: Optional[str] = None,
    progress_cb: Optional[Callable[[int, int, str], None]] = None,
    max_workers: int = 4,
    endpoint_url: Optional[str] = None,
    admin_token: Optional[str] = None,
) -> dict[str, Any]:
    """Tworzy/aktualizuje galerię i równolegle przesyła zdjęcia z obsługą wznawiania."""
    ep, tok = _require_credentials(endpoint_url, admin_token)
    cfg = get_galeria_config()

    folder = Path(local_folder).expanduser().resolve()
    if not folder.exists() or not folder.is_dir():
        raise ValueError(f"Folder nie istnieje: {local_folder}")

    entries = _collect_gallery_photos(folder)
    if not entries:
        raise ValueError("Brak plików JPG w wybranym folderze.")

    # Jeśli podpięto sesję z Harmonogramu, dociągnij brakujące metadane automatycznie
    linked_session = studio_db.get_session(session_id) if session_id else None
    if linked_session:
        if not gallery_name and linked_session.get("client_name"):
            gallery_name = str(linked_session["client_name"])
        if not event_date and linked_session.get("primary_date"):
            event_date = str(linked_session["primary_date"])
        if not location and linked_session.get("dates"):
            location = str(linked_session["dates"][0].get("location") or "")
        if not gallery_password and linked_session.get("gallery_password"):
            gallery_password = str(linked_session["gallery_password"])

    title = (gallery_name or folder.name).strip()
    dl_enabled = cfg["default_downloads_enabled"] if downloads_enabled is None else bool(downloads_enabled)
    exp_days = cfg["default_expiry_days"] if expiry_days is None else max(0, int(expiry_days))
    today_utc = datetime.now(timezone.utc).date()
    expires_at = (today_utc + timedelta(days=exp_days)).isoformat() if exp_days > 0 else None

    if progress_cb:
        progress_cb(0, len(entries), "Tworzenie galerii w jeżyk Galeria...")

    create_payload: dict[str, Any] = {
        "title": title,
        "subtitle": subtitle,
        "event_date": event_date,
        "location": location,
        "downloads_enabled": dl_enabled,
        "proofing_enabled": True,
        "expires_at": expires_at,
        "studio_session_id": session_id,
    }
    if slug:
        create_payload["slug"] = slug
    clean_password = (gallery_password or "").strip()
    if clean_password:
        create_payload["password"] = clean_password

    with httpx.Client(timeout=30.0) as client:
        res_create = client.post(
            f"{ep}/api/admin/galleries",
            headers={**_auth_headers(tok), "Content-Type": "application/json"},
            json=create_payload,
        )
        _raise_for_api_error(res_create, "Nie udało się utworzyć galerii")
        gal_meta = res_create.json()
        resolved_slug = str(gal_meta["slug"])
        qslug = quote(resolved_slug, safe="")
        public_url = str(gal_meta["public_url"])

        # Pobierz listę istniejących plików na serwerze, aby wznowić bez duplikowania
        remote_hashes: dict[str, str] = {}
        try:
            res_detail = client.get(f"{ep}/api/admin/galleries/{qslug}", headers=_auth_headers(tok))
            if res_detail.status_code == 200:
                for rp in res_detail.json().get("photos") or []:
                    if rp.get("filename") and rp.get("sha256"):
                        remote_hashes[str(rp["filename"])] = str(rp["sha256"])
        except Exception as exc:
            logger.debug("Nie udało się odczytać zdalnej listy do wznawiania: %s", exc)

    local_manifest = _load_manifest(folder, ep, resolved_slug)
    known_hashes = {**local_manifest, **remote_hashes}

    # Określ okładkę (pierwsza zajawka lub pierwsze zdjęcie)
    cover_idx = next((i for i, e in enumerate(entries) if e["is_teaser"]), 0)

    pending: list[dict[str, Any]] = []
    skipped = 0
    for idx, entry in enumerate(entries):
        sha = _sha256_file(entry["path"])
        entry["sha256"] = sha
        entry["is_cover"] = idx == cover_idx
        if known_hashes.get(entry["filename"]) == sha:
            skipped += 1
        else:
            pending.append(entry)

    total_pending = len(pending)
    if total_pending == 0:
        _save_manifest(folder, ep, resolved_slug, known_hashes)
        if progress_cb:
            progress_cb(len(entries), len(entries), f"Wszystkie {len(entries)} zdjęć było już wysłanych (wznowiono).")
    else:
        uploaded_now = 0
        errors: list[str] = []

        def _upload_one(item: dict[str, Any]) -> tuple[str, str]:
            p: Path = item["path"]
            full_bytes = p.read_bytes()
            thumb_bytes, width, height = _prepare_thumb_and_dims(p)
            last_err: Optional[Exception] = None
            for attempt in range(3):
                try:
                    with httpx.Client(timeout=60.0) as worker_client:
                        r = worker_client.post(
                            f"{ep}/api/admin/galleries/{qslug}/photos",
                            headers=_auth_headers(tok),
                            files={
                                "full": (item["filename"], full_bytes, "image/jpeg"),
                                "thumb": (f"thumb_{item['filename']}", thumb_bytes, "image/jpeg"),
                            },
                            data={
                                "filename": item["filename"],
                                "original_filename": item.get("original_filename") or item["filename"],
                                "chapter": item["chapter"],
                                "is_teaser": "1" if item["is_teaser"] else "0",
                                "is_cover": "1" if item["is_cover"] else "0",
                                "sort_order": str(item["sort_order"]),
                                "width": str(width),
                                "height": str(height),
                                "sha256": item["sha256"],
                            },
                        )
                        _raise_for_api_error(r, f"Upload {item['filename']}")
                        return item["filename"], item["sha256"]
                except Exception as exc:
                    last_err = exc
                    time.sleep(0.4 * (attempt + 1))
            raise RuntimeError(f"Nie udało się wysłać {item['filename']}: {last_err}")

        workers = max(1, min(int(max_workers), total_pending, 6))
        with ThreadPoolExecutor(max_workers=workers) as pool:
            futs = [pool.submit(_upload_one, item) for item in pending]
            for fut in as_completed(futs):
                try:
                    fname, sha = fut.result()
                    known_hashes[fname] = sha
                    uploaded_now += 1
                    if progress_cb:
                        progress_cb(
                            skipped + uploaded_now,
                            len(entries),
                            f"Wysyłanie do jeżyk Galeria ({skipped + uploaded_now}/{len(entries)})...",
                        )
                except Exception as exc:
                    errors.append(str(exc))

        _save_manifest(folder, ep, resolved_slug, known_hashes)
        if errors:
            raise RuntimeError(
                f"Wysłano {uploaded_now}/{total_pending} zdjęć, błędy ({len(errors)}): {errors[0]}"
            )

    # Automatyczne podpięcie linku i hasła do karty sesji w Sesje i Finanse
    if session_id:
        try:
            studio_db.update_session_links(
                session_id,
                output_folder=str(folder),
                gallery_url=public_url,
                gallery_password=(gallery_password or "").strip() or None,
                galeria_slug=resolved_slug,
                status="gallery_ready",
            )
        except Exception as exc:
            logger.debug("Nie udało się zaktualizować linku jeżyk Galeria w sesji %s: %s", session_id, exc)

    return {
        "slug": resolved_slug,
        "title": title,
        "gallery_url": public_url,
        "password": (gallery_password or "").strip(),
        "downloads_enabled": dl_enabled,
        "expires_at": expires_at,
        "uploaded_count": total_pending,
        "skipped_count": skipped,
        "total_count": len(entries),
        "resumed": skipped > 0,
        "session_id": session_id,
    }
