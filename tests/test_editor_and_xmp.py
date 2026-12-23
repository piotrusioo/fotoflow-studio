"""Testy edytora RAW/float32, prostowania 3:2/2:3, kalibracji stylu, eksportu sRGB oraz sidecarów .xmp."""

from __future__ import annotations

import xml.etree.ElementTree as ET
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from fotoflow.config import DEFAULT_STYLE_PROFILE
from fotoflow.editor import PhotoEditor, detect_straighten_angle
from fotoflow.exporter import build_export_filename, save_export_jpg, write_lightroom_xmp_sidecar
from fotoflow.models import CropMode, NamingMode, PhotoItem, StyleProfileModel
from fotoflow.style_profile import calibrate_profile_from_reference, delete_profile


def test_editor_clean_bright_and_strict_32_aspect():
    profile = StyleProfileModel(**DEFAULT_STYLE_PROFILE)
    editor = PhotoEditor(profile)

    # Ciemny, żółtawy kadr o niestandardowych proporcjach 16:9 (1280x720) -> powinien wyjść jasny, czysty i dokładnie 3:2
    dark_yellow = np.zeros((720, 1280, 3), dtype=np.float32)
    dark_yellow[:, :, 0] = 0.34
    dark_yellow[:, :, 1] = 0.30
    dark_yellow[:, :, 2] = 0.20
    # Dodaj biały akcent (jak firana/suknia) w tym samym świetle żarowym, żeby sprawdzić WB i ochronę świateł
    dark_yellow[100:300, 400:700, 0] = 0.90
    dark_yellow[100:300, 400:700, 1] = 0.84
    dark_yellow[100:300, 400:700, 2] = 0.70

    out, tele = editor.process_image(dark_yellow, intensity=0.8, crop_mode=CropMode.STRAIGHTEN_ONLY, is_bw=False)
    h, w = out.shape[:2]
    assert abs((w / float(h)) - 1.5) < 0.01  # Ścisłe 3:2!
    assert tele.exposure_adj_ev > 0.0        # Rozjaśniono ciemny kadr
    # Neutralizacja żółtego zafarbu (kanał B podniesiony względem R)
    mean_out = out[400:600, 100:300].mean(axis=(0, 1))
    assert mean_out[2] / mean_out[0] > 0.20 / 0.34

    # Test pionowego kadru -> ścisłe 2:3
    vert = np.full((1200, 900, 3), 0.45, dtype=np.float32)
    out_v, _ = editor.process_image(vert, intensity=0.75, crop_mode=CropMode.STRAIGHTEN_ONLY, is_bw=True)
    hv, wv = out_v.shape[:2]
    assert abs((wv / float(hv)) - (2.0 / 3.0)) < 0.01
    # Klasyczne B&W: R == G == B
    assert np.allclose(out_v[:, :, 0], out_v[:, :, 1], atol=1e-4)
    assert np.allclose(out_v[:, :, 1], out_v[:, :, 2], atol=1e-4)


def test_straighten_detects_tilted_architecture():
    # Obraz z wyraźnymi liniami pionowymi/poziomymi przechylonymi o ok. 2.2 stopnia
    canvas = np.full((600, 900, 3), 0.85, dtype=np.float32)
    for x in range(150, 800, 130):
        cv2.line(canvas, (x, 50), (x, 550), (0.15, 0.15, 0.15), 4)
    cv2.line(canvas, (80, 480), (820, 480), (0.15, 0.15, 0.15), 4)
    mat = cv2.getRotationMatrix2D((450, 300), -2.2, 1.0)
    tilted = cv2.warpAffine(canvas, mat, (900, 600), borderValue=(0.85, 0.85, 0.85))
    angle = detect_straighten_angle(tilted)
    assert 1.4 <= abs(angle) <= 3.0


def test_export_jpg_srgb_and_lightroom_xmp(tmp_path: Path):
    profile = StyleProfileModel(**DEFAULT_STYLE_PROFILE)
    img = np.full((400, 600, 3), 0.6, dtype=np.float32)

    fname = build_export_filename(7, "IMG_4821.CR3", NamingMode.CHRONO_WITH_ORIG)
    assert fname == "007_IMG_4821.jpg"

    out_jpg = save_export_jpg(img, tmp_path / fname, quality=93)
    assert out_jpg.exists()
    with Image.open(out_jpg) as im:
        assert im.size == (600, 400)
        assert im.info.get("icc_profile") is not None

    fake_raw = tmp_path / "IMG_4821.CR3"
    fake_raw.write_bytes(b"RAW")
    item = PhotoItem(
        photo_id="abc123",
        filename="IMG_4821.CR3",
        filepath=str(fake_raw),
        is_raw=True,
        selected=True,
        exposure_adj_ev=0.35,
        straighten_angle=1.2,
    )
    xmp_path = write_lightroom_xmp_sidecar(fake_raw, item, profile)
    assert xmp_path.exists()
    root = ET.fromstring(xmp_path.read_text(encoding="utf-8"))
    desc = root.find(".//{http://www.w3.org/1999/02/22-rdf-syntax-ns#}Description")
    assert desc is not None
    assert desc.attrib["{http://ns.adobe.com/xap/1.0/}Rating"] == "4"
    assert desc.attrib["{http://ns.adobe.com/xap/1.0/}Label"] == "Green"
    assert desc.attrib["{http://ns.adobe.com/camera-raw-settings/1.0/}Exposure2012"] == "+0.35"


def test_style_calibration_from_reference_pack(tmp_path: Path):
    ref_dir = tmp_path / "wzorzec"
    ref_dir.mkdir()
    for i in range(6):
        img = np.zeros((400, 600, 3), dtype=np.uint8)
        img[:, :, 0] = 155  # delikatnie ciepły, jasny styl
        img[:, :, 1] = 148
        img[:, :, 2] = 135
        cv2.circle(img, (300, 200), 80, (220, 215, 210), -1)
        cv2.imwrite(str(ref_dir / f"ref_{i}.jpg"), cv2.cvtColor(img, cv2.COLOR_RGB2BGR))

    profile = calibrate_profile_from_reference(
        name="Testowy Styl Slubny",
        reference_folder=str(ref_dir),
    )
    try:
        assert profile.lut_path is not None
        assert Path(profile.lut_path).exists()
        assert 0.40 <= profile.target_luma <= 0.64
    finally:
        delete_profile(profile.id)
