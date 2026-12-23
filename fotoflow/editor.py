"""Adaptacyjny silnik lekkiej obróbki RAW w stylu 'Clean, Bright & Natural'.

Funkcje:
- Adaptacyjny balans bieli per-zdjęcie z ochroną naturalnych odcieni skóry (neutralizuje LED/żarówki)
- Inteligentna ekspozycja (priorytet na jasność twarzy przy podświetleniu) + miękka ochrona świateł
  (suknie, firany) + naturalne głębokie czernie bez matu i bez sztucznego ziarna
- Organiczne zielenie, subtelny vibrance z maską skóry, opcjonalny 3D LUT `.cube`
- Bezpieczne prostowanie pionów/horyzontu + sztywna blokada proporcji 3:2 (poziom) / 2:3 (pion)
  + opcjonalne lekkie kadrowanie z ochroną twarzy/sylwetek
- Moduł klasycznego, czystego B&W (bez sepii, kontrastowe biele i czernie)
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

import cv2
import numpy as np

from .models import CropMode, StyleProfileModel
from .style_profile import load_cube_lut


@dataclass
class EditTelemetry:
    exposure_adj_ev: float = 0.0
    wb_temp_shift: float = 0.0
    wb_tint_shift: float = 0.0
    straighten_angle: float = 0.0
    was_cropped: bool = False
    is_bw: bool = False


def apply_3d_lut(img: np.ndarray, lut: np.ndarray, strength: float = 0.45) -> np.ndarray:
    """Szybka, pamięciooszczędna (chunkowana) interpolacja trójliniowa 3D LUT na obrazie float32 [0..1]."""
    if lut is None or strength <= 1e-4:
        return img
    size = lut.shape[0]
    h, w = img.shape[:2]
    result = np.empty_like(img, dtype=np.float32)
    chunk_rows = 512

    for y0 in range(0, h, chunk_rows):
        y1 = min(h, y0 + chunk_rows)
        sub = np.clip(img[y0:y1], 0.0, 1.0)
        scaled = sub * (size - 1)
        idx0 = np.floor(scaled).astype(np.int32)
        idx1 = np.minimum(idx0 + 1, size - 1)
        frac = scaled - idx0

        r0, g0, b0 = idx0[:, :, 0], idx0[:, :, 1], idx0[:, :, 2]
        r1, g1, b1 = idx1[:, :, 0], idx1[:, :, 1], idx1[:, :, 2]
        fr, fg, fb = frac[:, :, 0:1], frac[:, :, 1:2], frac[:, :, 2:3]

        c000 = lut[r0, g0, b0]
        c100 = lut[r1, g0, b0]
        c010 = lut[r0, g1, b0]
        c110 = lut[r1, g1, b0]
        c001 = lut[r0, g0, b1]
        c101 = lut[r1, g0, b1]
        c011 = lut[r0, g1, b1]
        c111 = lut[r1, g1, b1]

        c00 = c000 * (1.0 - fr) + c100 * fr
        c01 = c001 * (1.0 - fr) + c101 * fr
        c10 = c010 * (1.0 - fr) + c110 * fr
        c11 = c011 * (1.0 - fr) + c111 * fr

        c0 = c00 * (1.0 - fg) + c10 * fg
        c1 = c01 * (1.0 - fg) + c11 * fg
        out = c0 * (1.0 - fb) + c1 * fb
        result[y0:y1] = np.clip(sub * (1.0 - strength) + out * strength, 0.0, 1.0)

    return result


def _skin_mask(img: np.ndarray) -> np.ndarray:
    """Zwraca miękką, niezależną od rozdzielczości maskę (0..1) obszarów o barwie skóry w YCrCb."""
    h, w = img.shape[:2]
    longest = max(h, w)
    if longest > 1024:
        scale = 1024.0 / float(longest)
        sw, sh = max(1, int(round(w * scale))), max(1, int(round(h * scale)))
        work = cv2.resize(img, (sw, sh), interpolation=cv2.INTER_AREA)
    else:
        work = img
    u8 = np.clip(np.round(work * 255.0), 0, 255).astype(np.uint8)
    ycrcb = cv2.cvtColor(u8, cv2.COLOR_RGB2YCrCb)
    cr = ycrcb[:, :, 1].astype(np.float32)
    cb = ycrcb[:, :, 2].astype(np.float32)
    # Standardowy zakres odcieni skóry z miękkimi brzegami
    cr_w = np.clip(1.0 - np.abs(cr - 150.0) / 24.0, 0.0, 1.0)
    cb_w = np.clip(1.0 - np.abs(cb - 106.0) / 24.0, 0.0, 1.0)
    mask = cv2.GaussianBlur(cr_w * cb_w, (0, 0), 3.0)
    if mask.shape[:2] != (h, w):
        mask = cv2.resize(mask, (w, h), interpolation=cv2.INTER_LINEAR)
    return np.clip(mask, 0.0, 1.0)


def _adaptive_white_balance(
    img: np.ndarray,
    profile: StyleProfileModel,
    intensity: float,
    user_temp_override: float = 0.0,
    user_tint_override: float = 0.0,
) -> tuple[np.ndarray, float, float]:
    """Neutralizuje zafarby z żarówek/LED i ustawia czyste biele + lekkie naturalne ciepło."""
    strength = float(np.clip(profile.wb_strength * intensity, 0.0, 1.0))
    has_user_wb = abs(user_temp_override) > 1e-3 or abs(user_tint_override) > 1e-3
    if strength <= 1e-4 and not has_user_wb:
        return img, 0.0, 0.0

    small = cv2.resize(img, (256, 170), interpolation=cv2.INTER_AREA)
    luma = 0.2126 * small[:, :, 0] + 0.7152 * small[:, :, 1] + 0.0722 * small[:, :, 2]
    max_c = np.max(small, axis=2)
    min_c = np.min(small, axis=2)
    sat = (max_c - min_c) / np.maximum(max_c, 1e-4)

    # Preferuj najczystsze, jasne neutralne obszary (białe suknie, koszule, firany, jasne ściany)
    bright_mask = (luma > 0.24) & (luma < 0.94)
    neutral_mask = bright_mask & (sat < 0.26)
    if np.sum(neutral_mask) > 250:
        # Spośród jasnych obszarów o niskim nasyceniu wybierz najczystsze 35%, aby pominąć ciepłe ściany i kolorowe LED-y
        sat_vals = sat[neutral_mask]
        sat_cut = float(np.percentile(sat_vals, 35))
        pure_mask = neutral_mask & (sat <= max(0.08, sat_cut))
        ref = np.median(small[pure_mask], axis=0) if np.sum(pure_mask) > 80 else np.median(small[neutral_mask], axis=0)
    else:
        # Fallback: bezpieczny grey-world w półtonach (z pominięciem obcięć)
        mid_mask = (luma > 0.12) & (luma < 0.90)
        ref = np.mean(small[mid_mask], axis=0) if np.any(mid_mask) else np.mean(small.reshape(-1, 3), axis=0)

    ref = np.maximum(ref, 0.05)
    target_gray = float(0.25 * ref[0] + 0.50 * ref[1] + 0.25 * ref[2])
    gains = target_gray / ref
    # Delikatne czyszczenie zafarbów bez zabijania klimatu wnętrza i bez zielenienia ciepłej skóry/ścian (G <= 1.0)
    gains = np.clip(gains, 0.90, 1.15)
    gains[1] = min(float(gains[1]), 1.00)
    blended_gains = 1.0 + (gains - 1.0) * strength

    # Dodaj subtelną preferencję ciepła i tint z profilu + ręczne dostrojenie użytkownika
    user_warmth = float(np.clip(user_temp_override, -30.0, 30.0)) / 30.0 * 0.65
    user_tint = float(np.clip(user_tint_override, -30.0, 30.0)) / 30.0 * 0.65
    warmth = profile.warmth * intensity + user_warmth
    tint = profile.tint * intensity + user_tint
    blended_gains[0] *= 1.0 + warmth * 0.09
    blended_gains[2] *= 1.0 - warmth * 0.09
    # Tint: dodatnia = magenta (obniża zielony), ujemna = zieleń (podnosi zielony)
    blended_gains[1] *= 1.0 - tint * 0.06
    blended_gains = np.maximum(blended_gains, 0.5)

    # Normalizuj tak, żeby WB nie zmieniało ogólnej ekspozycji
    gain_luma = 0.2126 * blended_gains[0] + 0.7152 * blended_gains[1] + 0.0722 * blended_gains[2]
    blended_gains = (blended_gains / max(gain_luma, 1e-4)).astype(np.float32)

    h = img.shape[0]
    out = np.empty_like(img, dtype=np.float32)
    chunk_rows = 512
    for y0 in range(0, h, chunk_rows):
        y1 = min(h, y0 + chunk_rows)
        np.multiply(img[y0:y1], blended_gains[None, None, :], out=out[y0:y1])
        np.clip(out[y0:y1], 0.0, 1.0, out=out[y0:y1])
    temp_shift = float((blended_gains[0] - blended_gains[2]) * 100.0)
    tint_shift = float((1.0 - blended_gains[1]) * 100.0)
    return out, round(temp_shift, 1), round(tint_shift, 1)


def _adaptive_exposure_and_tone(
    img: np.ndarray,
    profile: StyleProfileModel,
    intensity: float,
    face_boxes_norm: Optional[list[tuple[float, float, float, float]]] = None,
    user_ev_override: float = 0.0,
    user_highlights_override: float = 0.0,
    user_shadows_override: float = 0.0,
    user_contrast_override: float = 0.0,
    apply_fade: bool = True,
) -> tuple[np.ndarray, float]:
    """Jasne, czyste naświetlenie z ochroną białych sukni/firan i głębokimi czerniami (chunkowane pod niski RAM)."""
    h, w = img.shape[:2]
    step = 2 if max(h, w) > 1600 else 1
    sub_img = img[::step, ::step]
    luma_s = 0.2126 * sub_img[:, :, 0] + 0.7152 * sub_img[:, :, 1] + 0.0722 * sub_img[:, :, 2]
    sh, sw = luma_s.shape

    # Jeśli wykryto twarze, nadaj im wyższą wagę w ocenie ekspozycji (kluczowe przy świetle z okna!)
    mean_global = float(np.percentile(luma_s, 55))
    has_faces = False
    if face_boxes_norm:
        face_lumas = []
        for (fx, fy, fw, fh) in face_boxes_norm[:4]:
            x0, y0 = max(0, int(fx * sw)), max(0, int(fy * sh))
            x1, y1 = min(sw, int((fx + fw) * sw)), min(sh, int((fy + fh) * sh))
            if x1 > x0 + 4 and y1 > y0 + 4:
                face_lumas.append(float(np.mean(luma_s[y0:y1, x0:x1])))
        if face_lumas:
            has_faces = True
            # Idealna jasność twarzy w jasnym stylu ślubnym to ok. 0.56..0.64
            effective_luma = 0.45 * mean_global + 0.55 * (float(np.mean(face_lumas)) - 0.06)
        else:
            effective_luma = mean_global
    else:
        effective_luma = mean_global

    effective_luma = max(0.06, effective_luma)
    target = float(np.clip(profile.target_luma, 0.38, 0.62))
    # Dokładna konwersja różnicy jasności sRGB -> EV w świetle liniowym (czynnik gamma 2.2)
    damping = 0.52 if has_faces else 0.42
    raw_ev = 2.2 * math.log2(target / effective_luma) * damping + profile.exposure_bias * 0.55

    # Ogranicz automatyczne rozjaśnienie przy jasnych światłach / ciemnych scenach oraz chroń jasne kadry high-key
    p96 = float(np.percentile(luma_s, 96))
    pct_clipped = float(np.mean(luma_s > 0.985))
    if p96 > 0.80 and raw_ev > 0:
        headroom_factor = max(0.28, (1.02 - p96) / 0.22)
        raw_ev *= headroom_factor
    if mean_global < 0.28 and p96 > 0.68 and raw_ev > 0:
        # Ciemne, klimatyczne ujęcie ze światłami punktowymi (np. żarówki/świece/parkiet) — chroń nastrój i szum cieni
        raw_ev = min(raw_ev, 0.65)

    max_pos_ev = 1.65 if p96 < 0.80 else 1.05
    # Jasne, czyste kadry ślubne bez przepaleń (np. białe ściany/suknia) przyciemniaj tylko bardzo delikatnie
    min_neg_ev = -0.18 if pct_clipped < 0.03 else -0.85
    ev = float(np.clip(raw_ev * intensity, min_neg_ev, max_pos_ev)) + float(np.clip(user_ev_override, -2.0, 2.0))

    gain = float(2.0 ** ev)
    # Ręczne dostrojenie użytkownika: Światła (ujemne = więcej odzysku bieli), Cienie (+ = jaśniejsze), Kontrast
    hr_base = profile.highlight_recovery * min(1.0, max(0.0, intensity)) - float(
        np.clip(user_highlights_override, -1.0, 1.0)
    ) * 0.45
    hr = float(np.clip(hr_base, 0.0, 1.0))
    sh_base = profile.shadow_lift * intensity + float(np.clip(user_shadows_override, -1.0, 1.0)) * 0.30
    sh_lift = float(np.clip(sh_base, 0.0, 0.5))
    bp = float(np.clip(profile.black_point * intensity, 0.0, 0.04)) if apply_fade else 0.0
    fade = float(np.clip(getattr(profile, "fade", 0.0) * intensity, 0.0, 0.09)) if apply_fade else 0.0
    contrast = float(
        np.clip(
            1.0 + (profile.contrast - 1.0) * intensity + float(np.clip(user_contrast_override, -0.35, 0.35)),
            0.75,
            1.45,
        )
    )

    # Parametry C1 gładkiej ochrony świateł (zachowuje czyste jasne biele bez szarzenia, płynnie chroni >1.0)
    if hr > 1e-4:
        knee = 0.82 - 0.14 * hr
        denom = max(0.05, 1.0 - knee)
        hi_ref = max(1.0 + 0.28 * hr, gain * 1.12)
        span = max(denom + 1e-4, hi_ref - knee)
        alpha = (1.0 - denom / span) / denom
    else:
        knee = 1.0
        alpha = 0.0

    out = np.empty_like(img, dtype=np.float32)
    chunk_rows = 512

    for y0 in range(0, h, chunk_rows):
        y1 = min(h, y0 + chunk_rows)
        sub = np.clip(img[y0:y1], 0.0, 1.0)

        # Konwersja do światła liniowego dla naturalnej, fotograficznej korekty EV
        lin = np.power(sub, 2.2)
        if abs(gain - 1.0) > 1e-5:
            lin *= gain

        # Gładka C1 ochrona świateł (dominacja luminancji 85/15 chroni barwę skóry i ciepłych ścian bez szarzenia bieli)
        if hr > 1e-4:
            over_ch = np.maximum(0.0, lin - knee)
            lin_ch = np.where(lin > knee, knee + over_ch / (1.0 + alpha * over_ch), lin)

            lin_luma = 0.2126 * lin[:, :, 0] + 0.7152 * lin[:, :, 1] + 0.0722 * lin[:, :, 2]
            over_l = np.maximum(0.0, lin_luma - knee)
            rolled_l = np.where(lin_luma > knee, knee + over_l / (1.0 + alpha * over_l), lin_luma)
            luma_scale = np.where(lin_luma > 1e-6, rolled_l / np.maximum(lin_luma, 1e-6), 1.0)
            lin_lum = np.clip(lin * luma_scale[:, :, None], 0.0, 1.0)
            lin = 0.85 * lin_lum + 0.15 * np.clip(lin_ch, 0.0, 1.0)

        np.clip(lin, 0.0, 1.0, out=lin)
        chunk_out = np.power(lin, 1.0 / 2.2)

        # Lekkie podbicie cieni z zachowaniem punktu czerni (bez efektu wyblakłego matu)
        if sh_lift > 1e-4:
            luma_out = 0.2126 * chunk_out[:, :, 0] + 0.7152 * chunk_out[:, :, 1] + 0.0722 * chunk_out[:, :, 2]
            shadow_weight = np.clip((0.45 - luma_out) / 0.45, 0.0, 1.0) ** 1.6
            anchor_blacks = np.clip(luma_out / 0.05, 0.0, 1.0)
            boost = 1.0 + sh_lift * 0.45 * shadow_weight * anchor_blacks
            chunk_out *= boost[:, :, None]
            np.clip(chunk_out, 0.0, 1.0, out=chunk_out)

        # Zakotwiczenie głębokiej czerni (black_point) + czysty mikrokontrast S-curve
        if bp > 1e-4:
            chunk_out -= bp
            chunk_out *= 1.0 / (1.0 - bp)
            np.clip(chunk_out, 0.0, 1.0, out=chunk_out)

        if abs(contrast - 1.0) > 1e-3:
            s = chunk_out - 0.5
            chunk_out = 0.5 + s * contrast * (1.0 - 0.18 * (s * s))
            np.clip(chunk_out, 0.0, 1.0, out=chunk_out)

        # Aksamitny analogowy toe (fade) — ściśle monotoniczny, chroni czyste biele i unosi tylko najgłębsze czernie
        if fade > 1e-4:
            chunk_out = chunk_out + fade * np.power(1.0 - chunk_out, 3.2)
            np.clip(chunk_out, 0.0, 1.0, out=chunk_out)

        out[y0:y1] = chunk_out

    return out, round(ev, 2)


def _hue_to_chroma_vec(hue_deg: float) -> np.ndarray:
    """Zwraca wektor chrominancji RGB (o zerowej luminancji BT.709) dla zadanego kąta barwy (0..360°)."""
    h = float(hue_deg) % 360.0
    c = 1.0
    x = 1.0 - abs((h / 60.0) % 2.0 - 1.0)
    if h < 60.0:
        rgb = np.array([c, x, 0.0], dtype=np.float32)
    elif h < 120.0:
        rgb = np.array([x, c, 0.0], dtype=np.float32)
    elif h < 180.0:
        rgb = np.array([0.0, c, x], dtype=np.float32)
    elif h < 240.0:
        rgb = np.array([0.0, x, c], dtype=np.float32)
    elif h < 300.0:
        rgb = np.array([x, 0.0, c], dtype=np.float32)
    else:
        rgb = np.array([c, 0.0, x], dtype=np.float32)
    luma = float(0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2])
    return (rgb - luma).astype(np.float32)


def _color_polish(
    img: np.ndarray,
    profile: StyleProfileModel,
    intensity: float,
    skin_mask: Optional[np.ndarray] = None,
) -> np.ndarray:
    """Zaawansowany color grading w pełnym float32 (chunkowany): vibrance, HSL (zieleń/niebieski/czerwień), kalibracja skóry i split toning."""
    if intensity <= 1e-4:
        return img
    if skin_mask is not None:
        skin = skin_mask
    elif profile.skin_protection > 0.05:
        skin = _skin_mask(img)
    else:
        skin = None

    skin_prot = float(np.clip(profile.skin_protection, 0.0, 1.0)) * 0.75
    vib = float(profile.vibrance * intensity)
    sat_mult = 1.0 + (profile.saturation - 1.0) * intensity
    g_shift = float(profile.green_shift * intensity)
    g_hue = float(np.clip(getattr(profile, "green_hue_shift", 0.0) * intensity, -35.0, 35.0))
    b_shift = float(np.clip(getattr(profile, "blue_shift", 0.0) * intensity, -0.45, 0.45))
    b_hue = float(np.clip(getattr(profile, "blue_hue_shift", 0.0) * intensity, -30.0, 30.0))
    r_shift = float(np.clip(getattr(profile, "red_shift", 0.0) * intensity, -0.35, 0.35))
    skin_luma = float(np.clip(getattr(profile, "skin_luma_boost", 0.0) * intensity, -0.14, 0.16))
    skin_hue = float(np.clip(getattr(profile, "skin_hue_shift", 0.0) * intensity, -0.12, 0.12))
    sh_sat = float(np.clip(getattr(profile, "shadow_tint_sat", 0.0) * intensity, 0.0, 0.35))
    hi_sat = float(np.clip(getattr(profile, "highlight_tint_sat", 0.0) * intensity, 0.0, 0.35))
    sh_vec = _hue_to_chroma_vec(getattr(profile, "shadow_tint_hue", 0.0)) if sh_sat > 1e-4 else None
    hi_vec = _hue_to_chroma_vec(getattr(profile, "highlight_tint_hue", 0.0)) if hi_sat > 1e-4 else None

    need_hsv = (
        abs(g_shift) > 1e-3
        or abs(g_hue) > 0.15
        or abs(b_shift) > 1e-3
        or abs(b_hue) > 0.15
        or abs(r_shift) > 1e-3
    )
    need_skin_cal = skin is not None and (abs(skin_luma) > 1e-3 or abs(skin_hue) > 1e-3)
    need_split = (sh_vec is not None) or (hi_vec is not None)

    h = img.shape[0]
    out = np.empty_like(img, dtype=np.float32)
    chunk_rows = 512

    for y0 in range(0, h, chunk_rows):
        y1 = min(h, y0 + chunk_rows)
        sub = img[y0:y1]
        if skin is not None:
            skin_sub = skin[y0:y1]
            skin_guard = 1.0 - skin_sub * skin_prot
        else:
            skin_sub = None
            skin_guard = np.ones(sub.shape[:2], dtype=np.float32)

        luma = 0.2126 * sub[:, :, 0] + 0.7152 * sub[:, :, 1] + 0.0722 * sub[:, :, 2]
        max_c = np.max(sub, axis=2)
        min_c = np.min(sub, axis=2)
        cur_sat = (max_c - min_c) / np.maximum(max_c, 1e-4)

        eff_sat = sat_mult + vib * (1.0 - cur_sat) * skin_guard
        eff_sat = 1.0 + (eff_sat - 1.0) * (0.45 + 0.55 * skin_guard)
        chunk_out = np.clip(luma[:, :, None] + (sub - luma[:, :, None]) * eff_sat[:, :, None], 0.0, 1.0)

        # Selektywny HSL (zielenie, błękity, bordo/czerwienie) w 100% w przestrzeni float32 HSV (zero bandingu!)
        if need_hsv:
            hsv = cv2.cvtColor(chunk_out.astype(np.float32), cv2.COLOR_RGB2HSV)
            h0 = hsv[:, :, 0]
            s0 = hsv[:, :, 1]
            v0 = hsv[:, :, 2]
            h_ch = h0.copy()
            s_ch = s0.copy()
            v_ch = v0.copy()

            if abs(g_shift) > 1e-3 or abs(g_hue) > 0.15:
                g_w = (
                    np.clip(1.0 - np.abs(h0 - 116.0) / 56.0, 0.0, 1.0)
                    * np.clip((s0 - 0.10) / 0.24, 0.0, 1.0)
                )
                if abs(g_hue) > 0.15:
                    h_ch = np.mod(h_ch + g_hue * g_w, 360.0)
                if abs(g_shift) > 1e-3:
                    s_ch = np.clip(s_ch * (1.0 + g_shift * 0.65 * g_w), 0.0, 1.0)
                    v_ch = np.clip(v_ch * (1.0 + g_shift * 0.35 * g_w), 0.0, 1.0)

            if abs(b_shift) > 1e-3 or abs(b_hue) > 0.15:
                b_hue_w = np.clip(1.0 - np.abs(h0 - 218.0) / 48.0, 0.0, 1.0)
                # Ochrona zacienionej bieli (suknie ślubne, białe koszule w cieniu mają S=0.08..0.21):
                # przy podbijaniu lub przesuwaniu błękitu działamy dopiero na prawdziwym niebie/wodzie (S > 0.20)
                if abs(b_hue) > 0.15:
                    b_w_hue = b_hue_w * np.clip((s0 - 0.18) / 0.24, 0.0, 1.0)
                    h_ch = np.mod(h_ch + b_hue * b_w_hue, 360.0)
                if abs(b_shift) > 1e-3:
                    s_floor = 0.22 if b_shift > 0.0 else 0.10
                    b_w_sat = b_hue_w * np.clip((s0 - s_floor) / 0.24, 0.0, 1.0)
                    s_ch = np.clip(s_ch * (1.0 + b_shift * 0.65 * b_w_sat), 0.0, 1.0)
                    v_ch = np.clip(v_ch * (1.0 + b_shift * 0.18 * b_w_sat), 0.0, 1.0)

            if abs(r_shift) > 1e-3:
                dist_red = np.minimum(h0, 360.0 - h0)
                r_w = (
                    np.clip(1.0 - dist_red / 22.0, 0.0, 1.0)
                    * np.clip((s0 - 0.22) / 0.28, 0.0, 1.0)
                    * skin_guard
                )
                s_ch = np.clip(s_ch * (1.0 + r_shift * 0.55 * r_w), 0.0, 1.0)
                v_ch = np.clip(v_ch * (1.0 - r_shift * 0.14 * r_w), 0.0, 1.0)

            hsv[:, :, 0] = h_ch
            hsv[:, :, 1] = s_ch
            hsv[:, :, 2] = v_ch
            chunk_out = np.clip(cv2.cvtColor(hsv, cv2.COLOR_HSV2RGB), 0.0, 1.0)

        # Kalibracja odcienia i świetlistości skóry (np. Canon R5/R6 porcelain glow na Sony ARW lub złocisty brąz)
        if need_skin_cal and skin_sub is not None:
            luma_c = 0.2126 * chunk_out[:, :, 0] + 0.7152 * chunk_out[:, :, 1] + 0.0722 * chunk_out[:, :, 2]
            mid_w = np.clip(luma_c / 0.14, 0.0, 1.0) * np.clip((0.94 - luma_c) / 0.14, 0.0, 1.0)
            sw = skin_sub * mid_w
            if abs(skin_luma) > 1e-3:
                chunk_out *= (1.0 + skin_luma * sw)[:, :, None]
            if abs(skin_hue) > 1e-3:
                # Dodatni = delikatny brzoskwiniowo-różowy blask Canona (usuwa oliwkowy zafarb Sony); ujemny = złoty brąz
                chunk_out[:, :, 0] += sw * (skin_hue * 0.22)
                chunk_out[:, :, 1] -= sw * (skin_hue * 0.24)
                chunk_out[:, :, 2] += sw * (skin_hue * 0.10)
            np.clip(chunk_out, 0.0, 1.0, out=chunk_out)

        # Split Toning (tonowanie cieni i świateł o zerowej luminancji — chroni czyste biele sukni i głębię czerni)
        if need_split:
            luma_s = 0.2126 * chunk_out[:, :, 0] + 0.7152 * chunk_out[:, :, 1] + 0.0722 * chunk_out[:, :, 2]
            if sh_vec is not None:
                w_sh = np.power(1.0 - luma_s, 2.0) * np.clip(luma_s / 0.04, 0.0, 1.0)
                chunk_out += (w_sh * (sh_sat * 0.42))[:, :, None] * sh_vec[None, None, :]
            if hi_vec is not None:
                w_hi = np.power(luma_s, 1.55) * np.clip((1.0 - luma_s) / 0.08, 0.0, 1.0)
                chunk_out += (w_hi * (hi_sat * 0.42))[:, :, None] * hi_vec[None, None, :]
            np.clip(chunk_out, 0.0, 1.0, out=chunk_out)

        out[y0:y1] = chunk_out

    return out


def _estimate_luma_noise(luma: np.ndarray) -> float:
    """Błyskawicznie szacuje poziom drobnego szumu luminancji (estymator Immerkaer MAD, <2 ms).

    Pozwala automatycznie dostosować próg wyostrzania do wysokiego ISO (np. ISO 1600–6400)
    bez polegania wyłącznie na EXIF i bez rozmywania prawdziwych krawędzi (oczu, rzęs, koronek).
    """
    h, w = luma.shape
    if h < 16 or w < 16:
        return 0.0
    # Próbkuj centralny wycinek do 768x768 (wystarczający statystycznie i błyskawiczny na 24–60 MP)
    if h > 768 or w > 768:
        y0 = max(0, (h - 768) // 2)
        x0 = max(0, (w - 768) // 2)
        patch = luma[y0 : y0 + min(h, 768), x0 : x0 + min(w, 768)]
    else:
        patch = luma
    # Jądro Immerkaera 3x3 (odporne na gładkie gradienty i krawędzie)
    kernel = np.array([[1.0, -2.0, 1.0], [-2.0, 4.0, -2.0], [1.0, -2.0, 1.0]], dtype=np.float32)
    resp = np.abs(cv2.filter2D(patch, cv2.CV_32F, kernel))[1:-1, 1:-1]
    mid_mask = (patch[1:-1, 1:-1] > 0.05) & (patch[1:-1, 1:-1] < 0.92)
    vals = resp[mid_mask] if int(np.sum(mid_mask)) > 256 else resp.ravel()
    if vals.size == 0:
        return 0.0
    # Mediana absolutnej odpowiedzi (odporna na ostre detale/krawędzie w kadrze)
    mad = float(np.median(vals))
    return float(mad * (1.253314 / 6.0))


def _guided_filter_plane(
    guide: np.ndarray,
    src: np.ndarray,
    radius: int,
    eps: float,
) -> np.ndarray:
    """Szybki filtr sterowany O(N) (Guided Filter) w float32 — usuwa szum przy pełnym zachowaniu krawędzi."""
    k = (2 * radius + 1, 2 * radius + 1)
    mean_i = cv2.boxFilter(guide, cv2.CV_32F, k, borderType=cv2.BORDER_REFLECT_101)
    mean_p = cv2.boxFilter(src, cv2.CV_32F, k, borderType=cv2.BORDER_REFLECT_101)
    mean_ip = cv2.boxFilter(guide * src, cv2.CV_32F, k, borderType=cv2.BORDER_REFLECT_101)
    cov_ip = mean_ip - mean_i * mean_p
    mean_ii = cv2.boxFilter(guide * guide, cv2.CV_32F, k, borderType=cv2.BORDER_REFLECT_101)
    var_i = np.maximum(0.0, mean_ii - mean_i * mean_i)
    a = cov_ip / (var_i + eps)
    b = mean_p - a * mean_i
    mean_a = cv2.boxFilter(a, cv2.CV_32F, k, borderType=cv2.BORDER_REFLECT_101)
    mean_b = cv2.boxFilter(b, cv2.CV_32F, k, borderType=cv2.BORDER_REFLECT_101)
    return mean_a * guide + mean_b


def _denoise_photo(
    img: np.ndarray,
    strength: float = 0.5,
    iso: Optional[int] = None,
    skin_mask: Optional[np.ndarray] = None,
) -> np.ndarray:
    """Adaptacyjne, dwuetapowe odszumianie Guided Filter (float32, chunkowane — zero rozmazania i zero plastiku).

    Etap 1 (Chrominancja): usuwa kolorowe plamki (czerwono-zielony szum w cieniach) przy 100% nietkniętej luminancji Y.
    Etap 2 (Luminancja): delikatnie wygładza ziarno wysokiego ISO wyłącznie w ciemnych, gładkich strefach —
    rzęsy, oczy, włosy i faktura tkanin pozostają w pełni ostre.
    """
    st = float(np.clip(strength, 0.0, 1.0))
    if st <= 0.01:
        return img

    h, w = img.shape[:2]
    longest = max(h, w)
    step = 2 if longest > 1600 else 1
    luma_sample = (
        0.2126 * img[::step, ::step, 0]
        + 0.7152 * img[::step, ::step, 1]
        + 0.0722 * img[::step, ::step, 2]
    )
    noise_sigma = _estimate_luma_noise(luma_sample)
    iso_val = int(iso) if iso else 0
    if noise_sigma < 0.0020 and iso_val < 640 and st <= 0.65:
        return img

    chroma_r = 10 if longest > 2400 else 6
    chroma_eps = float(np.clip(0.0012 + st * 0.0023, 0.0012, 0.0038))
    chroma_blend = float(np.clip(0.45 + 0.50 * st, 0.0, 0.95))

    iso_sigma_est = max(0.0, (iso_val - 800) / 100000.0) if iso_val >= 1600 else 0.0
    eff_sigma = max(noise_sigma, iso_sigma_est)
    do_luma = eff_sigma > 0.0038 or iso_val >= 1600
    luma_r = 3 if longest > 2400 else 2
    luma_eps = float(np.clip((eff_sigma * (1.8 + 1.4 * st)) ** 2, 0.00018, 0.0026))
    luma_strength = float(np.clip((eff_sigma - 0.0030) / 0.012, 0.0, 1.0)) * st * 0.72
    if iso_val >= 3200:
        luma_strength = max(luma_strength, st * 0.42)
    luma_strength = float(np.clip(luma_strength, 0.0, 0.68))

    pad = max(16, (chroma_r * 2) + 2)
    chunk_rows = 512
    out = np.empty_like(img, dtype=np.float32)

    for y0 in range(0, h, chunk_rows):
        y1 = min(h, y0 + chunk_rows)
        py0 = max(0, y0 - pad)
        py1 = min(h, y1 + pad)
        sub = img[py0:py1]

        r = sub[:, :, 0]
        g = sub[:, :, 1]
        b = sub[:, :, 2]

        # BT.709 YCbCr w pełnej precyzji float32
        y_ch = 0.2126 * r + 0.7152 * g + 0.0722 * b
        cb = (b - y_ch) / 1.8556
        cr = (r - y_ch) / 1.5748

        # Etap 1: Czyste odszumianie chrominancji sterowane ostrym kanałem Y
        cb_f = _guided_filter_plane(y_ch, cb, radius=chroma_r, eps=chroma_eps)
        cr_f = _guided_filter_plane(y_ch, cr, radius=chroma_r, eps=chroma_eps)
        cb_out = cb + (cb_f - cb) * chroma_blend
        cr_out = cr + (cr_f - cr) * chroma_blend

        # Etap 2: Opcjonalne adaptacyjne wygładzanie luminancji głównie w ciemnych/gładkich partiach
        if do_luma and luma_strength > 0.02:
            y_clean = _guided_filter_plane(y_ch, y_ch, radius=luma_r, eps=luma_eps)
            shadow_w = 0.28 + 0.72 * np.clip((0.46 - y_ch) / 0.42, 0.0, 1.0)
            diff_abs = np.abs(y_ch - y_clean)
            edge_guard = np.clip(1.0 - diff_abs / max(0.018, eff_sigma * 3.8), 0.12, 1.0)
            w_map = shadow_w * edge_guard * luma_strength
            if skin_mask is not None:
                w_map *= 1.0 - 0.35 * skin_mask[py0:py1]
            y_out = y_ch + (y_clean - y_ch) * w_map
        else:
            y_out = y_ch

        r_out = y_out + 1.5748 * cr_out
        b_out = y_out + 1.8556 * cb_out
        g_out = (y_out - 0.2126 * r_out - 0.0722 * b_out) / 0.7152

        sy0 = y0 - py0
        sy1 = sy0 + (y1 - y0)
        dst = out[y0:y1]
        dst[:, :, 0] = r_out[sy0:sy1]
        dst[:, :, 1] = g_out[sy0:sy1]
        dst[:, :, 2] = b_out[sy0:sy1]
        np.clip(dst, 0.0, 1.0, out=dst)

    return out


def _luminance_sharpen(
    img: np.ndarray,
    amount: float,
    skin_mask: Optional[np.ndarray] = None,
) -> np.ndarray:
    """Dwustopniowe, bez-halowe i odporne na wysokie ISO wyostrzanie luminancji dla RAW.

    Automatycznie dopasowuje miękki próg (soft-threshold) do wykrytego szumu matrycy,
    aby nigdy nie wzmacniać ziarna wysokiego ISO na gładkiej skórze i tle, jednocześnie
    zachowując maksymalną ostrość rzęs, oczu, biżuterii i koronek.
    """
    if amount <= 1e-3:
        return img
    amt = float(np.clip(amount, 0.0, 1.2))
    luma = 0.2126 * img[:, :, 0] + 0.7152 * img[:, :, 1] + 0.0722 * img[:, :, 2]

    noise_sigma = _estimate_luma_noise(luma)

    # Etap 1: Precyzyjne wyostrzanie detali (capture sharpening) dostosowane do rozdzielczości i ISO
    longest = max(img.shape[:2])
    sigma_fine = max(0.65, min(1.35, longest / 3000.0))
    blur_fine = cv2.GaussianBlur(luma, (0, 0), sigma_fine)
    blur_mid = cv2.GaussianBlur(luma, (0, 0), sigma_fine * 3.2)

    # Miękki próg rośnie płynnie z poziomem szumu (ISO 100-400 -> 0.004; ISO 2000-6400 -> 0.010..0.018)
    thresh_fine = float(np.clip(max(0.004, noise_sigma * 2.1), 0.004, 0.018))
    thresh_mid = max(0.006, thresh_fine * 1.15)
    fine_gain = float(amt * 1.45)
    mid_gain = float(amt * 0.24)

    # Chunkowane nakładanie luminancji (oszczędza >900 MB RAM na 24–60 MP przy identycznej precyzji float32)
    h = img.shape[0]
    out = np.empty_like(img, dtype=np.float32)
    chunk_rows = 512
    for y0 in range(0, h, chunk_rows):
        y1 = min(h, y0 + chunk_rows)
        l_sub = luma[y0:y1]
        df = l_sub - blur_fine[y0:y1]
        df = np.sign(df) * np.maximum(0.0, np.abs(df) - thresh_fine)

        dm = l_sub - blur_mid[y0:y1]
        dm = np.sign(dm) * np.maximum(0.0, np.abs(dm) - thresh_mid)
        if skin_mask is not None:
            dm *= 1.0 - 0.55 * skin_mask[y0:y1]

        edge_taper = np.clip(l_sub / 0.06, 0.0, 1.0) * np.clip((1.0 - l_sub) / 0.08, 0.0, 1.0)
        delta = np.clip((df * fine_gain + dm * mid_gain) * edge_taper, -0.14, 0.14)

        safe_luma = np.maximum(l_sub, 0.04)
        ratio = np.clip((l_sub + delta) / safe_luma, 0.72, 1.32)
        prop_w = np.clip((l_sub - 0.02) / 0.06, 0.0, 1.0)[:, :, None]
        sub_img = img[y0:y1]
        out_prop = sub_img * ratio[:, :, None]
        out_add = sub_img + delta[:, :, None]
        out[y0:y1] = np.clip(out_prop * prop_w + out_add * (1.0 - prop_w), 0.0, 1.0)

    return out


def convert_to_classic_bw(img: np.ndarray, profile: StyleProfileModel, intensity: float = 1.0) -> np.ndarray:
    """Czyste, klasyczne, kontrastowe czarno-białe (z opcjonalnym analogowym toe dla profili filmowych)."""
    gray = (
        profile.bw_red_weight * img[:, :, 0]
        + profile.bw_green_weight * img[:, :, 1]
        + profile.bw_blue_weight * img[:, :, 2]
    )
    bp = float(np.clip(profile.bw_black_point, 0.0, 0.05))
    gray = np.clip((gray - bp) / (1.0 - bp), 0.0, 1.0)
    # Ściśle monotoniczna krzywa S-curve (zachowuje detale w cieniach i czystość bieli bez miażdżenia czerni)
    c_bw = float(np.clip(profile.bw_contrast - 1.0, -0.35, 0.55))
    if abs(c_bw) > 1e-4:
        gray = np.clip(gray - (c_bw / (2.0 * math.pi)) * np.sin(2.0 * math.pi * gray), 0.0, 1.0)
    fade = float(np.clip(getattr(profile, "fade", 0.0) * intensity, 0.0, 0.09))
    if fade > 1e-4:
        gray = np.clip(gray + fade * np.power(1.0 - gray, 3.2), 0.0, 1.0)
    return np.stack([gray, gray, gray], axis=2)


def _resize_plane_chunk(
    small: np.ndarray,
    out_h: int,
    out_w: int,
    y0: int,
    y1: int,
) -> np.ndarray:
    """Interpoluje dwuliniowo pas [y0:y1, 0:out_w] z mniejszej płaszczyzny float32 bez alokacji pełnego bufora 24-61 MP."""
    sh, sw = small.shape[:2]
    if sh == out_h and sw == out_w:
        return small[y0:y1]
    ys = (np.arange(y0, y1, dtype=np.float32) + 0.5) * (sh / float(out_h)) - 0.5
    ys_c = np.clip(ys, 0.0, max(0.0, sh - 1.0))
    iy0 = np.floor(ys_c).astype(np.int32)
    iy1 = np.minimum(iy0 + 1, sh - 1)
    fy = (ys_c - iy0)[:, None]
    # Najpierw interpolacja pionowa tylko dla potrzebnych wierszy, potem szybki resize poziomy w C++ (OpenCV)
    interp_y = small[iy0] * (1.0 - fy) + small[iy1] * fy
    if sw == out_w:
        return interp_y.astype(np.float32, copy=False)
    return cv2.resize(interp_y, (out_w, y1 - y0), interpolation=cv2.INTER_LINEAR)


def _apply_clarity_and_bloom(
    img: np.ndarray,
    clarity: float,
    skin_mask: Optional[np.ndarray] = None,
) -> np.ndarray:
    """Mikrokontrast przestrzenny (clarity > 0, chroni skórę) lub jedwabista poświata świateł Pro-Mist (clarity < 0)."""
    if abs(clarity) <= 1e-3:
        return img
    cl = float(np.clip(clarity, -0.35, 0.35))
    h, w = img.shape[:2]
    longest = max(h, w)
    # Rozmycie w skalowanej rozdzielczości (ultra-niski RAM nawet na 61 MP i 100% niezależne od rozdzielczości!)
    work_long = min(longest, 768)
    scale = work_long / float(max(1, longest))
    if scale < 0.99:
        sw, sh = max(8, int(round(w * scale))), max(8, int(round(h * scale)))
        img_small = cv2.resize(img, (sw, sh), interpolation=cv2.INTER_AREA)
        l_small = 0.2126 * img_small[:, :, 0] + 0.7152 * img_small[:, :, 1] + 0.0722 * img_small[:, :, 2]
        sigma_s = max(2.2, work_long * 0.013)
        b_small = cv2.GaussianBlur(l_small, (0, 0), sigma_s)
    else:
        l_full = 0.2126 * img[:, :, 0] + 0.7152 * img[:, :, 1] + 0.0722 * img[:, :, 2]
        sigma = max(2.2, longest * 0.013)
        b_small = cv2.GaussianBlur(l_full, (0, 0), sigma)

    out = np.empty_like(img, dtype=np.float32)
    chunk_rows = 512
    for y0 in range(0, h, chunk_rows):
        y1 = min(h, y0 + chunk_rows)
        sub_img = img[y0:y1]
        l_sub = 0.2126 * sub_img[:, :, 0] + 0.7152 * sub_img[:, :, 1] + 0.0722 * sub_img[:, :, 2]
        b_sub = _resize_plane_chunk(b_small, h, w, y0, y1)
        if cl > 0.0:
            mid_w = 4.0 * l_sub * (1.0 - l_sub)
            guard = (1.0 - 0.75 * skin_mask[y0:y1]) if skin_mask is not None else 1.0
            delta = np.clip((l_sub - b_sub) * (cl * 0.72) * mid_w * guard, -0.14, 0.14)
        else:
            # Delikatny efekt Pro-Mist / halacja świateł (podbija miękką poświatę bez utraty ostrości oczu)
            hi_w = np.clip((b_sub - 0.48) / 0.52, 0.0, 1.0)
            delta = np.clip((b_sub - l_sub) * (abs(cl) * 0.58) * (0.20 + 0.80 * hi_w), -0.10, 0.14)
        safe_l = np.maximum(l_sub, 0.04)
        ratio = np.clip((l_sub + delta) / safe_l, 0.76, 1.28)
        prop_w = np.clip((l_sub - 0.02) / 0.06, 0.0, 1.0)[:, :, None]
        out[y0:y1] = np.clip(sub_img * ratio[:, :, None] * prop_w + (sub_img + delta[:, :, None]) * (1.0 - prop_w), 0.0, 1.0)
    return out


def _apply_vignette(img: np.ndarray, vignette: float) -> np.ndarray:
    """Delikatna optyczna winieta (ciemniejsze rogi przy <0, świetliste brzegi przy >0), chunkowana pod niski RAM."""
    if abs(vignette) <= 1e-3:
        return img
    vig = float(np.clip(vignette, -0.38, 0.25))
    h, w = img.shape[:2]
    xs = np.linspace(-1.0, 1.0, w, dtype=np.float32)
    x2 = xs * xs
    ys = np.linspace(-1.0, 1.0, h, dtype=np.float32)
    y2 = ys * ys

    out = np.empty_like(img, dtype=np.float32)
    chunk_rows = 512
    for y0 in range(0, h, chunk_rows):
        y1 = min(h, y0 + chunk_rows)
        r2 = y2[y0:y1, None] + x2[None, :]
        falloff = np.power(np.clip((r2 - 0.36) / 1.64, 0.0, 1.0), 1.45)
        mult = np.clip(1.0 + vig * falloff, 0.55, 1.25)[:, :, None]
        np.multiply(img[y0:y1], mult, out=out[y0:y1])
        np.clip(out[y0:y1], 0.0, 1.0, out=out[y0:y1])
    return out


def _apply_film_grain(img: np.ndarray, amount: float) -> np.ndarray:
    """Subtelne, organiczne i niezależne od rozdzielczości ziarno monochromatyczne (35mm / średni format, w półtonach)."""
    if amount <= 1e-3:
        return img
    amt = float(np.clip(amount, 0.0, 0.25))
    h, w = img.shape[:2]
    longest = max(h, w)
    # Fizyczna skala ziarna kliszy (~1800 komórek wzdłuż dłuższego boku na pełnej klatce):
    # spójna wizualnie między podglądem 1920px a eksportem 24–61 MP i bez alokacji pełnego bufora szumu!
    grain_long = min(int(round(longest * 0.65)), 1800)
    g_scale = grain_long / float(max(1, longest))
    gh = max(16, int(round(h * g_scale)))
    gw = max(16, int(round(w * g_scale)))
    rng = np.random.default_rng((gh * 73856093 ^ gw * 19349663) & 0xFFFFFFFF)
    base_noise = rng.standard_normal((gh, gw), dtype=np.float32)
    scale = np.float32(amt * 0.145)

    out = np.empty_like(img, dtype=np.float32)
    chunk_rows = 512
    for y0 in range(0, h, chunk_rows):
        y1 = min(h, y0 + chunk_rows)
        sub = img[y0:y1]
        luma = 0.2126 * sub[:, :, 0] + 0.7152 * sub[:, :, 1] + 0.0722 * sub[:, :, 2]
        mid_w = np.clip(4.0 * luma * (1.0 - luma), 0.12, 1.0)
        noise_chunk = _resize_plane_chunk(base_noise, h, w, y0, y1)
        delta = (noise_chunk * mid_w * scale)[:, :, None]
        np.add(sub, delta, out=out[y0:y1])
        np.clip(out[y0:y1], 0.0, 1.0, out=out[y0:y1])
    return out


def _consensus_angle(
    angles: list[float],
    weights: list[float],
    min_count: int = 3,
    min_ratio: float = 0.55,
    tol_deg: float = 0.9,
    max_std: float = 0.65,
    max_abs: float = 3.5,
) -> float:
    """Wyznacza spójny kąt z grupy linii (odrzuca przypadkowy chaos i rozbieżne krawędzie)."""
    if len(angles) < min_count:
        return 0.0
    arr_a = np.array(angles, dtype=np.float32)
    arr_w = np.array(weights, dtype=np.float32)
    median_a = float(np.median(arr_a))
    inliers = np.abs(arr_a - median_a) <= tol_deg
    n_in = int(np.sum(inliers))
    if n_in < min_count or (n_in / float(len(arr_a))) < min_ratio:
        return 0.0
    if float(np.std(arr_a[inliers])) > max_std:
        return 0.0
    weighted = float(np.sum(arr_a[inliers] * arr_w[inliers]) / np.sum(arr_w[inliers]))
    if abs(weighted) < 0.35 or abs(weighted) > max_abs:
        return 0.0
    return round(weighted, 2)


def detect_straighten_angle(img: np.ndarray) -> float:
    """Wykrywa delikatne przekrzywienie horyzontu/pionów (ściany, okna, firany) bez fałszywego przechylania perspektywy."""
    h, w = img.shape[:2]
    scale = min(1.0, 800.0 / max(h, w))
    tw, th = max(1, int(w * scale)), max(1, int(h * scale))
    small_f32 = cv2.resize(img, (tw, th), interpolation=cv2.INTER_AREA) if scale < 1.0 else img
    small = (np.clip(small_f32, 0.0, 1.0) * 255.0).astype(np.uint8)
    gray = cv2.cvtColor(small, cv2.COLOR_RGB2GRAY)
    gray = cv2.GaussianBlur(gray, (3, 3), 0)
    edges = cv2.Canny(gray, 50, 150, apertureSize=3)

    min_len = max(60, int(min(gray.shape) * 0.18))
    lines = cv2.HoughLinesP(edges, 1, np.pi / 360.0, threshold=70, minLineLength=min_len, maxLineGap=16)
    if lines is None:
        return 0.0
    lines_arr = np.asarray(lines).reshape(-1, 4)
    if len(lines_arr) < 3:
        return 0.0

    h_angles: list[float] = []
    h_weights: list[float] = []
    v_angles: list[float] = []
    v_weights: list[float] = []
    for line in lines_arr:
        x1, y1, x2, y2 = line
        dx, dy = float(x2 - x1), float(y2 - y1)
        length = math.hypot(dx, dy)
        if length < min_len:
            continue
        ang = math.degrees(math.atan2(dy, dx))
        # Blisko poziomu (-4.2..+4.2 deg)
        if abs(ang) <= 4.2:
            h_angles.append(ang)
            h_weights.append(length)
        # Blisko pionu (85.8..94.2 lub -94.2..-85.8 deg)
        elif abs(abs(ang) - 90.0) <= 4.2:
            dev = ang - 90.0 if ang > 0 else ang + 90.0
            v_angles.append(dev)
            v_weights.append(length * 1.15)

    # Gdy mamy jednocześnie linie poziome i pionowe: jeśli rozjeżdżają się > 1.2°, to jest to perspektywa ściany
    # (nie przekrzywienie aparatu!) — w takim wypadku ufamy WYŁĄCZNIE pionom architektonicznym.
    if len(v_angles) >= 2 and len(h_angles) >= 2:
        med_v = float(np.median(v_angles))
        med_h = float(np.median(h_angles))
        if abs(med_v - med_h) > 1.2:
            return _consensus_angle(v_angles, v_weights, min_count=3, min_ratio=0.60, max_std=0.60, max_abs=3.2)
        return _consensus_angle(
            v_angles + h_angles, v_weights + h_weights, min_count=3, min_ratio=0.55, max_std=0.65, max_abs=3.5
        )

    # Same piony (wnętrza, portrety z kolumnami/oknami)
    if len(v_angles) >= 3:
        return _consensus_angle(v_angles, v_weights, min_count=3, min_ratio=0.60, max_std=0.60, max_abs=3.2)

    # Same poziomy (np. horyzont w plenerze) — zaostrzone wymagania, żeby ukośna krawędź stołu/listwy nie przekrzywiła kadru
    if len(h_angles) >= 4:
        return _consensus_angle(h_angles, h_weights, min_count=4, min_ratio=0.65, max_std=0.50, max_abs=2.8)

    return 0.0


def _largest_rotated_rect(w: int, h: int, angle_deg: float) -> tuple[int, int]:
    """Zwraca wymiary największego prostokąta bez czarnych rogów po obrocie o angle_deg."""
    rad = math.radians(abs(angle_deg))
    if rad < 1e-6:
        return w, h
    width_is_longer = w >= h
    side_long, side_short = (w, h) if width_is_longer else (h, w)
    sin_a, cos_a = math.sin(rad), math.cos(rad)
    if side_short <= 2.0 * sin_a * cos_a * side_long:
        x = 0.5 * side_short
        wr, hr = (x / sin_a, x / cos_a) if width_is_longer else (x / cos_a, x / sin_a)
    else:
        cos_2a = cos_a * cos_a - sin_a * sin_a
        wr = (w * cos_a - h * sin_a) / cos_2a
        hr = (h * cos_a - w * sin_a) / cos_2a
    return max(1, int(math.floor(wr))), max(1, int(math.floor(hr)))


def _enforce_aspect_crop_with_rect(
    img: np.ndarray,
    aspect_ratio: str = "3:2",
    face_boxes_norm: Optional[list[tuple[float, float, float, float]]] = None,
    gentle_tighten: bool = False,
) -> tuple[np.ndarray, bool, tuple[int, int, int, int]]:
    """Wymusza proporcje 3:2/2:3, 4:5 (Instagram) lub 1:1 (kwadrat) z pełną ochroną twarzy ze wszystkich 4 stron."""
    h, w = img.shape[:2]
    is_vertical = h > w
    if aspect_ratio == "1:1":
        target_ratio = 1.0
    elif aspect_ratio == "4:5":
        target_ratio = (4.0 / 5.0)
    else:
        target_ratio = (2.0 / 3.0) if is_vertical else (3.0 / 2.0)
    cur_ratio = w / float(h)

    # Wyznacz bazowy maksymalny prostokąt o proporcji 3:2 / 2:3
    if cur_ratio > target_ratio:
        crop_h = h
        crop_w = int(round(h * target_ratio))
    else:
        crop_w = w
        crop_h = int(round(w / target_ratio))

    was_cropped = abs(cur_ratio - target_ratio) > 0.008

    # Opcjonalne lekkie kadrowanie (max ~6% przycięcia, tylko gdy wszystkie twarze mają bezpieczny zapas)
    cx, cy = w * 0.5, h * 0.5
    if gentle_tighten and face_boxes_norm:
        min_x = min(b[0] for b in face_boxes_norm) * w
        max_x = max(b[0] + b[2] for b in face_boxes_norm) * w
        min_y = min(b[1] for b in face_boxes_norm) * h
        max_y = max(b[1] + b[3] for b in face_boxes_norm) * h
        face_span_w = max_x - min_x
        face_span_h = max_y - min_y

        # Tylko jeśli osoby zajmują < 62% kadru i mają spory margines wokół
        if face_span_w < crop_w * 0.62 and face_span_h < crop_h * 0.62:
            cand_w = int(round(crop_w * 0.94))
            cand_h = int(round(cand_w / target_ratio))
            if cand_h <= h and cand_w <= w:
                # Wyśrodkuj delikatnie na grupie twarzy z zachowaniem zapasu nad głowami (headroom)
                target_cx = 0.5 * (min_x + max_x)
                target_cy = min_y + face_span_h * 0.65
                cx = 0.6 * cx + 0.4 * target_cx
                cy = 0.6 * cy + 0.4 * target_cy
                x0_c = max(0, min(w - cand_w, int(round(cx - cand_w * 0.5))))
                y0_c = max(0, min(h - cand_h, int(round(cy - cand_h * 0.5))))
                headroom_px = max(24.0, face_span_h * 0.25)
                if (
                    min_x >= x0_c + 12
                    and max_x <= x0_c + cand_w - 12
                    and min_y >= y0_c + headroom_px
                    and max_y <= y0_c + cand_h - 12
                ):
                    crop_w, crop_h = cand_w, cand_h
                    was_cropped = True

    x0 = max(0, min(w - crop_w, int(round(cx - crop_w * 0.5))))
    y0 = max(0, min(h - crop_h, int(round(cy - crop_h * 0.5))))

    # Twarda ochrona przed ucięciem twarzy ze wszystkich 4 stron (góra/dół/lewo/prawo)
    if face_boxes_norm:
        min_margin_y = max(16, int(round(h * 0.025)))
        min_margin_x = max(16, int(round(w * 0.025)))
        min_x_px = min(b[0] for b in face_boxes_norm) * w
        max_x_px = max(b[0] + b[2] for b in face_boxes_norm) * w
        min_y_px = min(b[1] for b in face_boxes_norm) * h
        max_y_px = max(b[1] + b[3] for b in face_boxes_norm) * h

        if crop_h < h:
            if min_y_px < y0 + min_margin_y:
                y0 = max(0, min(h - crop_h, int(round(min_y_px - min_margin_y))))
            elif max_y_px > y0 + crop_h - min_margin_y:
                y0 = max(0, min(h - crop_h, int(round(max_y_px + min_margin_y - crop_h))))
                if min_y_px < y0 + min_margin_y:
                    # Jeśli obie strony ciasne, wyśrodkuj pionowo na grupie twarzy
                    y0 = max(0, min(h - crop_h, int(round(0.5 * (min_y_px + max_y_px) - crop_h * 0.5))))

        if crop_w < w:
            if min_x_px < x0 + min_margin_x:
                x0 = max(0, min(w - crop_w, int(round(min_x_px - min_margin_x))))
            elif max_x_px > x0 + crop_w - min_margin_x:
                x0 = max(0, min(w - crop_w, int(round(max_x_px + min_margin_x - crop_w))))
                if min_x_px < x0 + min_margin_x:
                    x0 = max(0, min(w - crop_w, int(round(0.5 * (min_x_px + max_x_px) - crop_w * 0.5))))

    return img[y0 : y0 + crop_h, x0 : x0 + crop_w], was_cropped, (x0, y0, crop_w, crop_h)


def enforce_32_aspect_crop(
    img: np.ndarray,
    face_boxes_norm: Optional[list[tuple[float, float, float, float]]] = None,
    gentle_tighten: bool = False,
) -> tuple[np.ndarray, bool]:
    """Wymusza ścisłe proporcje 3:2 (poziom) lub 2:3 (pion) z ochroną twarzy/sylwetek."""
    cropped, was_cropped, _rect = _enforce_aspect_crop_with_rect(
        img, aspect_ratio="3:2", face_boxes_norm=face_boxes_norm, gentle_tighten=gentle_tighten
    )
    return cropped, was_cropped


def _transform_face_boxes_rect(
    face_boxes_norm: Optional[list[tuple[float, float, float, float]]],
    orig_w: int,
    orig_h: int,
    rx0: int,
    ry0: int,
    rw: int,
    rh: int,
    angle_deg: float = 0.0,
) -> Optional[list[tuple[float, float, float, float]]]:
    """Przelicza znormalizowane ramki twarzy po obrocie i przycięciu prostokąta."""
    if not face_boxes_norm or rw <= 0 or rh <= 0:
        return face_boxes_norm
    mat = cv2.getRotationMatrix2D((orig_w * 0.5, orig_h * 0.5), angle_deg, 1.0) if abs(angle_deg) >= 1e-4 else None
    transformed: list[tuple[float, float, float, float]] = []
    for (fx, fy, fw, fh) in face_boxes_norm:
        px = fx * orig_w
        py = fy * orig_h
        pw = fw * orig_w
        ph = fh * orig_h
        if mat is not None:
            cx, cy = px + pw * 0.5, py + ph * 0.5
            ncx = mat[0, 0] * cx + mat[0, 1] * cy + mat[0, 2]
            ncy = mat[1, 0] * cx + mat[1, 1] * cy + mat[1, 2]
            px = ncx - pw * 0.5
            py = ncy - ph * 0.5
        nx0 = max(0.0, (px - rx0) / float(rw))
        ny0 = max(0.0, (py - ry0) / float(rh))
        nx1 = min(1.0, (px + pw - rx0) / float(rw))
        ny1 = min(1.0, (py + ph - ry0) / float(rh))
        if nx1 > nx0 + 0.01 and ny1 > ny0 + 0.01:
            transformed.append((nx0, ny0, nx1 - nx0, ny1 - ny0))
    return transformed or None


def _rotate_90_and_boxes(
    img: np.ndarray,
    rotation_90: int,
    face_boxes_norm: Optional[list[tuple[float, float, float, float]]] = None,
) -> tuple[np.ndarray, Optional[list[tuple[float, float, float, float]]]]:
    rot = int(rotation_90 or 0) % 360
    if rot == 90:
        out = cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE)
        adj = [(1.0 - (y + fh), x, fh, fw) for (x, y, fw, fh) in (face_boxes_norm or [])] or None
        return out, adj
    if rot == 180:
        out = cv2.rotate(img, cv2.ROTATE_180)
        adj = [(1.0 - (x + fw), 1.0 - (y + fh), fw, fh) for (x, y, fw, fh) in (face_boxes_norm or [])] or None
        return out, adj
    if rot == 270:
        out = cv2.rotate(img, cv2.ROTATE_90_COUNTERCLOCKWISE)
        adj = [(y, 1.0 - (x + fw), fh, fw) for (x, y, fw, fh) in (face_boxes_norm or [])] or None
        return out, adj
    return img, face_boxes_norm


def _apply_text_watermark(img: np.ndarray, text: str) -> np.ndarray:
    """Nakłada dyskretny półprzezroczysty znak wodny (tryb proofing pod wybór klienta)."""
    wm = (text or "").strip()
    if not wm:
        return img
    from PIL import Image, ImageDraw, ImageFont

    h, w = img.shape[:2]
    base = Image.fromarray(np.clip(np.round(img * 255.0), 0, 255).astype(np.uint8), mode="RGB").convert("RGBA")
    overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    font_size = max(18, int(round(min(w, h) * 0.042)))
    font = None
    for cand in ("arial.ttf", "DejaVuSans.ttf", "/System/Library/Fonts/Supplemental/Arial.ttf"):
        try:
            font = ImageFont.truetype(cand, font_size)
            break
        except Exception:
            continue
    if font is None:
        font = ImageFont.load_default()

    bbox = draw.textbbox((0, 0), wm, font=font)
    tw, th = max(1, bbox[2] - bbox[0]), max(1, bbox[3] - bbox[1])
    # Delikatny znak centralny + dolny róg
    cx, cy = (w - tw) // 2, (h - th) // 2
    draw.text((cx + 2, cy + 2), wm, fill=(0, 0, 0, 48), font=font)
    draw.text((cx, cy), wm, fill=(255, 255, 255, 78), font=font)
    margin = max(16, int(min(w, h) * 0.03))
    draw.text((w - tw - margin + 1, h - th - margin + 1), wm, fill=(0, 0, 0, 75), font=font)
    draw.text((w - tw - margin, h - th - margin), wm, fill=(255, 255, 255, 130), font=font)

    composited = Image.alpha_composite(base, overlay).convert("RGB")
    return np.asarray(composited, dtype=np.float32) / 255.0


def _straighten_and_crop_internal(
    img: np.ndarray,
    crop_mode: CropMode,
    face_boxes_norm: Optional[list[tuple[float, float, float, float]]] = None,
    rotation_90: int = 0,
    user_straighten_override: float = 0.0,
    aspect_ratio: str = "3:2",
) -> tuple[np.ndarray, float, bool, Optional[list[tuple[float, float, float, float]]]]:
    out, adj_faces = _rotate_90_and_boxes(img, rotation_90, face_boxes_norm)
    if crop_mode == CropMode.NONE and abs(user_straighten_override) < 0.05 and aspect_ratio == "3:2":
        return out, 0.0, (int(rotation_90 or 0) % 360 != 0), adj_faces

    auto_angle = detect_straighten_angle(out) if crop_mode != CropMode.NONE else 0.0
    angle = round(float(np.clip(auto_angle + float(user_straighten_override or 0.0), -12.0, 12.0)), 2)
    if abs(angle) >= 0.35:
        h, w = out.shape[:2]
        mat = cv2.getRotationMatrix2D((w * 0.5, h * 0.5), angle, 1.0)
        # INTER_LANCZOS4 zachowuje pełną ostrość detali (zero rozmazania po prostowaniu!)
        rotated = cv2.warpAffine(out, mat, (w, h), flags=cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_REFLECT_101)
        rotated = np.clip(rotated, 0.0, 1.0)
        rw, rh = _largest_rotated_rect(w, h, angle)
        rx0 = (w - rw) // 2
        ry0 = (h - rh) // 2
        out = rotated[ry0 : ry0 + rh, rx0 : rx0 + rw]
        adj_faces = _transform_face_boxes_rect(adj_faces, w, h, rx0, ry0, rw, rh, angle_deg=angle)

    h_pre, w_pre = out.shape[:2]
    if crop_mode != CropMode.NONE or aspect_ratio != "3:2":
        out, cropped, (cx0, cy0, cw, ch) = _enforce_aspect_crop_with_rect(
            out,
            aspect_ratio=aspect_ratio or "3:2",
            face_boxes_norm=adj_faces,
            gentle_tighten=(crop_mode == CropMode.SMART_CROP_32 and aspect_ratio == "3:2"),
        )
        if adj_faces and (ch != h_pre or cw != w_pre or cx0 != 0 or cy0 != 0):
            adj_faces = _transform_face_boxes_rect(adj_faces, w_pre, h_pre, cx0, cy0, cw, ch, angle_deg=0.0)
    else:
        cropped = False
    return out, angle, cropped or abs(angle) >= 0.35 or (int(rotation_90 or 0) % 360 != 0), adj_faces


def straighten_and_crop(
    img: np.ndarray,
    crop_mode: CropMode,
    face_boxes_norm: Optional[list[tuple[float, float, float, float]]] = None,
) -> tuple[np.ndarray, float, bool]:
    """Prostuje horyzont/piony i wymusza ścisłe proporcje 3:2 / 2:3 zgodnie z trybem."""
    out, angle, was_cropped, _ = _straighten_and_crop_internal(img, crop_mode, face_boxes_norm)
    return out, angle, was_cropped


class PhotoEditor:
    """Główny edytor zdjęć wykorzystujący profil stylu (z opcjonalnym cache 3D LUT)."""

    def __init__(self, profile: StyleProfileModel):
        self.profile = profile
        self._lut: Optional[np.ndarray] = None
        if profile.lut_path:
            self._lut = load_cube_lut(Path(profile.lut_path))

    def process_image(
        self,
        img_f32: np.ndarray,
        intensity: float = 0.75,
        crop_mode: CropMode = CropMode.STRAIGHTEN_ONLY,
        is_bw: bool = False,
        face_boxes_norm: Optional[list[tuple[float, float, float, float]]] = None,
        user_ev_override: float = 0.0,
        denoise_strength: float = 0.5,
        iso: Optional[int] = None,
        user_temp_override: float = 0.0,
        user_tint_override: float = 0.0,
        user_highlights_override: float = 0.0,
        user_shadows_override: float = 0.0,
        user_contrast_override: float = 0.0,
        rotation_90: int = 0,
        user_straighten_override: float = 0.0,
        aspect_ratio: str = "3:2",
        watermark_text: Optional[str] = None,
    ) -> tuple[np.ndarray, EditTelemetry]:
        """Wykonuje pełną lekką obróbkę obrazu float32 RGB [0..1] i zwraca (wynik_f32, telemetria)."""
        effective_bw = bool(is_bw or self.profile.force_bw)
        tele = EditTelemetry(is_bw=effective_bw)
        out = np.clip(img_f32, 0.0, 1.0)

        # 1. Obrót 90°, bezpieczne prostowanie (Lanczos4) i blokada proporcji (3:2 / 4:5 / 1:1)
        out, angle, was_cropped, adj_faces = _straighten_and_crop_internal(
            out,
            crop_mode=crop_mode,
            face_boxes_norm=face_boxes_norm,
            rotation_90=rotation_90,
            user_straighten_override=user_straighten_override,
            aspect_ratio=aspect_ratio,
        )
        tele.straighten_angle = angle
        tele.was_cropped = was_cropped

        # 2. Adaptacyjny balans bieli per-scena (+ ewentualne ręczne Temp / Tint)
        out, temp_shift, tint_shift = _adaptive_white_balance(
            out,
            self.profile,
            intensity,
            user_temp_override=user_temp_override,
            user_tint_override=user_tint_override,
        )
        tele.wb_temp_shift = temp_shift
        tele.wb_tint_shift = tint_shift

        # 3. Adaptacyjna ekspozycja + gładka C1 ochrona bieli + czyste czernie (+ ręczne Światła/Cienie/Kontrast)
        out, ev = _adaptive_exposure_and_tone(
            out,
            self.profile,
            intensity,
            face_boxes_norm=adj_faces,
            user_ev_override=user_ev_override,
            user_highlights_override=user_highlights_override,
            user_shadows_override=user_shadows_override,
            user_contrast_override=user_contrast_override,
            apply_fade=not effective_bw,
        )
        tele.exposure_adj_ev = ev

        # 4. Opcjonalny 3D LUT skalibrowany z paczki wzorcowej
        if self._lut is not None and not effective_bw:
            out = apply_3d_lut(out, self._lut, strength=0.35 * intensity)

        # Jednorazowe wyznaczenie maski skóry (używane w odszumianiu, kolorze oraz ochronie skóry przy wyostrzaniu)
        skin_mask = (
            _skin_mask(out)
            if (not effective_bw and self.profile.skin_protection > 0.05)
            else None
        )

        # 5. Adaptacyjne odszumianie chrominancji + cieni Guided Filter (zero rozmazania krawędzi)
        if denoise_strength > 0.01:
            out = _denoise_photo(out, strength=denoise_strength, iso=iso, skin_mask=skin_mask)

        # 6. Subtelne dopieszczenie kolorów (100% float32) lub konwersja do klasycznego B&W
        if effective_bw:
            out = convert_to_classic_bw(out, self.profile, intensity=intensity)
        else:
            out = _color_polish(out, self.profile, intensity, skin_mask=skin_mask)

        # 7. Mikrokontrast przestrzenny (clarity) lub jedwabista poświata świateł (Pro-Mist)
        clarity_val = float(getattr(self.profile, "clarity", 0.0)) * intensity
        if abs(clarity_val) > 1e-3:
            out = _apply_clarity_and_bloom(out, clarity_val, skin_mask=skin_mask)

        # 8. Dwustopniowa, bez-halowa ostrość luminancji (detal RAW + subtelny mikrokontrast)
        sharp_strength = self.profile.sharpen_amount * (max(0.45, intensity) if intensity > 1e-3 else 0.0)
        out = _luminance_sharpen(out, sharp_strength, skin_mask=skin_mask)

        # 9. Opcjonalna subtelna winieta optyczna oraz organiczne ziarno kliszy (wyłącznie dla wybranych profili)
        vig_val = float(getattr(self.profile, "vignette", 0.0)) * intensity
        if abs(vig_val) > 1e-3:
            out = _apply_vignette(out, vig_val)

        grain_val = float(getattr(self.profile, "grain", 0.0)) * intensity
        if grain_val > 1e-3:
            out = _apply_film_grain(out, grain_val)

        # 10. Opcjonalny znak wodny (tryb proofing do wyboru klienta)
        if watermark_text and watermark_text.strip():
            out = _apply_text_watermark(out, watermark_text)

        return np.clip(out, 0.0, 1.0), tele
