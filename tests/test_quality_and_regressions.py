"""Kompleksowe testy jakości obrazu (zero rozmazania, zero bandingu 8-bit), EXIF/XMP, współbieżności i przypadków brzegowych."""

from __future__ import annotations

import io
import os
import time
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2
import exifread
import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

from fotoflow.config import BUILTIN_STYLE_PROFILES, DEFAULT_STYLE_PROFILE, ensure_builtin_profiles
from fotoflow.culling import _sharpness_metric, run_culling
from fotoflow.editor import EditTelemetry, PhotoEditor, _adaptive_exposure_and_tone, apply_3d_lut
from fotoflow.exporter import save_export_jpg, write_lightroom_xmp_sidecar
from fotoflow.models import CropMode, JobConfig, NamingMode, PhotoItem, StyleProfileModel
from fotoflow.raw_io import (
    _HQ_PREVIEW_CACHE,
    _HQ_PREVIEW_CACHE_MAX,
    decode_hq_preview_float32,
    encode_hq_jpeg_bytes,
    resize_max_dim,
)
from fotoflow.server import app
from fotoflow.style_profile import get_profile


def test_color_polish_preserves_float32_precision_zero_8bit_banding():
    """Sprawdza, czy edytor nie tnie obrazu 16-bit/float32 do 8-bitów w _color_polish (zero bandingu)."""
    profile = StyleProfileModel(**DEFAULT_STYLE_PROFILE)
    assert abs(profile.green_shift) > 1e-3  # Włącza ścieżkę organicznych zieleni
    editor = PhotoEditor(profile)

    # Gładki gradient 1024 poziomów (więcej niż 256 poziomów 8-bit!)
    ramp = np.linspace(0.15, 0.85, 1024, dtype=np.float32)
    grad = np.zeros((256, 1024, 3), dtype=np.float32)
    grad[:, :, 0] = ramp[None, :] * 0.90
    grad[:, :, 1] = ramp[None, :] * 1.00  # lekka dominanta zieleni
    grad[:, :, 2] = ramp[None, :] * 0.82

    out, _ = editor.process_image(grad, intensity=0.8, crop_mode=CropMode.NONE, is_bw=False)
    mid_row_g = out[128, :, 1]
    # Jeśli nastąpiła kwantyzacja do uint8 (k/255), unikalnych wartości byłoby <= 200.
    # W pełnym float32 powinno być znacznie powyżej 600 unikalnych poziomów!
    unique_levels = len(np.unique(np.round(mid_row_g, 5)))
    assert unique_levels > 600, f"Wykryto kwantyzację/banding! Tylko {unique_levels} unikalnych poziomów."


def test_sharpening_and_hq_jpeg_zero_blur():
    """Sprawdza, czy silnik zachowuje/poprawia ostrość drobnych detali bez szumu na gładkim tle i koduje 4:4:4."""
    profile = StyleProfileModel(**DEFAULT_STYLE_PROFILE)
    editor = PhotoEditor(profile)

    # Tablica testowa: drobne paski co 3px (detal rzęs/koronki) + gładkie jednolite tło
    img = np.full((600, 900, 3), 0.50, dtype=np.float32)
    for x in range(100, 420, 6):
        img[100:500, x : x + 3, :] = 0.72
        img[100:500, x + 3 : x + 6, :] = 0.28
    # Drobny wzór czerwono-szary do testu braku rozmazania chrominancji 4:4:4
    for y in range(100, 500, 4):
        img[y : y + 2, 500:800, 0] = 0.80
        img[y : y + 2, 500:800, 1] = 0.25
        img[y : y + 2, 500:800, 2] = 0.25

    in_gray = (cv2.cvtColor((img * 255).astype(np.uint8), cv2.COLOR_RGB2GRAY))[120:480, 120:400]
    in_sharp = _sharpness_metric(in_gray)

    out, _ = editor.process_image(img, intensity=0.8, crop_mode=CropMode.NONE, is_bw=False)
    out_u8 = np.clip(np.round(out * 255.0), 0, 255).astype(np.uint8)
    out_gray = cv2.cvtColor(out_u8, cv2.COLOR_RGB2GRAY)[120:480, 120:400]
    out_sharp = _sharpness_metric(out_gray)

    assert out_sharp >= in_sharp * 0.98, f"Obraz stracił ostrość: {in_sharp:.1f} -> {out_sharp:.1f}"

    # Gładki obszar (0..80, 0..80) nie powinien dostać szumu ani artefaktów
    smooth_std = float(np.std(out[10:70, 10:70, :]))
    assert smooth_std < 0.005, f"Zbyt duży szum na gładkim tle: {smooth_std}"

    # Sprawdź kodowanie JPEG 4:4:4 z profilem sRGB ICC
    jpg_bytes = encode_hq_jpeg_bytes(out, quality=95, subsampling=0)
    with Image.open(io.BytesIO(jpg_bytes)) as im:
        assert im.size == (900, 600)
        assert im.info.get("icc_profile") is not None
        decoded = np.asarray(im, dtype=np.float32) / 255.0
        # Czerwone paski 2px w 4:4:4 muszą zachować wysoki kontrast kanału R!
        red_stripe_contrast = float(np.std(decoded[120:480, 520:780, 0]))
        assert red_stripe_contrast > 0.10


def test_filmic_rolloff_is_smooth_monotonic_and_zero_intensity_is_neutral():
    """Sprawdza gładkość i monotoniczność krzywej C1 roll-off dla wszystkich 5 profili oraz neutralność intensity=0."""
    ramp = np.linspace(0.0, 1.0, 512, dtype=np.float32)
    img = np.broadcast_to(ramp[None, :, None], (64, 512, 3)).copy()

    for prof_dict in BUILTIN_STYLE_PROFILES:
        prof = StyleProfileModel(**prof_dict)
        for inten in (0.5, 0.75, 1.0):
            out, _ = _adaptive_exposure_and_tone(img, prof, intensity=inten)
            curve = out[32, :, 0]
            diffs = np.diff(curve)
            assert np.all(diffs >= -1e-5), f"Krzywa niemonotoniczna dla {prof.id} przy intensity={inten}"

    # Przy intensity=0.0 i user_ev_override=0.0 obraz nie powinien być zmieniany
    prof0 = StyleProfileModel(**DEFAULT_STYLE_PROFILE)
    out_zero, ev_zero = _adaptive_exposure_and_tone(img, prof0, intensity=0.0, user_ev_override=0.0)
    assert ev_zero == 0.0
    assert np.allclose(out_zero, img, atol=1e-4)


def test_chunked_3d_lut_identity_and_large_height():
    """Sprawdza chunkowaną interpolację 3D LUT na obrazie wyższym niż 512px (brak błędów na granicach chunków)."""
    size = 17
    grid = np.linspace(0.0, 1.0, size, dtype=np.float32)
    identity_lut = np.zeros((size, size, size, 3), dtype=np.float32)
    for r in range(size):
        for g in range(size):
            for b in range(size):
                identity_lut[r, g, b] = [grid[r], grid[g], grid[b]]

    rng = np.random.default_rng(7)
    tall_img = rng.random((1200, 180, 3), dtype=np.float32)
    out = apply_3d_lut(tall_img, identity_lut, strength=1.0)
    assert np.allclose(out, tall_img, atol=1e-5)


def test_exif_preserved_in_exported_jpg_and_clamped_xmp(tmp_path: Path):
    """Sprawdza zachowanie daty wykonania i modelu aparatu w EXIF eksportowanego JPG oraz poprawność XMP."""
    img = np.full((400, 600, 3), 0.55, dtype=np.float32)
    meta = {
        "datetime_original_raw": "2025:06:14 15:30:45",
        "camera_make": "SONY",
        "camera_model": "ILCE-7M4",
        "iso": 800,
    }
    out_jpg = save_export_jpg(img, tmp_path / "001_DSC01234.jpg", quality=95, exif_meta=meta)

    with open(out_jpg, "rb") as f:
        tags = exifread.process_file(f, details=False)
    assert str(tags.get("EXIF DateTimeOriginal")) == "2025:06:14 15:30:45"
    assert str(tags.get("Image Make")).strip() == "SONY"
    assert str(tags.get("Image Model")).strip() == "ILCE-7M4"
    assert str(tags.get("EXIF ISOSpeedRatings")).strip() == "800"

    # Test XMP z ekstremalnymi wartościami i prostowaniem
    fake_raw = tmp_path / "DSC01234.ARW"
    fake_raw.write_bytes(b"RAW")
    prof = StyleProfileModel(**DEFAULT_STYLE_PROFILE)
    item = PhotoItem(
        photo_id="id1",
        filename="DSC01234.ARW",
        filepath=str(fake_raw),
        is_raw=True,
        selected=True,
    )
    tele = EditTelemetry(exposure_adj_ev=9.5, wb_temp_shift=250.0, wb_tint_shift=-400.0, straighten_angle=1.75)
    xmp_path = write_lightroom_xmp_sidecar(fake_raw, item, prof, tele)

    root = ET.fromstring(xmp_path.read_text(encoding="utf-8"))
    desc = root.find(".//{http://www.w3.org/1999/02/22-rdf-syntax-ns#}Description")
    assert desc is not None
    assert desc.attrib["{http://ns.adobe.com/camera-raw-settings/1.0/}Exposure2012"] == "+5.00"
    assert desc.attrib["{http://ns.adobe.com/camera-raw-settings/1.0/}IncrementalTemperature"] == "100"
    assert desc.attrib["{http://ns.adobe.com/camera-raw-settings/1.0/}IncrementalTint"] == "-100"
    assert desc.attrib["{http://ns.adobe.com/camera-raw-settings/1.0/}HasCrop"] == "True"
    assert desc.attrib["{http://ns.adobe.com/camera-raw-settings/1.0/}CropConstrainToWarp"] == "1"
    assert desc.attrib["{http://ns.adobe.com/photoshop/1.0/}Urgency"] == "2"


def test_concurrent_profiles_and_hq_cache_thread_safety(tmp_path: Path):
    """Sprawdza brak błędów współbieżności przy równoległym odczycie profili i cache HQ preview."""
    sample = tmp_path / "hi_res.jpg"
    img = np.full((1800, 2700, 3), 130, dtype=np.uint8)
    cv2.imwrite(str(sample), img)

    def _worker(i: int):
        ensure_builtin_profiles()
        p = get_profile(BUILTIN_STYLE_PROFILES[i % len(BUILTIN_STYLE_PROFILES)]["id"])
        arr, _ = decode_hq_preview_float32(sample, max_dim=2048)
        assert arr.flags.writeable is False
        assert max(arr.shape[:2]) == 2048
        return p.id

    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(_worker, range(16)))
    assert len(results) == 16
    assert len(_HQ_PREVIEW_CACHE) <= _HQ_PREVIEW_CACHE_MAX


def test_culling_natural_sort_and_empty_input(tmp_path: Path):
    """Sprawdza puste wejście oraz naturalne sortowanie IMG_2 przed IMG_10 przy identycznym czasie."""
    cfg = JobConfig(input_folder=str(tmp_path), target_count=10)
    assert run_culling([], cfg) == []

    ts = 1_700_000_000.0
    paths = []
    for name in ("IMG_10.jpg", "IMG_2.jpg", "IMG_1.jpg"):
        p = tmp_path / name
        arr = np.full((400, 600, 3), 120, dtype=np.uint8)
        cv2.circle(arr, (300, 200), 80, (220, 180, 140), 3)
        cv2.imwrite(str(p), arr)
        os.utime(p, (ts, ts))
        paths.append(p)

    analyses = run_culling(paths, cfg)
    assert [a.item.filename for a in analyses] == ["IMG_1.jpg", "IMG_2.jpg", "IMG_10.jpg"]


def test_api_hq_preview_resolution_config_patch_and_corrupt_file_resilience(tmp_path: Path):
    """Sprawdza pełną rozdzielczość podglądu HQ (2048px), patchowanie konfiguracji oraz odporność eksportu."""
    in_dir = tmp_path / "sesja_hq"
    out_dir = tmp_path / "out_hq"
    in_dir.mkdir()

    # Utwórz 3 zdjęcia o wysokiej rozdzielczości 2400x1600
    for i in range(3):
        arr = np.full((1600, 2400, 3), 110 + i * 10, dtype=np.uint8)
        cv2.rectangle(arr, (200, 200), (2200, 1400), (220, 200, 180), 4)
        cv2.imwrite(str(in_dir / f"DSC000{i+1}.jpg"), arr, [cv2.IMWRITE_JPEG_QUALITY, 95])

    client = TestClient(app)

    # 1. HQ quick-thumb zwraca pełne 2048px z sRGB ICC
    r_hq = client.get("/api/quick-thumb", params={"filepath": str(in_dir / "DSC0001.jpg"), "max_dim": 2048, "hq": "true"})
    assert r_hq.status_code == 200
    with Image.open(io.BytesIO(r_hq.content)) as im:
        assert im.size == (2048, 1365)
        assert im.info.get("icc_profile") is not None

    # 2. Live-preview respektuje max_dim=2048 i zwraca nagłówki rozdzielczości
    r_lp = client.post(
        "/api/live-preview",
        json={
            "filepath": str(in_dir / "DSC0001.jpg"),
            "profile_id": "jezyk_clean_bright_natural",
            "max_dim": 2048,
            "crop_mode": "none",
        },
    )
    assert r_lp.status_code == 200
    assert r_lp.headers["X-Out-W"] == "2048"
    assert r_lp.headers["X-Out-H"] == "1365"

    # 3. Nieistniejący plik -> 404 (nie 500)
    r_404 = client.post("/api/live-preview", json={"filepath": str(in_dir / "NIE_ISTNIEJE.ARW")})
    assert r_404.status_code == 404

    # 4. Patchowanie naming_mode i jpg_quality w trakcie review
    r_job = client.post(
        "/api/jobs",
        json={
            "input_folder": str(in_dir),
            "output_folder": str(out_dir),
            "target_count": 3,
            "work_mode": "quick_review",
            "bw_ratio": 0.0,
        },
    )
    assert r_job.status_code == 200
    job_id = r_job.json()["job_id"]

    for _ in range(80):
        st = client.get(f"/api/jobs/{job_id}").json()["progress"]["status"]
        if st in ("awaiting_review", "error"):
            break
        time.sleep(0.1)
    assert st == "awaiting_review"

    r_patch = client.patch(
        f"/api/jobs/{job_id}/config",
        json={"naming_mode": "chrono_simple", "jpg_quality": 98},
    )
    assert r_patch.status_code == 200
    assert r_patch.json()["config"]["naming_mode"] == "chrono_simple"
    assert r_patch.json()["config"]["jpg_quality"] == 98

    # Uszkodź jeden plik przed eksportem — pozostałe 2 nadal powinny się poprawnie wyeksportować!
    (in_dir / "DSC0003.jpg").write_bytes(b"corrupted-data")

    r_exp = client.post(f"/api/jobs/{job_id}/export")
    assert r_exp.status_code == 200
    final_prog = {}
    for _ in range(80):
        final_prog = client.get(f"/api/jobs/{job_id}").json()["progress"]
        if final_prog["status"] in ("completed", "error"):
            break
        time.sleep(0.1)
    assert final_prog["status"] == "completed"
    assert final_prog["exported_count"] == 2
    exported_names = sorted(p.name for p in out_dir.glob("*.jpg"))
    assert exported_names == ["001.jpg", "002.jpg"]


def test_resize_max_dim_preserves_float_bounds():
    """Sprawdza, czy Lanczos4 w resize_max_dim nigdy nie wychodzi poza [0.0, 1.0] dla float32."""
    img = np.zeros((1000, 1500, 3), dtype=np.float32)
    img[:, 750:, :] = 1.0  # ostra krawędź 0->1 wywołująca dzwonienie Lanczos bez przycięcia
    out = resize_max_dim(img, 1200)
    assert out.shape == (800, 1200, 3)
    assert float(out.min()) >= 0.0
    assert float(out.max()) <= 1.0


def _write_synthetic_bayer_dng(path: Path, w: int = 800, h: int = 600) -> Path:
    """Tworzy poprawny 16-bitowy plik RAW Bayer RGGB (.dng) odczytywany natywnie przez LibRaw/rawpy."""
    import struct

    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    wave = 0.5 + 0.45 * np.sin(x * 0.9 + y * 0.5)
    # Lewa połowa: ostre neutralne ukośne paski (test moru/color fringing), prawa: 18% szarość liniowa
    lin = np.where(x > w * 0.5, 0.18, np.clip(0.05 + 0.55 * wave, 0.02, 0.70))
    bayer = np.round(lin * 65535.0).astype(np.uint16)
    raw_bytes = bayer.tobytes()

    entries = []
    extra = bytearray()
    num_tags = 17
    header_size = 8
    extra_base = header_size + (2 + num_tags * 12 + 4)

    def pack_extra(data: bytes) -> bytes:
        off = extra_base + len(extra)
        extra.extend(data)
        if len(extra) % 2:
            extra.append(0)
        return struct.pack("<I", off)

    cm1_off = pack_extra(b"".join(struct.pack("<ii", 10000 if i in (0, 4, 8) else 0, 10000) for i in range(9)))
    make_b = b"SONY\x00"
    make_off = pack_extra(make_b)
    model_b = b"ILCE-7M4\x00"
    model_off = pack_extra(model_b)
    strip_offset = extra_base + len(extra)

    for t in [
        (254, 4, 1, struct.pack("<I", 0)),
        (256, 4, 1, struct.pack("<I", w)),
        (257, 4, 1, struct.pack("<I", h)),
        (258, 3, 1, struct.pack("<HH", 16, 0)),
        (259, 3, 1, struct.pack("<HH", 1, 0)),
        (262, 3, 1, struct.pack("<HH", 32803, 0)),
        (271, 2, len(make_b), make_off),
        (272, 2, len(model_b), model_off),
        (273, 4, 1, struct.pack("<I", strip_offset)),
        (274, 3, 1, struct.pack("<HH", 1, 0)),
        (277, 3, 1, struct.pack("<HH", 1, 0)),
        (278, 4, 1, struct.pack("<I", h)),
        (279, 4, 1, struct.pack("<I", len(raw_bytes))),
        (33421, 3, 2, struct.pack("<HH", 2, 2)),
        (33422, 1, 4, bytes([0, 1, 1, 2])),
        (50706, 1, 4, bytes([1, 4, 0, 0])),
        (50721, 10, 9, cm1_off),
    ]:
        entries.append(t)

    buf = bytearray(b"II" + struct.pack("<HI", 42, header_size) + struct.pack("<H", len(entries)))
    for tag, typ, cnt, vb in sorted(entries):
        buf.extend(struct.pack("<HHII", tag, typ, cnt, struct.unpack("<I", vb)[0]))
    buf.extend(struct.pack("<I", 0) + extra + raw_bytes)
    path.write_bytes(buf)
    return path


def test_real_libraw_bayer_dng_zero_aliasing_srgb_gamma_and_cache_reuse(tmp_path: Path):
    """Testuje prawdziwy dekoder LibRaw (16-bit Bayer DNG): zero color fringing half_size, dokładny sRGB i cache."""
    from fotoflow.raw_io import decode_full_res_float32

    dng_path = _write_synthetic_bayer_dng(tmp_path / "DSC_Test.dng", w=1200, h=800)

    hq_full, meta = decode_hq_preview_float32(dng_path, max_dim=1200)
    assert hq_full.shape == (800, 1200, 3)
    assert meta["camera_make"] == "SONY"
    assert meta["camera_model"] == "ILCE-7M4"

    # Dokładna krzywa gamma=(2.4, 12.92): 18% szarości liniowej -> ~0.4614 w sRGB (nie ~0.4088 BT.709!)
    gray_patch = float(hq_full[100:700, 700:1100, 1].mean())
    assert 0.445 <= gray_patch <= 0.478, f"Niepoprawna krzywa gamma sRGB: {gray_patch}"

    # Pełnoklatkowy demosaic DHT/DCB ma minimalne fałszywe kolory R-B (<0.04 vs ~0.45 dla half_size!)
    fc_hq = float(np.mean(np.abs(hq_full[50:750, 50:550, 0] - hq_full[50:750, 50:550, 2])))
    assert fc_hq < 0.04, f"Zbyt duży kolorowy aliasing w podglądzie HQ RAW: {fc_hq}"

    full_dcb, _ = decode_full_res_float32(dng_path)
    fc_dcb = float(np.mean(np.abs(full_dcb[50:750, 50:550, 0] - full_dcb[50:750, 50:550, 2])))
    assert fc_dcb < 0.015, f"Zbyt duży kolorowy aliasing w eksporcie DCB RAW: {fc_dcb}"

    # Mniejsze żądanie (600px) powinno skorzystać z cache 1200px bez ponownego dekodowania
    hq_small, _ = decode_hq_preview_float32(dng_path, max_dim=600)
    assert hq_small.shape == (400, 600, 3)
    assert hq_small.flags.writeable is False


def test_polish_unicode_paths_for_culling_thumbs_and_raw(tmp_path: Path):
    """Sprawdza obsługę polskich znaków w ścieżkach Windows (cv2.imwrite zawodził — write_bytes musi działać)."""
    pl_dir = tmp_path / "Zdjęcia_Ślub_Łukasz_Żółć"
    cache_dir = tmp_path / "Pamięć_Podręczna_ĄĘĆ"
    pl_dir.mkdir()
    cache_dir.mkdir()

    dng = _write_synthetic_bayer_dng(pl_dir / "Ślub_001.dng", w=640, h=480)
    cfg = JobConfig(input_folder=str(pl_dir), target_count=1, bw_ratio=0.0)
    analyses = run_culling([dng], cfg, preview_cache_dir=cache_dir)
    assert len(analyses) == 1

    orig_thumb = cache_dir / f"{analyses[0].item.photo_id}_orig.jpg"
    assert orig_thumb.exists() and orig_thumb.stat().st_size > 500
    with Image.open(orig_thumb) as im:
        assert im.info.get("icc_profile") is not None


def test_face_protection_all_edges_and_exact_offcenter_face_box_transform():
    """Sprawdza ochronę twarzy na lewym/prawym brzegu 16:9 oraz dokładne przeliczanie ramek po niecentralnym kadrze."""
    from fotoflow.editor import _straighten_and_crop_internal, detect_straighten_angle

    # 1. Twarz przy lewym brzegu 16:9 — nie może zostać ucięta przy dopasowaniu do 3:2!
    img_mark = np.zeros((720, 1280, 3), dtype=np.float32)
    img_mark[180:324, 40:180, 0] = 1.0
    out_m, _, _, adj_m = _straighten_and_crop_internal(
        img_mark, CropMode.STRAIGHTEN_ONLY, [(40 / 1280, 180 / 720, 140 / 1280, 144 / 720)]
    )
    kept_ratio = float(out_m[:, :, 0].sum() / img_mark[:, :, 0].sum())
    assert kept_ratio >= 0.99, f"Ucięto twarz przy lewym brzegu 16:9! Zachowano tylko {kept_ratio*100:.1f}%"
    assert adj_m is not None

    # 2. Niecentralny pionowy kadr — przeliczona ramka twarzy musi pokrywać >95% prawdziwej twarzy!
    img_tall = np.zeros((1200, 600, 3), dtype=np.float32)
    img_tall[60:240, 200:400, 0] = 1.0
    out_t, _, _, adj_t = _straighten_and_crop_internal(
        img_tall, CropMode.STRAIGHTEN_ONLY, [(200 / 600, 60 / 1200, 200 / 600, 180 / 1200)]
    )
    assert adj_t is not None
    fx, fy, fw, fh = adj_t[0]
    th, tw = out_t.shape[:2]
    box_slice = out_t[int(fy * th) : int((fy + fh) * th), int(fx * tw) : int((fx + fw) * tw), 0]
    assert float(box_slice.mean()) >= 0.95, f"Przeliczona ramka twarzy przesunięta: overlap={box_slice.mean():.2f}"

    # 3. Prostowanie przechylonej architektury zeruje przekrzywienie
    canvas = np.full((600, 900, 3), 0.85, dtype=np.float32)
    for x in range(150, 800, 130):
        cv2.line(canvas, (x, 50), (x, 550), (0.15, 0.15, 0.15), 4)
    cv2.line(canvas, (80, 480), (820, 480), (0.15, 0.15, 0.15), 4)
    mat = cv2.getRotationMatrix2D((450, 300), -2.2, 1.0)
    tilted = cv2.warpAffine(canvas, mat, (900, 600), borderValue=(0.85, 0.85, 0.85))
    out_s, ang_s, _, _ = _straighten_and_crop_internal(tilted, CropMode.STRAIGHTEN_ONLY)
    assert abs(ang_s) >= 1.4
    assert abs(detect_straighten_angle(out_s)) < 0.5


def test_api_validation_and_xmp_realistic_temp_scale(tmp_path: Path):
    """Sprawdza realistyczną skalę IncrementalTemperature w XMP oraz walidację API (400/422)."""
    warm_prof = StyleProfileModel(**[p for p in BUILTIN_STYLE_PROFILES if p["id"] == "jezyk_warm_golden_hour"][0])
    editor = PhotoEditor(warm_prof)
    neutral = np.full((400, 600, 3), 0.50, dtype=np.float32)
    _, tele_w = editor.process_image(neutral, intensity=0.8, crop_mode=CropMode.NONE)

    fake = tmp_path / "DSC0001.ARW"
    fake.write_bytes(b"RAW")
    item = PhotoItem(photo_id="t1", filename="DSC0001.ARW", filepath=str(fake), is_raw=True, selected=True)
    xmp = write_lightroom_xmp_sidecar(fake, item, warm_prof, tele_w)
    root = ET.fromstring(xmp.read_text(encoding="utf-8"))
    desc = root.find(".//{http://www.w3.org/1999/02/22-rdf-syntax-ns#}Description")
    assert desc is not None
    temp_val = int(desc.attrib["{http://ns.adobe.com/camera-raw-settings/1.0/}IncrementalTemperature"])
    assert 0 <= temp_val <= 10, f"Zbyt agresywna temperatura XMP dla subtelnego ciepła: {temp_val}"

    client = TestClient(app)
    txt_file = tmp_path / "secret.txt"
    txt_file.write_text("not an image", encoding="utf-8")
    assert client.get("/api/quick-thumb", params={"filepath": str(txt_file)}).status_code == 400
    assert client.post("/api/live-preview", json={"filepath": str(txt_file)}).status_code == 400

    # Nieprawidłowy zakres jpg_quality w PATCH -> 422
    assert client.patch("/api/jobs/nonexistent/config", json={"jpg_quality": 999}).status_code == 422


def _write_non_unit_wb_bayer_dng(path: Path, w: int = 640, h: int = 480) -> Path:
    """Tworzy 16-bitowy Bayer DNG z realistycznym WB aparatu (R/G=2.72, B/G=1.37 jak Sony ILCE-7M3)."""
    import struct

    # Neutralna scena 18% szarości po korekcie WB: R = 0.18/2.72, G = 0.18, B = 0.18/1.37
    bayer = np.zeros((h, w), dtype=np.float32)
    bayer[0::2, 0::2] = 0.18 / 2.72  # R
    bayer[0::2, 1::2] = 0.18         # G1
    bayer[1::2, 0::2] = 0.18         # G2
    bayer[1::2, 1::2] = 0.18 / 1.37  # B
    raw_bytes = np.round(bayer * 65535.0).astype(np.uint16).tobytes()

    entries = []
    extra = bytearray()
    num_tags = 18
    header_size = 8
    extra_base = header_size + (2 + num_tags * 12 + 4)

    def pack_extra(data: bytes) -> bytes:
        off = extra_base + len(extra)
        extra.extend(data)
        if len(extra) % 2:
            extra.append(0)
        return struct.pack("<I", off)

    cm1_off = pack_extra(b"".join(struct.pack("<ii", 10000 if i in (0, 4, 8) else 0, 10000) for i in range(9)))
    # DNG Tag 50728 AsShotNeutral (3 RATIONALs): [1/2.72, 1.0, 1/1.37]
    asn_off = pack_extra(
        struct.pack("<II", 1000, 2720)
        + struct.pack("<II", 1000, 1000)
        + struct.pack("<II", 1000, 1370)
    )
    make_b = b"SONY\x00"
    make_off = pack_extra(make_b)
    model_b = b"ILCE-7M3\x00"
    model_off = pack_extra(model_b)
    strip_offset = extra_base + len(extra)

    for t in [
        (254, 4, 1, struct.pack("<I", 0)),
        (256, 4, 1, struct.pack("<I", w)),
        (257, 4, 1, struct.pack("<I", h)),
        (258, 3, 1, struct.pack("<HH", 16, 0)),
        (259, 3, 1, struct.pack("<HH", 1, 0)),
        (262, 3, 1, struct.pack("<HH", 32803, 0)),
        (271, 2, len(make_b), make_off),
        (272, 2, len(model_b), model_off),
        (273, 4, 1, struct.pack("<I", strip_offset)),
        (274, 3, 1, struct.pack("<HH", 1, 0)),
        (277, 3, 1, struct.pack("<HH", 1, 0)),
        (278, 4, 1, struct.pack("<I", h)),
        (279, 4, 1, struct.pack("<I", len(raw_bytes))),
        (33421, 3, 2, struct.pack("<HH", 2, 2)),
        (33422, 1, 4, bytes([0, 1, 1, 2])),
        (50706, 1, 4, bytes([1, 4, 0, 0])),
        (50721, 10, 9, cm1_off),
        (50728, 5, 3, asn_off),
    ]:
        entries.append(t)

    buf = bytearray(b"II" + struct.pack("<HI", 42, header_size) + struct.pack("<H", len(entries)))
    for tag, typ, cnt, vb in sorted(entries):
        buf.extend(struct.pack("<HHII", tag, typ, cnt, struct.unpack("<I", vb)[0]))
    buf.extend(struct.pack("<I", 0) + extra + raw_bytes)
    path.write_bytes(buf)
    return path


def test_raw_non_unit_wb_blend_mode_no_underexposure_regression(tmp_path: Path):
    """Regresja błędu LibRaw HighlightMode.Blend + no_auto_bright (-1.44 EV przy WB 2.72x jak Sony ARW)."""
    from fotoflow.raw_io import decode_full_res_float32

    dng = _write_non_unit_wb_bayer_dng(tmp_path / "sony_wb_test.dng")
    hq, _ = decode_hq_preview_float32(dng, max_dim=640)
    full, _ = decode_full_res_float32(dng)

    # 18% liniowej szarości po WB powinno trafić w ~0.4614 sRGB (wcześniej Blend zrzucał do ~0.28!)
    hq_mean = float(hq[40:-40, 40:-40].mean())
    full_mean = float(full[40:-40, 40:-40].mean())
    assert 0.43 <= hq_mean <= 0.49, f"Podgląd HQ RAW niedoświetlony przy WB 2.72x: {hq_mean:.3f}"
    assert 0.43 <= full_mean <= 0.49, f"Pełny eksport RAW niedoświetlony przy WB 2.72x: {full_mean:.3f}"
    # Sprawdź neutralność kanałów R/G/B (brak zafarbu po kompensacji WB)
    ch_means = hq[40:-40, 40:-40].mean(axis=(0, 1))
    assert float(ch_means.max() - ch_means.min()) < 0.025


def test_raw_baseline_ev_curve_monotonic_and_hue_preserving():
    """Sprawdza monotoniczność, zakotwiczenie czerni i brak zafarbu zieleni przy kalibracji bazowej RAW."""
    from fotoflow.raw_io import _apply_raw_baseline_ev

    ramp = np.linspace(0.0, 1.0, 512, dtype=np.float32)
    gray_img = np.broadcast_to(ramp[None, :, None], (32, 512, 3)).copy()
    cal = _apply_raw_baseline_ev(gray_img, base_ev=1.20)

    curve = cal[16, :, 0]
    assert float(curve[0]) == 0.0
    assert float(curve[-1]) <= 1.0
    assert np.all(np.diff(curve) >= -1e-6), "Krzywa bazowa RAW nie jest monotoniczna!"
    assert float(cal[16, 200, 0]) > float(gray_img[16, 200, 0]) + 0.12

    # Ciepła ściana w światłach (R>G>B) nie może skręcić w zieleń (stosunek R/G musi pozostać > 1.2)
    warm = np.full((32, 32, 3), [0.68, 0.54, 0.34], dtype=np.float32)
    warm_cal = _apply_raw_baseline_ev(warm, base_ev=1.15)
    rg_in = warm[0, 0, 0] / warm[0, 0, 1]
    rg_out = float(warm_cal[16, 16, 0] / warm_cal[16, 16, 1])
    assert abs(rg_out - rg_in) < 0.06, f"Przesunięcie barwy świateł przy baseline EV: R/G {rg_in:.3f} -> {rg_out:.3f}"


def test_resize_max_dim_lanczos_alias_free_and_sharp():
    """Sprawdza, że skalowanie Pillow LANCZOS eliminuje aliasing (>98%) przy zachowaniu 100% detali."""
    _, xx = np.mgrid[0:600, 0:1500].astype(np.float32)
    # Częstotliwość powyżej Nyquista dla 500px (okres 2.1px -> cel 500px ma okres Nyquista 6px)
    hi_freq = np.broadcast_to((0.5 + 0.45 * np.sin(xx * (2.0 * np.pi / 2.1)))[:, :, None], (600, 1500, 3)).copy()
    # Częstotliwość poniżej Nyquista (okres 12px -> w 500px okres 4px, musi pozostać ostra!)
    mid_freq = np.broadcast_to((0.5 + 0.45 * np.sin(xx * (2.0 * np.pi / 12.0)))[:, :, None], (600, 1500, 3)).copy()

    hi_f32 = resize_max_dim(hi_freq, 500)
    mid_f32 = resize_max_dim(mid_freq, 500)
    assert float(hi_f32[:, 50:-50, 0].std()) < 0.02, "Wykryto aliasing przy skalowaniu float32!"
    assert float(mid_f32[:, 50:-50, 0].std()) > 0.29, "Utrata ostrości detali przy skalowaniu float32!"

    hi_u8 = resize_max_dim(np.round(hi_freq * 255).astype(np.uint8), 500)
    mid_u8 = resize_max_dim(np.round(mid_freq * 255).astype(np.uint8), 500)
    assert float(hi_u8[:, 50:-50, 0].std()) / 255.0 < 0.02
    assert float(mid_u8[:, 50:-50, 0].std()) / 255.0 > 0.29


def test_gamma22_exposure_controller_and_dark_moody_protection():
    """Sprawdza poprawną korektę EV (z czynnikiem gamma 2.2) oraz ochronę ciemnych klimatycznych scen."""
    prof = StyleProfileModel(**DEFAULT_STYLE_PROFILE)

    # 1. Niedoświetlony płaski kadr (brak jasnych źródeł światła) musi wyraźnie pojaśnieć
    dark_flat = np.full((300, 450, 3), 0.25, dtype=np.float32)
    out_flat, ev_flat = _adaptive_exposure_and_tone(dark_flat, prof, intensity=1.0)
    assert ev_flat >= 1.05, f"Zbyt słaba korekta EV dla niedoświetlonego zdjęcia: {ev_flat}"
    assert float(out_flat.mean()) >= 0.335

    # 2. Ciemna klimatyczna scena z jasnymi żarówkami (p96 > 0.85) nie może zostać prześwietlona
    moody = np.full((300, 450, 3), 0.18, dtype=np.float32)
    moody[:30, :, :] = 0.92  # 10% kadru to jasne światła punktowe / lampy
    _out_moody, ev_moody = _adaptive_exposure_and_tone(moody, prof, intensity=1.0)
    assert ev_moody <= 0.70, f"Zbyt mocne rozjaśnienie ciemnej sceny ze światłami: EV={ev_moody}"


def test_noise_adaptive_sharpening_protects_high_iso_grain():
    """Sprawdza, że wyostrzanie adaptuje próg do szumu wysokiego ISO bez wzmacniania ziarna tła."""
    from fotoflow.editor import _estimate_luma_noise, _luminance_sharpen

    rng = np.random.default_rng(42)
    base = np.full((400, 600, 3), 0.45, dtype=np.float32)
    base[:, 300:, :] = 0.75  # wyraźna ostra krawędź

    # Obraz bez szumu (ISO 100)
    clean_noise = _estimate_luma_noise(base[:, :, 0])
    assert clean_noise < 0.001

    # Obraz z silnym szumem wysokiego ISO (sigma=0.016)
    noisy = np.clip(base + rng.normal(0.0, 0.016, size=base.shape).astype(np.float32), 0.0, 1.0)
    est_noise = _estimate_luma_noise(noisy[:, :, 0])
    assert est_noise > 0.008, f"Estymator szumu nie wykrył wysokiego ISO: {est_noise}"

    bg_std_in = float(noisy[50:350, 30:250, 0].std())
    sharpened = _luminance_sharpen(noisy, amount=0.38)
    bg_std_out = float(sharpened[50:350, 30:250, 0].std())
    # Szum w gładkim tle nie może znacząco wzrosnąć (<12% vs >50% bez progu adaptacyjnego!)
    assert bg_std_out <= bg_std_in * 1.12, f"Wyostrzanie wzmocniło szum wysokiego ISO: {bg_std_in:.4f} -> {bg_std_out:.4f}"


def test_yunet_face_detector_and_rotation_invariant_eye_openness():
    """Sprawdza działanie detektora OpenCV YuNet (kompatybilnego z OpenCV 5.x) oraz metryki otwartych/zamkniętych oczu."""
    from fotoflow.culling import _eye_patch_openness, _get_thread_yunet

    yunet = _get_thread_yunet()
    assert yunet is not None, "Detektor twarzy OpenCV YuNet nie został zainicjalizowany!"

    # Syntetyczne oko otwarte (jasna białkówka + wyraźna ciemna źrenica w środku) vs zamknięte (pozioma kreska powieki)
    open_eye = np.full((120, 120), 175, dtype=np.uint8)
    cv2.ellipse(open_eye, (60, 60), (22, 11), 0, 0, 360, 235, -1)
    cv2.circle(open_eye, (60, 60), 8, 25, -1)

    closed_eye = np.full((120, 120), 175, dtype=np.uint8)
    cv2.line(closed_eye, (36, 60), (84, 60), 115, 2)

    score_open = _eye_patch_openness(open_eye, 60.0, 60.0, iod=90.0, face_range=140.0, ux=1.0, uy=0.0)
    score_closed = _eye_patch_openness(closed_eye, 60.0, 60.0, iod=90.0, face_range=140.0, ux=1.0, uy=0.0)
    assert score_open is not None and score_closed is not None
    assert score_open > 0.65, f"Zbyt niski wynik dla wyraźnie otwartego oka: {score_open}"
    assert score_closed < 0.30, f"Zbyt wysoki wynik dla zamkniętego oka: {score_closed}"
    assert score_open > score_closed + 0.35

    # Sprawdź niezmienniczość obrotową (głowa przechylona o 30°)
    mat = cv2.getRotationMatrix2D((60, 60), -30.0, 1.0)
    open_rot = cv2.warpAffine(open_eye, mat, (120, 120), borderValue=175)
    closed_rot = cv2.warpAffine(closed_eye, mat, (120, 120), borderValue=175)
    ux, uy = float(np.cos(np.radians(30.0))), float(np.sin(np.radians(30.0)))
    s_open_rot = _eye_patch_openness(open_rot, 60.0, 60.0, iod=90.0, face_range=140.0, ux=ux, uy=uy)
    s_closed_rot = _eye_patch_openness(closed_rot, 60.0, 60.0, iod=90.0, face_range=140.0, ux=ux, uy=uy)
    assert s_open_rot is not None and s_closed_rot is not None
    assert s_open_rot > s_closed_rot + 0.25


def test_single_flight_hq_preview_deduplicates_concurrent_raw_decodes(tmp_path: Path, monkeypatch):
    """Sprawdza deduplikację single-flight: 5 równoległych żądań (np. 5 stylów / Lupa Przed+Po) dekoduje RAW tylko RAZ."""
    import fotoflow.raw_io as raw_io_mod

    dng = _write_synthetic_bayer_dng(tmp_path / "sf_test.dng", w=640, h=480)
    raw_io_mod._HQ_PREVIEW_CACHE.clear()

    call_count = 0
    real_decode = raw_io_mod._decode_raw_float32

    def counting_decode(path: Path, fast_demosaic: bool = False, max_dim=None):
        nonlocal call_count
        call_count += 1
        time.sleep(0.08)
        return real_decode(path, fast_demosaic=fast_demosaic, max_dim=max_dim)

    monkeypatch.setattr(raw_io_mod, "_decode_raw_float32", counting_decode)

    with ThreadPoolExecutor(max_workers=5) as pool:
        futs = [pool.submit(raw_io_mod.decode_hq_preview_float32, dng, 640) for _ in range(5)]
        arrays = [f.result()[0] for f in futs]

    assert call_count == 1, f"Brak deduplikacji single-flight: zdekodowano {call_count} razy zamiast 1!"
    assert all(a is arrays[0] for a in arrays)


def test_straighten_rejects_perspective_horizontal_lines_and_chaos():
    """Sprawdza, że perspektywiczne listwy poziome (-3.6°) przy prostych pionach (0°) NIE przekrzywiają zdjęcia."""
    from fotoflow.editor import detect_straighten_angle

    # 1. Proste ściany pionowe (0°) + skośna listwa perspektywiczna (-3.6° jak na sali DSC09999)
    canvas = np.full((600, 900, 3), 0.85, dtype=np.float32)
    for x in (160, 450, 740):
        cv2.line(canvas, (x, 40), (x, 560), (0.15, 0.15, 0.15), 4)
    for y in (90, 140, 480, 530):
        dy = int(round(700 * np.tan(np.radians(-3.6))))
        cv2.line(canvas, (100, y), (800, y + dy), (0.15, 0.15, 0.15), 3)

    angle_persp = detect_straighten_angle(canvas)
    assert angle_persp == 0.0, f"Fałszywe prostowanie z perspektywy poziomej: {angle_persp}°!"

    # 2. Chaotyczne rozbieżne linie nie powinny wymuszać obrotu
    chaos = np.full((600, 900, 3), 0.85, dtype=np.float32)
    for idx, deg in enumerate((-3.5, -2.1, -0.8, 0.4, 1.9, 3.2)):
        x0 = 120 + idx * 120
        dx = int(round(440 * np.tan(np.radians(deg))))
        cv2.line(chaos, (x0, 60), (x0 + dx, 500), (0.15, 0.15, 0.15), 3)
    assert detect_straighten_angle(chaos) == 0.0


def test_high_key_whites_preserved_and_no_green_wb_cast_on_warm_scene():
    """Sprawdza ochronę czystych jasnych bieli w kadrach high-key oraz brak zielonego zafarbu WB w ciepłych wnętrzach."""
    from fotoflow.editor import _adaptive_white_balance

    prof = StyleProfileModel(**DEFAULT_STYLE_PROFILE)
    editor = PhotoEditor(prof)

    # 1. Jasny ślubny kadr high-key (białe ściany / suknia, brak przepaleń)
    high_key = np.full((360, 540, 3), [0.80, 0.72, 0.60], dtype=np.float32)
    high_key[40:180, 120:420] = [0.96, 0.94, 0.90]
    out_hk, tele_hk = editor.process_image(high_key, intensity=0.75, crop_mode=CropMode.NONE)
    assert tele_hk.exposure_adj_ev >= -0.20, f"Nadmierne przyciemnienie jasnego kadru: EV={tele_hk.exposure_adj_ev}"
    assert float(np.percentile(out_hk, 99)) >= 0.90, "Czyste biele zostały zszarzone poniżej 0.90!"

    # 2. Ciepłe wnętrze z delikatnym różowym światłem — WB nie może podbijać zieleni w zafarb oliwkowy
    warm_room = np.full((360, 540, 3), [0.74, 0.56, 0.43], dtype=np.float32)
    wb_out, _ts, tint_shift = _adaptive_white_balance(warm_room, prof, intensity=0.75)
    assert tint_shift >= -1.0, f"WB wprowadził zielony zafarb (tint={tint_shift}) w ciepłym wnętrzu!"
    assert float(wb_out[:, :, 0].mean() / max(1e-4, wb_out[:, :, 1].mean())) > 1.18


def test_yunet_profile_and_dark_eye_guard_no_false_blinks():
    """Sprawdza, że twarze w profilu (iod/fw < 0.34) i bardzo ciemne cienie nie dają fałszywych mrugnięć."""
    from fotoflow.culling import _evaluate_faces_yunet, _eye_patch_openness

    # 1. Bardzo ciemne oko w światłach klubowych (p90 < 52) -> None (pominięte, nie fałszywy blink)
    dark_eye = np.full((120, 120), 32, dtype=np.uint8)
    assert _eye_patch_openness(dark_eye, 60.0, 60.0, iod=80.0, face_range=40.0) is None

    # 2. Twarz z profilu (iod/fw = 0.22) w _evaluate_faces_yunet -> nie może zaniżyć eyes_open do mrugnięcia
    gray = np.full((400, 400), 150, dtype=np.uint8)
    # (x, y, fw, fh, lx, ly, rx, ry, ml_x, ml_y, mr_x, mr_y, score)
    profile_det = [(100, 100, 100, 130, 140.0, 145.0, 162.0, 145.0, 142.0, 195.0, 165.0, 195.0, 0.88)]
    eyes_open, _fsharp, _smile = _evaluate_faces_yunet(gray, profile_det)
    assert eyes_open == 1.0, f"Profil twarzy (iod/fw=0.22) wywołał fałszywy blink: {eyes_open}"


def test_guided_filter_denoise_kills_chroma_noise_preserves_edges():
    """Sprawdza, że odszumianie Guided Filter mocno zbija szum kolorowy/cieni, a ostre krawędzie zachowują >92% kontrastu."""
    from fotoflow.editor import _denoise_photo

    rng = np.random.default_rng(123)
    base = np.full((360, 540, 3), 0.24, dtype=np.float32)
    # Ostra krawędź (np. profil sukni / rzęs / architektury)
    base[:, 270:, :] = 0.78
    # Wyraźny szum wysokiego ISO (szum chrominancji R/B + szum luminancji)
    chroma_noise = np.zeros_like(base)
    chroma_noise[:, :, 0] = rng.normal(0.0, 0.032, base.shape[:2])
    chroma_noise[:, :, 1] = rng.normal(0.0, 0.012, base.shape[:2])
    chroma_noise[:, :, 2] = rng.normal(0.0, 0.035, base.shape[:2])
    noisy = np.clip(base + chroma_noise, 0.0, 1.0)

    cleaned = _denoise_photo(noisy, strength=0.75, iso=6400)

    # 1. Szum chrominancji (R - B) w ciemnym płaskim polu musi spaść o ponad 60%
    flat_noisy_rb = float(np.std((noisy[:, :220, 0] - noisy[:, :220, 2])))
    flat_clean_rb = float(np.std((cleaned[:, :220, 0] - cleaned[:, :220, 2])))
    assert flat_clean_rb < flat_noisy_rb * 0.40, (
        f"Niewystarczająca redukcja szumu kolorowego: {flat_noisy_rb:.4f} -> {flat_clean_rb:.4f}"
    )

    # 2. Szum luminancji w ciemnej płaskiej strefie powinien wyraźnie spaść
    l_noisy = 0.2126 * noisy[:, :220, 0] + 0.7152 * noisy[:, :220, 1] + 0.0722 * noisy[:, :220, 2]
    l_clean = 0.2126 * cleaned[:, :220, 0] + 0.7152 * cleaned[:, :220, 1] + 0.0722 * cleaned[:, :220, 2]
    assert float(np.std(l_clean)) < float(np.std(l_noisy)) * 0.75

    # 3. Ostra krawędź (przeskok 0.24 -> 0.78 na x=270) musi zachować >=95% pierwotnego kontrastu (zero rozmazania!)
    grad_noisy = float(np.mean(np.abs(np.diff(l_noisy_full := (0.2126 * noisy[:, :, 0] + 0.7152 * noisy[:, :, 1] + 0.0722 * noisy[:, :, 2])[:, 267:273], axis=1))))
    grad_clean = float(np.mean(np.abs(np.diff((0.2126 * cleaned[:, :, 0] + 0.7152 * cleaned[:, :, 1] + 0.0722 * cleaned[:, :, 2])[:, 267:273], axis=1))))
    assert grad_clean >= grad_noisy * 0.92, f"Odszumianie rozmyło krawędź: {grad_noisy:.4f} -> {grad_clean:.4f}"

    # 4. strength=0.0 musi być dokładnym no-op
    assert _denoise_photo(noisy, strength=0.0, iso=6400) is noisy


def test_fine_overrides_and_create_profile_from_adjustments(tmp_path: Path, monkeypatch):
    """Sprawdza ręczne suwaki Temp/Tint/Światła/Cienie/Kontrast oraz zapisywanie własnego profilu."""
    import fotoflow.style_profile as sp_mod

    monkeypatch.setattr(sp_mod, "PROFILES_DIR", tmp_path)
    img = np.full((240, 360, 3), 0.50, dtype=np.float32)
    img[:, :120] = 0.20
    img[:, 240:] = 0.90

    prof = StyleProfileModel(**DEFAULT_STYLE_PROFILE)
    ed = PhotoEditor(prof)
    base_out, _ = ed.process_image(img, intensity=0.75, crop_mode=CropMode.NONE)
    warm_out, _ = ed.process_image(img, intensity=0.75, crop_mode=CropMode.NONE, user_temp_override=20.0)
    sh_out, _ = ed.process_image(img, intensity=0.75, crop_mode=CropMode.NONE, user_shadows_override=0.8)

    # Cieplejszy preset podnosi R względem B; podniesienie cieni rozjaśnia lewy pasek 0.20
    assert float(warm_out[:, :, 0].mean() - warm_out[:, :, 2].mean()) > float(
        base_out[:, :, 0].mean() - base_out[:, :, 2].mean()
    )
    assert float(sh_out[:, :100].mean()) > float(base_out[:, :100].mean())

    custom = sp_mod.create_profile_from_adjustments(
        name="Testowy Preset Slubny",
        base_profile_id=prof.id,
        edit_intensity=0.75,
        user_exposure_override=0.3,
        user_temp_override=15.0,
        user_tint_override=10.0,
        user_shadows_override=0.4,
    )
    assert custom.is_builtin is False
    assert custom.warmth > prof.warmth
    assert (tmp_path / f"{custom.id}.json").exists()


def test_recursive_scan_skips_output_dirs_and_xmp_backup_skip(tmp_path: Path):
    """Sprawdza rekursywne skanowanie podfolderów (35/85) oraz ochronę istniejących plików .xmp (.xmp.bak i skip)."""
    from fotoflow.exporter import write_lightroom_xmp_sidecar
    from fotoflow.models import PhotoItem
    from fotoflow.raw_io import scan_media_files

    d35 = tmp_path / "35"
    d85 = tmp_path / "85"
    d_out = tmp_path / "Sesja_Gotowe_JPG"
    d_web = tmp_path / "Web_3000px"
    d_fav = tmp_path / "00_Zajawka_SocialMedia"
    for d in (d35, d85, d_out, d_web, d_fav):
        d.mkdir(parents=True)
        Image.fromarray(np.full((120, 180, 3), 140, dtype=np.uint8)).save(d / f"{d.name}.jpg")

    found = scan_media_files(tmp_path, recursive=True)
    names = sorted(p.name for p in found)
    assert names == ["35.jpg", "85.jpg"], f"Nieoczekiwane pliki przy recursive=True: {names}"

    # Ochrona istniejącego pliku .xmp z Lightrooma
    raw_file = d35 / "35.jpg"
    xmp_file = raw_file.with_suffix(".xmp")
    original_xmp = "<x:xmpmeta>MANUAL LIGHTROOM EDIT</x:xmpmeta>"
    xmp_file.write_text(original_xmp, encoding="utf-8")

    item = PhotoItem(photo_id="p1", filename="35.jpg", filepath=str(raw_file), is_raw=False, selected=True)
    prof = StyleProfileModel(**DEFAULT_STYLE_PROFILE)

    # tryb skip: nie zmienia istniejącego pliku
    write_lightroom_xmp_sidecar(raw_file, item, prof, None, conflict_mode="skip")
    assert xmp_file.read_text(encoding="utf-8") == original_xmp

    # tryb backup: zapisuje .xmp.bak z oryginalną ręczną edycją przed nadpisaniem
    write_lightroom_xmp_sidecar(raw_file, item, prof, None, conflict_mode="backup")
    bak_file = raw_file.with_suffix(".xmp.bak")
    assert bak_file.exists() and bak_file.read_text(encoding="utf-8") == original_xmp
    assert "jezyk" in xmp_file.read_text(encoding="utf-8")


def test_galeria_resume_manifest_and_adaptive_workers(tmp_path: Path):
    """Sprawdza manifest wznawiania uploadu jeżyk Galeria oraz adaptacyjny dobór wątków eksportu."""
    from fotoflow.jezyk_galeria import _load_manifest, _save_manifest
    from fotoflow.pipeline import _choose_export_workers

    # 1. Manifest pomija już wysłane pliki dla tej samej galerii
    ep = "http://127.0.0.1:8787"
    _save_manifest(tmp_path, ep, "test-123", {"001.jpg": "abc123"})
    loaded = _load_manifest(tmp_path, ep, "test-123")
    assert loaded == {"001.jpg": "abc123"}
    # Dla innej galerii manifest musi się zresetować
    assert _load_manifest(tmp_path, ep, "other-slug") == {}

    # 2. Adaptacyjny dobór wątków zwraca bezpieczny zakres 1..4
    workers = _choose_export_workers([])
    assert 1 <= workers <= 4


def test_favorites_zajawka_web_export_and_sync_adjustments(tmp_path: Path):
    """Sprawdza eksport paczki Zajawka ★ (2048px), kopii Web 3000px oraz endpoint sync-adjustments."""
    from fastapi.testclient import TestClient
    from fotoflow.server import app

    in_dir = tmp_path / "in"
    out_dir = tmp_path / "out"
    in_dir.mkdir()
    for idx in range(3):
        arr = np.full((600, 900, 3), 120 + idx * 15, dtype=np.uint8)
        arr[100:300, 200:500] = [210, 175, 145]
        Image.fromarray(arr).save(in_dir / f"IMG_{idx + 1:03d}.jpg", quality=92)

    client = TestClient(app)
    r = client.post(
        "/api/jobs",
        json={
            "input_folder": str(in_dir),
            "output_folder": str(out_dir),
            "target_count": 3,
            "work_mode": "quick_review",
            "export_web_copy": True,
            "web_max_dim": 2400,
            "bw_ratio": 0.0,
        },
    )
    assert r.status_code == 200
    job_id = r.json()["job_id"]

    # Poczekaj na zakończenie Fazy 1
    for _ in range(40):
        st = client.get(f"/api/jobs/{job_id}").json()["progress"]["status"]
        if st in ("awaiting_review", "error"):
            break
        time.sleep(0.15)
    assert st == "awaiting_review"

    items = client.get(f"/api/jobs/{job_id}/items").json()["items"]
    assert len(items) == 3

    # Oznacz pierwsze zdjęcie jako Zajawka ★ z korektą temperatury +12
    p0 = items[0]["photo_id"]
    up = client.patch(
        f"/api/jobs/{job_id}/items",
        json={"photo_id": p0, "is_favorite": True, "user_temp_override": 12.0},
    )
    assert up.status_code == 200
    assert up.json()["item"]["is_favorite"] is True

    # Zsynchronizuj korektę temperatury na pozostałe zdjęcia w scenie
    syn = client.post(f"/api/jobs/{job_id}/sync-adjustments", json={"source_photo_id": p0, "scope": "scene"})
    assert syn.status_code == 200
    assert syn.json()["updated_count"] >= 2

    # Uruchom eksport i sprawdź podfoldery Web_2400px oraz 00_Zajawka_SocialMedia
    ex = client.post(f"/api/jobs/{job_id}/export")
    assert ex.status_code == 200
    for _ in range(60):
        prog = client.get(f"/api/jobs/{job_id}").json()["progress"]
        if prog["status"] in ("completed", "error"):
            break
        time.sleep(0.15)
    assert prog["status"] == "completed"
    assert (out_dir / "Web_2400px").exists()
    assert len(list((out_dir / "Web_2400px").glob("*.jpg"))) == 3
    assert (out_dir / "00_Zajawka_SocialMedia").exists()
    assert len(list((out_dir / "00_Zajawka_SocialMedia").glob("*.jpg"))) == 1


def test_updater_zip_protects_user_data_and_endpoint(tmp_path: Path):
    """Sprawdza bezpieczne rozpakowanie ZIP aktualizatora (nie nadpisuje .venv/.gdrive) oraz /api/app/check-update."""
    import io
    import zipfile
    from fotoflow.updater import _apply_zip_archive

    app_root = tmp_path / "app"
    app_root.mkdir()
    (app_root / ".venv").mkdir()
    (app_root / ".venv" / "keep.txt").write_text("KEEP_VENV", encoding="utf-8")
    (app_root / ".gdrive").mkdir()
    (app_root / ".gdrive" / "token.json").write_text("ok", encoding="utf-8")
    (app_root / "run.py").write_text("OLD", encoding="utf-8")

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("jezyk-main/run.py", "NEW_VERSION")
        zf.writestr("jezyk-main/web/new_file.txt", "HELLO")
        zf.writestr("jezyk-main/.venv/keep.txt", "SHOULD_NOT_OVERWRITE")
        zf.writestr("jezyk-main/.gdrive/token.json", "BAD")

    copied = _apply_zip_archive(buf.getvalue(), app_root)
    assert copied == 2
    assert (app_root / "run.py").read_text(encoding="utf-8") == "NEW_VERSION"
    assert (app_root / "web" / "new_file.txt").read_text(encoding="utf-8") == "HELLO"
    assert (app_root / ".venv" / "keep.txt").read_text(encoding="utf-8") == "KEEP_VENV"
    assert (app_root / ".gdrive" / "token.json").read_text(encoding="utf-8") == "ok"

    from fastapi.testclient import TestClient
    from fotoflow.server import app

    client = TestClient(app)
    r = client.get("/api/app/check-update")
    assert r.status_code == 200
    assert "update_available" in r.json()


def test_db_crm_albums_invoice_payments_and_saved_reviews(tmp_path: Path, monkeypatch):
    """Sprawdza SQLite CRM (2 daty, albumy, faktura vs bez faktury, raty, limit, saved_reviews) i brak RODO."""
    import fotoflow.db as studio_db

    db_file = tmp_path / "studio_test.db"
    monkeypatch.setenv("JEZYK_DB_PATH", str(db_file))
    # Reset backup marker so init_db runs cleanly on temp path
    studio_db.init_db()

    # 1. Sesja z 2 terminami, albumami (3 szt., koszt 450 zł) i fakturą (opłata za sesję + dodatki, bez dopłat za ujęcia)
    s1 = studio_db.upsert_session(
        {
            "client_name": "Sesja Ślubna Test",
            "category": "wedding",
            "status": "confirmed",
            "base_price": 4500.0,
            "extra_fee": 100.0,
            "has_albums": True,
            "album_count": 3,
            "album_note": "30x30 + 2x rodzice",
            "album_cost": 450.0,
            "album_status": "printing",
            "billing_mode": "invoice",
            "invoice_type": "exempt",
            "invoice_buyer_type": "b2b",
            "invoice_nip": "1234567890",
            "other_costs": 150.0,
            "dates": [
                {"event_date": "2026-06-14", "start_time": "12:00", "end_time": "23:00", "label": "Ślub"},
                {"event_date": "2026-06-20", "start_time": "17:00", "end_time": "20:00", "label": "Plener"},
            ],
        }
    )
    assert s1["total_price"] == 4600.0
    assert s1["total_costs"] == 600.0
    assert s1["net_profit"] == 4000.0
    assert s1["has_albums"] is True and s1["album_count"] == 3 and s1["album_status"] == "printing"
    assert len(s1["dates"]) == 2
    assert "rodo" not in s1 and "consent" not in s1

    # 2. Druga sesja bez faktury + wpłaty w różnych okresach
    s2 = studio_db.upsert_session(
        {
            "client_name": "Chrzest Testowy",
            "category": "christening",
            "status": "confirmed",
            "base_price": 1200.0,
            "has_albums": False,
            "billing_mode": "no_invoice",
            "dates": [{"event_date": "2026-03-10", "start_time": "11:00", "end_time": "15:00"}],
        }
    )
    studio_db.add_payment(s1["id"], {"amount": 1000.0, "paid_date": "2026-01-15", "kind": "deposit", "method": "transfer"})
    studio_db.add_payment(s2["id"], {"amount": 1200.0, "paid_date": "2026-03-10", "kind": "final", "method": "cash"})

    studio_db.set_settings({"income_limit_enabled": True, "income_limit_amount": 5000.0, "income_limit_period": "quarter"})

    # Wg daty wpłaty (Q1 2026)
    sum_pay = studio_db.compute_finance_summary(mode="payment_date", year=2026, quarter=1)
    assert sum_pay["invoice_revenue"] == 1000.0
    assert sum_pay["no_invoice_revenue"] == 1200.0
    assert sum_pay["total_revenue"] == 2200.0
    assert sum_pay["albums_total_pcs"] == 3 and sum_pay["albums_pending"] == 3
    assert sum_pay["limit"]["enabled"] is True and sum_pay["limit"]["used"] == 2200.0

    # Wg daty sesji (Q2 2026)
    sum_ses = studio_db.compute_finance_summary(mode="session_date", year=2026, quarter=2)
    assert sum_ses["total_revenue"] == 4600.0
    assert sum_ses["invoice_revenue"] == 4600.0
    assert sum_ses["no_invoice_revenue"] == 0.0

    # Saved review snapshot
    studio_db.save_review_snapshot("k1", "Test Sesja", {"input_folder": "X:/RAW"}, [{"photo_id": "p1"}], {"0": "Kościół"})
    snaps = studio_db.list_review_snapshots()
    assert len(snaps) == 1 and snaps[0]["session_key"] == "k1"
    loaded = studio_db.get_review_snapshot("k1")
    assert loaded is not None and loaded["scene_names"] == {"0": "Kościół"}

    # CSV i ICS API (nie zapisujemy do prawdziwego Downloads użytkownika — monkeypatch _downloads_dir)
    import fotoflow.server as srv

    dl = tmp_path / "dl"
    dl.mkdir()
    monkeypatch.setattr(srv, "_downloads_dir", lambda: dl)
    monkeypatch.setattr(srv, "_open_path_in_os", lambda _p: True)

    client = TestClient(app)
    r_csv = client.post("/api/studio/export-csv", json={"billing_filter": "invoice"})
    assert r_csv.status_code == 200 and r_csv.json()["rows"] == 1
    csv_bytes = Path(r_csv.json()["path"]).read_bytes()
    assert csv_bytes.startswith(b"\xef\xbb\xbf")  # UTF-8 BOM dla Excela

    r_ics = client.post(f"/api/studio/sessions/{s1['id']}/export-ics")
    assert r_ics.status_code == 200
    ics_txt = Path(r_ics.json()["path"]).read_text(encoding="utf-8")
    assert ics_txt.count("BEGIN:VEVENT") == 2

    studio_db.checkpoint_and_close()


def test_multi_folder_dedup_collision_filename_and_no_double_upload(tmp_path: Path, monkeypatch):
    """Sprawdza łączenie 2 folderów (dedup RAW+JPG i dokładny), :04d, kolizje ORIGINAL oraz brak double-upload."""
    import sys
    import types
    from fotoflow.exporter import build_export_filename
    import fotoflow.gdrive as gd_mod
    from fotoflow.jezyk_galeria import _collect_gallery_photos
    from fotoflow.raw_io import scan_media_files_multi

    d1 = tmp_path / "Disk1"
    d2 = tmp_path / "Disk2"
    d1.mkdir()
    d2.mkdir()

    arr = np.full((80, 120, 3), 128, dtype=np.uint8)
    Image.fromarray(arr).save(d1 / "DSC0001.jpg")
    (d1 / "DSC0002.ARW").write_bytes(b"RAWDATA_A")
    Image.fromarray(arr).save(d2 / "DSC0001.jpg")   # dokładny duplikat
    Image.fromarray(arr).save(d2 / "DSC0002.jpg")   # para JPG do RAW z Disk1
    Image.fromarray(arr).save(d2 / "DSC0003.jpg")

    files, stats = scan_media_files_multi([d1, d2], recursive=False)
    names = sorted(p.name for p in files)
    assert names == ["DSC0001.jpg", "DSC0002.ARW", "DSC0003.jpg"]
    assert stats["dedup_exact"] == 1
    assert stats["dedup_pairs"] == 1

    # Nazewnictwo: 4 cyfry przy >=1000 oraz unikanie kolizji ORIGINAL (_2)
    assert build_export_filename(5, "IMG_1.ARW", NamingMode.CHRONO_WITH_ORIG, total_count=1200) == "0005_IMG_1.jpg"
    used: set[str] = set()
    n1 = build_export_filename(1, "IMG_9.ARW", NamingMode.ORIGINAL, used_names=used)
    n2 = build_export_filename(2, "IMG_9.ARW", NamingMode.ORIGINAL, used_names=used)
    assert n1 == "IMG_9.jpg" and n2 == "IMG_9_2.jpg"

    # Double-upload exclusion: ignoruje 00_Zajawka_SocialMedia i Web_3000px
    out_dir = tmp_path / "Export"
    (out_dir / "00_Zajawka_SocialMedia").mkdir(parents=True)
    (out_dir / "Web_3000px").mkdir(parents=True)
    Image.fromarray(arr).save(out_dir / "001_A.jpg")
    Image.fromarray(arr).save(out_dir / "00_Zajawka_SocialMedia" / "001_Zajawka.jpg")
    Image.fromarray(arr).save(out_dir / "Web_3000px" / "001_Web.jpg")

    # jeżyk Galeria: zbiera wyłącznie główny plik 001_A.jpg (bez duplikowania Zajawki i kopii Web)
    jg_entries = _collect_gallery_photos(out_dir)
    assert [e["filename"] for e in jg_entries] == ["001_A.jpg"]

    # Google Drive: mock service files().create() i sprawdź, że wysyła tylko 001_A.jpg
    uploaded_names: list[str] = []

    class _FakeReq:
        def next_chunk(self):
            return None, {"id": "f1"}

    class _FakeFiles:
        def create(self, body=None, media_body=None, fields=None):
            if media_body is not None:
                uploaded_names.append(body["name"])
                return _FakeReq()
            return type("C", (), {"execute": lambda _self: {"id": "dir1", "webViewLink": "https://drive.google.com/x"}})()

    class _FakeService:
        def files(self):
            return _FakeFiles()

    fake_disc = types.ModuleType("googleapiclient.discovery")
    fake_disc.build = lambda *a, **kw: _FakeService()
    fake_http = types.ModuleType("googleapiclient.http")
    fake_http.MediaFileUpload = lambda *a, **kw: object()
    fake_pkg = types.ModuleType("googleapiclient")
    monkeypatch.setitem(sys.modules, "googleapiclient", fake_pkg)
    monkeypatch.setitem(sys.modules, "googleapiclient.discovery", fake_disc)
    monkeypatch.setitem(sys.modules, "googleapiclient.http", fake_http)
    monkeypatch.setattr(gd_mod, "_load_valid_creds", lambda: object())

    gd_res = gd_mod.upload_folder_to_gdrive(out_dir)
    assert gd_res["uploaded_count"] == 1
    assert uploaded_names == ["001_A.jpg"]


def test_editor_rotation_straighten_aspect_and_watermark():
    """Sprawdza obrót 90°, ręczne prostowanie, proporcje 4:5 / 1:1 oraz znak wodny proofing."""
    profile = StyleProfileModel(**DEFAULT_STYLE_PROFILE)
    editor = PhotoEditor(profile)
    img = np.full((600, 900, 3), 0.50, dtype=np.float32)
    img[100:250, 200:400, 0] = 0.85

    out_rot, _ = editor.process_image(img, intensity=0.5, crop_mode=CropMode.NONE, rotation_90=90)
    assert out_rot.shape[0] > out_rot.shape[1]  # poziome -> pionowe

    out_45, _ = editor.process_image(img, intensity=0.5, crop_mode=CropMode.STRAIGHTEN_ONLY, aspect_ratio="4:5")
    ratio_45 = out_45.shape[1] / out_45.shape[0]
    assert abs(ratio_45 - 0.8) < 0.03

    out_11, _ = editor.process_image(img, intensity=0.5, crop_mode=CropMode.STRAIGHTEN_ONLY, aspect_ratio="1:1")
    assert abs(out_11.shape[1] - out_11.shape[0]) <= 2

    out_ang, tele_ang = editor.process_image(img, intensity=0.5, crop_mode=CropMode.STRAIGHTEN_ONLY, user_straighten_override=3.5)
    assert abs(tele_ang.straighten_angle - 3.5) < 0.05
    assert out_ang.shape[0] > 100

    out_wm, _ = editor.process_image(img, intensity=0.0, crop_mode=CropMode.NONE, watermark_text="PODGLAD")
    assert not np.allclose(out_wm, img, atol=1e-3)


def test_api_export_favorites_xmp_only_and_import_picks(tmp_path: Path, monkeypatch):
    """Sprawdza szybkie endpointy export-favorites, export-xmp-only (5★/Purple + korekty) oraz import-picks."""
    monkeypatch.setenv("JEZYK_DB_PATH", str(tmp_path / "api_test.db"))
    in_dir = tmp_path / "raw_picks"
    out_dir = tmp_path / "out_picks"
    in_dir.mkdir()
    for name in ("DSC0010.jpg", "DSC0020.jpg", "DSC0030.jpg"):
        arr = np.full((300, 450, 3), 130, dtype=np.uint8)
        arr[50:150, 100:250] = [210, 180, 150]
        Image.fromarray(arr).save(in_dir / name, quality=92)

    client = TestClient(app)
    r = client.post(
        "/api/jobs",
        json={"input_folder": str(in_dir), "output_folder": str(out_dir), "target_count": 3, "work_mode": "quick_review"},
    )
    assert r.status_code == 200
    job_id = r.json()["job_id"]
    for _ in range(40):
        st = client.get(f"/api/jobs/{job_id}").json()["progress"]["status"]
        if st in ("awaiting_review", "error"):
            break
        time.sleep(0.15)
    assert st == "awaiting_review"

    # Import wyborów klienta (odrzuć pozostałe)
    imp = client.post(f"/api/jobs/{job_id}/import-picks", json={"raw_text": "001_DSC0010.jpg, DSC0030", "mark_others_rejected": True})
    assert imp.status_code == 200 and imp.json()["matched_count"] == 2
    items = client.get(f"/api/jobs/{job_id}/items").json()["items"]
    by_name = {it["filename"]: it for it in items}
    assert by_name["DSC0010.jpg"]["selected"] is True
    assert by_name["DSC0020.jpg"]["selected"] is False
    assert by_name["DSC0030.jpg"]["selected"] is True

    # Oznacz DSC0010 jako Zajawka ★ + fine overrides
    p10 = by_name["DSC0010.jpg"]["photo_id"]
    client.patch(
        f"/api/jobs/{job_id}/items",
        json={"photo_id": p10, "is_favorite": True, "user_highlights_override": -0.4, "user_shadows_override": 0.3, "user_contrast_override": 0.1},
    )

    # export-xmp-only powinien zapisać 5★/Purple oraz fine overrides
    rx = client.post(f"/api/jobs/{job_id}/export-xmp-only")
    assert rx.status_code == 200 and rx.json()["xmp_count"] == 3
    xmp_txt = (in_dir / "DSC0010.xmp").read_text(encoding="utf-8")
    assert 'xmp:Rating="5"' in xmp_txt and 'xmp:Label="Purple"' in xmp_txt
    assert "Highlights2012=" in xmp_txt and "Shadows2012=" in xmp_txt and "Contrast2012=" in xmp_txt

    # export-favorites powinien wyeksportować dokładnie 1 zdjęcie do 00_Zajawka_SocialMedia
    rf = client.post(f"/api/jobs/{job_id}/export-favorites")
    assert rf.status_code == 200 and rf.json()["exported_count"] == 1
    assert len(list((out_dir / "00_Zajawka_SocialMedia").glob("*.jpg"))) == 1


def test_expanded_16_builtin_profiles_uniqueness_color_grading_and_neutral_zero():
    """Sprawdza wszystkie 16 wbudowanych profili: unikalne nazwy, brak NaN, neutralność przy intensity=0, B&W i wyróżniki."""
    assert len(BUILTIN_STYLE_PROFILES) == 16

    ids = [p["id"] for p in BUILTIN_STYLE_PROFILES]
    names = [p["name"].strip().lower() for p in BUILTIN_STYLE_PROFILES]
    assert len(set(ids)) == 16, "Zduplikowane ID profili!"
    assert len(set(names)) == 16, "Zduplikowane nazwy profili!"

    # Scena testowa: skóra, zieleń liści, błękit nieba, czysta biel sukni, głębokie cienie
    scene = np.full((240, 360, 3), [0.45, 0.45, 0.45], dtype=np.float32)
    scene[20:100, 20:110] = [0.78, 0.60, 0.48]    # skóra (lekko ciepła)
    scene[20:100, 130:230] = [0.24, 0.62, 0.22]   # trawa / liście
    scene[20:100, 250:340] = [0.22, 0.46, 0.82]   # niebo
    scene[130:220, 20:160] = [0.95, 0.94, 0.92]   # biała suknia
    scene[130:220, 180:340] = [0.06, 0.06, 0.07]  # ciemny garnitur / cień

    outputs: dict[str, np.ndarray] = {}
    for pdict in BUILTIN_STYLE_PROFILES:
        prof = StyleProfileModel(**pdict)
        assert prof.category in {"Klasyka", "Ślub", "Film", "Plener", "Impreza", "Monochrom"}
        assert prof.camera_match.strip() != ""
        assert len(prof.swatch) == 4

        ed = PhotoEditor(prof)
        out, _ = ed.process_image(scene, intensity=0.80, crop_mode=CropMode.NONE, denoise_strength=0.0)
        assert out.dtype == np.float32
        assert np.isfinite(out).all()
        assert float(out.min()) >= 0.0 and float(out.max()) <= 1.0
        outputs[prof.id] = out

        if prof.force_bw:
            # Wszystkie profile B&W muszą pozostać czysto neutralnym monochromem (R == G == B)
            assert np.allclose(out[:, :, 0], out[:, :, 1], atol=1e-4)
            assert np.allclose(out[:, :, 1], out[:, :, 2], atol=1e-4)
        else:
            # Przy intensity=0.0 kolorowy profil musi być dokładnym no-op (zero fade/split/grain/vignette!)
            out0, _ = ed.process_image(scene, intensity=0.0, crop_mode=CropMode.NONE, denoise_strength=0.0)
            assert np.allclose(out0, scene, atol=1e-4), f"Profil {prof.id} nie jest neutralny przy intensity=0!"

    # 1. Oliwkowy Welon (warm olive) vs Mroczny Szmaragd (cool emerald) przesuwają odcień zieleni w przeciwne strony
    hsv_olive = cv2.cvtColor(outputs["jezyk_oliwkowy_welon"][35:85, 145:215], cv2.COLOR_RGB2HSV)
    hsv_emerald = cv2.cvtColor(outputs["jezyk_mroczny_szmaragd"][35:85, 145:215], cv2.COLOR_RGB2HSV)
    assert float(hsv_olive[:, :, 0].mean()) < float(hsv_emerald[:, :, 0].mean()) - 12.0

    # 2. Srebro Ilforda (analog fade + grain) ma wyższą podłogę czerni niż Czarny Diament (zero fade)
    dark_diamond = float(outputs["jezyk_timeless_bw_classic"][145:205, 200:320, 0].mean())
    dark_ilford = float(outputs["jezyk_srebro_ilforda"][145:205, 200:320, 0].mean())
    assert dark_ilford > dark_diamond + 0.015

    # 3. Neon i Świece ma chłodniejsze (bardziej niebieskie) cienie niż Karmel z Kliszy (ciepłe kasztanowe cienie)
    sh_neon = outputs["jezyk_neon_i_swiece"][145:205, 200:320].mean(axis=(0, 1))
    sh_caramel = outputs["jezyk_karmel_z_kliszy"][145:205, 200:320].mean(axis=(0, 1))
    assert float(sh_neon[2] - sh_neon[0]) > float(sh_caramel[2] - sh_caramel[0]) + 0.01

    # 4. Jedwab Canona podnosi jasność/świeżość skóry względem surowego neutralnego punktu
    skin_canon = outputs["jezyk_jedwab_canona"][35:85, 35:95].mean(axis=(0, 1))
    skin_base = outputs["jezyk_clean_bright_natural"][35:85, 35:95].mean(axis=(0, 1))
    assert float(skin_canon[0]) > float(skin_base[0])

    # 5. Precyzja float32 (zero bandingu 8-bit) zachowana nawet przy pełnym split-toningu, HSL i fade (Bursztyn Portry)
    portra = StyleProfileModel(**[p for p in BUILTIN_STYLE_PROFILES if p["id"] == "jezyk_bursztyn_portry"][0])
    ed_portra = PhotoEditor(portra.model_copy(update={"grain": 0.0}))
    ramp = np.linspace(0.15, 0.85, 1024, dtype=np.float32)
    grad = np.zeros((128, 1024, 3), dtype=np.float32)
    grad[:, :, 0] = ramp[None, :] * 0.92
    grad[:, :, 1] = ramp[None, :] * 1.00
    grad[:, :, 2] = ramp[None, :] * 0.84
    out_grad, _ = ed_portra.process_image(grad, intensity=0.8, crop_mode=CropMode.NONE, denoise_strength=0.0)
    unique_levels = len(np.unique(np.round(out_grad[64, :, 1], 5)))
    assert unique_levels > 600, f"Wykryto banding w rozbudowanym silniku kolorów: {unique_levels}"

    # 6. Ochrona zacienionej białej koszuli / sukni ślubnej (lekki niebieski odbłysk S~0.14): nie może zrobić się fioletowa!
    shaded_scene = scene.copy()
    shaded_scene[130:220, 20:160] = [0.74, 0.78, 0.86]  # biała koszula/suknia w cieniu otwartego nieba
    tuscany = StyleProfileModel(**[p for p in BUILTIN_STYLE_PROFILES if p["id"] == "jezyk_toskanski_piasek"][0])
    out_tusc, _ = PhotoEditor(tuscany).process_image(shaded_scene, intensity=0.85, crop_mode=CropMode.NONE, denoise_strength=0.0)
    shirt_rgb = out_tusc[145:205, 40:140].mean(axis=(0, 1))
    # Brak fioletu (R i B nie mogą mocno przewyższać G na białej tkaninie!)
    assert float(shirt_rgb[0] - shirt_rgb[1]) < 0.025, f"Fioletowo-magentowy zafarb na białej koszuli: {shirt_rgb}"
    assert float(shirt_rgb[2] - shirt_rgb[1]) < 0.08, f"Nadmierny niebieski/fioletowy zafarb na białej koszuli: {shirt_rgb}"

    # 7. Brak podwójnego fade w B&W (Srebro Ilforda i Karmel->B&W): cienie 0.08 zachowują kontrast, a czerń 0.0 ma dokładnie 1x fade
    ilford = StyleProfileModel(**[p for p in BUILTIN_STYLE_PROFILES if p["id"] == "jezyk_srebro_ilforda"][0])
    ed_ilford = PhotoEditor(ilford.model_copy(update={"grain": 0.0, "vignette": 0.0}))
    bw_test = np.full((120, 180, 3), 0.50, dtype=np.float32)
    bw_test[60:, :90] = 0.0
    bw_test[60:, 90:] = 0.08
    out_ilf, _ = ed_ilford.process_image(bw_test, intensity=1.0, crop_mode=CropMode.NONE, denoise_strength=0.0)
    b0 = float(out_ilf[75:110, 15:75, 0].mean())
    b08 = float(out_ilf[75:110, 105:165, 0].mean())
    assert abs(b0 - ilford.fade) < 0.008, f"Podłoga czerni Srebra Ilforda odbiega od 1x fade: {b0:.4f} vs {ilford.fade:.4f}"
    assert b08 > b0 + 0.02, f"Zbyt spłaszczone głębokie cienie w Srebrze Ilforda: b0={b0:.4f}, b08={b08:.4f}"

    # 8. Niezależność ziarna kliszy od rozdzielczości (skalowanie na duże matryce bez zaniku przy oglądaniu całości)
    from fotoflow.editor import _apply_film_grain
    flat_lo = np.full((480, 720, 3), 0.50, dtype=np.float32)
    flat_hi = np.full((2400, 3600, 3), 0.50, dtype=np.float32)
    g_lo = _apply_film_grain(flat_lo, 0.12)[:, :, 0] - 0.50
    g_hi = _apply_film_grain(flat_hi, 0.12)[:, :, 0] - 0.50
    g_hi_fit = cv2.resize(g_hi, (720, 480), interpolation=cv2.INTER_AREA)
    assert float(g_hi_fit.std()) > float(g_lo.std()) * 0.45, "Ziarno kliszy zbyt mocno zanika na wysokiej rozdzielczości!"


def test_extended_xmp_grading_tags_and_legacy_profile_compat(tmp_path: Path):
    """Sprawdza eksport nowych tagów Split Toning / HSL / Grain / Vignette do .xmp oraz kompatybilność wsteczną JSON."""
    # Kompatybilność wsteczna ze starym profilem bez nowych pól
    legacy = StyleProfileModel(id="legacy_user", name="Stary Profil")
    assert legacy.fade == 0.0 and legacy.clarity == 0.0 and legacy.shadow_tint_sat == 0.0 and legacy.category == "Własny"

    # Eksport XMP dla profilu z pełnym color gradingiem (Bursztyn Portry)
    portra = StyleProfileModel(**[p for p in BUILTIN_STYLE_PROFILES if p["id"] == "jezyk_bursztyn_portry"][0])
    fake_raw = tmp_path / "DSC09999.ARW"
    fake_raw.write_bytes(b"RAW")
    item = PhotoItem(photo_id="xp1", filename="DSC09999.ARW", filepath=str(fake_raw), is_raw=True, selected=True)
    xmp_path = write_lightroom_xmp_sidecar(fake_raw, item, portra)
    root = ET.fromstring(xmp_path.read_text(encoding="utf-8"))
    desc = root.find(".//{http://www.w3.org/1999/02/22-rdf-syntax-ns#}Description")
    assert desc is not None
    crs = "{http://ns.adobe.com/camera-raw-settings/1.0/}"
    assert int(desc.attrib[f"{crs}SplitToningHighlightSaturation"]) > 0
    assert int(desc.attrib[f"{crs}HueAdjustmentGreen"]) < 0
    assert int(desc.attrib[f"{crs}GrainAmount"]) > 0
    assert int(desc.attrib[f"{crs}GrainFrequency"]) == 50
    assert int(desc.attrib[f"{crs}LuminanceAdjustmentOrange"]) > 0
    assert int(desc.attrib[f"{crs}SaturationAdjustmentRed"]) > 0
    assert int(desc.attrib[f"{crs}PostCropVignetteStyle"]) == 1

    # API /api/profiles zwraca wszystkie 16 profili i /api/live-preview obsługuje nowy profil
    img_path = tmp_path / "sample.jpg"
    Image.fromarray(np.full((300, 450, 3), 135, dtype=np.uint8)).save(img_path, quality=92)
    client = TestClient(app)
    r_list = client.get("/api/profiles")
    assert r_list.status_code == 200
    assert len(r_list.json()) >= 16
    r_prev = client.post(
        "/api/live-preview",
        json={"filepath": str(img_path), "profile_id": "jezyk_neon_i_swiece", "max_dim": 640},
    )
    assert r_prev.status_code == 200
    assert r_prev.headers["content-type"] == "image/jpeg"
