"""Odczyt plików RAW (LibRaw/rawpy), JPG/PNG, szybkich podglądów oraz metadanych EXIF."""

from __future__ import annotations

from collections import OrderedDict
import hashlib
import io
import logging
import math
import re
import threading
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

import cv2
import exifread
import numpy as np
from PIL import Image, ImageCms, ImageOps
import rawpy

from .config import IMAGE_EXTENSIONS, RAW_EXTENSIONS, SUPPORTED_EXTENSIONS

logger = logging.getLogger(__name__)

_NATURAL_RE = re.compile(r"(\d+)")
_HQ_CACHE_LOCK = threading.Lock()
_HQ_INFLIGHT_LOCKS: dict[tuple[str, int, int], threading.Lock] = {}
_HQ_PREVIEW_CACHE: "OrderedDict[tuple[str, int, int], tuple[np.ndarray, dict[str, Any], int]]" = OrderedDict()
_HQ_PREVIEW_CACHE_MAX = 8
_SRGB_ICC_CACHE: Optional[bytes] = None


def _select_best_demosaic() -> rawpy.DemosaicAlgorithm:
    """Wybiera najostrzejszy dostępny algorytm demozaikowania o minimalnym kolorowym morze (eksport)."""
    for name in ("DCB", "DHT", "AAHD", "AHD"):
        algo = getattr(rawpy.DemosaicAlgorithm, name, None)
        if algo is not None and getattr(algo, "isSupported", False):
            return algo
    return rawpy.DemosaicAlgorithm.AHD


def _select_fast_hq_demosaic() -> rawpy.DemosaicAlgorithm:
    """Wybiera bardzo szybki i ostry pełnoklatkowy algorytm demozaikowania do Lupy (bez artefaktów half_size)."""
    for name in ("DHT", "AHD", "PPG", "AAHD"):
        algo = getattr(rawpy.DemosaicAlgorithm, name, None)
        if algo is not None and getattr(algo, "isSupported", False):
            return algo
    return rawpy.DemosaicAlgorithm.AHD


_BEST_DEMOSAIC = _select_best_demosaic()
_FAST_HQ_DEMOSAIC = _select_fast_hq_demosaic()


def _get_srgb_icc() -> Optional[bytes]:
    global _SRGB_ICC_CACHE
    if _SRGB_ICC_CACHE is None:
        try:
            _SRGB_ICC_CACHE = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
        except Exception:
            _SRGB_ICC_CACHE = b""
    return _SRGB_ICC_CACHE if _SRGB_ICC_CACHE else None


def encode_hq_jpeg_bytes(img: np.ndarray, quality: int = 94, subsampling: int = 0) -> bytes:
    """Koduje obraz RGB (float32 [0..1] lub uint8) do ostrego JPEG 4:4:4 z profilem sRGB."""
    if img.dtype != np.uint8:
        u8 = np.clip(np.round(img * 255.0), 0, 255).astype(np.uint8)
    else:
        u8 = img
    pil_img = Image.fromarray(u8, mode="RGB")
    buf = io.BytesIO()
    save_kwargs: dict[str, Any] = {
        "format": "JPEG",
        "quality": int(quality),
        "subsampling": int(subsampling),
        "optimize": False,  # szybkość dla podglądu na żywo bez utraty jakości
    }
    icc = _get_srgb_icc()
    if icc:
        save_kwargs["icc_profile"] = icc
    pil_img.save(buf, **save_kwargs)
    return buf.getvalue()


def natural_sort_key(text: str) -> list[Any]:
    return [int(part) if part.isdigit() else part.lower() for part in _NATURAL_RE.split(text)]


def is_raw_file(path: Path) -> bool:
    return path.suffix.lower() in RAW_EXTENSIONS


def compute_photo_id(path: Path) -> str:
    resolved = path.resolve()
    stat = resolved.stat()
    raw_key = f"{resolved}|{stat.st_size}|{stat.st_mtime_ns}"
    return hashlib.sha1(raw_key.encode("utf-8")).hexdigest()[:12]


_IGNORED_DIR_SUFFIXES = ("_gotowe_jpg", "_gotowe")
_IGNORED_DIR_NAMES = {".fotoflow_cache", "00_zajawka_socialmedia", "__pycache__"}


def _is_ignored_subpath(rel_parts: tuple[str, ...]) -> bool:
    for part in rel_parts[:-1]:
        pl = part.lower()
        if pl.startswith(".") or pl in _IGNORED_DIR_NAMES:
            return True
        if (pl.startswith("web_") and pl.endswith("px")) or pl.endswith(_IGNORED_DIR_SUFFIXES) or "_gotowe_" in pl:
            return True
    return False


def scan_media_files(folder: Path, recursive: bool = False) -> list[Path]:
    """Skanuje folder (opcjonalnie z podfolderami np. 35/85 lub 2 aparaty) i zwraca listę zdjęć.

    Gdy w tym samym folderze istnieją pary RAW + JPG (np. IMG_1234.CR3 i IMG_1234.JPG),
    automatycznie wybiera plik RAW, aby uniknąć duplikatów.
    """
    folder = Path(folder).expanduser().resolve()
    if not folder.exists() or not folder.is_dir():
        raise FileNotFoundError(f"Folder nie istnieje: {folder}")

    iterator = folder.rglob("*") if recursive else folder.iterdir()
    by_stem: dict[tuple[Path, str], list[Path]] = {}

    for p in iterator:
        if not p.is_file():
            continue
        if p.name.startswith(".") or p.name.startswith("._"):
            continue
        if recursive:
            try:
                rel = p.relative_to(folder)
                if _is_ignored_subpath(rel.parts):
                    continue
            except ValueError:
                pass
        if p.suffix.lower() not in SUPPORTED_EXTENSIONS:
            continue
        key = (p.parent, p.stem.lower())
        by_stem.setdefault(key, []).append(p)

    selected: list[Path] = []
    for _key, files in by_stem.items():
        raws = [f for f in files if is_raw_file(f)]
        if raws:
            selected.append(sorted(raws, key=lambda x: x.name.lower())[0])
        else:
            selected.append(sorted(files, key=lambda x: x.name.lower())[0])

    selected.sort(key=lambda p: natural_sort_key(p.name))
    return selected


def scan_media_files_multi(
    folders: list[Path],
    recursive: bool = False,
) -> tuple[list[Path], dict[str, Any]]:
    """Skanuje wiele folderów (nawet na różnych dyskach/kartach SD) z deduplikacją par RAW+JPG i duplikatów.

    Wykrywa zarówno klasyczne pary w tym samym katalogu, jak i międzyfolderowe pary RAW+JPG
    (np. Slot 1 = RAW na dysku D:, Slot 2 = JPG na dysku E:) po (stem, data_EXIF, model).
    """
    per_folder: list[dict[str, Any]] = []
    missing_folders: list[str] = []
    all_candidates: list[Path] = []

    for raw_f in folders:
        folder = Path(raw_f).expanduser().resolve()
        if not folder.exists() or not folder.is_dir():
            missing_folders.append(str(raw_f))
            continue
        files = scan_media_files(folder, recursive=recursive)
        raw_c = sum(1 for f in files if is_raw_file(f))
        per_folder.append(
            {
                "path": str(folder),
                "name": folder.name or str(folder),
                "drive": folder.drive or (folder.parts[1] if len(folder.parts) > 1 and folder.parts[0] == "/" else ""),
                "total_count": len(files),
                "raw_count": raw_c,
                "jpg_count": len(files) - raw_c,
            }
        )
        all_candidates.extend(files)

    # Deduplikacja międzyfolderowa: (1) dokładne duplikaty (nazwa, rozmiar), (2) pary RAW+JPG po (stem, data, aparat)
    seen_exact: set[tuple[str, int]] = set()
    by_cross_key: dict[tuple[str, str, str], list[Path]] = {}
    passthrough: list[Path] = []
    dedup_exact = 0
    dedup_pairs = 0

    for p in all_candidates:
        try:
            fsize = p.stat().st_size
        except Exception:
            continue
        exact_key = (p.name.lower(), fsize)
        if exact_key in seen_exact:
            dedup_exact += 1
            continue
        seen_exact.add(exact_key)
        meta = read_exif_metadata(p) if len(folders) > 1 else {}
        dt_key = str(meta.get("datetime_original_raw") or "") if len(folders) > 1 else ""
        if dt_key:
            ck = (p.stem.lower(), dt_key, str(meta.get("camera_model") or "").lower())
            by_cross_key.setdefault(ck, []).append(p)
        else:
            passthrough.append(p)

    merged: list[Path] = list(passthrough)
    for _ck, group in by_cross_key.items():
        if len(group) == 1:
            merged.append(group[0])
        else:
            raws = [g for g in group if is_raw_file(g)]
            if raws:
                merged.append(sorted(raws, key=lambda x: str(x).lower())[0])
            else:
                merged.append(sorted(group, key=lambda x: str(x).lower())[0])
            dedup_pairs += len(group) - 1

    merged.sort(key=lambda p: natural_sort_key(p.name))
    return merged, {
        "folders": per_folder,
        "missing_folders": missing_folders,
        "dedup_exact": dedup_exact,
        "dedup_pairs": dedup_pairs,
    }


def _parse_exif_datetime(raw_val: str) -> Optional[float]:
    raw_val = raw_val.strip()
    for fmt in ("%Y:%m:%d %H:%M:%S", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.strptime(raw_val[:19], fmt).timestamp()
        except Exception:
            continue
    return None


def _exif_orientation_to_int(val: Any) -> int:
    if val is None:
        return 1
    try:
        if hasattr(val, "values") and val.values:
            return int(val.values[0])
        return int(str(val).strip())
    except Exception:
        s = str(val).lower()
        if "90 cw" in s or "rotated 90 cw" in s:
            return 6
        if "90 ccw" in s or "rotated 90 ccw" in s:
            return 8
        if "180" in s:
            return 3
        return 1


def apply_exif_orientation(img: np.ndarray, orientation: int) -> np.ndarray:
    """Obraca tablicę RGB zgodnie z tagiem EXIF Orientation (1..8)."""
    if orientation == 3:
        return cv2.rotate(img, cv2.ROTATE_180)
    if orientation == 6:
        return cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE)
    if orientation == 8:
        return cv2.rotate(img, cv2.ROTATE_90_COUNTERCLOCKWISE)
    if orientation == 2:
        return cv2.flip(img, 1)
    if orientation == 4:
        return cv2.flip(img, 0)
    if orientation == 5:
        return cv2.flip(cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE), 1)
    if orientation == 7:
        return cv2.flip(cv2.rotate(img, cv2.ROTATE_90_COUNTERCLOCKWISE), 1)
    return img


def _format_exif_ratio(tag: Any) -> Optional[float]:
    if tag is None:
        return None
    try:
        vals = getattr(tag, "values", None)
        v = vals[0] if isinstance(vals, (list, tuple)) and vals else tag
        if hasattr(v, "num") and hasattr(v, "den") and v.den:
            return float(v.num) / float(v.den)
        return float(v)
    except Exception:
        return None


def read_exif_metadata(path: Path) -> dict[str, Any]:
    """Odczytuje pełne metadane EXIF (czas, orientacja, aparat, serial, ISO, obiektyw, ogniskowa, f/, czas)."""
    meta: dict[str, Any] = {
        "timestamp": None,
        "timestamp_str": None,
        "datetime_original_raw": None,
        "orientation": 1,
        "camera_make": "",
        "camera_model": "",
        "camera_serial": "",
        "iso": None,
        "focal_length": None,
        "aperture": None,
        "shutter_speed": None,
        "lens_model": "",
    }
    try:
        with open(path, "rb") as f:
            tags = exifread.process_file(f, details=False)
        dt_tag = (
            tags.get("EXIF DateTimeOriginal")
            or tags.get("EXIF DateTimeDigitized")
            or tags.get("Image DateTime")
        )
        if dt_tag:
            dt_str = str(dt_tag).strip()
            ts = _parse_exif_datetime(dt_str)
            if ts is not None:
                meta["timestamp"] = ts
                meta["timestamp_str"] = datetime.fromtimestamp(ts).strftime("%Y-%m-%d %H:%M:%S")
                meta["datetime_original_raw"] = datetime.fromtimestamp(ts).strftime("%Y:%m:%d %H:%M:%S")
        orient_tag = tags.get("Image Orientation")
        if orient_tag:
            meta["orientation"] = _exif_orientation_to_int(orient_tag)
        make_tag = tags.get("Image Make")
        if make_tag:
            meta["camera_make"] = str(make_tag).strip()
        model_tag = tags.get("Image Model")
        if model_tag:
            meta["camera_model"] = str(model_tag).strip()
        serial_tag = tags.get("EXIF BodySerialNumber") or tags.get("Image BodySerialNumber")
        if serial_tag:
            meta["camera_serial"] = str(serial_tag).strip()
        lens_tag = tags.get("EXIF LensModel")
        if lens_tag:
            meta["lens_model"] = str(lens_tag).strip()
        fl = _format_exif_ratio(tags.get("EXIF FocalLength"))
        if fl is not None and fl > 0:
            meta["focal_length"] = f"{int(round(fl))}mm" if abs(fl - round(fl)) < 0.1 else f"{fl:.1f}mm"
        ap = _format_exif_ratio(tags.get("EXIF FNumber"))
        if ap is not None and ap > 0:
            meta["aperture"] = f"f/{ap:.1f}".replace(".0", "")
        exp_tag = tags.get("EXIF ExposureTime")
        if exp_tag is not None:
            meta["shutter_speed"] = f"{str(exp_tag).strip()}s"
        iso_tag = (
            tags.get("EXIF ISOSpeedRatings")
            or tags.get("EXIF PhotographicSensitivity")
            or tags.get("EXIF RecommendedExposureIndex")
        )
        if iso_tag:
            try:
                vals = getattr(iso_tag, "values", None)
                if isinstance(vals, (list, tuple)) and vals:
                    meta["iso"] = int(vals[0])
                else:
                    meta["iso"] = int(str(iso_tag).strip().split()[0])
            except Exception:
                pass
    except Exception as exc:
        logger.debug("Nie udało się odczytać EXIF przez exifread dla %s: %s", path.name, exc)

    if meta["timestamp"] is None:
        try:
            mtime = path.stat().st_mtime
            meta["timestamp"] = mtime
            meta["timestamp_str"] = datetime.fromtimestamp(mtime).strftime("%Y-%m-%d %H:%M:%S")
            meta["datetime_original_raw"] = datetime.fromtimestamp(mtime).strftime("%Y:%m:%d %H:%M:%S")
        except Exception:
            pass

    return meta


def resize_max_dim(rgb: np.ndarray, max_dim: int) -> np.ndarray:
    """Skaluje obraz w dół bez aliasingu i z maksymalną ostrością (prawdziwy skalowany Lanczos3).

    Pillow LANCZOS dopasowuje szerokość filtra do skali redukcji (tłumienie aliasingu >99%, zero mory
    na garniturach/koronkach przy pełnym zachowaniu detali). Dla float32 zachowuje pełną precyzję 32-bit.
    """
    h, w = rgb.shape[:2]
    longest = max(h, w)
    if longest <= max_dim:
        return rgb
    scale = max_dim / float(longest)
    new_w = max(1, int(round(w * scale)))
    new_h = max(1, int(round(h * scale)))

    if rgb.dtype == np.uint8 and rgb.ndim == 3 and rgb.shape[2] == 3:
        pil_resized = Image.fromarray(rgb, mode="RGB").resize((new_w, new_h), Image.Resampling.LANCZOS)
        return np.asarray(pil_resized, dtype=np.uint8)

    if np.issubdtype(rgb.dtype, np.floating) and rgb.ndim == 3 and rgb.shape[2] == 3:
        f32 = np.ascontiguousarray(rgb, dtype=np.float32)
        channels = [
            np.asarray(
                Image.fromarray(f32[:, :, c], mode="F").resize((new_w, new_h), Image.Resampling.LANCZOS),
                dtype=np.float32,
            )
            for c in range(3)
        ]
        return np.clip(np.stack(channels, axis=2), 0.0, 1.0)

    interp = cv2.INTER_LANCZOS4 if scale >= 0.45 else cv2.INTER_AREA
    resized = cv2.resize(rgb, (new_w, new_h), interpolation=interp)
    if np.issubdtype(resized.dtype, np.floating):
        resized = np.clip(resized, 0.0, 1.0)
    return resized


def _compute_wb_compensation(raw: rawpy.RawPy) -> float:
    """Oblicza kompensację skali WB dla HighlightMode.Blend w LibRaw.

    W LibRaw każdy tryb highlight_mode != Clip normalizuje mnożniki WB przez dmax zamiast dmin,
    co przy typowym WB aparatu (np. Sony A7 III: R/G = 2.72) obniża ekspozycję o ~-1.45 EV,
    gdy no_auto_bright=True. Przekazanie exp_shift=dmax/dmin przywraca bazową ekspozycję G=1.0
    przy zachowaniu miękkiego odzyskiwania świateł w 16-bitach.
    """
    try:
        wb = getattr(raw, "camera_whitebalance", None)
        if wb is not None and len(wb) >= 3:
            nz = [float(x) for x in wb[:3] if float(x) > 1e-4]
            if len(nz) >= 2:
                ratio = max(nz) / min(nz)
                if math.isfinite(ratio) and ratio > 1.01:
                    return float(min(6.0, max(1.0, ratio)))
    except Exception:
        pass
    return 1.0


def _raw_postprocess_kwargs(
    half_size: bool = False,
    fast_demosaic: bool = False,
    wb_compensation: float = 1.0,
) -> dict[str, Any]:
    """Zwraca parametry LibRaw zapewniające maksymalną ostrość detali i dokładną krzywą sRGB (zero rozmazania)."""
    kwargs: dict[str, Any] = {
        "use_camera_wb": True,
        "output_bps": 16,
        "no_auto_bright": True,
        "output_color": rawpy.ColorSpace.sRGB,
        "gamma": (2.4, 12.92),  # Dokładna krzywa transferu sRGB (zgodna z profilem ICC sRGB)
        "highlight_mode": rawpy.HighlightMode.Blend,
        "half_size": half_size,
        "median_filter_passes": 0,
    }
    if wb_compensation > 1.01:
        kwargs["exp_shift"] = float(wb_compensation)
        kwargs["exp_preserve_highlights"] = 1.0
    fbdd_off = getattr(getattr(rawpy, "FBDDNoiseReductionMode", None), "Off", None)
    if fbdd_off is not None:
        kwargs["fbdd_noise_reduction"] = fbdd_off
    if not half_size:
        algo = _FAST_HQ_DEMOSAIC if fast_demosaic else _BEST_DEMOSAIC
        kwargs["demosaic_algorithm"] = algo
        if algo == getattr(rawpy.DemosaicAlgorithm, "DCB", None):
            kwargs["dcb_iterations"] = 1
            kwargs["dcb_enhance"] = True
    return kwargs


def _estimate_raw_baseline_ev(raw: rawpy.RawPy, decoded_f32: np.ndarray) -> float:
    """Wyznacza bazowe przesunięcie ekspozycji aparatu (BaselineExposure/DRO) z wbudowanego JPEG RAW.

    Aparaty (Sony ARW, Canon CR3, Nikon NEF, Fuji RAF) zapisują RAW z zapasem ~+0.7..+1.3 EV w światłach
    względem docelowej jasności podglądu aparatu i Lightrooma. Porównanie percentyli półtonów (p45..p85)
    z wbudowanym JPEG kalibruje dowolny aparat bez prześwietlania ciemnych scen i bez naruszania
    syntetycznych plików DNG (które nie mają miniaturki JPEG -> 0.0 EV).
    """
    try:
        thumb = raw.extract_thumb()
        if thumb.format != rawpy.ThumbFormat.JPEG:
            return 0.0
        with Image.open(io.BytesIO(thumb.data)) as pil_img:
            if min(pil_img.size) < 64:
                return 0.0
            cam_small = np.asarray(
                pil_img.convert("RGB").resize((192, 128), Image.Resampling.BILINEAR),
                dtype=np.float32,
            ) / 255.0
    except Exception:
        return 0.0

    raw_small = cv2.resize(decoded_f32, (192, 128), interpolation=cv2.INTER_AREA)
    l_cam = 0.2126 * cam_small[:, :, 0] + 0.7152 * cam_small[:, :, 1] + 0.0722 * cam_small[:, :, 2]
    l_raw = 0.2126 * raw_small[:, :, 0] + 0.7152 * raw_small[:, :, 1] + 0.0722 * raw_small[:, :, 2]

    if float(np.std(l_cam)) < 0.02 or float(np.std(l_raw)) < 0.01:
        return 0.0

    evs: list[float] = []
    for q in (45, 60, 75, 85):
        vr = float(np.percentile(l_raw, q))
        vc = float(np.percentile(l_cam, q))
        if 0.06 < vr < 0.85 and 0.08 < vc < 0.94:
            evs.append(2.2 * math.log2(vc / vr))
    if not evs:
        return 0.0
    base_ev = float(np.clip(np.median(evs), -0.25, 1.35))
    return base_ev if abs(base_ev) >= 0.05 else 0.0


def _apply_raw_baseline_ev(img_f32: np.ndarray, base_ev: float) -> np.ndarray:
    """Stosuje bazową ekspozycję RAW w świetle liniowym (chunkowo dla niskiego RAM) z ochroną świateł i czerni."""
    if abs(base_ev) < 0.05:
        return img_f32

    h = img_f32.shape[0]
    out = np.empty_like(img_f32, dtype=np.float32)
    gain_full = float(2.0 ** base_ev)
    knee = 0.84
    denom = 1.0 - knee
    # Gładkie C1 przejście świateł tylko wtedy, gdy bazowa korekta podbija jasność (chroni czystą biel bez szarzenia)
    hi_ref = max(1.0 + 0.18, gain_full * 1.05) if gain_full > 1.0 else 1.0
    span = max(denom + 1e-4, hi_ref - knee)
    alpha = (1.0 - denom / span) / denom if gain_full > 1.0 else 0.0
    chunk_rows = 512

    for y0 in range(0, h, chunk_rows):
        y1 = min(h, y0 + chunk_rows)
        sub = np.clip(img_f32[y0:y1], 0.0, 1.0)
        lin = np.power(sub, 2.2)

        if gain_full > 1.0:
            # Kotwica głębokich czerni: podnosi półtony/światła jak krzywa aparatu, zachowując głęboką czerń
            luma_in = 0.2126 * lin[:, :, 0] + 0.7152 * lin[:, :, 1] + 0.0722 * lin[:, :, 2]
            toe_w = np.power(np.clip(luma_in / 0.035, 0.0, 1.0), 0.7)
            eff_gain = 1.0 + (gain_full - 1.0) * (0.35 + 0.65 * toe_w)
            lin *= eff_gain[:, :, None]

            # Czysto luminancyjny C1 filmic roll-off (chroni światła, 100% wierna barwa, zero szarzenia czystych bieli)
            ll = 0.2126 * lin[:, :, 0] + 0.7152 * lin[:, :, 1] + 0.0722 * lin[:, :, 2]
            over = np.maximum(0.0, ll - knee)
            rl = np.where(ll > knee, knee + over / (1.0 + alpha * over), ll)
            sc = np.where(ll > 1e-6, rl / np.maximum(ll, 1e-6), 1.0)
            lin *= sc[:, :, None]
        else:
            lin *= gain_full

        np.clip(lin, 0.0, 1.0, out=lin)
        np.power(lin, 1.0 / 2.2, out=out[y0:y1])

    return out


def _decode_raw_float32(
    path: Path,
    fast_demosaic: bool = False,
    max_dim: Optional[int] = None,
) -> np.ndarray:
    """Wspólny 16-bitowy dekoder RAW (Lupa Przed/Po oraz pełny eksport używają identycznej kalibracji)."""
    with rawpy.imread(str(path)) as raw:
        wb_comp = _compute_wb_compensation(raw)
        rgb16 = raw.postprocess(
            **_raw_postprocess_kwargs(half_size=False, fast_demosaic=fast_demosaic, wb_compensation=wb_comp)
        )
        img_f32 = rgb16.astype(np.float32)
        del rgb16
        img_f32 *= np.float32(1.0 / 65535.0)
        if max_dim is not None:
            img_f32 = resize_max_dim(img_f32, max_dim)
        base_ev = _estimate_raw_baseline_ev(raw, img_f32)
    img_f32 = _apply_raw_baseline_ev(img_f32, base_ev)
    return np.clip(img_f32, 0.0, 1.0)


def _apply_raw_thumb_orientation(rgb: np.ndarray, raw_flip: int, exif_orient: int, thumb_had_exif: bool) -> np.ndarray:
    """Koryguje orientację wbudowanej miniaturki RAW, jeśli nie miała własnego tagu EXIF."""
    if thumb_had_exif:
        return rgb
    if raw_flip == 3:
        return cv2.rotate(rgb, cv2.ROTATE_180)
    if raw_flip in (5, 6) and rgb.shape[1] > rgb.shape[0]:
        return cv2.rotate(
            rgb,
            cv2.ROTATE_90_CLOCKWISE if raw_flip == 6 else cv2.ROTATE_90_COUNTERCLOCKWISE,
        )
    if exif_orient == 3:
        return cv2.rotate(rgb, cv2.ROTATE_180)
    if exif_orient in (6, 8) and rgb.shape[1] > rgb.shape[0]:
        return apply_exif_orientation(rgb, exif_orient)
    return rgb


def load_fast_preview_rgb(path: Path, max_dim: int = 1280) -> tuple[np.ndarray, dict[str, Any]]:
    """Błyskawicznie wczytuje podgląd RGB uint8 do selekcji AI i miniaturek paska.

    Dla RAW wyciąga wbudowany podgląd JPEG tylko wtedy, gdy ma wystarczającą rozdzielczość;
    w przeciwnym razie (np. małe miniatury 160x120 lub soft preview) wywołuje ostry RAW half_size.
    """
    meta = read_exif_metadata(path)
    min_acceptable = min(max_dim, 1024)

    if is_raw_file(path):
        try:
            with rawpy.imread(str(path)) as raw:
                try:
                    thumb = raw.extract_thumb()
                    raw_flip = getattr(raw.sizes, "flip", 0)
                    if thumb.format == rawpy.ThumbFormat.JPEG:
                        pil_img = Image.open(io.BytesIO(thumb.data))
                        thumb_orient = pil_img.getexif().get(274, 1) if hasattr(pil_img, "getexif") else 1
                        pil_img = ImageOps.exif_transpose(pil_img).convert("RGB")
                        rgb = np.array(pil_img, dtype=np.uint8)
                        rgb = _apply_raw_thumb_orientation(
                            rgb, raw_flip, meta["orientation"], thumb_had_exif=(thumb_orient != 1)
                        )
                        if max(rgb.shape[:2]) >= min_acceptable:
                            return resize_max_dim(rgb, max_dim), meta
                    elif thumb.format == rawpy.ThumbFormat.BITMAP:
                        rgb = np.asarray(thumb.data, dtype=np.uint8)
                        if meta["orientation"] != 1:
                            rgb = apply_exif_orientation(rgb, meta["orientation"])
                        if max(rgb.shape[:2]) >= min_acceptable:
                            return resize_max_dim(rgb, max_dim), meta
                except Exception:
                    pass

                # Fallback lub zbyt mała wbudowana miniaturka: ostre wywołanie half_size z RAW
                rgb = raw.postprocess(
                    use_camera_wb=True,
                    half_size=True,
                    no_auto_bright=False,
                    output_bps=8,
                    output_color=rawpy.ColorSpace.sRGB,
                    median_filter_passes=0,
                )
                return resize_max_dim(rgb, max_dim), meta
        except Exception as exc:
            logger.warning("Błąd odczytu RAW %s: %s — próbuję Pillow fallback", path.name, exc)

    # Standardowy plik graficzny (JPG/PNG/TIFF)
    with Image.open(path) as im:
        im = ImageOps.exif_transpose(im).convert("RGB")
        rgb = np.array(im, dtype=np.uint8)
    return resize_max_dim(rgb, max_dim), meta


def _get_cached_hq_locked(
    cache_key: tuple[str, int, int],
    req_dim: int,
) -> Optional[tuple[np.ndarray, dict[str, Any]]]:
    cached = _HQ_PREVIEW_CACHE.get(cache_key)
    if cached is not None and cached[2] >= req_dim:
        _HQ_PREVIEW_CACHE.move_to_end(cache_key)
        cached_img, cached_meta, cached_dim = cached
        if cached_dim == req_dim or max(cached_img.shape[:2]) <= req_dim:
            return cached_img, dict(cached_meta)
        resized = np.clip(resize_max_dim(cached_img, req_dim), 0.0, 1.0)
        resized.flags.writeable = False
        return resized, dict(cached_meta)
    return None


def decode_hq_preview_float32(path: Path, max_dim: int = 2048) -> tuple[np.ndarray, dict[str, Any]]:
    """Dekoduje bardzo ostry, 16-bitowy podgląd float32 [0..1] do Lupy Przed/Po (cache LRU + single-flight).

    Dla RAW (np. Sony .ARW, Canon .CR3, Nikon .NEF) NIGDY nie używa rozmytej wbudowanej miniaturki
    JPEG ani half_size (który wprowadza kolorowe artefakty Bayera) — używa pełnoklatkowego
    demozaikowania DHT/AHD w 16-bitach z dokładną krzywą sRGB. Deduplikacja single-flight gwarantuje,
    że równoległe żądania Lupy (Przed+Po) oraz Porównania 5 stylów dekodują dany RAW dokładnie raz.
    """
    resolved = Path(path).expanduser().resolve()
    stat = resolved.stat()
    req_dim = int(max_dim)
    cache_key = (str(resolved), stat.st_mtime_ns, stat.st_size)

    with _HQ_CACHE_LOCK:
        hit = _get_cached_hq_locked(cache_key, req_dim)
        if hit is not None:
            return hit
        inflight_lock = _HQ_INFLIGHT_LOCKS.get(cache_key)
        if inflight_lock is None:
            inflight_lock = threading.Lock()
            _HQ_INFLIGHT_LOCKS[cache_key] = inflight_lock

    with inflight_lock:
        # Ponownie sprawdź cache po wejściu w blokadę (inny wątek mógł właśnie zdekodować ten sam plik)
        with _HQ_CACHE_LOCK:
            hit = _get_cached_hq_locked(cache_key, req_dim)
            if hit is not None:
                return hit

        meta = read_exif_metadata(resolved)
        if is_raw_file(resolved):
            img_f32 = _decode_raw_float32(resolved, fast_demosaic=True, max_dim=req_dim)
        else:
            with Image.open(resolved) as im:
                im = ImageOps.exif_transpose(im).convert("RGB")
                img_f32 = np.asarray(im, dtype=np.float32) / 255.0
            img_f32 = np.clip(resize_max_dim(img_f32, req_dim), 0.0, 1.0)

        img_f32.flags.writeable = False

        with _HQ_CACHE_LOCK:
            existing = _HQ_PREVIEW_CACHE.get(cache_key)
            if existing is None or req_dim >= existing[2]:
                _HQ_PREVIEW_CACHE[cache_key] = (img_f32, dict(meta), req_dim)
                _HQ_PREVIEW_CACHE.move_to_end(cache_key)
                while len(_HQ_PREVIEW_CACHE) > _HQ_PREVIEW_CACHE_MAX:
                    evicted_key, _ = _HQ_PREVIEW_CACHE.popitem(last=False)
                    evicted_lock = _HQ_INFLIGHT_LOCKS.get(evicted_key)
                    if evicted_lock is not None and not evicted_lock.locked():
                        _HQ_INFLIGHT_LOCKS.pop(evicted_key, None)

        return img_f32, meta


def decode_full_res_float32(path: Path) -> tuple[np.ndarray, dict[str, Any]]:
    """Dekoduje plik w pełnej rozdzielczości jako RGB float32 w zakresie [0.0, 1.0].

    Dla RAW używa 16-bitowego pipeline'u LibRaw z najostrzejszym demozaikowaniem (DCB/DHT/AAHD),
    wyłączonym rozmywaniem szumu (`FBDD=Off`, `median_filter=0`), kompensacją WB dla HighlightMode.Blend
    oraz kalibracją bazowej ekspozycji aparatu (identyczną z podglądem HQ w Lupie).
    """
    meta = read_exif_metadata(path)

    if is_raw_file(path):
        return _decode_raw_float32(path, fast_demosaic=False, max_dim=None), meta

    with Image.open(path) as im:
        im = ImageOps.exif_transpose(im).convert("RGB")
        img_f32 = np.asarray(im, dtype=np.float32) / 255.0
    return np.clip(img_f32, 0.0, 1.0), meta
