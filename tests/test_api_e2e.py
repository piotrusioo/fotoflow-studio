"""Test end-to-end API FastAPI: skanowanie folderu, uruchomienie zadania, weryfikacja, eksport JPG + XMP."""

from __future__ import annotations

import time
from pathlib import Path

import cv2
import numpy as np
from fastapi.testclient import TestClient

from fotoflow.server import app


def test_full_api_workflow_quick_review_and_export(tmp_path: Path):
    in_dir = tmp_path / "sesja_testowa"
    out_dir = tmp_path / "wynik_eksportu"
    in_dir.mkdir()

    rng = np.random.default_rng(42)
    for i in range(8):
        img = np.full((600, 900, 3), 125, dtype=np.uint8)
        for _ in range(30):
            x1, y1 = int(rng.integers(20, 880)), int(rng.integers(20, 580))
            cv2.circle(img, (x1, y1), int(rng.integers(10, 40)), tuple(int(c) for c in rng.integers(30, 230, 3)), 2)
        cv2.imwrite(str(in_dir / f"IMG_{1000+i}.jpg"), cv2.cvtColor(img, cv2.COLOR_RGB2BGR))

    client = TestClient(app)

    # 1. System & 16 wbudowanych profili stylu + status jeżyk Galeria (brak pozostałości Photonesto)
    r_sys = client.get("/api/system")
    assert r_sys.status_code == 200
    assert r_sys.json()["app_name"] == "jeżyk"
    assert "jezyk_galeria" in r_sys.json()
    assert "photonesto" not in r_sys.json()
    assert "photonesto_url" not in r_sys.json()

    r_prof = client.get("/api/profiles")
    assert r_prof.status_code == 200
    profiles = r_prof.json()
    assert len(profiles) >= 5
    assert any(p["id"] == "jezyk_clean_bright_natural" for p in profiles)
    assert any(p["id"] == "jezyk_timeless_bw_classic" and p["force_bw"] is True for p in profiles)

    # Podgląd na żywo wybranego profilu (porównywarka 5 stylów)
    r_prev = client.post(
        "/api/live-preview",
        json={
            "filepath": str(in_dir / "IMG_1000.jpg"),
            "profile_id": "jezyk_airy_pastel_wedding",
            "edit_intensity": 0.8,
        },
    )
    assert r_prev.status_code == 200
    assert r_prev.headers["content-type"] == "image/jpeg"
    assert "X-Auto-EV" in r_prev.headers

    r_pho = client.get("/api/photonesto/status")
    assert r_pho.status_code == 404

    # 2. Skanowanie folderu
    r_scan = client.post("/api/scan-folder", json={"path": str(in_dir)})
    assert r_scan.status_code == 200
    assert r_scan.json()["total_count"] == 8

    # 3. Start zadania w trybie Szybkiej weryfikacji
    r_job = client.post(
        "/api/jobs",
        json={
            "input_folder": str(in_dir),
            "output_folder": str(out_dir),
            "target_count": 5,
            "work_mode": "quick_review",
            "bw_ratio": 0.2,
            "write_xmp_sidecars": True,
        },
    )
    assert r_job.status_code == 200
    job_id = r_job.json()["job_id"]

    # Poczekaj na zakończenie Fazy 1 (awaiting_review)
    status = ""
    for _ in range(80):
        st = client.get(f"/api/jobs/{job_id}").json()["progress"]
        status = st["status"]
        if status in ("awaiting_review", "error"):
            break
        time.sleep(0.15)
    assert status == "awaiting_review"

    # 4. Pobierz wybrane zdjęcia, sprawdź miniaturę Przed/Po i przełącz jedno zdjęcie na B&W
    items = client.get(f"/api/jobs/{job_id}/items?filter_mode=selected").json()["items"]
    assert len(items) == 5
    first_id = items[0]["photo_id"]

    r_thumb = client.get(f"/api/jobs/{job_id}/thumb/{first_id}/edited")
    assert r_thumb.status_code == 200
    assert r_thumb.headers["content-type"] == "image/jpeg"

    r_patch = client.patch(
        f"/api/jobs/{job_id}/items",
        json={"photo_id": first_id, "is_bw": True, "user_exposure_override": 0.2},
    )
    assert r_patch.status_code == 200
    assert r_patch.json()["item"]["is_bw"] is True

    # 5. Finalny eksport
    r_exp = client.post(f"/api/jobs/{job_id}/export")
    assert r_exp.status_code == 200

    final_prog = {}
    for _ in range(100):
        final_prog = client.get(f"/api/jobs/{job_id}").json()["progress"]
        if final_prog["status"] in ("completed", "error"):
            break
        time.sleep(0.15)
    assert final_prog["status"] == "completed"
    assert final_prog["exported_count"] == 5

    exported_jpgs = list(out_dir.glob("*.jpg"))
    assert len(exported_jpgs) == 5
    xmps = list(in_dir.glob("*.xmp"))
    assert len(xmps) == 8
