"""Serwer API FastAPI + WebSocket dla aplikacji jeżyk."""

from __future__ import annotations

import asyncio
import logging
import os
import platform
import subprocess
import sys
import threading
import uuid
from pathlib import Path
from typing import Any, Optional

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import __release_date__, __version__
from .config import (
    APP_NAME,
    BASE_DIR,
    SUPPORTED_EXTENSIONS,
    detect_compute_device,
    ensure_builtin_profiles,
    get_default_output_folder,
)
from . import db as studio_db
from .editor import PhotoEditor
from .gdrive import (
    connect_gdrive_oauth,
    disconnect_gdrive,
    get_gdrive_status,
    list_gdrive_folders,
    save_credentials_json,
)
from .jezyk_galeria import (
    delete_remote_gallery,
    fetch_remote_gallery_thumb,
    get_galeria_status,
    get_remote_gallery_detail,
    get_remote_gallery_selections,
    get_remote_site_profile,
    list_remote_galleries,
    save_galeria_config,
    test_galeria_connection,
    update_remote_gallery,
    update_remote_site_profile,
    upload_folder_to_jezyk_galeria,
    upload_remote_site_asset,
)
from .models import (
    CalibrateReferenceRequest,
    CreateProfileFromAdjustmentsRequest,
    CropMode,
    ImportPicksRequest,
    JezykGaleriaConfigRequest,
    JezykGaleriaPatchRequest,
    JezykGaleriaPullSelectionsRequest,
    JezykGaleriaUploadRequest,
    JobConfig,
    LivePreviewRequest,
    NamingMode,
    ReviewUpdateRequest,
    SceneNamesRequest,
    SyncAdjustmentsRequest,
)
from .pipeline import pipeline_manager
from .raw_io import (
    compute_photo_id,
    decode_hq_preview_float32,
    encode_hq_jpeg_bytes,
    is_raw_file,
    load_fast_preview_rgb,
    read_exif_metadata,
    scan_media_files,
    scan_media_files_multi,
)
from .style_profile import (
    calibrate_profile_from_reference,
    create_profile_from_adjustments,
    delete_profile,
    get_profile,
    list_profiles,
)
from .updater import apply_update, check_for_updates, get_runtime_release_info, schedule_self_restart

logger = logging.getLogger(__name__)

ensure_builtin_profiles()

app = FastAPI(title=APP_NAME, version=__version__)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

WEB_DIR = BASE_DIR / "web"
DEMO_SAMPLE_PATH = WEB_DIR / "demo_sample.jpg"
_SERVER_BOOT_ID = uuid.uuid4().hex[:12]


class FolderPathRequest(BaseModel):
    path: str = ""
    paths: list[str] = Field(default_factory=list)
    include_subfolders: bool = False


class JobConfigPatch(BaseModel):
    profile_id: Optional[str] = None
    edit_intensity: Optional[float] = Field(default=None, ge=0.0, le=1.5)
    denoise_strength: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    crop_mode: Optional[CropMode] = None
    aspect_ratio: Optional[str] = None
    watermark_text: Optional[str] = None
    split_scene_subfolders: Optional[bool] = None
    naming_mode: Optional[NamingMode] = None
    jpg_quality: Optional[int] = Field(default=None, ge=70, le=100)
    export_web_copy: Optional[bool] = None
    web_max_dim: Optional[int] = Field(default=None, ge=1200, le=6000)
    xmp_conflict_mode: Optional[str] = None
    bw_pairs_for_portraits: Optional[bool] = None
    output_folder: Optional[str] = None
    write_xmp_sidecars: Optional[bool] = None
    folder_time_offsets: Optional[dict[str, int]] = None
    camera_time_offsets: Optional[dict[str, int]] = None
    upload_to_gdrive: Optional[bool] = None
    gdrive_folder_id: Optional[str] = None
    upload_to_jezyk_galeria: Optional[bool] = None
    jezyk_galeria_name: Optional[str] = None
    jezyk_galeria_password: Optional[str] = None
    jezyk_galeria_downloads_enabled: Optional[bool] = None
    jezyk_galeria_expiry_days: Optional[int] = None
    session_id: Optional[str] = None


def _pick_folder_native(title: str = "Wybierz folder ze zdjęciami") -> tuple[Optional[str], bool]:
    """Otwiera natywne okno wyboru folderu i zwraca (ścieżka_lub_None, czy_obsługiwane)."""
    sys_name = platform.system()
    if sys_name == "Darwin":
        try:
            safe_title = title.replace("\\", "\\\\").replace('"', '\\"')
            script = f'POSIX path of (choose folder with prompt "{safe_title}")'
            out = subprocess.check_output(
                ["osascript", "-e", "activate", "-e", script], text=True, timeout=120
            ).strip()
            return (out or None), True
        except subprocess.CalledProcessError:
            # Użytkownik kliknął Anuluj w natywnym oknie macOS
            return None, True
        except Exception:
            pass
    if sys_name == "Windows":
        # Uruchom Tkinter w izolowanym podprocesie z wymuszonym UTF-8 (eliminuje Tcl_AsyncDelete oraz błędy polskich znaków)
        try:
            tk_code = (
                "import sys, tkinter as tk; from tkinter import filedialog; "
                "sys.stdout.reconfigure(encoding='utf-8'); "
                "r = tk.Tk(); r.withdraw(); "
                "r.attributes('-topmost', True); "
                "p = filedialog.askdirectory(title=sys.argv[1]); "
                "r.destroy(); print(p or '', end='')"
            )
            env = dict(os.environ, PYTHONUTF8="1", PYTHONIOENCODING="utf-8")
            out = subprocess.check_output(
                [sys.executable, "-c", tk_code, title],
                text=True,
                encoding="utf-8",
                errors="replace",
                env=env,
                timeout=180,
            ).strip()
            return (out or None), True
        except Exception as exc:
            logger.debug("Subprocesowy picker folderu Windows niedostępny: %s", exc)
    try:
        import tkinter as tk
        from tkinter import filedialog

        root = tk.Tk()
        root.withdraw()
        try:
            root.attributes("-topmost", True)
        except Exception:
            pass
        selected = filedialog.askdirectory(title=title)
        root.destroy()
        return (selected or None), True
    except Exception as exc:
        logger.debug("Natywny picker folderu niedostępny: %s", exc)
        return None, False


def _open_path_in_os(path: Path) -> bool:
    sys_name = platform.system()
    try:
        if sys_name == "Windows":
            os.startfile(str(path))  # type: ignore[attr-defined]
            return True
        if sys_name == "Darwin":
            subprocess.Popen(["open", str(path)])
            return True
        subprocess.Popen(["xdg-open", str(path)])
        return True
    except Exception as exc:
        logger.warning("Nie udało się otworzyć folderu %s: %s", path, exc)
        return False


# --- System & Utility ---


@app.get("/api/system")
def api_system_info() -> dict[str, Any]:
    rel = get_runtime_release_info()
    return {
        "app_name": APP_NAME,
        "version": rel["version"],
        "release_date": rel["release_date"],
        "commit_sha": rel["commit_sha"],
        "boot_id": _SERVER_BOOT_ID,
        "os": f"{platform.system()} {platform.release()}",
        "python": platform.python_version(),
        "compute_device": detect_compute_device(),
        "jezyk_galeria": get_galeria_status(),
        "gdrive": get_gdrive_status(),
        "has_demo_sample": DEMO_SAMPLE_PATH.exists(),
        "demo_sample_path": str(DEMO_SAMPLE_PATH) if DEMO_SAMPLE_PATH.exists() else None,
    }


@app.post("/api/pick-folder")
def api_pick_folder(title: str = "Wybierz folder") -> dict[str, Any]:
    picked, supported = _pick_folder_native(title=title)
    return {"path": picked, "supported": supported}


@app.post("/api/scan-folder")
def api_scan_folder(req: FolderPathRequest) -> dict[str, Any]:
    raw_list = [s.strip() for s in (req.paths or []) if s and s.strip()]
    if not raw_list and req.path and req.path.strip():
        raw_list = [req.path.strip()]
    if not raw_list:
        raise HTTPException(status_code=400, detail="Podaj co najmniej jedną ścieżkę folderu.")

    folder_paths = [Path(s) for s in raw_list]
    if len(folder_paths) == 1:
        single = folder_paths[0].expanduser().resolve()
        if not single.exists() or not single.is_dir():
            raise HTTPException(status_code=400, detail=f"Folder nie istnieje: {raw_list[0]}")

    files, multi_stats = scan_media_files_multi(folder_paths, recursive=req.include_subfolders)
    raw_count = sum(1 for f in files if is_raw_file(f))
    jpg_count = len(files) - raw_count
    exts = sorted({f.suffix.upper() for f in files})

    # Próbkuj EXIF z KAŻDEGO folderu źródłowego osobno (żeby wykryć wszystkie modele aparatów z 2 dysków!)
    camera_models_set: set[str] = set()
    by_parent_sample: dict[str, list[Path]] = {}
    for p in files:
        grp = by_parent_sample.setdefault(str(p.parent), [])
        if len(grp) < 25:
            grp.append(p)
    meta_cache: dict[str, dict[str, Any]] = {}
    for grp in by_parent_sample.values():
        for p in grp:
            m = read_exif_metadata(p)
            meta_cache[str(p)] = m
            cam = str(m.get("camera_model") or "").strip()
            if cam:
                camera_models_set.add(cam)

    preview_items = []
    for p in files[:120]:
        meta = meta_cache.get(str(p)) or read_exif_metadata(p)
        cam = str(meta.get("camera_model") or "").strip()
        if cam:
            camera_models_set.add(cam)
        preview_items.append(
            {
                "photo_id": compute_photo_id(p),
                "filename": p.name,
                "filepath": str(p),
                "source_folder": str(p.parent),
                "is_raw": is_raw_file(p),
                "timestamp_str": meta.get("timestamp_str"),
                "camera_model": cam,
                "camera_serial": str(meta.get("camera_serial") or "").strip(),
                "iso": meta.get("iso"),
                "focal_length": meta.get("focal_length"),
                "aperture": meta.get("aperture"),
                "shutter_speed": meta.get("shutter_speed"),
                "lens_model": str(meta.get("lens_model") or "").strip(),
            }
        )

    first_valid = multi_stats["folders"][0]["path"] if multi_stats["folders"] else raw_list[0]
    return {
        "path": first_valid,
        "folders": multi_stats["folders"],
        "missing_folders": multi_stats["missing_folders"],
        "dedup_exact": multi_stats["dedup_exact"],
        "dedup_pairs": multi_stats["dedup_pairs"],
        "default_output": get_default_output_folder(first_valid),
        "total_count": len(files),
        "raw_count": raw_count,
        "jpg_count": jpg_count,
        "extensions": exts,
        "camera_models": sorted(camera_models_set),
        "preview_items": preview_items,
    }


@app.get("/api/quick-thumb")
def api_quick_thumb(
    filepath: str = Query(...),
    max_dim: int = Query(default=480, ge=120, le=4096),
    hq: bool = Query(default=False),
):
    """Zwraca podgląd JPEG pliku RAW/JPG z dysku.

    - `hq=False`: szybka miniatura do paska filmstrip / siatki.
    - `hq=True`: ostry 16-bitowy podgląd RAW/JPG (4:4:4 sRGB, pełnoklatkowy demosaic, wspólny cache
      z `/api/live-preview`) do porównania Przed / Po w Lupie bez żadnego rozmazania.
    """
    p = Path(filepath).expanduser().resolve()
    if not p.exists() or not p.is_file():
        raise HTTPException(status_code=404, detail="Plik nie istnieje.")
    if p.suffix.lower() not in SUPPORTED_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Nieobsługiwany format pliku graficznego.")
    try:
        if hq:
            img_f32, _ = decode_hq_preview_float32(p, max_dim=max_dim)
            jpg_bytes = encode_hq_jpeg_bytes(img_f32, quality=94, subsampling=0)
            return Response(
                content=jpg_bytes,
                media_type="image/jpeg",
                headers={"Cache-Control": "private, max-age=120"},
            )
        rgb, _ = load_fast_preview_rgb(p, max_dim=max_dim)
        jpg_bytes = encode_hq_jpeg_bytes(rgb, quality=88, subsampling=1)
        return Response(
            content=jpg_bytes,
            media_type="image/jpeg",
            headers={"Cache-Control": "private, max-age=120"},
        )
    except Exception as exc:
        logger.warning("Błąd generowania podglądu %s: %s", p.name, exc)
        raise HTTPException(status_code=422, detail=f"Nie udało się odczytać zdjęcia: {p.name}") from exc


@app.post("/api/live-preview")
def api_live_preview(req: LivePreviewRequest):
    """Renderuje na żywo ostry podgląd 16-bit RAW/JPG w wybranym profilu stylu (JPEG 4:4:4 sRGB)."""
    p = Path(req.filepath).expanduser().resolve()
    if not p.exists() or not p.is_file():
        raise HTTPException(status_code=404, detail="Plik nie istnieje.")
    if p.suffix.lower() not in SUPPORTED_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Nieobsługiwany format pliku graficznego.")
    profile = get_profile(req.profile_id)
    editor = PhotoEditor(profile)
    face_boxes_norm = pipeline_manager.get_face_boxes_norm(req.job_id, req.photo_id)
    try:
        img_f32, meta = decode_hq_preview_float32(p, max_dim=req.max_dim)
        iso_val = meta.get("iso")
        edited_f32, tele = editor.process_image(
            img_f32,
            intensity=req.edit_intensity,
            crop_mode=req.crop_mode,
            is_bw=req.is_bw,
            face_boxes_norm=face_boxes_norm,
            user_ev_override=req.user_exposure_override,
            denoise_strength=req.denoise_strength,
            iso=iso_val,
            user_temp_override=req.user_temp_override,
            user_tint_override=req.user_tint_override,
            user_highlights_override=req.user_highlights_override,
            user_shadows_override=req.user_shadows_override,
            user_contrast_override=req.user_contrast_override,
            rotation_90=req.rotation_90,
            user_straighten_override=req.user_straighten_override,
            aspect_ratio=req.aspect_ratio_override or "3:2",
            watermark_text=req.watermark_text,
        )
    except Exception as exc:
        logger.warning("Błąd renderowania live-preview dla %s: %s", p.name, exc)
        raise HTTPException(status_code=422, detail=f"Nie udało się przetworzyć zdjęcia: {p.name}") from exc
    out_h, out_w = edited_f32.shape[:2]
    jpg_bytes = encode_hq_jpeg_bytes(edited_f32, quality=94, subsampling=0)
    lens_info = " · ".join(
        [x for x in (meta.get("focal_length"), meta.get("aperture"), meta.get("shutter_speed")) if x]
    )
    headers = {
        "X-Auto-EV": f"{tele.exposure_adj_ev:+.2f}",
        "X-Angle": f"{tele.straighten_angle:.2f}",
        "X-WB-Temp": f"{tele.wb_temp_shift:+.1f}",
        "X-Is-BW": "1" if tele.is_bw else "0",
        "X-Denoise-ISO": str(iso_val or ""),
        "X-Lens-Info": lens_info,
        "X-Out-W": str(out_w),
        "X-Out-H": str(out_h),
        "Cache-Control": "no-store",
    }
    return Response(content=jpg_bytes, media_type="image/jpeg", headers=headers)


@app.post("/api/open-folder")
def api_open_folder(req: FolderPathRequest) -> dict[str, Any]:
    folder = Path(req.path).expanduser().resolve()
    if not folder.exists():
        raise HTTPException(status_code=404, detail="Folder nie istnieje.")
    opened = _open_path_in_os(folder)
    return {"opened": opened, "path": str(folder)}


# --- Profile stylu ---


@app.get("/api/profiles")
def api_list_profiles():
    return [p.model_dump() for p in list_profiles()]


@app.post("/api/profiles/calibrate")
def api_calibrate_profile(req: CalibrateReferenceRequest):
    try:
        profile = calibrate_profile_from_reference(
            name=req.name,
            reference_folder=req.reference_folder,
            description=req.description,
            raw_pairs_folder=req.raw_pairs_folder,
        )
        return profile.model_dump()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/profiles/from-current")
def api_profile_from_current(req: CreateProfileFromAdjustmentsRequest):
    try:
        profile = create_profile_from_adjustments(
            name=req.name,
            base_profile_id=req.base_profile_id,
            description=req.description,
            edit_intensity=req.edit_intensity,
            user_exposure_override=req.user_exposure_override,
            user_temp_override=req.user_temp_override,
            user_tint_override=req.user_tint_override,
            user_highlights_override=req.user_highlights_override,
            user_shadows_override=req.user_shadows_override,
            user_contrast_override=req.user_contrast_override,
        )
        return profile.model_dump()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/app/check-update")
def api_check_update():
    return check_for_updates()


@app.post("/api/app/update")
def api_apply_update(auto_restart: bool = Query(default=True)):
    try:
        res = apply_update()
        res["boot_id"] = _SERVER_BOOT_ID
        if auto_restart and not os.environ.get("PYTEST_CURRENT_TEST"):
            schedule_self_restart(delay_sec=0.8)
        else:
            res["restarting"] = False
        return res
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/app/focus")
def api_focus_app():
    """Wyciąga działające natywne okno macOS na wierzch (w tym zminimalizowane) bez uprawnień System Events."""
    is_desktop = os.environ.get("JEZYK_DESKTOP_MODE") == "1"
    if sys.platform == "darwin" and is_desktop:
        try:
            from PyObjCTools import AppHelper  # type: ignore

            done = threading.Event()
            focused_flag = {"ok": False}

            def _bring_front() -> None:
                try:
                    from AppKit import NSApplication  # type: ignore

                    ns_app = NSApplication.sharedApplication()
                    wins = list(ns_app.windows() or [])
                    if wins:
                        ns_app.activateIgnoringOtherApps_(True)
                        for win in wins:
                            if hasattr(win, "isMiniaturized") and win.isMiniaturized():
                                win.deminiaturize_(None)
                            win.makeKeyAndOrderFront_(None)
                        focused_flag["ok"] = True
                except Exception:
                    pass
                finally:
                    done.set()

            AppHelper.callAfter(_bring_front)
            done.wait(1.0)
            return {"focused": focused_flag["ok"], "desktop": True}
        except Exception:
            return {"focused": False, "desktop": True}
    return {"focused": False, "desktop": is_desktop}


@app.delete("/api/profiles/{profile_id}")
def api_delete_profile(profile_id: str):
    try:
        ok = delete_profile(profile_id)
        if not ok:
            raise HTTPException(status_code=404, detail="Nie znaleziono profilu.")
        return {"deleted": True}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# --- Zadania (Jobs) ---


@app.post("/api/jobs")
def api_create_job(config: JobConfig):
    folders = config.resolved_input_folders()
    if not folders:
        raise HTTPException(status_code=400, detail="Wskaż co najmniej jeden folder źródłowy RAW/JPG.")
    valid_any = any(Path(f).expanduser().resolve().is_dir() for f in folders)
    if not valid_any:
        raise HTTPException(status_code=400, detail=f"Żaden ze wskazanych folderów nie istnieje: {', '.join(folders)}")
    session = pipeline_manager.create_and_start_job(config)
    return {"job_id": session.job_id, "progress": session.progress.model_dump()}


@app.get("/api/jobs/saved-reviews")
def api_list_saved_reviews():
    return {"reviews": studio_db.list_review_snapshots(limit=8)}


@app.post("/api/jobs/restore-review")
def api_restore_review(payload: dict[str, Any]):
    key = str(payload.get("session_key") or "").strip()
    if not key:
        raise HTTPException(status_code=400, detail="Brak session_key.")
    session = pipeline_manager.restore_review_session(key)
    if not session:
        raise HTTPException(status_code=404, detail="Nie znaleziono zapisanej selekcji.")
    return {
        "job_id": session.job_id,
        "config": session.config.model_dump(),
        "progress": session.progress.model_dump(),
        "scene_names": session.scene_names,
    }


@app.get("/api/jobs/{job_id}")
def api_get_job(job_id: str):
    session = pipeline_manager.get_job(job_id)
    if not session:
        raise HTTPException(status_code=404, detail="Nie znaleziono zadania.")
    return {
        "job_id": session.job_id,
        "config": session.config.model_dump(),
        "progress": session.progress.model_dump(),
    }


@app.patch("/api/jobs/{job_id}/config")
def api_patch_job_config(job_id: str, patch: JobConfigPatch):
    session = pipeline_manager.get_job(job_id)
    if not session:
        raise HTTPException(status_code=404, detail="Nie znaleziono zadania.")
    data = patch.model_dump(exclude_none=True)
    visual_changed = any(
        k in data and getattr(session.config, k) != data[k]
        for k in ("profile_id", "edit_intensity", "denoise_strength", "crop_mode", "aspect_ratio", "watermark_text")
    )
    if "xmp_conflict_mode" in data and data["xmp_conflict_mode"] not in ("overwrite", "backup", "skip"):
        raise HTTPException(status_code=400, detail="Niepoprawny tryb xmp_conflict_mode.")
    bw_pairs_changed = (
        "bw_pairs_for_portraits" in data
        and session.config.bw_pairs_for_portraits != data["bw_pairs_for_portraits"]
    )
    for k, v in data.items():
        setattr(session.config, k, v)
    if bw_pairs_changed:
        pipeline_manager.sync_bw_pairs(session)
    if visual_changed or bw_pairs_changed:
        pipeline_manager.invalidate_edited_previews(session)
    return {
        "config": session.config.model_dump(),
        "previews_invalidated": bool(visual_changed or bw_pairs_changed),
    }


@app.get("/api/jobs/{job_id}/items")
def api_get_job_items(job_id: str, filter_mode: str = "all"):
    session = pipeline_manager.get_job(job_id)
    if not session:
        raise HTTPException(status_code=404, detail="Nie znaleziono zadania.")
    items = [a.item for a in session.analyses]
    if filter_mode == "selected":
        items = [it for it in items if it.selected]
    elif filter_mode == "rejected":
        items = [it for it in items if not it.selected]
    elif filter_mode == "bw":
        items = [it for it in items if it.selected and (it.is_bw or it.bw_pair)]
    elif filter_mode == "favorites":
        items = [it for it in items if it.is_favorite]
    elif filter_mode.startswith("scene:"):
        try:
            sid = int(filter_mode.split(":", 1)[1])
            items = [it for it in items if it.scene_id == sid]
        except ValueError:
            pass
    return {"items": [it.model_dump() for it in items], "total": len(items)}


@app.post("/api/jobs/{job_id}/sync-adjustments")
def api_sync_adjustments(job_id: str, req: SyncAdjustmentsRequest):
    session = pipeline_manager.get_job(job_id)
    if not session:
        raise HTTPException(status_code=404, detail="Nie znaleziono zadania.")
    try:
        updated_count = pipeline_manager.sync_adjustments(session, req)
        return {"updated_count": updated_count, "scope": req.scope}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.patch("/api/jobs/{job_id}/items")
def api_update_review_item(job_id: str, req: ReviewUpdateRequest):
    session = pipeline_manager.get_job(job_id)
    if not session:
        raise HTTPException(status_code=404, detail="Nie znaleziono zadania.")
    try:
        updated = pipeline_manager.update_review_item(session, req)
        return {"item": updated.model_dump(), "stats": session.progress.stats}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/jobs/{job_id}/export")
def api_start_export(job_id: str):
    session = pipeline_manager.get_job(job_id)
    if not session:
        raise HTTPException(status_code=404, detail="Nie znaleziono zadania.")
    started = pipeline_manager.start_export_phase(session)
    return {"started": started, "progress": session.progress.model_dump()}


@app.post("/api/jobs/{job_id}/export-favorites")
def api_export_favorites(job_id: str):
    session = pipeline_manager.get_job(job_id)
    if not session:
        raise HTTPException(status_code=404, detail="Nie znaleziono zadania.")
    try:
        return pipeline_manager.export_favorites_only(session)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/jobs/{job_id}/export-xmp-only")
def api_export_xmp_only(job_id: str):
    session = pipeline_manager.get_job(job_id)
    if not session:
        raise HTTPException(status_code=404, detail="Nie znaleziono zadania.")
    return pipeline_manager.export_xmp_only(session)


@app.post("/api/jobs/{job_id}/import-picks")
def api_import_picks(job_id: str, req: ImportPicksRequest):
    session = pipeline_manager.get_job(job_id)
    if not session:
        raise HTTPException(status_code=404, detail="Nie znaleziono zadania.")
    return pipeline_manager.import_client_picks(session, req.raw_text, req.mark_others_rejected)


@app.post("/api/jobs/{job_id}/scene-names")
def api_save_scene_names(job_id: str, req: SceneNamesRequest):
    session = pipeline_manager.get_job(job_id)
    if not session:
        raise HTTPException(status_code=404, detail="Nie znaleziono zadania.")
    session.scene_names.update({str(k): str(v).strip() for k, v in req.scene_names.items()})
    pipeline_manager._persist_review(session)
    return {"scene_names": session.scene_names}


@app.get("/api/jobs/{job_id}/thumb/{photo_id}/{kind}")
def api_get_thumb(job_id: str, photo_id: str, kind: str):
    session = pipeline_manager.get_job(job_id)
    if not session:
        raise HTTPException(status_code=404, detail="Nie znaleziono zadania.")
    if kind not in ("orig", "edited"):
        raise HTTPException(status_code=400, detail="Niepoprawny typ miniatury.")
    path = session.cache_dir / f"{photo_id}_{kind}.jpg"
    if not path.exists() and kind == "edited":
        rendered = pipeline_manager.render_edited_preview(session, photo_id)
        if rendered:
            path = rendered
    if not path.exists():
        raise HTTPException(status_code=404, detail="Miniatura niedostępna.")
    return FileResponse(str(path), media_type="image/jpeg")


@app.websocket("/ws/jobs/{job_id}")
async def ws_job_progress(websocket: WebSocket, job_id: str):
    await websocket.accept()
    session = pipeline_manager.get_job(job_id)
    if not session:
        await websocket.send_json({"error": "Nie znaleziono zadania."})
        await websocket.close()
        return

    loop = asyncio.get_running_loop()
    queue = session.subscribe(loop)
    try:
        await websocket.send_json(session.progress.model_dump())
        while True:
            try:
                payload = await asyncio.wait_for(queue.get(), timeout=20.0)
                await websocket.send_json(payload)
            except asyncio.TimeoutError:
                await websocket.send_json(session.progress.model_dump())
    except WebSocketDisconnect:
        pass
    finally:
        session.unsubscribe(queue)


# --- jeżyk Galeria (Cloudflare Workers + R2 + D1 — 0 zł transferu) ---


@app.get("/api/galeria/status")
def api_galeria_status():
    return get_galeria_status()


@app.put("/api/galeria/config")
def api_galeria_save_config(req: JezykGaleriaConfigRequest):
    return save_galeria_config(
        endpoint_url=req.endpoint_url,
        admin_token=req.admin_token,
        studio_name=req.studio_name,
        default_expiry_days=req.default_expiry_days,
        default_downloads_enabled=req.default_downloads_enabled,
    )


@app.post("/api/galeria/test")
def api_galeria_test(req: Optional[JezykGaleriaConfigRequest] = None):
    try:
        return test_galeria_connection(
            endpoint_url=req.endpoint_url if req else None,
            admin_token=req.admin_token if req else None,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/galeria/galleries")
def api_galeria_list():
    try:
        return {"galleries": list_remote_galleries()}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/galeria/upload")
def api_galeria_upload(req: JezykGaleriaUploadRequest):
    folder = Path(req.local_folder).expanduser().resolve()
    if not folder.exists() or not folder.is_dir():
        raise HTTPException(status_code=400, detail=f"Folder nie istnieje: {req.local_folder}")
    try:
        return upload_folder_to_jezyk_galeria(
            local_folder=folder,
            gallery_name=req.gallery_name,
            gallery_password=req.gallery_password,
            slug=req.slug,
            subtitle=req.subtitle,
            event_date=req.event_date,
            location=req.location,
            downloads_enabled=req.downloads_enabled,
            expiry_days=req.expiry_days,
            session_id=req.session_id,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.patch("/api/galeria/galleries/{slug}")
def api_galeria_patch(slug: str, req: JezykGaleriaPatchRequest):
    try:
        return update_remote_gallery(slug, req.model_dump(exclude_none=True))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/api/galeria/galleries/{slug}")
def api_galeria_delete(slug: str):
    try:
        return delete_remote_gallery(slug)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/galeria/galleries/{slug}/detail")
def api_galeria_detail(slug: str):
    try:
        return get_remote_gallery_detail(slug)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/galeria/galleries/{slug}/photos/{photo_id}/thumb")
def api_galeria_photo_thumb(slug: str, photo_id: str):
    try:
        data, ctype = fetch_remote_gallery_thumb(slug, photo_id)
        return Response(
            content=data,
            media_type=ctype,
            headers={"Cache-Control": "private, max-age=3600"},
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/galeria/profile")
def api_galeria_get_profile():
    try:
        return get_remote_site_profile()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.put("/api/galeria/profile")
def api_galeria_put_profile(payload: dict[str, Any]):
    try:
        return update_remote_site_profile(payload)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/galeria/site-assets/{slot}")
async def api_galeria_upload_site_asset(
    slot: str,
    file: UploadFile = File(...),
    max_dim: int = Form(2400),
):
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Plik jest pusty.")
    if len(raw) > 35 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Plik jest za duży (maks. 35 MB).")
    try:
        return upload_remote_site_asset(slot, raw, filename=file.filename or "image.jpg", max_dim=max_dim)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/galeria/galleries/{slug}/pull-selections")
def api_galeria_pull_selections(slug: str, req: Optional[JezykGaleriaPullSelectionsRequest] = None):
    try:
        sel = get_remote_gallery_selections(slug)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    target_session_id = (req.session_id if req else None) or sel.get("studio_session_id")
    updated_session = None
    if target_session_id:
        try:
            updated_session = studio_db.update_session_links(
                str(target_session_id),
                galeria_slug=slug,
            )
        except Exception as exc:
            logger.debug("Nie udało się zaktualizować linku galerii w sesji %s: %s", target_session_id, exc)

    imported_job_result = None
    if req and req.job_id:
        job_session = pipeline_manager.get_job(req.job_id)
        if job_session:
            all_names = list(sel.get("original_filenames") or []) + list(sel.get("filenames") or [])
            names_blob = "\n".join(dict.fromkeys(str(n) for n in all_names if n))
            imported_job_result = pipeline_manager.import_client_picks(
                job_session,
                names_blob,
                mark_others_rejected=bool(req.mark_others_rejected),
            )

    return {
        **sel,
        "session_updated": updated_session is not None,
        "updated_session": updated_session,
        "job_import": imported_job_result,
    }


# --- Google Drive ---


@app.get("/api/gdrive/status")
def api_gdrive_status():
    return get_gdrive_status()


@app.post("/api/gdrive/credentials")
async def api_gdrive_upload_credentials(file: UploadFile = File(...)):
    content = await file.read()
    try:
        save_credentials_json(content)
        return {"saved": True, "status": get_gdrive_status()}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/gdrive/connect")
def api_gdrive_connect():
    try:
        return connect_gdrive_oauth()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/gdrive/disconnect")
def api_gdrive_disconnect():
    disconnect_gdrive()
    return get_gdrive_status()


@app.get("/api/gdrive/folders")
def api_gdrive_folders():
    try:
        return {"folders": list_gdrive_folders()}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# --- Harmonogram sesji, Albumy i Finanse (100% lokalnie w SQLite) ---


@app.get("/api/studio/sessions")
def api_studio_list_sessions():
    return {"sessions": studio_db.list_sessions()}


@app.post("/api/studio/sessions")
def api_studio_create_session(payload: dict[str, Any]):
    try:
        return studio_db.upsert_session(payload)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.put("/api/studio/sessions/{session_id}")
def api_studio_update_session(session_id: str, payload: dict[str, Any]):
    try:
        return studio_db.upsert_session(payload, session_id=session_id)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/api/studio/sessions/{session_id}")
def api_studio_delete_session(session_id: str):
    ok = studio_db.delete_session(session_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Nie znaleziono sesji.")
    return {"deleted": True}


@app.post("/api/studio/sessions/{session_id}/payments")
def api_studio_add_payment(session_id: str, payload: dict[str, Any]):
    try:
        return studio_db.add_payment(session_id, payload)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/api/studio/payments/{payment_id}")
def api_studio_delete_payment(payment_id: str):
    res = studio_db.delete_payment(payment_id)
    if res is None:
        raise HTTPException(status_code=404, detail="Nie znaleziono wpłaty.")
    return res


@app.get("/api/studio/finance-summary")
def api_studio_finance_summary(
    mode: str = Query(default="payment_date"),
    year: Optional[int] = Query(default=None),
    month: Optional[int] = Query(default=None),
    quarter: Optional[int] = Query(default=None),
):
    return studio_db.compute_finance_summary(mode=mode, year=year, month=month, quarter=quarter)


@app.get("/api/studio/settings")
def api_studio_get_settings():
    return studio_db.get_all_settings()


@app.put("/api/studio/settings")
def api_studio_set_settings(payload: dict[str, Any]):
    return studio_db.set_settings(payload)


def _downloads_dir() -> Path:
    d = Path.home() / "Downloads"
    d.mkdir(parents=True, exist_ok=True)
    return d


@app.post("/api/studio/export-csv")
def api_studio_export_csv(payload: dict[str, Any]):
    import csv

    billing_filter = str(payload.get("billing_filter") or "all")
    sessions = studio_db.list_sessions()
    if billing_filter in ("invoice", "no_invoice"):
        sessions = [s for s in sessions if s.get("billing_mode") == billing_filter]

    out_path = _downloads_dir() / f"jezyk_finanse_{billing_filter}.csv"
    with open(out_path, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f, delimiter=";")
        w.writerow([
            "Data sesji", "Klient", "Kategoria", "Status", "Dokument", "Typ faktury",
            "Numer faktury", "Status faktury", "Stawka za sesje",
            "Dodatki", "Razem brutto", "Wplacono", "Pozostalo", "Albumy",
            "Liczba albumow", "Koszt albumow", "Inne koszty", "Zysk netto",
        ])
        for s in sessions:
            w.writerow([
                s.get("primary_date", ""),
                s.get("client_name", ""),
                s.get("category", ""),
                s.get("status", ""),
                "Faktura" if s.get("billing_mode") == "invoice" else "Bez faktury",
                s.get("invoice_type", ""),
                s.get("invoice_number", ""),
                s.get("invoice_status", ""),
                f"{s.get('base_price', 0):.2f}".replace(".", ","),
                f"{s.get('extra_fee', 0):.2f}".replace(".", ","),
                f"{s.get('total_price', 0):.2f}".replace(".", ","),
                f"{s.get('paid_total', 0):.2f}".replace(".", ","),
                f"{s.get('remaining_amount', 0):.2f}".replace(".", ","),
                "TAK" if s.get("has_albums") else "NIE",
                s.get("album_count", 0),
                f"{s.get('album_cost', 0):.2f}".replace(".", ","),
                f"{s.get('other_costs', 0):.2f}".replace(".", ","),
                f"{s.get('net_profit', 0):.2f}".replace(".", ","),
            ])
    _open_path_in_os(out_path.parent)
    return {"path": str(out_path), "rows": len(sessions)}


@app.post("/api/studio/sessions/{session_id}/export-ics")
def api_studio_export_ics(session_id: str):
    s = studio_db.get_session(session_id)
    if not s:
        raise HTTPException(status_code=404, detail="Nie znaleziono sesji.")
    dates = s.get("dates") or []
    if not dates:
        raise HTTPException(status_code=400, detail="Ta sesja nie ma jeszcze żadnego terminu w kalendarzu.")

    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//jezyk//Studio Harmonogram//PL",
    ]
    for idx, d in enumerate(dates, start=1):
        ev_date = (d.get("event_date") or "").replace("-", "")
        if len(ev_date) != 8:
            continue
        st = (d.get("start_time") or "10:00").replace(":", "")[:4].ljust(4, "0")
        en = (d.get("end_time") or "18:00").replace(":", "")[:4].ljust(4, "0")
        summary = f"{s.get('client_name') or 'Sesja'}" + (f" — {d['label']}" if d.get("label") else "")
        loc = (d.get("location") or "").replace(",", "\\,")
        lines.extend([
            "BEGIN:VEVENT",
            f"UID:{session_id}-{idx}@jezyk.studio",
            f"DTSTART:{ev_date}T{st}00",
            f"DTEND:{ev_date}T{en}00",
            f"SUMMARY:{summary}",
            f"LOCATION:{loc}",
            f"DESCRIPTION:Sesja fotograficzna. Tel: {s.get('client_phone', '')}",
            "END:VEVENT",
        ])
    lines.append("END:VCALENDAR")
    safe_name = "".join(ch if ch.isalnum() else "_" for ch in (s.get("client_name") or session_id))[:32]
    out_path = _downloads_dir() / f"jezyk_{safe_name}.ics"
    out_path.write_text("\r\n".join(lines) + "\r\n", encoding="utf-8")
    _open_path_in_os(out_path.parent)
    return {"path": str(out_path)}


# --- Statyczny frontend ---

if WEB_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(WEB_DIR)), name="static")


@app.get("/")
def serve_index():
    index_file = WEB_DIR / "index.html"
    if not index_file.exists():
        raise HTTPException(status_code=404, detail="Brak plików interfejsu w folderze web/.")
    return FileResponse(str(index_file), headers={"Cache-Control": "no-cache"})
