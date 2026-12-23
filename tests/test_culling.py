"""Testy silnika AI Culling (ostrość, grupowanie serii, pokrycie chronologiczne, Auto B&W)."""

from __future__ import annotations

import os
from pathlib import Path

import cv2
import numpy as np

from fotoflow.culling import run_culling
from fotoflow.models import JobConfig
from fotoflow.raw_io import scan_media_files


def _make_textured_photo(seed: int, size=(900, 600), blur_ksize: int = 0, tint=(0, 0, 0)) -> np.ndarray:
    rng = np.random.default_rng(seed)
    w, h = size
    img = np.full((h, w, 3), 120, dtype=np.uint8)
    # Dodaj tło i wyraźne kształty geometryczne (ostrość i unikalność sceny)
    bg_color = np.clip(np.array([120, 145, 115]) + np.array(tint), 20, 235).astype(np.uint8)
    img[:, :] = bg_color
    for _ in range(45):
        x1, y1 = int(rng.integers(20, w - 20)), int(rng.integers(20, h - 20))
        x2, y2 = int(rng.integers(20, w - 20)), int(rng.integers(20, h - 20))
        col = tuple(int(c) for c in rng.integers(30, 240, size=3))
        cv2.line(img, (x1, y1), (x2, y2), col, 2)
        cv2.circle(img, (x1, y1), int(rng.integers(8, 36)), col, 2)
    if blur_ksize >= 3:
        img = cv2.GaussianBlur(img, (blur_ksize, blur_ksize), 0)
    return img


def test_culling_rejects_blur_deduplicates_burst_and_balances_scenes(tmp_path: Path):
    """Sprawdza, czy selekcja odrzuca rozmyte klatki, deduplikuje serię i pokrywa obie sceny."""
    base_ts = 1_700_000_000.0

    # Scena 1 (plener zielony): 1 seria 4 bardzo podobnych ujęć (1 ostre + 3 rozmyte/duplikaty) + 4 unikalne ujęcia
    burst_base = _make_textured_photo(10, tint=(0, 35, 0))
    for i, blur in enumerate([19, 13, 0, 15]):
        img = cv2.GaussianBlur(burst_base, (blur, blur), 0) if blur else burst_base
        p = tmp_path / f"IMG_00{i+1}.jpg"
        cv2.imwrite(str(p), cv2.cvtColor(img, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 95])
        os.utime(p, (base_ts + i * 2, base_ts + i * 2))

    for i in range(4):
        img = _make_textured_photo(100 + i, tint=(0, 30, -10))
        p = tmp_path / f"IMG_01{i+1}.jpg"
        cv2.imwrite(str(p), cv2.cvtColor(img, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 95])
        os.utime(p, (base_ts + 40 + i * 35, base_ts + 40 + i * 35))

    # Scena 2 (sala wieczorna, +20 minut później, ciepłe światło): 6 unikalnych ujęć
    scene2_ts = base_ts + 1200.0
    for i in range(6):
        img = _make_textured_photo(200 + i, tint=(45, -10, -30))
        p = tmp_path / f"IMG_02{i+1}.jpg"
        cv2.imwrite(str(p), cv2.cvtColor(img, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 95])
        os.utime(p, (scene2_ts + i * 40, scene2_ts + i * 40))

    files = scan_media_files(tmp_path)
    assert len(files) == 14

    cfg = JobConfig(
        input_folder=str(tmp_path),
        target_count=8,
        bw_ratio=0.15,
        detect_blur=True,
        deduplicate_bursts=True,
        chronological_balance=True,
    )
    analyses = run_culling(files, cfg)
    selected = [a for a in analyses if a.item.selected]
    assert len(selected) == 8

    # Z pierwszej serii 4 klatek (IMG_001..IMG_004) powinna przejść najostrzejsza IMG_003
    burst_selected = [a.item.filename for a in selected if a.item.filename.startswith("IMG_00")]
    assert "IMG_003.jpg" in burst_selected
    assert len(burst_selected) == 1

    # Równomierne pokrycie obu scen
    scenes_present = {a.item.scene_id for a in selected}
    assert len(scenes_present) >= 2

    # Co najmniej 1 zdjęcie wytypowane do Auto B&W
    bw_picks = [a for a in selected if a.item.is_bw]
    assert len(bw_picks) >= 1
