"""3-etapowy silnik AI Culling zaprojektowany specjalnie pod reportaż (śluby, chrzciny, imprezy).

Etap 1: Analiza techniczna każdego ujęcia (ostrość na twarzach/oczach, wykrywanie mrugnięć,
        ocena ekspozycji, uśmiech/wyraz twarzy, deskryptory wizualne).
Etap 2: Grupowanie serii (bursts) i duplikatów -> wybór 1 najlepszej klatki z serii.
Etap 3: Segmentacja czasowa/sceniczna reportażu (EXIF + zmiana scenerii) i proporcjonalny
        dobór docelowej liczby N najlepszych zdjęć (np. 135) + dobór kadrów Auto B&W.
"""

from __future__ import annotations

import logging
import math
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Optional

import cv2
import numpy as np

from .models import JobConfig, PhotoItem
from .raw_io import (
    compute_photo_id,
    encode_hq_jpeg_bytes,
    is_raw_file,
    load_fast_preview_rgb,
    natural_sort_key,
    resize_max_dim,
)

logger = logging.getLogger(__name__)


# Opcjonalny MediaPipe FaceMesh dla jeszcze dokładniejszej detekcji zamkniętych oczu (EAR)
try:
    import mediapipe as mp  # type: ignore

    _HAS_MEDIAPIPE = hasattr(mp, "solutions") and hasattr(mp.solutions, "face_mesh")
except Exception:
    _HAS_MEDIAPIPE = False


_THREAD_LOCAL = threading.local()
_YUNET_MODEL_PATH = Path(__file__).resolve().parent / "assets" / "face_detection_yunet_2023mar.onnx"


def _get_thread_yunet() -> Optional[Any]:
    """Zwraca wątkowy detektor twarzy i 5 punktów orientacyjnych OpenCV YuNet (działa w OpenCV 4.x i 5.x)."""
    if getattr(_THREAD_LOCAL, "yunet_checked", False):
        return getattr(_THREAD_LOCAL, "yunet", None)
    _THREAD_LOCAL.yunet_checked = True
    det = None
    if hasattr(cv2, "FaceDetectorYN") and _YUNET_MODEL_PATH.exists():
        try:
            det = cv2.FaceDetectorYN.create(
                str(_YUNET_MODEL_PATH),
                "",
                (640, 480),
                0.81,  # wysoki próg eliminuje fałszywe detekcje (złote balony, reflektory, wzory tła)
                0.30,
                5000,
            )
        except Exception as exc:
            logger.warning("Nie udało się zainicjować OpenCV FaceDetectorYN (YuNet): %s", exc)
            det = None
    _THREAD_LOCAL.yunet = det
    return det


def _load_cascade(filename: str) -> Optional[Any]:
    if not hasattr(cv2, "CascadeClassifier"):
        return None
    try:
        path = str(Path(cv2.data.haarcascades) / filename)
        clf = cv2.CascadeClassifier(path)
        if clf.empty():
            return None
        return clf
    except Exception:
        return None


def _get_thread_cascades() -> tuple[Optional[Any], Optional[Any], Optional[Any], Optional[Any]]:
    cascades = getattr(_THREAD_LOCAL, "cascades", None)
    if cascades is None:
        cascades = (
            _load_cascade("haarcascade_frontalface_default.xml"),
            _load_cascade("haarcascade_eye.xml"),
            _load_cascade("haarcascade_eye_tree_eyeglasses.xml"),
            _load_cascade("haarcascade_smile.xml"),
        )
        _THREAD_LOCAL.cascades = cascades
    return cascades


@dataclass
class PhotoAnalysis:
    item: PhotoItem
    dhash: np.ndarray
    phash: np.ndarray
    hsv_hist: np.ndarray
    bw_suitability: float = 0.0
    luma_std: float = 0.0
    color_cast_strength: float = 0.0
    face_boxes: list[tuple[int, int, int, int]] = field(default_factory=list)


def compute_dhash(gray: np.ndarray, hash_size: int = 8) -> np.ndarray:
    resized = cv2.resize(gray, (hash_size + 1, hash_size), interpolation=cv2.INTER_AREA)
    diff = resized[:, 1:] > resized[:, :-1]
    return diff.flatten().astype(np.uint8)


def compute_phash(gray: np.ndarray, hash_size: int = 8) -> np.ndarray:
    resized = cv2.resize(gray, (32, 32), interpolation=cv2.INTER_AREA).astype(np.float32)
    dct = cv2.dct(resized)
    dct_low = dct[:hash_size, :hash_size].flatten()
    median = float(np.median(dct_low[1:]))
    return (dct_low > median).astype(np.uint8)


def hamming_distance(a: np.ndarray, b: np.ndarray) -> int:
    return int(np.count_nonzero(a != b))


def compute_spatial_hsv_hist(rgb: np.ndarray) -> np.ndarray:
    """Deskryptor kolorystyczno-przestrzenny (siatka 2x2) do wykrywania zmian scen/światła."""
    small = cv2.resize(rgb, (160, 120), interpolation=cv2.INTER_AREA)
    hsv = cv2.cvtColor(small, cv2.COLOR_RGB2HSV)
    h, w = hsv.shape[:2]
    parts = []
    for r in range(2):
        for c in range(2):
            patch = hsv[r * h // 2 : (r + 1) * h // 2, c * w // 2 : (c + 1) * w // 2]
            hist = cv2.calcHist([patch], [0, 1, 2], None, [8, 4, 4], [0, 180, 0, 256, 0, 256])
            parts.append(hist.flatten())
    vec = np.concatenate(parts).astype(np.float32)
    norm = float(np.linalg.norm(vec))
    return vec / norm if norm > 1e-6 else vec


def _sharpness_metric(gray_roi: np.ndarray) -> float:
    """Łączona metryka ostrości: Laplacian + Tenengrad (Sobel), odporna na wielkość ROI."""
    if gray_roi.size < 64:
        return 0.0
    lap_var = float(cv2.Laplacian(gray_roi, cv2.CV_64F).var())
    gx = cv2.Sobel(gray_roi, cv2.CV_64F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray_roi, cv2.CV_64F, 0, 1, ksize=3)
    tenengrad = float(np.mean(gx * gx + gy * gy))
    # Normalizacja logarytmiczna do wygodnej skali 0..100
    combined = 0.55 * math.log1p(max(0.0, lap_var)) + 0.45 * math.log1p(max(0.0, tenengrad))
    return float(np.clip((combined - 2.0) * 14.0, 0.0, 100.0))


def _detect_faces_yunet(
    rgb: np.ndarray,
    yunet: Any,
) -> list[tuple[int, int, int, int, float, float, float, float, float, float, float, float, float]]:
    """Wykrywa twarze i 5 punktów orientacyjnych (oczy, nos, kąciki ust) za pomocą OpenCV YuNet."""
    h, w = rgb.shape[:2]
    if h < 48 or w < 48:
        return []
    try:
        yunet.setInputSize((w, h))
        bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
        _, raw_faces = yunet.detect(bgr)
    except Exception as exc:
        logger.debug("Błąd detekcji YuNet: %s", exc)
        return []

    if raw_faces is None or len(raw_faces) == 0:
        return []

    min_face = max(24, min(w, h) // 24)
    results: list[tuple[int, int, int, int, float, float, float, float, float, float, float, float, float]] = []
    for row in raw_faces:
        fx, fy, fw, fh = int(round(float(row[0]))), int(round(float(row[1]))), int(round(float(row[2]))), int(round(float(row[3])))
        score = float(row[14])
        if fw < min_face or fh < min_face:
            continue
        # Przytnij ramkę do granic obrazu i upewnij się, że widoczna część twarzy jest sensowna
        x0, y0 = max(0, fx), max(0, fy)
        x1, y1 = min(w, fx + fw), min(h, fy + fh)
        cw, ch = x1 - x0, y1 - y0
        if cw < min_face * 0.7 or ch < min_face * 0.7:
            continue
        lx, ly = float(row[4]), float(row[5])
        rx, ry = float(row[6]), float(row[7])
        ml_x, ml_y = float(row[10]), float(row[11])
        mr_x, mr_y = float(row[12]), float(row[13])
        # Odrzuć przycięte krawędzią lub zniekształcone fałszywe detekcje bez widocznych oczu w kadrze
        if not (0 <= lx < w and 0 <= ly < h and 0 <= rx < w and 0 <= ry < h):
            continue
        results.append((x0, y0, cw, ch, lx, ly, rx, ry, ml_x, ml_y, mr_x, mr_y, score))

    # Sortuj od najważniejszej/największej twarzy
    results.sort(key=lambda r: r[12] * math.sqrt(max(1, r[2] * r[3])), reverse=True)
    return results


def _eye_patch_openness(
    gray: np.ndarray,
    ex: float,
    ey: float,
    iod: float,
    face_range: float,
    ux: float = 1.0,
    uy: float = 0.0,
) -> Optional[float]:
    """Ocenia otwarcie pojedynczego oka (0..1) niezależnie od przechylenia głowy (inwariantne obrotowo)."""
    rad = max(6, int(round(iod * 0.22)))
    h, w = gray.shape[:2]
    x0, x1 = max(0, int(round(ex)) - rad), min(w, int(round(ex)) + rad + 1)
    y0, y1 = max(0, int(round(ey)) - rad), min(h, int(round(ey)) + rad + 1)
    patch = gray[y0:y1, x0:x1]
    if patch.shape[0] < 8 or patch.shape[1] < 8:
        return None

    norm = cv2.resize(patch, (28, 28), interpolation=cv2.INTER_CUBIC).astype(np.float32)
    center = norm[8:20, 8:20]
    p10 = float(np.percentile(norm, 10))
    p90 = float(np.percentile(norm, 90))
    if p90 < 52.0:
        # Zbyt ciemny cień / światło klubowe — nie oceniaj mrugnięcia po samej luminancji
        return None
    c_p15 = float(np.percentile(center, 15))

    # Kontrast oka znormalizowany względem dynamiki całej twarzy (odporny na ciemne światło klubowe/LED)
    rel_contrast = (p90 - p10) / max(32.0, face_range * 0.65)
    dark_depth = (p90 - c_p15) / max(24.0, p90)

    gx = cv2.Sobel(norm, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(norm, cv2.CV_32F, 0, 1, ksize=3)
    # Rzut gradientów wzdłuż osi oczu (krawędzie tęczówki) i prostopadle (linia powieki) — działa dla głów przechylonych 45°!
    g_along = np.abs(gx * ux + gy * uy)
    g_across = np.abs(-gx * uy + gy * ux)
    along_m = float(np.mean(g_along[6:22, 6:22]))
    across_m = float(np.mean(g_across[6:22, 6:22]))
    iso_ratio = along_m / max(1.0, across_m)

    # Otwarte oko: ciemna źrenica (dark_depth), lokalny kontrast oraz silny gradient wzdłuż osi oka (tęczówka)
    raw_score = min(1.0, rel_contrast) * min(1.0, dark_depth / 0.42) * min(1.0, iso_ratio / 0.62)
    return float(np.clip(raw_score, 0.0, 1.0))


def _evaluate_faces_yunet(
    gray: np.ndarray,
    dets: list[tuple[int, int, int, int, float, float, float, float, float, float, float, float, float]],
) -> tuple[float, float, float]:
    """Zwraca (eyes_open_score 0..1, face_sharpness 0..100, smile_bonus 0..5) na bazie punktów YuNet.

    Uwzględnia płytką głębię ostrości (np. 85mm f/1.4): ostrość i mrugnięcia oceniane są na
    ostrych twarzach pierwszoplanowych, aby rozmyci goście w tle (bokeh) nie zaniżali idealnego portretu.
    """
    if not dets:
        return 1.0, 0.0, 0.0

    img_h, img_w = gray.shape[:2]
    per_face: list[tuple[float, Optional[float], bool]] = []

    for (x, y, fw, fh, lx, ly, rx, ry, ml_x, ml_y, mr_x, mr_y, _score) in dets:
        face_roi = gray[y : y + fh, x : x + fw]
        if face_roi.size < 256:
            continue

        iod = math.hypot(rx - lx, ry - ly)
        # Precyzyjny pas wokół obu wykrytych oczu
        eye_y_mid = 0.5 * (ly + ry)
        band_h = max(14.0, iod * 0.55, fh * 0.28)
        band_x0 = max(0, int(round(min(lx, rx) - iod * 0.35)))
        band_x1 = min(img_w, int(round(max(lx, rx) + iod * 0.35)))
        band_y0 = max(0, int(round(eye_y_mid - band_h * 0.55)))
        band_y1 = min(img_h, int(round(eye_y_mid + band_h * 0.55)))
        eye_band = gray[band_y0:band_y1, band_x0:band_x1]
        if eye_band.size < 64:
            eye_band = face_roi[int(fh * 0.14) : max(16, int(fh * 0.58)), :]

        if eye_band.size >= 64:
            eb_h, eb_w = eye_band.shape[:2]
            if eb_w > 160:
                norm_eye_band = cv2.resize(
                    eye_band,
                    (160, max(24, int(round(eb_h * (160.0 / eb_w))))),
                    interpolation=cv2.INTER_AREA,
                )
            else:
                norm_eye_band = eye_band
            f_sharp = _sharpness_metric(norm_eye_band)
        else:
            f_sharp = 0.0

        # Ocena otwarcia oczu wyłącznie dla dostatecznie dużych, frontalnych (iod/fw >= 0.34, nie profili 3/4!)
        # i nieprzechylonych mocno (±24°) twarzy, by wyeliminować fałszywe odrzucenia w ciemnym świetle i profilach
        eye_open: Optional[float] = None
        if fh >= 64 and iod >= max(22.0, fw * 0.34):
            ux = (rx - lx) / iod
            uy = (ry - ly) / iod
            if abs(uy) <= 0.41:
                face_range = float(np.percentile(face_roi, 95) - np.percentile(face_roi, 5))
                o_l = _eye_patch_openness(gray, lx, ly, iod, face_range, ux=ux, uy=uy)
                o_r = _eye_patch_openness(gray, rx, ry, iod, face_range, ux=ux, uy=uy)
                if o_l is not None and o_r is not None:
                    # Bierzemy wyższe z oczu w proporcji 0.65/0.35, żeby lekki obrót głowy (3/4) nie fałszował mrugnięcia
                    eye_open = 0.65 * max(o_l, o_r) + 0.35 * min(o_l, o_r)

        # Subtelna detekcja uśmiechu z geometrii ust i kontrastu zębów
        has_smile = False
        if iod >= 16.0:
            mouth_w = math.hypot(mr_x - ml_x, mr_y - ml_y)
            if mouth_w / iod >= 0.88:
                mx0 = max(0, int(round(min(ml_x, mr_x))))
                mx1 = min(img_w, int(round(max(ml_x, mr_x))))
                my_c = 0.5 * (ml_y + mr_y)
                my0 = max(0, int(round(my_c - iod * 0.14)))
                my1 = min(img_h, int(round(my_c + iod * 0.18)))
                mouth_roi = gray[my0:my1, mx0:mx1]
                if mouth_roi.size >= 40:
                    m_contrast = float(np.percentile(mouth_roi, 92) - np.percentile(mouth_roi, 15))
                    if m_contrast > 48.0:
                        has_smile = True

        per_face.append((f_sharp, eye_open, has_smile))

    if not per_face:
        return 1.0, 0.0, 0.0

    # Wybierz twarze w płaszczyźnie ostrości (min. 65% najostrzejszej twarzy), ignorując bokeh w tle
    max_sharp = max(p[0] for p in per_face)
    in_focus = [p for p in per_face if p[0] >= max(12.0, max_sharp * 0.65)] or per_face
    face_sharp = float(np.mean([p[0] for p in in_focus]))

    open_scores = [p[1] for p in in_focus if p[1] is not None and p[0] >= 20.0]
    if not open_scores:
        eyes_open = 1.0
    elif len(open_scores) <= 2:
        eyes_open = float(min(open_scores))
    else:
        eyes_open = float(0.6 * np.mean(open_scores) + 0.4 * min(open_scores))

    smile_bonus = 5.0 if any(p[2] for p in in_focus) else 0.0
    return eyes_open, face_sharp, smile_bonus


def _estimate_eye_openness_opencv(
    gray: np.ndarray,
    faces: list[tuple[int, int, int, int]],
    eye_clf: Optional[Any],
    eye_glass_clf: Optional[Any],
) -> tuple[float, float]:
    """Fallback OpenCV 4.x Haar: zwraca (eyes_open_score 0..1, face_sharpness 0..100)."""
    if not faces:
        return 1.0, 0.0

    sharp_scores: list[float] = []
    open_scores: list[float] = []
    img_h, img_w = gray.shape[:2]

    for (x, y, w, h) in faces:
        x0, y0 = max(0, x), max(0, y)
        x1, y1 = min(img_w, x + w), min(img_h, y + h)
        face_roi = gray[y0:y1, x0:x1]
        if face_roi.size < 400:
            continue

        # Ostrość górnej połowy twarzy (strefa oczu)
        upper_h = max(16, int(face_roi.shape[0] * 0.58))
        eye_band = face_roi[int(face_roi.shape[0] * 0.14) : upper_h, :]
        if eye_band.size >= 64:
            # Przeskaluj do stałej szerokości, by porównywać portrety i średnie plany sprawiedliwie
            norm_eye_band = cv2.resize(eye_band, (160, 72), interpolation=cv2.INTER_AREA)
            sharp_scores.append(_sharpness_metric(norm_eye_band))

        # Detekcja otwartych oczu jest miarodajna tylko dla wystarczająco dużych twarzy
        if h < 64:
            open_scores.append(0.9)
            continue

        eyes_found = 0
        if eye_clf is not None:
            eyes = eye_clf.detectMultiScale(
                eye_band, scaleFactor=1.1, minNeighbors=4, minSize=(max(12, w // 10), max(8, h // 14))
            )
            eyes_found = max(eyes_found, len(eyes))
        if eyes_found < 2 and eye_glass_clf is not None:
            eyes_g = eye_glass_clf.detectMultiScale(
                eye_band, scaleFactor=1.1, minNeighbors=3, minSize=(max(12, w // 10), max(8, h // 14))
            )
            eyes_found = max(eyes_found, len(eyes_g))

        if eyes_found >= 2:
            open_scores.append(1.0)
        elif eyes_found == 1:
            open_scores.append(0.75)
        else:
            # Dodatkowa heurystyka: ciemna źrenica vs białkówka w strefie oczu (odróżnia profil/okulary od mrugnięcia)
            p10 = float(np.percentile(eye_band, 10))
            p90 = float(np.percentile(eye_band, 90))
            local_contrast = p90 - p10
            open_scores.append(0.55 if local_contrast > 65 else 0.22)

    avg_sharp = float(np.mean(sharp_scores)) if sharp_scores else 0.0
    # Przy grupowych zdjęciach liczy się najgorsze mrugnięcie, ale łagodniej przy dużych grupach
    if not open_scores:
        return 1.0, avg_sharp
    if len(open_scores) <= 2:
        return float(min(open_scores)), avg_sharp
    return float(0.6 * np.mean(open_scores) + 0.4 * min(open_scores)), avg_sharp


def _exposure_usability(rgb: np.ndarray) -> tuple[float, float, float]:
    """Ocenia ekspozycję (0..100), kontrast (std luminancji) oraz siłę zafarbu (color cast)."""
    luma = 0.2126 * rgb[:, :, 0] + 0.7152 * rgb[:, :, 1] + 0.0722 * rgb[:, :, 2]
    mean_l = float(np.mean(luma)) / 255.0
    std_l = float(np.std(luma)) / 255.0
    pct_clipped_hi = float(np.mean(luma > 250))
    pct_clipped_lo = float(np.mean(luma < 6))

    # Idealna średnia luminancja 0.28..0.72 (dla ślubów z białą suknią dopuszczamy jasno)
    dist_center = abs(mean_l - 0.50)
    base = 100.0 - max(0.0, dist_center - 0.16) * 170.0
    base -= max(0.0, pct_clipped_hi - 0.14) * 180.0
    base -= max(0.0, pct_clipped_lo - 0.25) * 140.0
    # Bonus za bogaty zakres tonalny (nie całkiem płaskie/szare)
    base += min(12.0, std_l * 45.0)
    score = float(np.clip(base, 0.0, 100.0))

    # Szacunek zafarbu kolorowego (np. fioletowe/niebieskie LED-y na sali tanecznej)
    lab = cv2.cvtColor(cv2.resize(rgb, (160, 120)), cv2.COLOR_RGB2LAB).astype(np.float32)
    a_shift = abs(float(np.mean(lab[:, :, 1])) - 128.0)
    b_shift = abs(float(np.mean(lab[:, :, 2])) - 128.0)
    color_cast = math.hypot(a_shift, b_shift)
    return score, std_l, color_cast


def _analyze_single_photo(
    path: Path,
    preview_cache_dir: Optional[Path] = None,
) -> PhotoAnalysis:
    # Każdy wątek ma własny detektor YuNet (OpenCV 4.x/5.x) lub awaryjnie Haar cascades (OpenCV 4.x)
    yunet = _get_thread_yunet()

    rgb, meta = load_fast_preview_rgb(path, max_dim=1024)
    h, w = rgb.shape[:2]
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)

    # Zapisz ostrą miniaturkę oryginału HiDPI (800px, 4:4:4 sRGB ICC) do paska i siatki
    photo_id = compute_photo_id(path)
    if preview_cache_dir is not None:
        thumb_path = preview_cache_dir / f"{photo_id}_orig.jpg"
        if not thumb_path.exists():
            thumb_rgb = resize_max_dim(rgb, 800)
            thumb_path.write_bytes(encode_hq_jpeg_bytes(thumb_rgb, quality=88, subsampling=0))

    # Ostrość globalna (na znormalizowanym rozmiarze 768px dla spójności między aparatami)
    scale_s = min(1.0, 768.0 / max(h, w))
    gray_std = cv2.resize(gray, (max(1, int(w * scale_s)), max(1, int(h * scale_s))), interpolation=cv2.INTER_AREA)
    global_sharp = _sharpness_metric(gray_std)

    # Detekcja twarzy, ostrości na oczach, mrugnięć i uśmiechu
    faces_list: list[tuple[int, int, int, int]] = []
    smile_bonus = 0.0
    if yunet is not None:
        yunet_dets = _detect_faces_yunet(rgb, yunet)
        faces_list = [(d[0], d[1], d[2], d[3]) for d in yunet_dets]
        eyes_open, face_sharp, smile_bonus = _evaluate_faces_yunet(gray, yunet_dets)
    else:
        face_clf, eye_clf, eye_glass_clf, smile_clf = _get_thread_cascades()
        if face_clf is not None:
            raw_faces = face_clf.detectMultiScale(
                gray,
                scaleFactor=1.12,
                minNeighbors=5,
                minSize=(max(36, min(w, h) // 18), max(36, min(w, h) // 18)),
            )
            faces_list = [(int(x), int(y), int(fw), int(fh)) for (x, y, fw, fh) in raw_faces]
        eyes_open, face_sharp = _estimate_eye_openness_opencv(gray, faces_list, eye_clf, eye_glass_clf)
        if faces_list and smile_clf is not None:
            for (x, y, fw, fh) in faces_list[:3]:
                lower = gray[y + fh // 2 : y + fh, x : x + fw]
                if lower.size >= 400:
                    smiles = smile_clf.detectMultiScale(lower, scaleFactor=1.4, minNeighbors=18, minSize=(fw // 4, fh // 8))
                    if len(smiles) > 0:
                        smile_bonus = 5.0
                        break

    if faces_list and face_sharp > 0:
        sharpness = 0.70 * face_sharp + 0.30 * global_sharp
    else:
        sharpness = global_sharp

    exp_score, luma_std, color_cast = _exposure_usability(rgb)

    # Kompozycja / wynik końcowy 0..100
    face_presence_bonus = 4.0 if 1 <= len(faces_list) <= 4 else (2.0 if len(faces_list) > 4 else 0.0)
    overall = (
        0.52 * sharpness
        + 0.24 * exp_score
        + 0.18 * (eyes_open * 100.0)
        + face_presence_bonus
        + smile_bonus
    )
    overall = float(np.clip(overall, 0.0, 100.0))

    # Przydatność pod klasyczne B&W:
    # Wysoki kontrast lub silny zafarb dyskotekowych LED-ów, 1-2 osoby (emocjonalny kadr),
    # NIGDY zdjęcia grupowe (>= 3 twarze)!
    if len(faces_list) >= 3:
        bw_suit = 0.0
    else:
        bw_suit = (
            luma_std * 100.0
            + min(30.0, color_cast * 1.4)
            + (12.0 if 1 <= len(faces_list) <= 2 else 0.0)
            + (4.0 if smile_bonus > 0 else 0.0)
        )

    norm_faces = [
        [
            round(max(0.0, min(1.0, fx / float(max(1, w)))), 4),
            round(max(0.0, min(1.0, fy / float(max(1, h)))), 4),
            round(max(0.0, min(1.0, fw / float(max(1, w)))), 4),
            round(max(0.0, min(1.0, fh / float(max(1, h)))), 4),
        ]
        for (fx, fy, fw, fh) in faces_list
    ]
    item = PhotoItem(
        photo_id=photo_id,
        filename=path.name,
        filepath=str(path),
        is_raw=is_raw_file(path),
        timestamp=meta.get("timestamp"),
        timestamp_str=meta.get("timestamp_str"),
        width=w,
        height=h,
        orientation="vertical" if h > w else "horizontal",
        source_folder=str(path.parent),
        camera_model=str(meta.get("camera_model") or "").strip(),
        camera_serial=str(meta.get("camera_serial") or "").strip(),
        iso=meta.get("iso"),
        focal_length=meta.get("focal_length"),
        aperture=meta.get("aperture"),
        shutter_speed=meta.get("shutter_speed"),
        lens_model=str(meta.get("lens_model") or "").strip(),
        adjusted_datetime_raw=meta.get("datetime_original_raw"),
        face_count=len(faces_list),
        face_boxes_norm=norm_faces,
        eyes_open_score=round(eyes_open, 3),
        sharpness_score=round(sharpness, 1),
        exposure_score=round(exp_score, 1),
        overall_score=round(overall, 1),
    )

    return PhotoAnalysis(
        item=item,
        dhash=compute_dhash(gray),
        phash=compute_phash(gray),
        hsv_hist=compute_spatial_hsv_hist(rgb),
        bw_suitability=bw_suit,
        luma_std=luma_std,
        color_cast_strength=color_cast,
        face_boxes=faces_list,
    )


def _cosine_sim(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.dot(a, b))


def _assign_burst_groups(analyses: list[PhotoAnalysis]) -> None:
    """Grupuje serie (bursts) i bliskie duplikaty na podstawie czasu EXIF + pHash/dHash + HSV."""
    if not analyses:
        return

    current_group = 0
    analyses[0].item.burst_group_id = current_group
    group_anchor = analyses[0]

    for i in range(1, len(analyses)):
        curr = analyses[i]
        prev = analyses[i - 1]
        t_prev = prev.item.timestamp or 0.0
        t_curr = curr.item.timestamp or 0.0
        dt = abs(t_curr - t_prev)

        d_dist_prev = hamming_distance(curr.dhash, prev.dhash)
        p_dist_prev = hamming_distance(curr.phash, prev.phash)
        d_dist_anch = hamming_distance(curr.dhash, group_anchor.dhash)
        sim_prev = _cosine_sim(curr.hsv_hist, prev.hsv_hist)

        same_orientation = curr.item.orientation == prev.item.orientation
        # Seria: bliskie ujęcia w czasie i bardzo podobne kadry
        is_same_burst = False
        if same_orientation and dt <= 25.0:
            if (d_dist_prev <= 12 and p_dist_prev <= 14) or (d_dist_anch <= 10 and sim_prev >= 0.84):
                is_same_burst = True
            elif dt <= 5.0 and sim_prev >= 0.90 and d_dist_prev <= 18:
                is_same_burst = True
        elif same_orientation and d_dist_prev <= 8 and p_dist_prev <= 8 and sim_prev >= 0.92:
            # Nawet bez dokładnego EXIF (np. pliki o tym samym mtime) wykryj prawie identyczne ujęcia
            is_same_burst = True

        if is_same_burst:
            curr.item.burst_group_id = current_group
        else:
            current_group += 1
            curr.item.burst_group_id = current_group
            group_anchor = curr


def _segment_scenes(analyses: list[PhotoAnalysis]) -> int:
    """Dzieli reportaż na sceny/bloki czasowe (EXIF + duże zmiany światła/otoczenia)."""
    if not analyses:
        return 0
    if len(analyses) <= 10:
        for a in analyses:
            a.item.scene_id = 0
        return 1

    # Wyznacz adaptacyjny próg luki czasowej (np. przerwa > 6 min w reportażu)
    timestamps = [a.item.timestamp for a in analyses if a.item.timestamp is not None]
    total_span = (max(timestamps) - min(timestamps)) if len(timestamps) >= 2 else 0.0
    time_gap_threshold = 360.0 if total_span > 1800 else max(60.0, total_span / 8.0)

    scene_id = 0
    analyses[0].item.scene_id = scene_id
    running_hist = analyses[0].hsv_hist.copy()
    scene_count_curr = 1

    for i in range(1, len(analyses)):
        curr = analyses[i]
        prev = analyses[i - 1]
        dt = abs((curr.item.timestamp or 0.0) - (prev.item.timestamp or 0.0))
        sim_to_scene = _cosine_sim(curr.hsv_hist, running_hist / max(1e-6, float(np.linalg.norm(running_hist))))

        # Nowa scena, jeśli duża przerwa czasowa LUB wyraźna zmiana otoczenia/światła po min. 5 zdjęciach
        if (total_span > 300 and dt >= time_gap_threshold) or (scene_count_curr >= 6 and sim_to_scene < 0.56):
            scene_id += 1
            running_hist = curr.hsv_hist.copy()
            scene_count_curr = 1
        else:
            running_hist = 0.82 * running_hist + 0.18 * curr.hsv_hist
            scene_count_curr += 1

        curr.item.scene_id = scene_id

    # Jeśli wszystkie pliki miały identyczny mtime i podobny kolor, zrób delikatny podział równomierny
    num_scenes = scene_id + 1
    if num_scenes == 1 and len(analyses) >= 40:
        buckets = min(8, max(3, len(analyses) // 35))
        for idx, a in enumerate(analyses):
            a.item.scene_id = min(buckets - 1, int(idx * buckets / len(analyses)))
        num_scenes = buckets

    return num_scenes


def run_culling(
    files: list[Path],
    config: JobConfig,
    preview_cache_dir: Optional[Path] = None,
    progress_cb: Optional[Callable[[int, int, str], None]] = None,
    max_workers: int = 6,
) -> list[PhotoAnalysis]:
    """Wykonuje pełną 3-etapową selekcję reportażową i oznacza wybrane zdjęcia + B&W."""
    total = len(files)
    if total == 0:
        return []

    analyses: list[PhotoAnalysis] = []
    done = 0

    with ThreadPoolExecutor(max_workers=max(1, min(max_workers, total))) as pool:
        futures = {pool.submit(_analyze_single_photo, f, preview_cache_dir): f for f in files}
        for fut in as_completed(futures):
            try:
                analyses.append(fut.result())
            except Exception as exc:
                logger.error("Błąd analizy pliku %s: %s", futures[fut].name, exc)
            done += 1
            if progress_cb:
                progress_cb(done, total, f"Analiza techniczna zdjęć ({done}/{total})...")

    # Korekta przesunięcia zegara: per folder źródłowy (dla 2 identycznych aparatów!) lub per model/serial
    offsets = config.camera_time_offsets or {}
    folder_offsets = config.folder_time_offsets or {}
    if offsets or folder_offsets:
        from datetime import datetime as _dt

        for a in analyses:
            off_sec = 0
            sf = a.item.source_folder
            if sf and sf in folder_offsets:
                off_sec += int(folder_offsets.get(sf, 0) or 0)
            serial = a.item.camera_serial
            cam = a.item.camera_model
            if serial and serial in offsets:
                off_sec += int(offsets.get(serial, 0) or 0)
            elif cam and cam in offsets:
                off_sec += int(offsets.get(cam, 0) or 0)
            if off_sec and a.item.timestamp is not None:
                a.item.timestamp = float(a.item.timestamp) + float(off_sec)
                try:
                    dt_obj = _dt.fromtimestamp(a.item.timestamp)
                    a.item.timestamp_str = dt_obj.strftime("%Y-%m-%d %H:%M:%S")
                    a.item.adjusted_datetime_raw = dt_obj.strftime("%Y:%m:%d %H:%M:%S")
                except Exception:
                    pass

    # Sortowanie chronologiczne po EXIF (z naturalną dogrywką po nazwie pliku)
    analyses.sort(key=lambda a: (a.item.timestamp or 0.0, natural_sort_key(a.item.filename)))

    # Etap 1: Twarde flagi techniczne (bardzo rozmyte / zamknięte oczy)
    sharp_vals = [a.item.sharpness_score for a in analyses]
    # Adaptacyjny próg ostrości (relatywny do mediany sesji + bezpieczne granice 16..38)
    if len(sharp_vals) >= 10:
        p15_sharp = float(np.percentile(sharp_vals, 15))
        med_sharp = float(np.median(sharp_vals))
        blur_threshold = float(np.clip(min(p15_sharp, med_sharp * 0.58), 16.0, 38.0))
    else:
        blur_threshold = 18.0

    for a in analyses:
        if config.detect_blur and a.item.sharpness_score < blur_threshold:
            a.item.rejected_reason = "Zbyt mała ostrość / poruszone"
            a.item.overall_score = round(a.item.overall_score * 0.55, 1)
        elif config.detect_blinks and a.item.face_count > 0 and a.item.eyes_open_score < 0.35:
            a.item.rejected_reason = "Wykryto zamknięte oczy (mrugnięcie)"
            a.item.overall_score = round(a.item.overall_score * 0.65, 1)

    # Etap 2: Grupowanie serii (bursts)
    if config.deduplicate_bursts:
        _assign_burst_groups(analyses)
    else:
        for idx, a in enumerate(analyses):
            a.item.burst_group_id = idx

    # Wybierz zwycięzcę każdej serii
    burst_buckets: dict[int, list[PhotoAnalysis]] = {}
    for a in analyses:
        burst_buckets.setdefault(a.item.burst_group_id, []).append(a)

    burst_winners: set[str] = set()
    for _gid, group in burst_buckets.items():
        group_sorted = sorted(
            group,
            key=lambda x: (x.item.rejected_reason is None, x.item.overall_score),
            reverse=True,
        )
        winner = group_sorted[0]
        burst_winners.add(winner.item.photo_id)
        for dup in group_sorted[1:]:
            if dup.item.rejected_reason is None:
                dup.item.rejected_reason = "Duplikat z serii (wybrano lepszą klatkę)"

    # Etap 3: Segmentacja scen i proporcjonalny wybór dokładnie target_count zdjęć
    target = min(config.target_count, len(analyses))
    num_scenes = _segment_scenes(analyses) if config.chronological_balance else 1
    if not config.chronological_balance:
        for a in analyses:
            a.item.scene_id = 0

    selected_ids: set[str] = set()

    if config.chronological_balance and num_scenes > 1:
        scene_winners: dict[int, list[PhotoAnalysis]] = {s: [] for s in range(num_scenes)}
        for a in analyses:
            if a.item.photo_id in burst_winners and a.item.rejected_reason is None:
                scene_winners[a.item.scene_id].append(a)

        total_clean_winners = sum(len(v) for v in scene_winners.values())
        if total_clean_winners > 0:
            # Najpierw minimalna gwarancja (1-2 zdjęcia) z każdej niepustej sceny,
            # potem podział proporcjonalny do liczby unikalnych momentów w scenie
            quotas: dict[int, int] = {}
            for s, cands in scene_winners.items():
                if not cands:
                    quotas[s] = 0
                else:
                    prop = int(round(target * (len(cands) / float(total_clean_winners))))
                    quotas[s] = min(len(cands), max(1, prop))

            # Wybierz top z każdej sceny wg kwoty
            for s, cands in scene_winners.items():
                cands_sorted = sorted(cands, key=lambda x: x.item.overall_score, reverse=True)
                for pick in cands_sorted[: quotas[s]]:
                    selected_ids.add(pick.item.photo_id)

            # Jeśli przekroczono target przez zaokrąglenia, przytnij najsłabsze nadmiarowe
            if len(selected_ids) > target:
                picked_list = [a for a in analyses if a.item.photo_id in selected_ids]
                picked_list.sort(key=lambda x: x.item.overall_score, reverse=True)
                selected_ids = {a.item.photo_id for a in picked_list[:target]}

    # Dopełnij do dokładnie target_count (najpierw czyste burst winners, potem najlepsze pozostałe)
    if len(selected_ids) < target:
        remaining_clean_winners = [
            a
            for a in analyses
            if a.item.photo_id not in selected_ids
            and a.item.photo_id in burst_winners
            and a.item.rejected_reason is None
        ]
        remaining_clean_winners.sort(key=lambda x: x.item.overall_score, reverse=True)
        for a in remaining_clean_winners:
            if len(selected_ids) >= target:
                break
            selected_ids.add(a.item.photo_id)

    if len(selected_ids) < target:
        # Jeśli nadal brakuje (np. mała sesja albo dużo serii), dobierz najlepsze spośród pozostałych
        remaining_any = [a for a in analyses if a.item.photo_id not in selected_ids]
        remaining_any.sort(
            key=lambda x: (
                x.item.rejected_reason == "Duplikat z serii (wybrano lepszą klatkę)",
                x.item.overall_score,
            ),
            reverse=True,
        )
        for a in remaining_any:
            if len(selected_ids) >= target:
                break
            selected_ids.add(a.item.photo_id)
            a.item.rejected_reason = None

    for a in analyses:
        if a.item.photo_id in selected_ids:
            a.item.selected = True
            a.item.rejected_reason = None
        else:
            a.item.selected = False
            if a.item.rejected_reason is None:
                a.item.rejected_reason = "Poza limitem docelowej liczby zdjęć"

    # Dobór kadrów Auto B&W (czyste, klasyczne B&W na emocjonalnych/kontrastowych kadrach,
    # wykluczone zdjęcia grupowe >= 3 twarze, rozłożone równomiernie)
    if config.bw_ratio > 0.0:
        selected_chrono = [a for a in analyses if a.item.selected]
        bw_target = max(1, int(round(len(selected_chrono) * config.bw_ratio))) if len(selected_chrono) >= 5 else 0
        eligible = [
            (idx, a)
            for idx, a in enumerate(selected_chrono)
            if a.item.face_count < 3 and a.bw_suitability > 0
        ]
        eligible.sort(key=lambda pair: pair[1].bw_suitability, reverse=True)

        chosen_indices: list[int] = []
        for idx, a in eligible:
            if len(chosen_indices) >= bw_target:
                break
            # Nie dawaj 2 zdjęć B&W bezpośrednio obok siebie
            if any(abs(idx - c_idx) <= 1 for c_idx in chosen_indices):
                continue
            chosen_indices.append(idx)
            if config.bw_pairs_for_portraits and 1 <= a.item.face_count <= 2:
                a.item.bw_pair = True
                a.item.is_bw = False
            else:
                a.item.is_bw = True

    return analyses
