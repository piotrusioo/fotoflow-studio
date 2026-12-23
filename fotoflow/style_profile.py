"""Zarządzanie profilami stylu, analiza paczki wzorcowej JPG oraz kalibracja z par RAW+JPG."""

from __future__ import annotations

import json
import logging
import re
import uuid
from pathlib import Path
from typing import Optional

import cv2
import numpy as np

from .config import BUILTIN_PROFILE_IDS, BUILTIN_STYLE_PROFILES, DEFAULT_STYLE_PROFILE, PROFILES_DIR, ensure_builtin_profiles
from .models import StyleProfileModel
from .raw_io import decode_hq_preview_float32, load_fast_preview_rgb, scan_media_files

logger = logging.getLogger(__name__)

_BUILTIN_ORDER = {p["id"]: idx for idx, p in enumerate(BUILTIN_STYLE_PROFILES)}


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "_", name.strip().lower()).strip("_")
    return slug[:36] or f"profil_{uuid.uuid4().hex[:6]}"


def list_profiles() -> list[StyleProfileModel]:
    ensure_builtin_profiles()
    profiles: list[StyleProfileModel] = []
    for path in sorted(PROFILES_DIR.glob("*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            profiles.append(StyleProfileModel(**data))
        except Exception as exc:
            logger.warning("Pominięto uszkodzony profil %s: %s", path.name, exc)
    profiles.sort(key=lambda p: (_BUILTIN_ORDER.get(p.id, 999), p.name.lower()))
    return profiles


def get_profile(profile_id: str) -> StyleProfileModel:
    ensure_builtin_profiles()
    path = PROFILES_DIR / f"{profile_id}.json"
    if not path.exists() and "_" in profile_id:
        candidate = PROFILES_DIR / f"jezyk_{profile_id.split('_', 1)[1]}.json"
        if candidate.exists():
            path = candidate
    if path.exists():
        data = json.loads(path.read_text(encoding="utf-8"))
        return StyleProfileModel(**data)
    return StyleProfileModel(**DEFAULT_STYLE_PROFILE)


def delete_profile(profile_id: str) -> bool:
    if profile_id in BUILTIN_PROFILE_IDS:
        raise ValueError("Nie można usunąć wbudowanego profilu stylu.")
    path = PROFILES_DIR / f"{profile_id}.json"
    if not path.exists():
        return False
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        lut_path = data.get("lut_path")
        if lut_path and Path(lut_path).exists():
            Path(lut_path).unlink(missing_ok=True)
    except Exception:
        pass
    path.unlink(missing_ok=True)
    return True


def write_cube_lut(lut: np.ndarray, out_path: Path, title: str = "FotoFlow LUT") -> Path:
    """Zapisuje tablicę 3D LUT o kształcie (N, N, N, 3) do standardowego pliku `.cube`."""
    size = lut.shape[0]
    lines = [
        f'TITLE "{title}"',
        f"LUT_3D_SIZE {size}",
        "DOMAIN_MIN 0.0 0.0 0.0",
        "DOMAIN_MAX 1.0 1.0 1.0",
        "",
    ]
    # Standard .cube: R zmienia się najszybciej, potem G, potem B
    for b in range(size):
        for g in range(size):
            for r in range(size):
                rv, gv, bv = lut[r, g, b]
                lines.append(f"{rv:.6f} {gv:.6f} {bv:.6f}")
    out_path.write_text("\n".join(lines), encoding="utf-8")
    return out_path


def load_cube_lut(path: Path) -> Optional[np.ndarray]:
    """Wczytuje plik `.cube` do tablicy float32 (N, N, N, 3)."""
    if not path or not path.exists():
        return None
    size = 0
    entries: list[tuple[float, float, float]] = []
    for raw_line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.upper().startswith("LUT_3D_SIZE"):
            size = int(line.split()[-1])
            continue
        if any(line.upper().startswith(k) for k in ("TITLE", "DOMAIN_MIN", "DOMAIN_MAX", "LUT_1D_SIZE")):
            continue
        parts = line.split()
        if len(parts) == 3:
            try:
                entries.append((float(parts[0]), float(parts[1]), float(parts[2])))
            except ValueError:
                continue
    if size <= 1 or len(entries) != size**3:
        return None
    arr = np.zeros((size, size, size, 3), dtype=np.float32)
    idx = 0
    for b in range(size):
        for g in range(size):
            for r in range(size):
                arr[r, g, b] = entries[idx]
                idx += 1
    return np.clip(arr, 0.0, 1.0)


def _build_gentle_style_lut(
    warmth: float,
    tint: float,
    contrast: float,
    saturation: float,
    black_point: float,
    green_shift: float,
    size: int = 17,
) -> np.ndarray:
    """Buduje gładki 3D LUT `.cube` kodujący subtelną tonację z analizy wzorca."""
    grid = np.linspace(0.0, 1.0, size, dtype=np.float32)
    lut = np.zeros((size, size, size, 3), dtype=np.float32)

    for ri, r in enumerate(grid):
        for gi, g in enumerate(grid):
            for bi, b in enumerate(grid):
                c = np.array([r, g, b], dtype=np.float32)
                # Delikatny punkt czerni + kontrast S-curve
                c = np.clip((c - black_point) / max(0.05, 1.0 - black_point), 0.0, 1.0)
                c = np.clip(0.5 + (c - 0.5) * contrast, 0.0, 1.0)

                # Subtelne ciepło / tint w półtonach (chroni czyste biele i czernie)
                luma = float(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2])
                mid_weight = 4.0 * luma * (1.0 - luma)
                c[0] += warmth * 0.055 * mid_weight
                c[2] -= warmth * 0.055 * mid_weight
                c[1] += tint * 0.045 * mid_weight

                # Nasycenie
                luma2 = float(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2])
                c = luma2 + (c - luma2) * saturation

                # Organiczne pogłębienie zieleni, jeśli dominantą jest G
                if g > r + 0.05 and g > b + 0.05 and green_shift != 0.0:
                    greenness = min(1.0, (g - max(r, b)) * 2.5)
                    c[1] += green_shift * 0.08 * greenness
                    c[0] += green_shift * 0.03 * greenness

                lut[ri, gi, bi] = np.clip(c, 0.0, 1.0)
    return lut


def calibrate_profile_from_reference(
    name: str,
    reference_folder: str,
    description: str = "",
    raw_pairs_folder: Optional[str] = None,
    max_samples: int = 40,
) -> StyleProfileModel:
    """Analizuje paczkę gotowych zdjęć wzorcowych (oraz opcjonalne pary RAW+JPG) i tworzy profil stylu."""
    ref_dir = Path(reference_folder).expanduser().resolve()
    ref_files = scan_media_files(ref_dir, recursive=False)
    if not ref_files:
        raise ValueError(f"Brak zdjęć w folderze wzorcowym: {ref_dir}")

    # Próbkuj równomiernie do max_samples zdjęć (odrzucamy czarno-białe z analizy koloru)
    step = max(1, len(ref_files) // max_samples)
    sampled = ref_files[::step][:max_samples]

    lumas: list[float] = []
    p02_list: list[float] = []
    p15_list: list[float] = []
    p95_list: list[float] = []
    contrast_list: list[float] = []
    sat_list: list[float] = []
    warmth_list: list[float] = []
    tint_list: list[float] = []
    green_sat_list: list[float] = []
    bw_count = 0

    for f in sampled:
        try:
            rgb, _ = load_fast_preview_rgb(f, max_dim=768)
        except Exception:
            continue
        f32 = rgb.astype(np.float32) / 255.0
        hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV).astype(np.float32)
        mean_sat = float(np.mean(hsv[:, :, 1])) / 255.0
        if mean_sat < 0.045:
            bw_count += 1
            continue

        luma = 0.2126 * f32[:, :, 0] + 0.7152 * f32[:, :, 1] + 0.0722 * f32[:, :, 2]
        lumas.append(float(np.mean(luma)))
        p02_list.append(float(np.percentile(luma, 2)))
        p15_list.append(float(np.percentile(luma, 15)))
        p95_list.append(float(np.percentile(luma, 95)))
        contrast_list.append(float(np.std(luma)))
        sat_list.append(mean_sat)

        lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
        # W OpenCV Lab: 128 = neutralne, >128 b = ciepłe/żółte, >128 a = magenta
        mid_mask = (luma > 0.15) & (luma < 0.88)
        if np.any(mid_mask):
            warmth_list.append((float(np.mean(lab[:, :, 2][mid_mask])) - 128.0) / 30.0)
            tint_list.append(-(float(np.mean(lab[:, :, 1][mid_mask])) - 128.0) / 30.0)

        # Zielenie (hue 35..85 w skali OpenCV 0..180)
        g_mask = (hsv[:, :, 0] >= 35) & (hsv[:, :, 0] <= 85) & (hsv[:, :, 1] > 35)
        if np.sum(g_mask) > 500:
            green_sat_list.append(float(np.mean(hsv[:, :, 1][g_mask])) / 255.0)

    if not lumas:
        raise ValueError("Nie udało się przeanalizować kolorowych zdjęć w folderze wzorcowym.")

    target_luma = float(np.clip(np.median(lumas), 0.38, 0.64))
    p02_med = float(np.median(p02_list))
    p15_med = float(np.median(p15_list))
    p95_med = float(np.median(p95_list))
    std_med = float(np.median(contrast_list))
    sat_med = float(np.median(sat_list))
    warmth_est = float(np.clip(np.median(warmth_list) * 0.55 if warmth_list else 0.03, -0.25, 0.25))
    tint_est = float(np.clip(np.median(tint_list) * 0.35 if tint_list else 0.0, -0.15, 0.15))

    # Brak podnoszenia czerni jeśli p02 jest niskie (głębokie czernie); lekki mat tylko jeśli wzorzec jest wyraźnie matowy
    black_point = float(np.clip(0.025 - p02_med * 0.4, 0.0, 0.03))
    shadow_lift = float(np.clip((p15_med - 0.14) * 1.4, 0.08, 0.42))
    highlight_recovery = float(np.clip((0.97 - p95_med) * 3.0 + 0.42, 0.25, 0.80))
    contrast = float(np.clip(0.95 + (std_med - 0.20) * 1.1, 0.98, 1.18))
    saturation = float(np.clip(0.92 + (sat_med - 0.26) * 0.6, 0.90, 1.14))
    vibrance = float(np.clip((sat_med - 0.22) * 0.45, 0.0, 0.16))
    green_shift = float(
        np.clip((np.median(green_sat_list) - 0.45) * 0.35 if green_sat_list else -0.05, -0.15, 0.08)
    )
    exposure_bias = float(np.clip((target_luma - 0.48) * 1.8, -0.25, 0.45))
    source_type = "reference_pack"

    # Opcjonalna precyzyjna kalibracja z par (RAW + ręcznie obrobiony JPG o tym samym stemie lub dopasowaniu)
    paired_count = 0
    if raw_pairs_folder:
        raw_dir = Path(raw_pairs_folder).expanduser().resolve()
        if raw_dir.exists() and raw_dir.is_dir():
            raw_by_stem = {p.stem.lower(): p for p in scan_media_files(raw_dir)}
            ev_deltas: list[float] = []
            warm_deltas: list[float] = []
            sat_ratios: list[float] = []

            for ref_f in ref_files:
                # Dopasuj po dokładnej nazwie pliku albo po końcówce (np. 001_IMG_4821 -> img_4821)
                stem_l = ref_f.stem.lower()
                raw_match = raw_by_stem.get(stem_l)
                if raw_match is None:
                    for rs, rp in raw_by_stem.items():
                        if stem_l.endswith(rs) or rs.endswith(stem_l):
                            raw_match = rp
                            break
                if raw_match is None:
                    continue
                try:
                    raw_f32, _ = decode_hq_preview_float32(raw_match, max_dim=768)
                    raw_small = cv2.resize(raw_f32, (512, 342), interpolation=cv2.INTER_AREA)
                    ref_rgb, _ = load_fast_preview_rgb(ref_f, max_dim=512)
                    ref_f32 = cv2.resize(
                        ref_rgb.astype(np.float32) / 255.0, (512, 342), interpolation=cv2.INTER_AREA
                    )

                    l_raw = float(np.mean(0.2126 * raw_small[:, :, 0] + 0.7152 * raw_small[:, :, 1] + 0.0722 * raw_small[:, :, 2]))
                    l_ref = float(np.mean(0.2126 * ref_f32[:, :, 0] + 0.7152 * ref_f32[:, :, 1] + 0.0722 * ref_f32[:, :, 2]))
                    if l_raw > 0.04 and l_ref > 0.04:
                        ev_deltas.append(float(2.2 * np.log2(l_ref / l_raw)))

                    raw_lab = cv2.cvtColor((raw_small * 255).astype(np.uint8), cv2.COLOR_RGB2LAB).astype(np.float32)
                    ref_lab = cv2.cvtColor((ref_f32 * 255).astype(np.uint8), cv2.COLOR_RGB2LAB).astype(np.float32)
                    warm_deltas.append((float(np.mean(ref_lab[:, :, 2])) - float(np.mean(raw_lab[:, :, 2]))) / 25.0)

                    raw_s = float(np.mean(cv2.cvtColor((raw_small * 255).astype(np.uint8), cv2.COLOR_RGB2HSV)[:, :, 1]))
                    ref_s = float(np.mean(cv2.cvtColor((ref_f32 * 255).astype(np.uint8), cv2.COLOR_RGB2HSV)[:, :, 1]))
                    if raw_s > 10:
                        sat_ratios.append(ref_s / raw_s)
                    paired_count += 1
                    if paired_count >= 15:
                        break
                except Exception as exc:
                    logger.debug("Pominięto parę %s: %s", ref_f.name, exc)

            if paired_count >= 2:
                source_type = "paired_calibration"
                if ev_deltas:
                    exposure_bias = float(np.clip(np.median(ev_deltas) * 0.55, -0.40, 0.70))
                if warm_deltas:
                    warmth_est = float(np.clip(np.median(warm_deltas) * 0.70, -0.30, 0.30))
                if sat_ratios:
                    saturation = float(np.clip(np.median(sat_ratios), 0.88, 1.18))

    profile_id = f"{_slugify(name)}_{uuid.uuid4().hex[:4]}"
    lut_arr = _build_gentle_style_lut(
        warmth=warmth_est,
        tint=tint_est,
        contrast=contrast,
        saturation=saturation,
        black_point=black_point,
        green_shift=green_shift,
    )
    lut_file = PROFILES_DIR / f"{profile_id}.cube"
    write_cube_lut(lut_arr, lut_file, title=name)

    desc_auto = description.strip() or (
        f"Skalibrowany z {len(lumas)} zdjęć wzorcowych"
        + (f" (+ {paired_count} par RAW/JPG)" if paired_count >= 2 else "")
        + f". Jasność docelowa: {target_luma:.2f}, ciepło: {warmth_est:+.2f}."
    )

    profile = StyleProfileModel(
        id=profile_id,
        name=name.strip(),
        description=desc_auto,
        is_builtin=False,
        source_type=source_type,
        target_luma=round(target_luma, 3),
        exposure_bias=round(exposure_bias, 3),
        highlight_recovery=round(highlight_recovery, 3),
        shadow_lift=round(shadow_lift, 3),
        black_point=round(black_point, 4),
        contrast=round(contrast, 3),
        warmth=round(warmth_est, 3),
        tint=round(tint_est, 3),
        wb_strength=0.72,
        vibrance=round(vibrance, 3),
        saturation=round(saturation, 3),
        green_shift=round(green_shift, 3),
        skin_protection=0.85,
        sharpen_amount=0.32,
        vignette=0.0,
        grain=0.0,
        lut_path=str(lut_file),
    )

    out_json = PROFILES_DIR / f"{profile_id}.json"
    out_json.write_text(profile.model_dump_json(indent=2), encoding="utf-8")
    return profile


def create_profile_from_adjustments(
    name: str,
    base_profile_id: str,
    description: str = "",
    edit_intensity: float = 0.75,
    user_exposure_override: float = 0.0,
    user_temp_override: float = 0.0,
    user_tint_override: float = 0.0,
    user_highlights_override: float = 0.0,
    user_shadows_override: float = 0.0,
    user_contrast_override: float = 0.0,
) -> StyleProfileModel:
    """Tworzy nowy profil stylu bazujący na wybranym profilu + bieżących suwakach użytkownika."""
    base = get_profile(base_profile_id)
    profile_id = f"{_slugify(name)}_{uuid.uuid4().hex[:4]}"
    scale = max(0.25, float(edit_intensity))

    new_exp = float(np.clip(base.exposure_bias + user_exposure_override * 0.55, -0.5, 0.9))
    new_warm = float(np.clip(base.warmth + (user_temp_override / 30.0) * 0.65 / scale, -0.45, 0.45))
    new_tint = float(np.clip(base.tint + (user_tint_override / 30.0) * 0.65 / scale, -0.40, 0.40))
    new_hr = float(np.clip(base.highlight_recovery - user_highlights_override * 0.45 / scale, 0.0, 1.0))
    new_sh = float(np.clip(base.shadow_lift + user_shadows_override * 0.30 / scale, 0.0, 0.50))
    new_con = float(np.clip(base.contrast + user_contrast_override / scale, 0.85, 1.35))

    desc = description.strip() or (
        f"Zapisany z „{base.name}” (EV {user_exposure_override:+.2f}, "
        f"Temp {user_temp_override:+.0f}, Tint {user_tint_override:+.0f})."
    )
    prof = base.model_copy(
        update={
            "id": profile_id,
            "name": name.strip(),
            "tag": "Zapisany",
            "category": "Własny",
            "camera_match": f"Bazuje na: {base.name}",
            "description": desc,
            "is_builtin": False,
            "source_type": "user_preset",
            "exposure_bias": round(new_exp, 3),
            "warmth": round(new_warm, 3),
            "tint": round(new_tint, 3),
            "highlight_recovery": round(new_hr, 3),
            "shadow_lift": round(new_sh, 3),
            "contrast": round(new_con, 3),
            "lut_path": None,
        }
    )
    out_json = PROFILES_DIR / f"{profile_id}.json"
    out_json.write_text(prof.model_dump_json(indent=2), encoding="utf-8")
    return prof
