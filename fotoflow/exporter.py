"""Eksport JPG gotowy do galerii i druku (sRGB 4:4:4, pełna rozdzielczość)
oraz generator plików sidecar `.xmp` dla Adobe Lightroom Classic.
"""

from __future__ import annotations

import logging
import shutil
from pathlib import Path
from typing import Any, Optional
from xml.sax.saxutils import escape

import numpy as np
from PIL import Image, ImageCms

from .editor import EditTelemetry
from .models import NamingMode, PhotoItem, StyleProfileModel
from .raw_io import resize_max_dim

logger = logging.getLogger(__name__)

_SRGB_ICC_BYTES: Optional[bytes] = None


def _build_exif_bytes(exif_meta: Optional[dict[str, Any]]) -> Optional[bytes]:
    """Tworzy poprawny blok EXIF (data wykonania, aparat, ISO, Orientation=1) dla eksportowanego JPG."""
    try:
        exif = Image.Exif()
        exif[0x0112] = 1  # Orientation = Normal (obraz jest już obrócony)
        exif[0x0131] = "jezyk"  # Software
        if exif_meta:
            if exif_meta.get("camera_make"):
                exif[0x010F] = str(exif_meta["camera_make"])
            if exif_meta.get("camera_model"):
                exif[0x0110] = str(exif_meta["camera_model"])
            dt_raw = exif_meta.get("datetime_original_raw")
            if dt_raw:
                dt_s = str(dt_raw)
                exif[0x0132] = dt_s  # DateTime
                exif_ifd = exif.get_ifd(0x8769)
                exif_ifd[0x9003] = dt_s  # DateTimeOriginal
                exif_ifd[0x9004] = dt_s  # DateTimeDigitized
            iso = exif_meta.get("iso")
            if iso is not None:
                try:
                    exif.get_ifd(0x8769)[0x8827] = int(iso)  # ISOSpeedRatings
                except Exception:
                    pass
        return exif.tobytes()
    except Exception as exc:
        logger.debug("Pominięto zapis metadanych EXIF do JPG: %s", exc)
        return None


def get_srgb_icc_bytes() -> Optional[bytes]:
    """Zwraca bajty standardowego profilu barwnego sRGB ICC (kluczowe dla galerii online i ekranów klientów)."""
    global _SRGB_ICC_BYTES
    if _SRGB_ICC_BYTES is None:
        try:
            srgb_profile = ImageCms.createProfile("sRGB")
            _SRGB_ICC_BYTES = ImageCms.ImageCmsProfile(srgb_profile).tobytes()
        except Exception as exc:
            logger.warning("Nie udało się utworzyć profilu sRGB ICC: %s", exc)
            _SRGB_ICC_BYTES = b""
    return _SRGB_ICC_BYTES if _SRGB_ICC_BYTES else None


def build_export_filename(
    index_1based: int,
    orig_filename: str,
    naming_mode: NamingMode,
    bw_suffix: bool = False,
    total_count: int = 0,
    used_names: Optional[set[str]] = None,
) -> str:
    stem = Path(orig_filename).stem
    suffix_tag = "_BW" if bw_suffix else ""
    pad = 4 if total_count >= 1000 else 3
    if naming_mode == NamingMode.CHRONO_SIMPLE:
        candidate = f"{index_1based:0{pad}d}{suffix_tag}.jpg"
    elif naming_mode == NamingMode.ORIGINAL:
        candidate = f"{stem}{suffix_tag}.jpg"
    else:
        candidate = f"{index_1based:0{pad}d}_{stem}{suffix_tag}.jpg"

    if used_names is not None:
        base_stem = Path(candidate).stem
        ext = Path(candidate).suffix
        n = 2
        while candidate.lower() in used_names:
            candidate = f"{base_stem}_{n}{ext}"
            n += 1
        used_names.add(candidate.lower())
    return candidate


def save_export_jpg(
    img_f32: np.ndarray,
    out_path: Path,
    quality: int = 95,
    exif_meta: Optional[dict[str, Any]] = None,
    max_dim: Optional[int] = None,
) -> Path:
    """Zapisuje plik JPG w przestrzeni sRGB (4:4:4, z EXIF daty/aparatu) pod galerię / Web / Zajawkę."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    work = resize_max_dim(img_f32, int(max_dim)) if max_dim and max(img_f32.shape[:2]) > int(max_dim) else img_f32
    u8 = np.clip(np.round(work * 255.0), 0, 255).astype(np.uint8)
    pil_img = Image.fromarray(u8, mode="RGB")

    save_kwargs: dict[str, Any] = {
        "format": "JPEG",
        "quality": int(quality),
        "subsampling": 0,  # 4:4:4 dla czystych kolorów i ostrych detali (czerwienie/koronki/rzęsy)
        "optimize": True,
        "dpi": (300, 300),
    }
    icc = get_srgb_icc_bytes()
    if icc:
        save_kwargs["icc_profile"] = icc
    exif_bytes = _build_exif_bytes(exif_meta)
    if exif_bytes:
        save_kwargs["exif"] = exif_bytes

    pil_img.save(out_path, **save_kwargs)
    return out_path


def _clamp_int(val: float, lo: int = -100, hi: int = 100) -> int:
    return max(lo, min(hi, int(round(val))))


def write_lightroom_xmp_sidecar(
    photo_path: Path,
    item: PhotoItem,
    profile: StyleProfileModel,
    telemetry: Optional[EditTelemetry] = None,
    conflict_mode: str = "backup",
) -> Path:
    """Zapisuje plik `.xmp` obok oryginalnego RAW-a kompatybilny z Adobe Lightroom Classic / Camera Raw.

    Ustawia:
    - Oceny i etykiety z selekcji (wybrane: 5 gwiazdek + Green, odrzucone: 0 gwiazdek + Red)
    - Wyrównanie ekspozycji, świateł, cieni, kontrastu, balansu bieli i kąta prostowania
    - Konwersję do czerni i bieli (`crs:ConvertToGrayscale`), jeśli kadr oznaczono jako B&W
    - `conflict_mode`: "overwrite" (nadpisz), "backup" (zachowaj istniejący ręczny .xmp jako .xmp.bak), "skip" (pomiń istniejący)
    """
    xmp_path = photo_path.with_suffix(".xmp")
    if xmp_path.exists():
        if conflict_mode == "skip":
            return xmp_path
        if conflict_mode == "backup":
            bak_path = photo_path.with_suffix(".xmp.bak")
            if not bak_path.exists():
                try:
                    existing_txt = xmp_path.read_text(encoding="utf-8", errors="ignore")
                    if "jezyk" not in existing_txt and "FotoFlow" not in existing_txt:
                        shutil.copy2(xmp_path, bak_path)
                except Exception as exc:
                    logger.warning("Nie udało się wykonać kopii zapasowej %s: %s", xmp_path.name, exc)
    if item.is_favorite:
        rating, label, urgency = 5, "Purple", "1"
    elif item.selected:
        rating, label, urgency = 4, "Green", "2"
    else:
        rating, label, urgency = 0, "Red", "8"

    ev = max(-5.0, min(5.0, float(telemetry.exposure_adj_ev if telemetry else item.exposure_adj_ev)))
    angle = float(telemetry.straighten_angle if telemetry else item.straighten_angle)
    is_bw = bool((telemetry.is_bw if telemetry else item.is_bw) or profile.force_bw)

    highlights_lr = _clamp_int(-profile.highlight_recovery * 45.0 + float(item.user_highlights_override or 0.0) * 60.0)
    shadows_lr = _clamp_int(profile.shadow_lift * 55.0 + float(item.user_shadows_override or 0.0) * 60.0)
    blacks_lr = _clamp_int(-profile.black_point * 450.0 + float(getattr(profile, "fade", 0.0)) * 350.0)
    contrast_lr = _clamp_int((profile.contrast - 1.0) * 140.0 + float(item.user_contrast_override or 0.0) * 120.0)
    clarity_lr = _clamp_int(6.0 + float(getattr(profile, "clarity", 0.0)) * 110.0)
    vibrance_lr = _clamp_int(profile.vibrance * 120.0)
    saturation_lr = _clamp_int((profile.saturation - 1.0) * 100.0)
    wb_shift_val = telemetry.wb_temp_shift if telemetry else item.wb_temp_shift
    temp_inc = _clamp_int(wb_shift_val * 1.4 + float(item.user_temp_override or 0.0) * 0.8)
    tint_inc = _clamp_int((telemetry.wb_tint_shift if telemetry else 0.0) * 0.5 + float(item.user_tint_override or 0.0) * 0.8)

    hue_green_lr = _clamp_int(float(getattr(profile, "green_hue_shift", 0.0)) * 2.0)
    sat_green_lr = _clamp_int(profile.green_shift * 140.0)
    hue_blue_lr = _clamp_int(float(getattr(profile, "blue_hue_shift", 0.0)) * 2.0)
    sat_blue_lr = _clamp_int(float(getattr(profile, "blue_shift", 0.0)) * 120.0)
    sat_red_lr = _clamp_int(float(getattr(profile, "red_shift", 0.0)) * 110.0)
    hue_orange_lr = _clamp_int(-float(getattr(profile, "skin_hue_shift", 0.0)) * 180.0)
    lum_orange_lr = _clamp_int(float(getattr(profile, "skin_luma_boost", 0.0)) * 180.0)
    vig_lr = _clamp_int(float(getattr(profile, "vignette", 0.0)) * 100.0)
    grain_lr = _clamp_int(float(getattr(profile, "grain", 0.0)) * 220.0, lo=0, hi=100)
    sh_hue_lr = _clamp_int(float(getattr(profile, "shadow_tint_hue", 0.0)), lo=0, hi=360)
    sh_sat_lr = _clamp_int(float(getattr(profile, "shadow_tint_sat", 0.0)) * 100.0, lo=0, hi=100)
    hi_hue_lr = _clamp_int(float(getattr(profile, "highlight_tint_hue", 0.0)), lo=0, hi=360)
    hi_sat_lr = _clamp_int(float(getattr(profile, "highlight_tint_sat", 0.0)) * 100.0, lo=0, hi=100)

    extra_crs_lines: list[str] = []
    if sat_red_lr != 0:
        extra_crs_lines.append(f'    crs:SaturationAdjustmentRed="{sat_red_lr:+d}"')
    if hue_orange_lr != 0:
        extra_crs_lines.append(f'    crs:HueAdjustmentOrange="{hue_orange_lr:+d}"')
    if hue_green_lr != 0:
        extra_crs_lines.append(f'    crs:HueAdjustmentGreen="{hue_green_lr:+d}"')
    if sat_green_lr != 0:
        extra_crs_lines.append(f'    crs:SaturationAdjustmentGreen="{sat_green_lr:+d}"')
    if hue_blue_lr != 0:
        extra_crs_lines.append(f'    crs:HueAdjustmentBlue="{hue_blue_lr:+d}"')
    if sat_blue_lr != 0:
        extra_crs_lines.append(f'    crs:SaturationAdjustmentBlue="{sat_blue_lr:+d}"')
    if lum_orange_lr != 0:
        extra_crs_lines.append(f'    crs:LuminanceAdjustmentOrange="{lum_orange_lr:+d}"')
    if not is_bw and (sh_sat_lr > 0 or hi_sat_lr > 0):
        extra_crs_lines.append(f'    crs:SplitToningShadowHue="{sh_hue_lr}"')
        extra_crs_lines.append(f'    crs:SplitToningShadowSaturation="{sh_sat_lr}"')
        extra_crs_lines.append(f'    crs:SplitToningHighlightHue="{hi_hue_lr}"')
        extra_crs_lines.append(f'    crs:SplitToningHighlightSaturation="{hi_sat_lr}"')
    if vig_lr != 0:
        extra_crs_lines.append(f'    crs:PostCropVignetteAmount="{vig_lr:+d}"')
        extra_crs_lines.append('    crs:PostCropVignetteStyle="1"')
        extra_crs_lines.append('    crs:PostCropVignetteMidpoint="50"')
        extra_crs_lines.append('    crs:PostCropVignetteFeather="60"')
    if grain_lr > 0:
        extra_crs_lines.append(f'    crs:GrainAmount="{grain_lr}"')
        extra_crs_lines.append('    crs:GrainSize="25"')
        extra_crs_lines.append('    crs:GrainFrequency="50"')
    extra_crs_block = ("\n" + "\n".join(extra_crs_lines)) if extra_crs_lines else ""

    has_crop = "True" if abs(angle) >= 0.35 else "False"
    crop_attrs = (
        '\n    crs:CropTop="0"\n    crs:CropLeft="0"\n    crs:CropBottom="1"\n    crs:CropRight="1"\n    crs:CropConstrainToWarp="1"'
        if has_crop == "True"
        else ""
    )
    grayscale = "True" if is_bw else "False"
    profile_name = escape(profile.name)

    xmp_xml = f"""<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="jezyk 1.0">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:xmp="http://ns.adobe.com/xap/1.0/"
    xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
    xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/"
    xmp:Rating="{rating}"
    xmp:Label="{label}"
    xmp:CreatorTool="jezyk ({profile_name})"
    crs:Version="15.0"
    crs:ProcessVersion="11.0"
    crs:WhiteBalance="As Shot"
    crs:IncrementalTemperature="{temp_inc}"
    crs:IncrementalTint="{tint_inc}"
    crs:Exposure2012="{ev:+.2f}"
    crs:Contrast2012="{contrast_lr:+d}"
    crs:Highlights2012="{highlights_lr:+d}"
    crs:Shadows2012="{shadows_lr:+d}"
    crs:Whites2012="+8"
    crs:Blacks2012="{blacks_lr:+d}"
    crs:Clarity2012="{clarity_lr:+d}"
    crs:Vibrance="{vibrance_lr:+d}"
    crs:Saturation="{saturation_lr:+d}"
    crs:ConvertToGrayscale="{grayscale}"
    crs:Sharpness="45"
    crs:SharpenRadius="+1.0"
    crs:SharpenDetail="25"
    crs:SharpenEdgeMasking="20"{extra_crs_block}
    crs:CropAngle="{angle:.2f}"
    crs:HasCrop="{has_crop}"{crop_attrs}
    crs:HasSettings="True"
    photoshop:Urgency="{urgency}">
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
"""
    xmp_path.write_text(xmp_xml, encoding="utf-8")
    return xmp_path
