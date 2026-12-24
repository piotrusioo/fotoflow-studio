"""Testy integracji jeżyk Galeria (API, równoległy upload, wznawianie, CRM sync),
prywatności repozytorium (brak danych osobowych) oraz brak limitów zdjęć i dopłat za ujęcia."""

from __future__ import annotations

import io
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import unquote

import cv2
import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

from fotoflow import db as studio_db
from fotoflow.server import app
from fotoflow.style_profile import get_profile


def _make_jpg(path: Path, color: tuple[int, int, int], size: tuple[int, int] = (900, 600)) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    img = np.zeros((size[1], size[0], 3), dtype=np.uint8)
    img[:, :] = color
    cv2.putText(img, path.stem, (40, 120), cv2.FONT_HERSHEY_SIMPLEX, 1.4, (255, 255, 255), 3)
    cv2.imwrite(str(path), cv2.cvtColor(img, cv2.COLOR_RGB2BGR))


class _FakeGaleriaState:
    def __init__(self, expected_token: str = "secret-admin-token"):
        self.expected_token = expected_token
        self.galleries: dict[str, dict[str, Any]] = {}
        self.photos: dict[str, list[dict[str, Any]]] = {}
        self.selections: dict[str, list[str]] = {}
        self.upload_calls = 0


def _start_fake_worker(state: _FakeGaleriaState) -> tuple[ThreadingHTTPServer, str]:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def _send_json(self, code: int, payload: Any) -> None:
            raw = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def _check_auth(self) -> bool:
            if self.headers.get("Authorization") != f"Bearer {state.expected_token}":
                self._send_json(401, {"error": "Unauthorized"})
                return False
            return True

        def do_GET(self) -> None:
            if not self._check_auth():
                return
            if self.path == "/api/admin/ping":
                self._send_json(200, {"ok": True, "studio_name": "Moje Studio Fotografia", "galleries_count": len(state.galleries)})
                return
            if self.path == "/api/admin/galleries":
                out = []
                for slug, g in state.galleries.items():
                    ph = state.photos.get(slug, [])
                    sel = state.selections.get(slug, [])
                    out.append({
                        **g,
                        "photo_count": len(ph),
                        "selected_count": len(sel),
                    })
                self._send_json(200, {"galleries": out})
                return
            if self.path.startswith("/api/admin/galleries/") and self.path.endswith("/selections"):
                slug = unquote(self.path.split("/")[4])
                g = state.galleries.get(slug)
                if not g:
                    self._send_json(404, {"error": "Not found"})
                    return
                sel_names = state.selections.get(slug, [])
                orig_by_fn = {p["filename"]: p.get("original_filename", p["filename"]) for p in state.photos.get(slug, [])}
                orig_names = [orig_by_fn.get(fn, fn) for fn in sel_names]
                self._send_json(200, {
                    "slug": slug,
                    "title": g["title"],
                    "studio_session_id": g.get("studio_session_id"),
                    "client_note": "Uwielbiamy te kadry!",
                    "selection_submitted_at": "2026-12-23T20:00:00Z",
                    "selected_count": len(sel_names),
                    "filenames": sel_names,
                    "original_filenames": orig_names,
                    "items": [{"id": f"p_{i}", "filename": fn, "original_filename": orig_by_fn.get(fn, fn)} for i, fn in enumerate(sel_names)],
                })
                return
            if self.path.startswith("/api/admin/galleries/"):
                slug = unquote(self.path.split("/")[4])
                g = state.galleries.get(slug)
                if not g:
                    self._send_json(404, {"error": "Not found"})
                    return
                self._send_json(200, {"gallery": g, "photos": state.photos.get(slug, [])})
                return
            self._send_json(404, {"error": "Unknown route"})

        def do_POST(self) -> None:
            if not self._check_auth():
                return
            length = int(self.headers.get("Content-Length", "0"))
            body = self.rfile.read(length)
            if self.path == "/api/admin/galleries":
                data = json.loads(body.decode("utf-8"))
                slug = data.get("slug") or data["title"].lower().replace(" ", "-")
                g = {
                    "slug": slug,
                    "title": data["title"],
                    "downloads_enabled": bool(data.get("downloads_enabled", True)),
                    "expires_at": data.get("expires_at"),
                    "studio_session_id": data.get("studio_session_id"),
                    "public_url": f"http://127.0.0.1:{server.server_port}/g/{slug}",
                }
                state.galleries[slug] = g
                state.photos.setdefault(slug, [])
                self._send_json(201, g)
                return
            if self.path.startswith("/api/admin/galleries/") and self.path.endswith("/photos"):
                slug = unquote(self.path.split("/")[4])
                state.upload_calls += 1
                # Minimal multipart field parsing for filename, chapter, is_teaser, sha256
                text = body.decode("latin1")
                def _field(name: str) -> str:
                    marker = f'name="{name}"\r\n\r\n'
                    idx = text.find(marker)
                    if idx < 0:
                        return ""
                    start = idx + len(marker)
                    end = text.find("\r\n--", start)
                    return text[start:end] if end > start else ""

                fname = _field("filename")
                orig_fname = _field("original_filename") or fname
                rec = {
                    "id": f"ph_{len(state.photos.get(slug, [])) + 1}",
                    "filename": fname,
                    "original_filename": orig_fname,
                    "chapter": _field("chapter"),
                    "is_teaser": _field("is_teaser") == "1",
                    "sha256": _field("sha256"),
                }
                existing = [p for p in state.photos[slug] if p["filename"] != fname]
                existing.append(rec)
                state.photos[slug] = existing
                self._send_json(201, rec)
                return
            self._send_json(404, {"error": "Unknown route"})

        def do_PATCH(self) -> None:
            if not self._check_auth():
                return
            length = int(self.headers.get("Content-Length", "0"))
            data = json.loads(self.rfile.read(length).decode("utf-8"))
            slug = unquote(self.path.split("/")[4])
            if slug not in state.galleries:
                self._send_json(404, {"error": "Not found"})
                return
            state.galleries[slug].update(data)
            self._send_json(200, state.galleries[slug])

        def do_DELETE(self) -> None:
            if not self._check_auth():
                return
            slug = unquote(self.path.split("/")[4])
            state.galleries.pop(slug, None)
            state.photos.pop(slug, None)
            self._send_json(200, {"deleted": True, "slug": slug})

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()
    return server, f"http://127.0.0.1:{server.server_port}"


def test_jezyk_galeria_config_upload_resume_lock_and_crm_sync(tmp_path: Path, monkeypatch):
    db_file = tmp_path / "isolated_studio.db"
    monkeypatch.setenv("JEZYK_DB_PATH", str(db_file))
    studio_db._INITIALIZED_PATH = None

    fake_state = _FakeGaleriaState()
    server, base_url = _start_fake_worker(fake_state)

    try:
        client = TestClient(app)

        # 1. Zapisz konfigurację i sprawdź maskowanie tokena (nigdy nie wycieka raw token!)
        r_cfg = client.put(
            "/api/galeria/config",
            json={
                "endpoint_url": base_url,
                "admin_token": "secret-admin-token",
                "studio_name": "Moje Studio Fotografia",
                "default_expiry_days": 180,
            },
        )
        assert r_cfg.status_code == 200
        st = r_cfg.json()
        assert st["configured"] is True
        assert st["has_token"] is True
        assert "default_extra_price" not in st
        assert "secret-admin-token" not in json.dumps(st)

        r_sys = client.get("/api/system")
        assert r_sys.status_code == 200
        assert r_sys.json()["jezyk_galeria"]["configured"] is True
        assert "secret-admin-token" not in r_sys.text

        # 2. Test połączenia
        r_test = client.post("/api/galeria/test")
        assert r_test.status_code == 200
        assert r_test.json()["connected"] is True

        # 3. Utwórz sesję w Sesje i Finanse (stała stawka za sesję, bez limitu ujęć i dopłat za sztukę)
        ses = client.post(
            "/api/studio/sessions",
            json={
                "client_name": "Sesja Testowa",
                "category": "wedding",
                "base_price": 4500,
                "dates": [{"event_date": "2026-06-14", "location": "Plener"}],
            },
        ).json()
        session_id = ses["id"]
        assert ses["total_price"] == 4500.0

        # 4. Przygotuj folder z rozdziałami i Zajawką ★
        exp_dir = tmp_path / "eksport_sesja_testowa"
        _make_jpg(exp_dir / "01_Przygotowania" / "001_DSC0101.jpg", (180, 140, 120))
        _make_jpg(exp_dir / "02_Ceremonia" / "002_DSC0102.jpg", (120, 150, 180))
        _make_jpg(exp_dir / "03_Wesele" / "003_DSC0103.jpg", (150, 180, 130))
        _make_jpg(exp_dir / "00_Zajawka_SocialMedia" / "001_DSC0101.jpg", (180, 140, 120))

        # 5. Upload 1-klik (pobieranie domyślnie włączone — płatność przed usługą)
        r_up = client.post(
            "/api/galeria/upload",
            json={
                "local_folder": str(exp_dir),
                "gallery_name": "Sesja Testowa",
                "gallery_password": "slub26",
                "session_id": session_id,
            },
        )
        assert r_up.status_code == 200
        up = r_up.json()
        assert up["uploaded_count"] == 3
        assert up["skipped_count"] == 0
        assert up["downloads_enabled"] is True
        slug = up["slug"]

        # Sprawdź wykrycie rozdziałów i Zajawki ★
        uploaded_photos = {p["filename"]: p for p in fake_state.photos[slug]}
        assert uploaded_photos["001_DSC0101.jpg"]["chapter"] == "Przygotowania"
        assert uploaded_photos["001_DSC0101.jpg"]["is_teaser"] is True
        assert uploaded_photos["002_DSC0102.jpg"]["chapter"] == "Ceremonia"
        assert uploaded_photos["002_DSC0102.jpg"]["is_teaser"] is False

        # Sprawdź auto-link w Sesje i Finanse
        ses_after = studio_db.get_session(session_id)
        assert ses_after is not None
        assert ses_after["gallery_url"] == up["gallery_url"]
        assert ses_after["gallery_password"] == "slub26"
        assert ses_after["galeria_slug"] == slug
        assert ses_after["status"] == "gallery_ready"

        # 6. Wznawianie uploadu (ponowne wywołanie pomija wszystkie 3 pliki po SHA-256)
        calls_before = fake_state.upload_calls
        r_resume = client.post(
            "/api/galeria/upload",
            json={
                "local_folder": str(exp_dir),
                "gallery_name": "Sesja Testowa",
                "slug": slug,
                "session_id": session_id,
            },
        )
        assert r_resume.status_code == 200
        res_data = r_resume.json()
        assert res_data["uploaded_count"] == 0
        assert res_data["skipped_count"] == 3
        assert res_data["resumed"] is True
        assert fake_state.upload_calls == calls_before

        # 7. Klient zaznaczył 3 ulubione zdjęcia serduszkiem -> Pull selections zwraca listę bez naliczania dopłat!
        fake_state.selections[slug] = ["001_DSC0101.jpg", "002_DSC0102.jpg", "003_DSC0103.jpg"]
        r_pull = client.post(f"/api/galeria/galleries/{slug}/pull-selections", json={})
        assert r_pull.status_code == 200
        pull = r_pull.json()
        assert pull["selected_count"] == 3
        assert pull["session_updated"] is True

        ses_synced = studio_db.get_session(session_id)
        assert ses_synced is not None
        assert ses_synced["total_price"] == 4500.0  # stała opłata za sesję, brak dopłaty per zdjęcie

        # 8. Aktualizuj datę wygaśnięcia i usuń galerię
        r_exp = client.patch(f"/api/galeria/galleries/{slug}", json={"expires_at": "2027-09-01"})
        assert r_exp.status_code == 200
        assert r_exp.json()["expires_at"] == "2027-09-01"

        r_del = client.delete(f"/api/galeria/galleries/{slug}")
        assert r_del.status_code == 200
        assert r_del.json()["deleted"] is True
    finally:
        server.shutdown()


def test_public_repo_privacy_and_profile_id_compat():
    """Weryfikuje brak prywatnych grafik w public/brand oraz wsteczną zgodność ID profili."""
    root = Path(__file__).resolve().parent.parent
    brand_dir = root / "galeria-worker" / "public" / "brand"
    assert brand_dir.is_dir()
    files = {p.name for p in brand_dir.iterdir() if p.is_file()}
    assert files == {"favicon.png"}

    # Wsteczna zgodność: nieznany prefiks przed istniejącym sufiksem profilu mapuje na jezyk_<sufiks>
    resolved = get_profile("legacy_clean_bright_natural")
    assert resolved.id == "jezyk_clean_bright_natural"
    resolved_bw = get_profile("old_timeless_bw_classic")
    assert resolved_bw.id == "jezyk_timeless_bw_classic"
    assert resolved_bw.force_bw is True


def test_exif_orientation_duplicate_filenames_and_chrono_simple_pull_selections(tmp_path: Path, monkeypatch):
    """Weryfikuje orientację EXIF miniatur, kolizje nazw w podfolderach oraz pull-selections dla chrono_simple i IMG_10 vs IMG_100."""
    from fotoflow.culling import PhotoAnalysis
    from fotoflow.jezyk_galeria import _collect_gallery_photos, _prepare_thumb_and_dims
    from fotoflow.models import JobConfig, PhotoItem
    from fotoflow.pipeline import JobSession, pipeline_manager

    db_file = tmp_path / "isolated_edge.db"
    monkeypatch.setenv("JEZYK_DB_PATH", str(db_file))
    studio_db._INITIALIZED_PATH = None

    # 1. EXIF Orientation=6 (600x400 z obrotem 90° CW => miniatura i wymiary muszą być pionowe 400x600!)
    exif_jpg = tmp_path / "portrait_exif6.jpg"
    im = Image.new("RGB", (600, 400), (200, 140, 100))
    exif = im.getexif()
    exif[0x0112] = 6
    im.save(exif_jpg, format="JPEG", exif=exif)
    thumb_bytes, w, h = _prepare_thumb_and_dims(exif_jpg)
    assert (w, h) == (400, 600)
    with Image.open(io.BytesIO(thumb_bytes)) as tim:
        assert tim.size == (400, 600)

    # 2. Kolizja nazw w różnych rozdziałach + mapa .jezyk_export_manifest.json dla chrono_simple (001.jpg)
    col_dir = tmp_path / "collision_export"
    _make_jpg(col_dir / "01_Przygotowania" / "001.jpg", (180, 120, 100))
    _make_jpg(col_dir / "02_Ceremonia" / "001.jpg", (100, 140, 180))
    (col_dir / ".jezyk_export_manifest.json").write_text(
        json.dumps({"files": {"01_Przygotowania/001.jpg": "IMG_10.CR3", "02_Ceremonia/001.jpg": "IMG_100.CR3"}}),
        encoding="utf-8",
    )
    collected = _collect_gallery_photos(col_dir)
    assert len(collected) == 2
    assert len({c["filename"] for c in collected}) == 2  # brak kolizji nazw uploadu!
    by_ch = {c["chapter"]: c for c in collected}
    assert by_ch["Przygotowania"]["original_filename"] == "IMG_10.CR3"
    assert by_ch["Ceremonia"]["original_filename"] == "IMG_100.CR3"

    # 3. End-to-end pull-selections z aktywnym job_id w Pracowni (chrono_simple + brak fałszywego trafienia IMG_10 vs IMG_100)
    fake_state = _FakeGaleriaState()
    server, base_url = _start_fake_worker(fake_state)
    try:
        client = TestClient(app)
        client.put("/api/galeria/config", json={"endpoint_url": base_url, "admin_token": "secret-admin-token"})
        r_up = client.post(
            "/api/galeria/upload",
            json={"local_folder": str(col_dir), "gallery_name": "Chrono Simple Test", "slug": "chrono-simple"},
        )
        assert r_up.status_code == 200
        assert r_up.json()["uploaded_count"] == 2

        # Zarejestruj aktywną sesję Pracowni z IMG_10.CR3, IMG_100.CR3 i IMG_200.CR3
        job_id = "job_chrono_test"
        js = JobSession(job_id, JobConfig(input_folder=str(tmp_path)))
        for idx, fn in enumerate(["IMG_10.CR3", "IMG_100.CR3", "IMG_200.CR3"]):
            pi = PhotoItem(photo_id=f"ph_{idx}", filename=fn, filepath=str(tmp_path / fn), is_raw=True, selected=False)
            a = PhotoAnalysis(item=pi, dhash=0, phash=0, hsv_hist=None)
            js.analyses.append(a)
            js.analysis_by_id[pi.photo_id] = a
        pipeline_manager.jobs[job_id] = js
        try:
            # Klient wybrał TYLKO drugie zdjęcie (Ceremonia -> IMG_100.CR3)
            ceremonia_fn = by_ch["Ceremonia"]["filename"]
            fake_state.selections["chrono-simple"] = [ceremonia_fn]

            r_pull = client.post(
                "/api/galeria/galleries/chrono-simple/pull-selections",
                json={"job_id": job_id, "mark_others_rejected": True},
            )
            assert r_pull.status_code == 200
            pull = r_pull.json()
            assert pull["job_import"]["matched_count"] == 1
            selected_in_job = [a.item.filename for a in js.analyses if a.item.selected]
            assert selected_in_job == ["IMG_100.CR3"]  # IMG_10.CR3 NIE może zostać fałszywie dopasowane!
        finally:
            pipeline_manager.jobs.pop(job_id, None)
    finally:
        server.shutdown()


def test_legacy_db_migration_and_ui_cleanup(tmp_path: Path, monkeypatch):
    """Weryfikuje bezpieczną migrację starego studio.db oraz usunięcie Photonesto, blokady przed płatnością i limitów ujęć z UI."""
    import sqlite3
    from fotoflow import db as studio_db

    # 1. Migracja starszej bazy z kolumnami photonesto_url / photonesto_password -> gallery_url / gallery_password
    legacy_db = tmp_path / "legacy_studio.db"
    conn = sqlite3.connect(str(legacy_db))
    conn.execute(
        """
        CREATE TABLE sessions (
            id TEXT PRIMARY KEY,
            client_name TEXT NOT NULL DEFAULT '',
            client_phone TEXT NOT NULL DEFAULT '',
            client_email TEXT NOT NULL DEFAULT '',
            category TEXT NOT NULL DEFAULT 'wedding',
            status TEXT NOT NULL DEFAULT 'confirmed',
            delivery_deadline TEXT NOT NULL DEFAULT '',
            teaser_deadline TEXT NOT NULL DEFAULT '',
            package_photos INTEGER NOT NULL DEFAULT 0,
            base_price REAL NOT NULL DEFAULT 0.0,
            extra_photo_price REAL NOT NULL DEFAULT 0.0,
            extra_photos_count INTEGER NOT NULL DEFAULT 0,
            extra_fee REAL NOT NULL DEFAULT 0.0,
            has_albums INTEGER NOT NULL DEFAULT 0,
            album_count INTEGER NOT NULL DEFAULT 0,
            album_note TEXT NOT NULL DEFAULT '',
            album_cost REAL NOT NULL DEFAULT 0.0,
            album_status TEXT NOT NULL DEFAULT 'not_ordered',
            billing_mode TEXT NOT NULL DEFAULT 'invoice',
            invoice_type TEXT NOT NULL DEFAULT 'exempt',
            invoice_buyer_type TEXT NOT NULL DEFAULT 'b2c',
            invoice_status TEXT NOT NULL DEFAULT 'to_issue',
            invoice_number TEXT NOT NULL DEFAULT '',
            invoice_date TEXT NOT NULL DEFAULT '',
            invoice_buyer_name TEXT NOT NULL DEFAULT '',
            invoice_nip TEXT NOT NULL DEFAULT '',
            invoice_address TEXT NOT NULL DEFAULT '',
            other_costs REAL NOT NULL DEFAULT 0.0,
            notes TEXT NOT NULL DEFAULT '',
            checklist_json TEXT NOT NULL DEFAULT '{}',
            input_folders_json TEXT NOT NULL DEFAULT '[]',
            output_folder TEXT NOT NULL DEFAULT '',
            profile_id TEXT NOT NULL DEFAULT 'jezyk_clean_bright_natural',
            photonesto_url TEXT NOT NULL DEFAULT '',
            photonesto_password TEXT NOT NULL DEFAULT '',
            gdrive_url TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        "INSERT INTO sessions (id, client_name, photonesto_url, photonesto_password, created_at, updated_at) VALUES (?,?,?,?,?,?)",
        ("ses_legacy_1", "Klient Testowy", "http://127.0.0.1:8787/g/klient-testowy", "tajne18", "2026-12-20", "2026-12-20"),
    )
    conn.commit()
    conn.close()

    monkeypatch.setattr(studio_db, "get_db_path", lambda: legacy_db)
    monkeypatch.setattr(studio_db, "_INITIALIZED_PATH", None)
    studio_db.init_db()

    migrated = studio_db.get_session("ses_legacy_1")
    assert migrated is not None
    assert migrated["gallery_url"] == "http://127.0.0.1:8787/g/klient-testowy"
    assert migrated["gallery_password"] == "tajne18"
    assert "photonesto_url" not in migrated
    assert "photonesto_password" not in migrated

    # 2. Frontend: brak Photonesto, brak blokady pobierania, brak limitu ujęć i dopłat za zdjęcie
    root = Path(__file__).resolve().parent.parent
    html = (root / "web" / "index.html").read_text(encoding="utf-8")
    app_js = (root / "web" / "app.js").read_text(encoding="utf-8")
    crm_js = (root / "web" / "studio_crm.js").read_text(encoding="utf-8")
    combined_lower = (html + "\n" + app_js + "\n" + crm_js).lower()

    assert "photonesto" not in combined_lower
    assert "odznacz przed dopłatą" not in combined_lower
    assert "odznacz, jeśli przed dopłatą" not in combined_lower
    assert "pobieranie po rozliczeniu" not in combined_lower
    assert "zablokowano pobieranie przed rozliczeniem" not in combined_lower
    assert "jg-downloads-enabled" not in html
    assert "jg-manual-downloads" not in html
    assert "data-jg-toggle-dl" not in app_js

    # Brak pól limitu pakietu i dopłat za dodatkowe ujęcia w CRM i Galerii
    assert "ses-package-photos" not in html
    assert "ses-extra-price" not in html
    assert "ses-extra-count" not in html
    assert "zdjęć w pakiecie" not in combined_lower
    assert "cena dod. ujęcia" not in combined_lower
    assert "ile dod. ujęć" not in combined_lower
    assert "dod. ujęcia" not in combined_lower

    # Hydrated CRM session nie zwraca starych kolumn limitu pakietu / dopłat za ujęcia
    assert "package_photos" not in migrated
    assert "extra_photo_price" not in migrated
    assert "extra_photos_count" not in migrated

    # Updater chroni .local_brand_kit
    from fotoflow import updater
    assert ".local_brand_kit" in updater._PROTECTED_TOP_DIRS

    # Nowy, uporządkowany widok wygenerowanych galerii z datą i odliczaniem dni
    for marker in (
        'id="jg-panel-galleries"',
        'id="jg-kpis"',
        'id="jg-expiry-modal-backdrop"',
        'data-jg-tab="galleries"',
        'data-jg-tab="publish"',
        'data-jg-tab="settings"',
    ):
        assert marker in html
    for js_marker in (
        "function computeGalleryDaysRemaining",
        "function formatPlRemainingDays",
        "function openJgExpiryModal",
        "function updateJgExpiryModalPreview",
        "Wygenerowano:",
        "Ważna do:",
    ):
        assert js_marker in app_js

    # Regresja: zakładki w studio_crm.js muszą być zawężone do #view-crm, aby nie psuć #jg-subnav
    assert "querySelectorAll('.crm-tab-btn')" not in crm_js
    assert "#view-crm .crm-tab-btn[data-crm-tab]" in crm_js


def test_galeria_zero_default_expiry_and_utc_date(tmp_path: Path, monkeypatch):
    """Regresja: default_expiry_days=0 (bezterminowo) nie cofa się do 180, a expires_at używa UTC i nie wysyła limitów pakietu."""
    from datetime import datetime, timedelta, timezone
    from fotoflow import db as studio_db
    from fotoflow.jezyk_galeria import (
        get_galeria_config,
        get_galeria_status,
        save_galeria_config,
        upload_folder_to_jezyk_galeria,
    )

    test_db = tmp_path / "zero_exp.db"
    monkeypatch.setattr(studio_db, "get_db_path", lambda: test_db)
    monkeypatch.setattr(studio_db, "_INITIALIZED_PATH", None)
    studio_db.init_db()

    st = save_galeria_config(
        endpoint_url="http://127.0.0.1:9999",
        admin_token="tok-zero-test",
        default_expiry_days=0,
    )
    assert st["default_expiry_days"] == 0
    cfg = get_galeria_config()
    assert cfg["default_expiry_days"] == 0
    assert get_galeria_status()["default_expiry_days"] == 0

    # Sprawdź upload z expiry_days=None (dziedziczy 0 -> None) oraz expiry_days=90 (UTC)
    jpg_dir = tmp_path / "jpgs"
    jpg_dir.mkdir()
    Image.fromarray(np.full((64, 64, 3), 180, dtype=np.uint8)).save(jpg_dir / "001.jpg", format="JPEG")

    captured_payloads: list[dict] = []

    class _MockResp:
        def __init__(self, status_code: int, payload: dict):
            self.status_code = status_code
            self._payload = payload
            self.text = json.dumps(payload)

        def json(self):
            return self._payload

    class _MockClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url: str, headers=None, json=None, files=None, data=None):
            if url.endswith("/api/admin/galleries"):
                captured_payloads.append(dict(json or {}))
                slug = (json or {}).get("slug") or "test-gal"
                return _MockResp(201, {"slug": slug, "public_url": f"http://127.0.0.1:9999/g/{slug}"})
            return _MockResp(201, {"id": "p1"})

        def get(self, url: str, headers=None):
            return _MockResp(200, {"photos": []})

    import fotoflow.jezyk_galeria as jg_mod

    monkeypatch.setattr(jg_mod.httpx, "Client", _MockClient)

    res_forever = upload_folder_to_jezyk_galeria(jpg_dir, gallery_name="Bezterminowa", slug="gal-forever")
    assert res_forever["expires_at"] is None
    assert captured_payloads[-1]["expires_at"] is None
    assert "package_limit" not in captured_payloads[-1]
    assert "extra_photo_price" not in captured_payloads[-1]

    expected_90_utc = (datetime.now(timezone.utc).date() + timedelta(days=90)).isoformat()
    res_90 = upload_folder_to_jezyk_galeria(jpg_dir, gallery_name="90 Dni", slug="gal-90", expiry_days=90)
    assert res_90["expires_at"] == expected_90_utc
    assert captured_payloads[-1]["expires_at"] == expected_90_utc


def test_cover_picker_and_site_profile_markers():
    """Weryfikuje obecność pickera okładki galerii (Okładka) oraz panelu strony wizytówkowej."""
    from fotoflow.models import JezykGaleriaPatchRequest

    req = JezykGaleriaPatchRequest(cover_photo_id="p_123")
    assert req.cover_photo_id == "p_123"

    root = Path(__file__).resolve().parents[1]
    html = (root / "web" / "index.html").read_text(encoding="utf-8")
    app_js = (root / "web" / "app.js").read_text(encoding="utf-8")
    for marker in (
        'id="jg-cover-modal-backdrop"',
        'id="jg-panel-site"',
        'id="btn-jg-site-upload-hero"',
        'id="jg-site-logo-light-url"',
        'id="jg-site-logo-dark-url"',
        'id="btn-jg-site-upload-logo-light"',
        'id="btn-jg-site-upload-logo-dark"',
        'id="btn-jg-site-clear-logo-light"',
        'id="btn-jg-site-clear-logo-dark"',
        'data-jg-tab="site"',
    ):
        assert marker in html
    assert "data-jg-cover=" in app_js
    assert "function openJgCoverModal" in app_js
    assert "function loadJezykSiteProfile" in app_js
    assert "function bindSiteLogoUploader" in app_js
    assert "logo_light_url" in app_js
    assert "logo_dark_url" in app_js
    assert "function formatPlViews" in app_js
    assert "function formatPlDownloads" in app_js
    assert "views_count" in app_js
    assert "downloads_count" in app_js


def test_upload_remote_site_asset_preserves_png_transparency_and_keeps_jpeg_for_photos(tmp_path: Path, monkeypatch):
    """Weryfikuje zachowanie przezroczystości PNG (RGBA) dla logo oraz konwersję JPG dla zdjęć Hero."""
    import fotoflow.jezyk_galeria as jg_mod

    test_db = tmp_path / "site_asset_test.db"
    monkeypatch.setattr(studio_db, "get_db_path", lambda: test_db)
    monkeypatch.setattr(studio_db, "_INITIALIZED_PATH", None)
    studio_db.init_db()
    jg_mod.save_galeria_config(endpoint_url="http://127.0.0.1:9999", admin_token="tok-asset")

    captured: list[tuple[str, str, bytes, str]] = []

    class _Resp:
        def __init__(self, payload: dict):
            self.status_code = 201
            self._payload = payload
            self.text = json.dumps(payload)

        def json(self):
            return self._payload

    class _Client:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url: str, headers=None, files=None):
            fname, raw_out, ctype = files["file"]
            captured.append((url, fname, raw_out, ctype))
            return _Resp({"ok": True, "name": fname, "url": f"/api/site/assets/{fname}?v=1"})

    monkeypatch.setattr(jg_mod.httpx, "Client", _Client)

    # 1. Transparent RGBA PNG logo -> stays PNG with alpha channel preserved!
    rgba = Image.new("RGBA", (200, 80), (0, 0, 0, 0))
    rgba.putpixel((100, 40), (255, 255, 255, 255))
    png_buf = io.BytesIO()
    rgba.save(png_buf, format="PNG")
    res_png = jg_mod.upload_remote_site_asset("logo-light", png_buf.getvalue(), filename="logo.png", max_dim=1400)
    assert res_png["name"] == "logo-light.png"
    url_p, fname_p, bytes_p, ctype_p = captured[-1]
    assert url_p.endswith("/api/admin/site-assets/logo-light")
    assert fname_p == "logo-light.png"
    assert ctype_p == "image/png"
    with Image.open(io.BytesIO(bytes_p)) as decoded:
        assert decoded.format == "PNG"
        assert "A" in decoded.getbands()
        assert decoded.getpixel((0, 0))[3] == 0
        assert decoded.getpixel((100, 40))[3] == 255

    # 2. Palette PNG (mode P with transparency) + leading-underscore slot normalization
    pal_buf = io.BytesIO()
    rgba.quantize(colors=16).save(pal_buf, format="PNG")
    res_pal = jg_mod.upload_remote_site_asset("_logo-dark_", pal_buf.getvalue(), filename="palette.png", max_dim=1400)
    assert res_pal["name"] == "logo-dark.png"
    url_pal, fname_pal, bytes_pal, ctype_pal = captured[-1]
    assert url_pal.endswith("/api/admin/site-assets/logo-dark")
    assert ctype_pal == "image/png"
    with Image.open(io.BytesIO(bytes_pal)) as dec_pal:
        assert dec_pal.format == "PNG"
        assert "A" in dec_pal.getbands()
        assert dec_pal.getpixel((0, 0))[3] == 0

    # 3. Opaque JPEG hero photo -> stays JPEG
    rgb = Image.new("RGB", (300, 200), (210, 180, 140))
    jpg_buf = io.BytesIO()
    rgb.save(jpg_buf, format="JPEG")
    res_jpg = jg_mod.upload_remote_site_asset("hero", jpg_buf.getvalue(), filename="hero.jpg", max_dim=2400)
    assert res_jpg["name"] == "hero.jpg"
    _, fname_j, bytes_j, ctype_j = captured[-1]
    assert fname_j == "hero.jpg"
    assert ctype_j == "image/jpeg"
    with Image.open(io.BytesIO(bytes_j)) as decoded_j:
        assert decoded_j.format == "JPEG"
