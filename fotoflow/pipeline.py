"""Orkiestrator zadań przetwarzania sesji: selekcja AI, szybki podgląd Przed/Po, pełny eksport i upload."""

from __future__ import annotations

import asyncio
import logging
import shutil
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any, Optional

from .config import WORK_DIR, get_default_output_folder
from .culling import PhotoAnalysis, run_culling
from . import db as studio_db
from .editor import PhotoEditor
from .exporter import build_export_filename, save_export_jpg, write_lightroom_xmp_sidecar
from .gdrive import upload_folder_to_gdrive
from .jezyk_galeria import upload_folder_to_jezyk_galeria
from .models import JobConfig, JobProgress, PhotoItem, ReviewUpdateRequest, SyncAdjustmentsRequest, WorkMode
from .raw_io import decode_full_res_float32, decode_hq_preview_float32, encode_hq_jpeg_bytes, scan_media_files_multi
from .style_profile import get_profile

logger = logging.getLogger(__name__)


def _get_system_ram_gb() -> float:
    """Oszacowanie całkowitej pamięci RAM (Windows/macOS/Linux) bez zewnętrznych bibliotek."""
    try:
        import ctypes, platform
        if platform.system() == "Windows":
            class _MemStatus(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]
            stat = _MemStatus()
            stat.dwLength = ctypes.sizeof(_MemStatus)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
                return float(stat.ullTotalPhys) / (1024.0 ** 3)
        import os
        pages = os.sysconf("SC_PHYS_PAGES")
        page_sz = os.sysconf("SC_PAGE_SIZE")
        return float(pages * page_sz) / (1024.0 ** 3)
    except Exception:
        return 16.0


def _choose_export_workers(selected: list[PhotoAnalysis]) -> int:
    """Adaptacyjnie dobiera liczbę wątków eksportu pod rozdzielczość matrycy (MPix ze wszystkich folderów) i RAM."""
    ram_gb = _get_system_ram_gb()
    max_file_mb = 0.0
    # Próbkuj pliki z każdego folderu źródłowego (na wypadek 24MP na dysku D: i 61MP na dysku E:)
    by_folder: dict[str, list[PhotoAnalysis]] = {}
    for a in selected:
        by_folder.setdefault(a.item.source_folder or "", []).append(a)
    sample_list: list[PhotoAnalysis] = []
    for grp in by_folder.values():
        sample_list.extend(grp[:6])
    for a in (sample_list or selected[:12]):
        try:
            max_file_mb = max(max_file_mb, Path(a.item.filepath).stat().st_size / (1024.0 * 1024.0))
        except Exception:
            pass
    # Heurystyka dla dużych RAW (np. Sony A7R V 61MP ~65-120MB, Canon R5 45MP ~50-90MB)
    is_huge_raw = max_file_mb >= 55.0
    is_large_raw = max_file_mb >= 40.0
    if is_huge_raw and ram_gb < 24.0:
        return 2 if ram_gb >= 12.0 else 1
    if is_large_raw and ram_gb < 16.0:
        return 2
    if ram_gb < 10.0:
        return 2
    return 4


def _build_session_stats(analyses: list[PhotoAnalysis]) -> dict[str, Any]:
    selected_count = sum(1 for a in analyses if a.item.selected)
    bw_count = sum(1 for a in analyses if a.item.selected and (a.item.is_bw or a.item.bw_pair))
    favorites_count = sum(1 for a in analyses if a.item.is_favorite)
    scene_map: dict[int, dict[str, int]] = {}
    for a in analyses:
        sid = int(a.item.scene_id)
        entry = scene_map.setdefault(sid, {"scene_id": sid, "total": 0, "selected": 0})
        entry["total"] += 1
        if a.item.selected:
            entry["selected"] += 1
    scenes_list = [scene_map[k] for k in sorted(scene_map.keys())]
    return {
        "total_input": len(analyses),
        "selected_count": selected_count,
        "rejected_count": len(analyses) - selected_count,
        "bw_count": bw_count,
        "favorites_count": favorites_count,
        "scenes_count": len(scenes_list),
        "bursts_count": len({a.item.burst_group_id for a in analyses}),
        "scenes": scenes_list,
    }


class JobSession:
    """Przechowuje stan pojedynczego zadania przetwarzania sesji."""

    def __init__(self, job_id: str, config: JobConfig):
        self.job_id = job_id
        self.config = config
        self.cache_dir = WORK_DIR / job_id
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self.progress = JobProgress(job_id=job_id, status="idle", stage_label="Inicjalizacja")
        self.analyses: list[PhotoAnalysis] = []
        self.analysis_by_id: dict[str, PhotoAnalysis] = {}
        self.scene_names: dict[str, str] = {}
        self.lock = threading.Lock()
        self._listeners: list[tuple[asyncio.AbstractEventLoop, asyncio.Queue]] = []

    def subscribe(self, loop: asyncio.AbstractEventLoop) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=100)
        with self.lock:
            self._listeners.append((loop, q))
        return q

    def unsubscribe(self, q: asyncio.Queue) -> None:
        with self.lock:
            self._listeners = [(lp, lq) for (lp, lq) in self._listeners if lq is not q]

    def update_progress(self, **kwargs: Any) -> None:
        with self.lock:
            for k, v in kwargs.items():
                setattr(self.progress, k, v)
            payload = self.progress.model_dump()
            listeners = list(self._listeners)
        for loop, q in listeners:
            try:
                loop.call_soon_threadsafe(self._safe_put, q, payload)
            except Exception:
                pass

    @staticmethod
    def _safe_put(q: asyncio.Queue, item: dict[str, Any]) -> None:
        if q.full():
            try:
                q.get_nowait()
            except Exception:
                pass
        try:
            q.put_nowait(item)
        except Exception:
            pass


class PipelineManager:
    """Zarządza zadaniami FotoFlow Studio w pamięci i uruchamia wątki robocze."""

    def __init__(self) -> None:
        self.jobs: dict[str, JobSession] = {}
        self._lock = threading.Lock()

    def _prune_old_cache_dirs(self, keep: int = 8) -> None:
        """Usuwa najstarsze katalogi cache z poprzednich sesji, aby nie zaśmiecać dysku."""
        try:
            with self._lock:
                active_ids = set(self.jobs.keys())
            dirs = [d for d in WORK_DIR.iterdir() if d.is_dir() and d.name not in active_ids]
            if len(dirs) <= keep:
                return
            dirs.sort(key=lambda d: d.stat().st_mtime, reverse=True)
            for stale in dirs[keep:]:
                shutil.rmtree(stale, ignore_errors=True)
        except Exception:
            pass

    def create_and_start_job(self, config: JobConfig) -> JobSession:
        self._prune_old_cache_dirs(keep=8)
        job_id = uuid.uuid4().hex[:10]
        folders = config.resolved_input_folders()
        if folders and not config.input_folder:
            config.input_folder = folders[0]
        if not config.output_folder and folders:
            config.output_folder = get_default_output_folder(folders[0])
        session = JobSession(job_id, config)
        with self._lock:
            self.jobs[job_id] = session

        t = threading.Thread(target=self._run_phase_1, args=(session,), daemon=True)
        t.start()
        return session

    def _persist_review(self, session: JobSession) -> None:
        try:
            folders = session.config.resolved_input_folders()
            title = Path(folders[0]).name if folders else f"Sesja {session.job_id}"
            if len(folders) > 1:
                title = f"{title} (+{len(folders) - 1})"
            key = session.config.session_id or session.job_id
            studio_db.save_review_snapshot(
                session_key=key,
                title=title,
                job_config=session.config.model_dump(),
                items=[a.item.model_dump() for a in session.analyses],
                scene_names=session.scene_names,
            )
        except Exception as exc:
            logger.debug("Nie udało się zapisać snapshotu selekcji: %s", exc)

    def restore_review_session(self, session_key: str) -> Optional[JobSession]:
        snap = studio_db.get_review_snapshot(session_key)
        if not snap:
            return None
        cfg = JobConfig(**snap["job_config"])
        job_id = uuid.uuid4().hex[:10]
        session = JobSession(job_id, cfg)
        session.scene_names = dict(snap.get("scene_names") or {})
        restored_analyses: list[PhotoAnalysis] = []
        import numpy as np
        for raw_it in snap.get("items") or []:
            try:
                item = PhotoItem(**raw_it)
                if item.thumb_orig_url:
                    item.thumb_orig_url = f"/api/quick-thumb?filepath={Path(item.filepath).as_posix()}&max_dim=720"
                if item.thumb_edited_url:
                    item.thumb_edited_url = None
                fb_px = [
                    (
                        int(b[0] * max(1, item.width)),
                        int(b[1] * max(1, item.height)),
                        int(b[2] * max(1, item.width)),
                        int(b[3] * max(1, item.height)),
                    )
                    for b in (item.face_boxes_norm or [])
                    if len(b) == 4
                ]
                a = PhotoAnalysis(
                    item=item,
                    dhash=0,
                    phash=0,
                    hsv_hist=np.zeros(8, dtype=np.float32),
                    bw_suitability=0.0,
                    luma_std=0.0,
                    color_cast_strength=0.0,
                    face_boxes=fb_px,
                )
                restored_analyses.append(a)
                session.analysis_by_id[item.photo_id] = a
            except Exception:
                continue
        session.analyses = restored_analyses
        stats = _build_session_stats(restored_analyses)
        session.progress = JobProgress(
            job_id=job_id,
            status="awaiting_review",
            stage_label="Przywrócono zapisaną selekcję",
            percent=100.0,
            output_folder=cfg.output_folder,
            favorites_count=stats["favorites_count"],
            stats=stats,
            message=f"Wznowiono „{snap['title']}” ({stats['selected_count']}/{stats['total_input']} wybranych).",
        )
        with self._lock:
            self.jobs[job_id] = session
        return session

    def get_job(self, job_id: str) -> Optional[JobSession]:
        with self._lock:
            return self.jobs.get(job_id)

    def _norm_face_boxes(self, analysis: PhotoAnalysis) -> list[tuple[float, float, float, float]]:
        w = max(1, analysis.item.width)
        h = max(1, analysis.item.height)
        return [(x / w, y / h, fw / w, fh / h) for (x, y, fw, fh) in analysis.face_boxes]

    def get_face_boxes_norm(self, job_id: Optional[str], photo_id: Optional[str]) -> Optional[list[tuple[float, float, float, float]]]:
        """Zwraca znormalizowane ramki twarzy z analizy culling, aby podgląd Lupy był w 100% zgodny z eksportem."""
        if not job_id or not photo_id:
            return None
        session = self.get_job(job_id)
        if not session:
            return None
        analysis = session.analysis_by_id.get(photo_id)
        if not analysis or not analysis.face_boxes:
            return None
        return self._norm_face_boxes(analysis)

    def invalidate_edited_previews(self, session: JobSession) -> None:
        """Usuwa nieaktualne miniatury _edited.jpg po zmianie profilu/intensywności/kadru podczas weryfikacji."""
        ver = uuid.uuid4().hex[:5]
        for a in session.analyses:
            p = session.cache_dir / f"{a.item.photo_id}_edited.jpg"
            if p.exists():
                try:
                    p.unlink()
                except Exception:
                    pass
            if a.item.selected:
                a.item.thumb_edited_url = f"/api/jobs/{session.job_id}/thumb/{a.item.photo_id}/edited?v={ver}"

    def sync_bw_pairs(self, session: JobSession) -> None:
        """Synchronizuje flagi par Kolor+B&W po przełączeniu opcji podczas weryfikacji."""
        want_pairs = bool(session.config.bw_pairs_for_portraits)
        for a in session.analyses:
            if not a.item.selected:
                continue
            if want_pairs and a.item.is_bw and 1 <= a.item.face_count <= 2:
                a.item.bw_pair = True
                a.item.is_bw = False
            elif not want_pairs and a.item.bw_pair:
                a.item.bw_pair = False
                a.item.is_bw = True

    def render_edited_preview(self, session: JobSession, photo_id: str) -> Optional[Path]:
        """Generuje (lub regeneruje) szybką miniaturkę 'Po obróbce' dla podglądu Przed/Po."""
        analysis = session.analysis_by_id.get(photo_id)
        if analysis is None:
            return None

        profile = get_profile(session.config.profile_id)
        editor = PhotoEditor(profile)

        # Wczytaj 16-bitowy podgląd RAW/JPG (ten sam pipeline co eksport) i zapisz jako ostry JPEG 4:4:4
        img_f32, meta = decode_hq_preview_float32(Path(analysis.item.filepath), max_dim=1024)
        edited_f32, tele = editor.process_image(
            img_f32,
            intensity=session.config.edit_intensity,
            crop_mode=session.config.crop_mode,
            is_bw=analysis.item.is_bw,
            face_boxes_norm=self._norm_face_boxes(analysis),
            user_ev_override=analysis.item.user_exposure_override,
            denoise_strength=session.config.denoise_strength,
            iso=meta.get("iso") or analysis.item.iso,
            user_temp_override=analysis.item.user_temp_override,
            user_tint_override=analysis.item.user_tint_override,
            user_highlights_override=analysis.item.user_highlights_override,
            user_shadows_override=analysis.item.user_shadows_override,
            user_contrast_override=analysis.item.user_contrast_override,
            rotation_90=analysis.item.rotation_90,
            user_straighten_override=analysis.item.user_straighten_override,
            aspect_ratio=analysis.item.aspect_ratio_override or session.config.aspect_ratio,
            watermark_text=session.config.watermark_text,
        )
        analysis.item.exposure_adj_ev = tele.exposure_adj_ev
        analysis.item.wb_temp_shift = tele.wb_temp_shift
        analysis.item.straighten_angle = tele.straighten_angle

        out_path = session.cache_dir / f"{photo_id}_edited.jpg"
        out_path.write_bytes(encode_hq_jpeg_bytes(edited_f32, quality=90, subsampling=0))
        analysis.item.thumb_edited_url = f"/api/jobs/{session.job_id}/thumb/{photo_id}/edited?v={uuid.uuid4().hex[:5]}"
        return out_path

    def _run_phase_1(self, session: JobSession) -> None:
        """Faza 1: Skanowanie folderu + AI Culling + generowanie podglądów (lub od razu eksport)."""
        try:
            cfg = session.config
            folders_list = [Path(f) for f in cfg.resolved_input_folders()]
            if not folders_list:
                raise ValueError("Nie wskazano żadnego folderu źródłowego.")
            session.update_progress(
                status="scanning",
                stage_label="Skanowanie folderów RAW",
                percent=2.0,
                message=f"Skanuję {len(folders_list)} folder(y)...",
            )
            files, scan_stats = scan_media_files_multi(folders_list, recursive=cfg.include_subfolders)
            if not files:
                missing_note = (
                    f" (niedostępne: {', '.join(scan_stats['missing_folders'])})"
                    if scan_stats.get("missing_folders")
                    else ""
                )
                raise ValueError(f"Nie znaleziono żadnych zdjęć RAW ani JPG{missing_note}.")

            session.update_progress(
                status="culling",
                stage_label="Inteligentna selekcja reportażowa (AI Culling)",
                current=0,
                total=len(files),
                percent=5.0,
                message=f"Znaleziono {len(files)} zdjęć. Analizuję ostrość, oczy, serie i sceny...",
            )

            def _on_cull_progress(done: int, total: int, msg: str) -> None:
                pct = 5.0 + (done / max(1, total)) * 45.0
                session.update_progress(current=done, total=total, percent=round(pct, 1), message=msg)

            analyses = run_culling(
                files,
                config=cfg,
                preview_cache_dir=session.cache_dir,
                progress_cb=_on_cull_progress,
            )
            if not analyses:
                raise ValueError(
                    f"Nie udało się odczytać żadnego z {len(files)} plików w folderze (sprawdź czy pliki nie są uszkodzone)."
                )

            for a in analyses:
                a.item.thumb_orig_url = f"/api/jobs/{session.job_id}/thumb/{a.item.photo_id}/orig"
                session.analysis_by_id[a.item.photo_id] = a
            session.analyses = analyses

            stats = _build_session_stats(analyses)
            selected_count = stats["selected_count"]
            bw_count = stats["bw_count"]
            scenes_count = stats["scenes_count"]

            if cfg.work_mode == WorkMode.QUICK_REVIEW:
                # Wygeneruj podglądy 'Po obróbce' dla wszystkich wybranych zdjęć
                selected_list = [a for a in analyses if a.item.selected]
                session.update_progress(
                    status="previewing",
                    stage_label="Przygotowanie podglądów Przed / Po",
                    current=0,
                    total=len(selected_list),
                    percent=52.0,
                    message=f"Wybrano {selected_count} zdjęć. Renderuję szybkie podglądy do weryfikacji...",
                    stats=stats,
                )
                done_prev = 0
                with ThreadPoolExecutor(max_workers=4) as pool:
                    futs = [pool.submit(self.render_edited_preview, session, a.item.photo_id) for a in selected_list]
                    for fut in as_completed(futs):
                        try:
                            fut.result()
                        except Exception as exc:
                            logger.warning("Błąd podglądu: %s", exc)
                        done_prev += 1
                        pct = 52.0 + (done_prev / max(1, len(selected_list))) * 43.0
                        session.update_progress(
                            current=done_prev,
                            total=len(selected_list),
                            percent=round(pct, 1),
                            message=f"Podgląd Przed/Po ({done_prev}/{len(selected_list)})...",
                        )

                self._persist_review(session)
                session.update_progress(
                    status="awaiting_review",
                    stage_label="Gotowe do szybkiej weryfikacji",
                    percent=100.0,
                    message=(
                        f"Selekcja gotowa: wybrano {selected_count} z {len(analyses)} zdjęć "
                        f"({scenes_count} scen, {bw_count} kadrów B&W). Sprawdź i kliknij „Eksportuj paczkę”."
                    ),
                    output_folder=cfg.output_folder,
                    stats=stats,
                )
            else:
                # Tryb 1-klik Pełny Automat -> od razu eksport i opcjonalny upload
                session.update_progress(stats=stats)
                self._run_phase_2_export(session)

        except Exception as exc:
            logger.exception("Błąd zadania %s", session.job_id)
            session.update_progress(
                status="error",
                stage_label="Wystąpił błąd",
                error=str(exc),
                message=f"Błąd: {exc}",
            )

    def update_review_item(self, session: JobSession, req: ReviewUpdateRequest) -> PhotoItem:
        analysis = session.analysis_by_id.get(req.photo_id)
        if not analysis:
            raise KeyError(f"Nie znaleziono zdjęcia: {req.photo_id}")

        needs_rerender = False
        if req.selected is not None:
            analysis.item.selected = req.selected
            if req.selected:
                analysis.item.rejected_reason = None
                needs_rerender = True
            else:
                analysis.item.rejected_reason = "Odrzucone ręcznie podczas weryfikacji"
        if req.is_favorite is not None:
            analysis.item.is_favorite = req.is_favorite
            if req.is_favorite and not analysis.item.selected:
                analysis.item.selected = True
                analysis.item.rejected_reason = None
                needs_rerender = True
        if req.is_bw is not None:
            analysis.item.is_bw = req.is_bw
            if req.is_bw:
                analysis.item.bw_pair = False
            needs_rerender = True
        if req.bw_pair is not None:
            analysis.item.bw_pair = req.bw_pair
            if req.bw_pair:
                analysis.item.is_bw = False
            needs_rerender = True
        for field_name in (
            "user_exposure_override",
            "user_temp_override",
            "user_tint_override",
            "user_highlights_override",
            "user_shadows_override",
            "user_contrast_override",
            "user_straighten_override",
        ):
            val = getattr(req, field_name)
            if val is not None:
                setattr(analysis.item, field_name, round(float(val), 2))
                needs_rerender = True
        if req.rotation_90 is not None:
            analysis.item.rotation_90 = int(req.rotation_90) % 360
            needs_rerender = True
        if req.aspect_ratio_override is not None:
            analysis.item.aspect_ratio_override = req.aspect_ratio_override
            needs_rerender = True

        if needs_rerender or analysis.item.thumb_edited_url is None:
            self.render_edited_preview(session, req.photo_id)

        stats = _build_session_stats(session.analyses)
        session.update_progress(stats=stats, favorites_count=stats["favorites_count"])
        self._persist_review(session)
        return analysis.item

    def import_client_picks(self, session: JobSession, raw_text: str, mark_others_rejected: bool = False) -> dict[str, Any]:
        """Dopasowuje nazwy plików wklejone przez klienta (lub z jeżyk Galeria) i zaznacza je w sesji."""
        import re

        ext_re = re.compile(r"\.(jpe?g|png|webp|tiff?|dng|cr2|cr3|nef|arw|raf|orf|rw2)$", re.IGNORECASE)
        raw_tokens = re.findall(r"[A-Za-z0-9_.-]{3,}", raw_text or "")
        candidate_stems: set[str] = set()
        for raw_tok in raw_tokens:
            tok = ext_re.sub("", raw_tok.strip().lower()).strip("._-")
            if not tok:
                continue
            candidate_stems.add(tok)
            no_bw = re.sub(r"[_-]bw$", "", tok)
            if no_bw:
                candidate_stems.add(no_bw)
                no_seq = re.sub(r"^\d+[_-]+", "", no_bw)
                if no_seq:
                    candidate_stems.add(no_seq)

        matched_ids: set[str] = set()
        for a in session.analyses:
            stem = Path(a.item.filename).stem.lower()
            if stem in candidate_stems or any(
                t.endswith(f"_{stem}") or t.endswith(f"-{stem}") for t in candidate_stems
            ):
                matched_ids.add(a.item.photo_id)
                a.item.selected = True
                a.item.rejected_reason = None
        if mark_others_rejected and matched_ids:
            for a in session.analyses:
                if a.item.photo_id not in matched_ids:
                    a.item.selected = False
                    a.item.rejected_reason = "Poza wyborem klienta"
        stats = _build_session_stats(session.analyses)
        session.update_progress(stats=stats, favorites_count=stats["favorites_count"])
        self._persist_review(session)
        return {"matched_count": len(matched_ids), "stats": stats}

    def export_favorites_only(self, session: JobSession) -> dict[str, Any]:
        """Szybki eksport samej paczki Zajawka ★ (2048px sRGB) bez czekania na pełne wesele."""
        cfg = session.config
        profile = get_profile(cfg.profile_id)
        editor = PhotoEditor(profile)
        out_dir = Path(cfg.output_folder or get_default_output_folder(cfg.input_folder)).expanduser().resolve()
        fav_dir = out_dir / "00_Zajawka_SocialMedia"
        favs = [a for a in session.analyses if a.item.is_favorite]
        if not favs:
            raise ValueError("Nie oznaczono żadnych zdjęć gwiazdką Zajawka ★ (klawisz F).")
        fav_dir.mkdir(parents=True, exist_ok=True)
        used: set[str] = set()
        count = 0
        for idx, a in enumerate(favs, start=1):
            img_f32, meta = decode_full_res_float32(Path(a.item.filepath))
            if a.item.adjusted_datetime_raw:
                meta["datetime_original_raw"] = a.item.adjusted_datetime_raw
            edited_f32, _tele = editor.process_image(
                img_f32,
                intensity=cfg.edit_intensity,
                crop_mode=cfg.crop_mode,
                is_bw=a.item.is_bw,
                face_boxes_norm=self._norm_face_boxes(a),
                user_ev_override=a.item.user_exposure_override,
                denoise_strength=cfg.denoise_strength,
                iso=meta.get("iso") or a.item.iso,
                user_temp_override=a.item.user_temp_override,
                user_tint_override=a.item.user_tint_override,
                user_highlights_override=a.item.user_highlights_override,
                user_shadows_override=a.item.user_shadows_override,
                user_contrast_override=a.item.user_contrast_override,
                rotation_90=a.item.rotation_90,
                user_straighten_override=a.item.user_straighten_override,
                aspect_ratio=a.item.aspect_ratio_override or cfg.aspect_ratio,
                watermark_text=cfg.watermark_text,
            )
            fn = build_export_filename(idx, a.item.filename, cfg.naming_mode, total_count=len(favs), used_names=used)
            save_export_jpg(edited_f32, fav_dir / fn, quality=92, exif_meta=meta, max_dim=2048)
            count += 1
        return {"exported_count": count, "folder": str(fav_dir)}

    def export_xmp_only(self, session: JobSession) -> dict[str, Any]:
        """Błyskawiczny zapis samych plików .xmp dla Adobe Lightroom Classic (bez czekania na JPG)."""
        cfg = session.config
        profile = get_profile(cfg.profile_id)
        written = 0
        skipped_ro = 0
        for a in session.analyses:
            try:
                write_lightroom_xmp_sidecar(
                    Path(a.item.filepath), a.item, profile, None, conflict_mode=cfg.xmp_conflict_mode
                )
                written += 1
            except Exception:
                skipped_ro += 1
        return {"xmp_count": written, "skipped_readonly": skipped_ro}

    def sync_adjustments(self, session: JobSession, req: SyncAdjustmentsRequest) -> int:
        """Kopiuje suwaki dostrojenia z jednego zdjęcia na całą scenę / wybrane / sesję."""
        src = session.analysis_by_id.get(req.source_photo_id)
        if not src:
            raise KeyError(f"Nie znaleziono zdjęcia: {req.source_photo_id}")
        fields = (
            "user_exposure_override",
            "user_temp_override",
            "user_tint_override",
            "user_highlights_override",
            "user_shadows_override",
            "user_contrast_override",
        )
        updated = 0
        ver = uuid.uuid4().hex[:5]
        for a in session.analyses:
            if a.item.photo_id == src.item.photo_id:
                continue
            if req.scope == "scene" and a.item.scene_id != src.item.scene_id:
                continue
            if req.scope == "selected" and not a.item.selected:
                continue
            for fn in fields:
                setattr(a.item, fn, getattr(src.item, fn))
            p = session.cache_dir / f"{a.item.photo_id}_edited.jpg"
            if p.exists():
                try:
                    p.unlink()
                except Exception:
                    pass
            if a.item.selected:
                a.item.thumb_edited_url = f"/api/jobs/{session.job_id}/thumb/{a.item.photo_id}/edited?v={ver}"
            updated += 1
        if updated:
            self._persist_review(session)
        return updated

    def start_export_phase(self, session: JobSession) -> bool:
        with session.lock:
            if session.progress.status in ("scanning", "culling", "previewing", "exporting", "uploading"):
                return False
            if not session.analyses:
                return False
            session.progress.status = "exporting"
            session.progress.stage_label = "Przygotowanie eksportu 16-bit RAW..."
        t = threading.Thread(target=self._run_phase_2_export, args=(session,), daemon=True)
        t.start()
        return True

    def _run_phase_2_export(self, session: JobSession) -> None:
        """Faza 2: Pełne 16-bitowe wywołanie RAW, eksport JPG sRGB, zapis XMP oraz upload jeżyk Galeria / Dysk Google."""
        try:
            cfg = session.config
            profile = get_profile(cfg.profile_id)
            editor = PhotoEditor(profile)

            out_dir = Path(cfg.output_folder or get_default_output_folder(cfg.input_folder)).expanduser().resolve()
            out_dir.mkdir(parents=True, exist_ok=True)

            selected = [a for a in session.analyses if a.item.selected]
            if not selected:
                raise ValueError("Nie zaznaczono żadnych zdjęć do eksportu.")

            total_work = len(selected)
            session.update_progress(
                status="exporting",
                stage_label="Obróbka 16-bit RAW i eksport JPG (sRGB + Lightroom)",
                current=0,
                total=total_work,
                percent=50.0 if cfg.work_mode == WorkMode.FULL_AUTO else 5.0,
                message=f"Eksportuję {total_work} zdjęć w pełnej rozdzielczości (sRGB)...",
                output_folder=str(out_dir),
            )

            exported_jpgs = 0
            xmp_written = 0

            web_dir = (out_dir / f"Web_{cfg.web_max_dim}px") if cfg.export_web_copy else None
            highlights_dir = (out_dir / "00_Zajawka_SocialMedia") if any(a.item.is_favorite for a in selected) else None

            used_export_names: set[str] = set()
            export_orig_map: dict[str, str] = {}
            used_names_lock = threading.Lock()

            def _record_export_map(dest_path: Path, orig_name: str) -> None:
                try:
                    rel_key = dest_path.relative_to(out_dir).as_posix()
                except Exception:
                    rel_key = dest_path.name
                export_orig_map[rel_key] = orig_name
                export_orig_map.setdefault(dest_path.name, orig_name)

            def _export_one(idx_1based: int, analysis: PhotoAnalysis) -> tuple[int, int]:
                src_path = Path(analysis.item.filepath)
                img_f32, _meta = decode_full_res_float32(src_path)
                # Zapisz skorygowaną datę z offsetu aparatu/folderu do EXIF eksportowanych JPG!
                if analysis.item.adjusted_datetime_raw:
                    _meta["datetime_original_raw"] = analysis.item.adjusted_datetime_raw
                face_norm = self._norm_face_boxes(analysis)
                iso_val = _meta.get("iso") or analysis.item.iso

                target_dir = (
                    out_dir / f"Scena_{analysis.item.scene_id + 1:02d}"
                    if cfg.split_scene_subfolders
                    else out_dir
                )

                common_kwargs = dict(
                    intensity=cfg.edit_intensity,
                    crop_mode=cfg.crop_mode,
                    face_boxes_norm=face_norm,
                    user_ev_override=analysis.item.user_exposure_override,
                    denoise_strength=cfg.denoise_strength,
                    iso=iso_val,
                    user_temp_override=analysis.item.user_temp_override,
                    user_tint_override=analysis.item.user_tint_override,
                    user_highlights_override=analysis.item.user_highlights_override,
                    user_shadows_override=analysis.item.user_shadows_override,
                    user_contrast_override=analysis.item.user_contrast_override,
                    rotation_90=analysis.item.rotation_90,
                    user_straighten_override=analysis.item.user_straighten_override,
                    aspect_ratio=analysis.item.aspect_ratio_override or cfg.aspect_ratio,
                    watermark_text=cfg.watermark_text,
                )

                jpgs_created = 0
                if analysis.item.bw_pair:
                    col_f32, tele_col = editor.process_image(img_f32, is_bw=False, **common_kwargs)
                    bw_f32, _tele_bw = editor.process_image(img_f32, is_bw=True, **common_kwargs)
                    with used_names_lock:
                        fn_col = build_export_filename(
                            idx_1based, analysis.item.filename, cfg.naming_mode,
                            bw_suffix=False, total_count=total_work, used_names=used_export_names,
                        )
                        fn_bw = build_export_filename(
                            idx_1based, analysis.item.filename, cfg.naming_mode,
                            bw_suffix=True, total_count=total_work, used_names=used_export_names,
                        )
                        _record_export_map(target_dir / fn_col, analysis.item.filename)
                        _record_export_map(target_dir / fn_bw, analysis.item.filename)
                    save_export_jpg(col_f32, target_dir / fn_col, quality=cfg.jpg_quality, exif_meta=_meta)
                    save_export_jpg(bw_f32, target_dir / fn_bw, quality=cfg.jpg_quality, exif_meta=_meta)
                    if web_dir is not None:
                        save_export_jpg(col_f32, web_dir / fn_col, quality=min(93, cfg.jpg_quality), exif_meta=_meta, max_dim=cfg.web_max_dim)
                        save_export_jpg(bw_f32, web_dir / fn_bw, quality=min(93, cfg.jpg_quality), exif_meta=_meta, max_dim=cfg.web_max_dim)
                    if highlights_dir is not None and analysis.item.is_favorite:
                        save_export_jpg(col_f32, highlights_dir / fn_col, quality=92, exif_meta=_meta, max_dim=2048)
                        save_export_jpg(bw_f32, highlights_dir / fn_bw, quality=92, exif_meta=_meta, max_dim=2048)
                    jpgs_created = 2
                    tele_main = tele_col
                else:
                    edited_f32, tele_main = editor.process_image(img_f32, is_bw=analysis.item.is_bw, **common_kwargs)
                    with used_names_lock:
                        fn = build_export_filename(
                            idx_1based, analysis.item.filename, cfg.naming_mode,
                            bw_suffix=False, total_count=total_work, used_names=used_export_names,
                        )
                        _record_export_map(target_dir / fn, analysis.item.filename)
                    save_export_jpg(edited_f32, target_dir / fn, quality=cfg.jpg_quality, exif_meta=_meta)
                    if web_dir is not None:
                        save_export_jpg(edited_f32, web_dir / fn, quality=min(93, cfg.jpg_quality), exif_meta=_meta, max_dim=cfg.web_max_dim)
                    if highlights_dir is not None and analysis.item.is_favorite:
                        save_export_jpg(edited_f32, highlights_dir / fn, quality=92, exif_meta=_meta, max_dim=2048)
                    jpgs_created = 1

                analysis.item.exposure_adj_ev = tele_main.exposure_adj_ev
                analysis.item.wb_temp_shift = tele_main.wb_temp_shift
                analysis.item.straighten_angle = tele_main.straighten_angle

                xmp_done = 0
                if cfg.write_xmp_sidecars:
                    try:
                        write_lightroom_xmp_sidecar(
                            src_path, analysis.item, profile, tele_main, conflict_mode=cfg.xmp_conflict_mode
                        )
                        xmp_done = 1
                    except Exception as xmp_exc:
                        logger.warning("Pominięto zapis XMP (read-only?) dla %s: %s", src_path.name, xmp_exc)
                return jpgs_created, xmp_done

            done = 0
            failed_files: list[str] = []
            base_pct = 50.0 if cfg.work_mode == WorkMode.FULL_AUTO else 5.0
            if cfg.upload_to_gdrive and cfg.upload_to_jezyk_galeria:
                export_end_pct = 82.0
            elif cfg.upload_to_gdrive or cfg.upload_to_jezyk_galeria:
                export_end_pct = 88.0
            else:
                export_end_pct = 98.0
            span_pct = max(1.0, export_end_pct - base_pct)

            # Adaptacyjna liczba wątków pod MPix matrycy i RAM laptopa (chroni przed OOM na 45–61 MP)
            export_workers = _choose_export_workers(selected)
            with ThreadPoolExecutor(max_workers=export_workers) as pool:
                futs = {
                    pool.submit(_export_one, idx, a): a
                    for idx, a in enumerate(selected, start=1)
                }
                for fut in as_completed(futs):
                    analysis_obj = futs[fut]
                    try:
                        jc, xc = fut.result()
                        exported_jpgs += jc
                        xmp_written += xc
                    except Exception as file_exc:
                        logger.error("Błąd eksportu pliku %s: %s", analysis_obj.item.filename, file_exc)
                        failed_files.append(analysis_obj.item.filename)
                    done += 1
                    pct = base_pct + (done / max(1, total_work)) * span_pct
                    session.update_progress(
                        current=done,
                        total=total_work,
                        percent=round(pct, 1),
                        exported_count=exported_jpgs,
                        xmp_count=xmp_written,
                        message=f"Wyeksportowano {done}/{total_work} zdjęć (JPG sRGB 4:4:4)...",
                    )

            if exported_jpgs == 0:
                raise RuntimeError("Nie udało się wyeksportować żadnego zdjęcia.")

            # Zapisz mapę wyeksportowanych nazw -> oryginalnych RAW (dla chrono_simple i pull-selections z jeżyk Galeria)
            if export_orig_map:
                try:
                    import json as _json

                    (out_dir / ".jezyk_export_manifest.json").write_text(
                        _json.dumps({"files": export_orig_map}, indent=2, ensure_ascii=False),
                        encoding="utf-8",
                    )
                except Exception as mf_exc:
                    logger.debug("Nie udało się zapisać .jezyk_export_manifest.json: %s", mf_exc)

            # Zapisz też flagi odrzucenia (.xmp) dla nie wybranych RAW-ów, żeby w Lightroomie od razu
            # dało się przefiltrować Pick / 5 gwiazdek vs odrzucone
            if cfg.write_xmp_sidecars:
                for a in session.analyses:
                    if not a.item.selected:
                        try:
                            write_lightroom_xmp_sidecar(
                                Path(a.item.filepath), a.item, profile, None, conflict_mode=cfg.xmp_conflict_mode
                            )
                            xmp_written += 1
                        except Exception:
                            pass

            gdrive_url = None
            if cfg.upload_to_gdrive:
                gd_start = export_end_pct
                gd_span = 8.0 if cfg.upload_to_jezyk_galeria else (99.0 - gd_start)
                session.update_progress(
                    status="uploading",
                    stage_label="Wysyłanie gotowej paczki na Dysk Google",
                    current=0,
                    total=exported_jpgs,
                    percent=round(gd_start, 1),
                    message="Łączenie z Dyskiem Google...",
                )

                def _on_upload_prog(u_done: int, u_total: int, u_msg: str) -> None:
                    pct = gd_start + (u_done / max(1, u_total)) * gd_span
                    session.update_progress(current=u_done, total=u_total, percent=round(pct, 1), message=u_msg)

                up_res = upload_folder_to_gdrive(
                    local_folder=out_dir,
                    parent_folder_id=cfg.gdrive_folder_id,
                    subfolder_name=cfg.gdrive_subfolder_name or out_dir.name,
                    progress_cb=_on_upload_prog,
                )
                gdrive_url = up_res.get("folder_url")

            jezyk_galeria_url = None
            jezyk_galeria_slug = None
            if cfg.upload_to_jezyk_galeria:
                jg_start = 90.0 if cfg.upload_to_gdrive else export_end_pct
                jg_span = 99.5 - jg_start
                session.update_progress(
                    status="uploading",
                    stage_label="Publikacja w jeżyk Galeria (Cloudflare R2)",
                    current=0,
                    total=exported_jpgs,
                    percent=round(jg_start, 1),
                    message="Wysyłanie zdjęć do prywatnej galerii klienta...",
                )

                def _on_jg_prog(j_done: int, j_total: int, j_msg: str) -> None:
                    pct = jg_start + (j_done / max(1, j_total)) * jg_span
                    session.update_progress(current=j_done, total=j_total, percent=round(pct, 1), message=j_msg)

                jg_res = upload_folder_to_jezyk_galeria(
                    local_folder=out_dir,
                    gallery_name=cfg.jezyk_galeria_name or out_dir.name,
                    gallery_password=cfg.jezyk_galeria_password,
                    downloads_enabled=cfg.jezyk_galeria_downloads_enabled,
                    expiry_days=cfg.jezyk_galeria_expiry_days,
                    session_id=cfg.session_id,
                    progress_cb=_on_jg_prog,
                )
                jezyk_galeria_url = jg_res.get("gallery_url")
                jezyk_galeria_slug = jg_res.get("slug")

            fav_count = sum(1 for a in selected if a.item.is_favorite)
            if cfg.session_id:
                try:
                    studio_db.update_session_links(
                        cfg.session_id,
                        output_folder=str(out_dir),
                        gallery_url=jezyk_galeria_url,
                        gallery_password=cfg.jezyk_galeria_password,
                        galeria_slug=jezyk_galeria_slug,
                        gdrive_url=gdrive_url,
                        status="gallery_ready" if jezyk_galeria_url else None,
                    )
                except Exception as exc:
                    logger.debug("Nie udało się zaktualizować linków w karcie sesji: %s", exc)
            warn_suffix = f" (pominięto {len(failed_files)} uszkodzonych plików)" if failed_files else ""
            session.update_progress(
                status="completed",
                stage_label="Gotowe! Paczka przygotowana",
                current=total_work,
                total=total_work,
                percent=100.0,
                output_folder=str(out_dir),
                web_output_folder=str(web_dir) if web_dir is not None else None,
                highlights_folder=str(highlights_dir) if highlights_dir is not None else None,
                exported_count=exported_jpgs,
                favorites_count=fav_count,
                xmp_count=xmp_written,
                gdrive_url=gdrive_url,
                jezyk_galeria_url=jezyk_galeria_url,
                jezyk_galeria_slug=jezyk_galeria_slug,
                message=(
                    f"Zakończono! Zapisano {exported_jpgs} gotowych JPG-ów (sRGB 4:4:4)"
                    + (f", kopię Web {cfg.web_max_dim}px" if web_dir is not None else "")
                    + (f", {fav_count} kadrów Zajawki ★" if fav_count else "")
                    + (f", {xmp_written} plików .xmp dla Lightrooma" if xmp_written else "")
                    + (", wysłano na Dysk Google" if gdrive_url else "")
                    + (", opublikowano w jeżyk Galeria." if jezyk_galeria_url else ".")
                    + warn_suffix
                ),
            )
        except Exception as exc:
            logger.exception("Błąd eksportu w zadaniu %s", session.job_id)
            session.update_progress(
                status="error",
                stage_label="Błąd eksportu",
                error=str(exc),
                message=f"Błąd podczas eksportu: {exc}",
            )


pipeline_manager = PipelineManager()
