"""Modele danych (Pydantic) dla API, konfiguracji zadań, profili stylu oraz wysyłki jeżyk Galeria / Google Drive."""

from __future__ import annotations

from enum import Enum
from typing import Any, Literal, Optional
from pydantic import BaseModel, Field


class CropMode(str, Enum):
    STRAIGHTEN_ONLY = "straighten_only"
    SMART_CROP_32 = "smart_crop_32"
    NONE = "none"


class WorkMode(str, Enum):
    FULL_AUTO = "full_auto"
    QUICK_REVIEW = "quick_review"


class NamingMode(str, Enum):
    CHRONO_WITH_ORIG = "chrono_with_orig"  # 001_IMG_4821.jpg
    CHRONO_SIMPLE = "chrono_simple"        # 001.jpg
    ORIGINAL = "original"                  # IMG_4821.jpg


class JobConfig(BaseModel):
    input_folder: str = Field(default="", description="Ścieżka do folderu ze zdjęciami RAW/JPG (wsteczna kompatybilność)")
    input_folders: list[str] = Field(
        default_factory=list,
        description="Lista folderów źródłowych (np. z dwóch różnych dysków / kart SD)",
    )
    include_subfolders: bool = Field(
        default=False,
        description="Czy skanować podfoldery (np. 35mm + 85mm / dwa aparaty naraz)",
    )
    camera_time_offsets: dict[str, int] = Field(
        default_factory=dict,
        description="Korekta zegara w sekundach dla poszczególnych modeli/numerów seryjnych aparatów",
    )
    folder_time_offsets: dict[str, int] = Field(
        default_factory=dict,
        description="Korekta zegara w sekundach per folder źródłowy (dla 2 identycznych korpusów)",
    )
    session_id: Optional[str] = Field(
        default=None,
        description="Opcjonalne powiązanie z kartą sesji w Harmonogramie",
    )
    aspect_ratio: Literal["3:2", "4:5", "1:1"] = Field(default="3:2")
    watermark_text: Optional[str] = Field(
        default=None,
        description="Opcjonalny dyskretny znak wodny (tryb proofing do wyboru klienta)",
    )

    def resolved_input_folders(self) -> list[str]:
        out: list[str] = []
        for f in (self.input_folders or []):
            s = str(f).strip()
            if s and s not in out:
                out.append(s)
        if not out and self.input_folder and self.input_folder.strip():
            out.append(self.input_folder.strip())
        return out
    output_folder: Optional[str] = Field(
        default=None, description="Folder docelowy (domyślnie obok folderu wejściowego)"
    )
    profile_id: str = Field(
        default="jezyk_clean_bright_natural",
        description="ID profilu stylu obróbki",
    )
    target_count: int = Field(
        default=135, ge=1, le=2000, description="Docelowa liczba wybranych zdjęć"
    )
    work_mode: WorkMode = Field(
        default=WorkMode.QUICK_REVIEW,
        description="Pełny automat (1 klik) lub Szybka weryfikacja przed eksportem",
    )
    edit_intensity: float = Field(
        default=0.75, ge=0.0, le=1.5, description="Siła obróbki (domyślnie lekka)"
    )
    denoise_strength: float = Field(
        default=0.5,
        ge=0.0,
        le=1.0,
        description="Siła adaptacyjnego odszumiania chrominancji i cieni (Guided Filter, zero rozmazania)",
    )
    crop_mode: CropMode = Field(
        default=CropMode.STRAIGHTEN_ONLY,
        description="Tryb prostowania i kadrowania (zawsze 3:2 / 2:3)",
    )
    bw_ratio: float = Field(
        default=0.10,
        ge=0.0,
        le=0.5,
        description="Docelowy udział klasycznego B&W (0.0 = 100% kolor, 0.10 = ~10% B&W)",
    )
    bw_pairs_for_portraits: bool = Field(
        default=False,
        description="Czy dla topowych portretów eksportować parę Kolor + B&W",
    )
    detect_blur: bool = Field(default=True)
    detect_blinks: bool = Field(default=True)
    deduplicate_bursts: bool = Field(default=True)
    chronological_balance: bool = Field(default=True)
    jpg_quality: int = Field(default=95, ge=70, le=100)
    export_web_copy: bool = Field(
        default=False,
        description="Czy eksportować też lekką, ostrą kopię Web (domyślnie 3000px)",
    )
    web_max_dim: int = Field(default=3000, ge=1200, le=6000)
    naming_mode: NamingMode = Field(default=NamingMode.CHRONO_WITH_ORIG)
    split_scene_subfolders: bool = Field(
        default=False,
        description="Czy dzielić eksport na podfoldery scen (domyślnie ciągła galeria)",
    )
    write_xmp_sidecars: bool = Field(
        default=True,
        description="Czy zapisać pliki .xmp obok RAW-ów dla Adobe Lightroom Classic",
    )
    xmp_conflict_mode: Literal["overwrite", "backup", "skip"] = Field(
        default="backup",
        description="Co zrobić, gdy obok RAW istnieje już plik .xmp z Lightrooma",
    )
    # Wysyłka na Dysk Google
    upload_to_gdrive: bool = Field(
        default=False,
        description="Czy automatycznie wysłać gotową paczkę na wybrany Dysk Google",
    )
    gdrive_folder_id: Optional[str] = Field(default=None)
    gdrive_subfolder_name: Optional[str] = Field(default=None)
    # Wysyłka 1-klik do jeżyk Galeria (Cloudflare Workers + R2)
    upload_to_jezyk_galeria: bool = Field(
        default=False,
        description="Czy automatycznie opublikować galerię w jeżyk Galeria (Cloudflare R2, 0 zł transferu)",
    )
    jezyk_galeria_name: Optional[str] = Field(default=None)
    jezyk_galeria_password: Optional[str] = Field(default=None)
    jezyk_galeria_downloads_enabled: bool = Field(default=True)
    jezyk_galeria_expiry_days: int = Field(default=180, ge=0, le=1825)


class PhotoItem(BaseModel):
    photo_id: str
    filename: str
    filepath: str
    is_raw: bool
    timestamp: Optional[float] = None
    timestamp_str: Optional[str] = None
    width: int = 0
    height: int = 0
    orientation: str = "horizontal"
    source_folder: str = ""
    camera_model: str = ""
    camera_serial: str = ""
    iso: Optional[int] = None
    focal_length: Optional[str] = None
    aperture: Optional[str] = None
    shutter_speed: Optional[str] = None
    lens_model: str = ""
    adjusted_datetime_raw: Optional[str] = None
    scene_id: int = 0
    burst_group_id: int = 0
    face_count: int = 0
    face_boxes_norm: list[list[float]] = Field(default_factory=list)
    eyes_open_score: float = 1.0
    sharpness_score: float = 0.0
    exposure_score: float = 0.0
    overall_score: float = 0.0
    selected: bool = False
    is_favorite: bool = False
    rejected_reason: Optional[str] = None
    is_bw: bool = False
    bw_pair: bool = False
    rotation_90: int = 0
    user_straighten_override: float = 0.0
    aspect_ratio_override: Optional[str] = None
    straighten_angle: float = 0.0
    exposure_adj_ev: float = 0.0
    wb_temp_shift: float = 0.0
    user_exposure_override: float = 0.0
    user_temp_override: float = 0.0
    user_tint_override: float = 0.0
    user_highlights_override: float = 0.0
    user_shadows_override: float = 0.0
    user_contrast_override: float = 0.0
    thumb_orig_url: Optional[str] = None
    thumb_edited_url: Optional[str] = None


class JobProgress(BaseModel):
    job_id: str
    status: Literal[
        "idle",
        "scanning",
        "culling",
        "previewing",
        "awaiting_review",
        "exporting",
        "uploading",
        "completed",
        "error",
    ] = "idle"
    stage_label: str = "Gotowy"
    current: int = 0
    total: int = 0
    percent: float = 0.0
    message: str = ""
    error: Optional[str] = None
    output_folder: Optional[str] = None
    web_output_folder: Optional[str] = None
    highlights_folder: Optional[str] = None
    exported_count: int = 0
    favorites_count: int = 0
    xmp_count: int = 0
    gdrive_url: Optional[str] = None
    jezyk_galeria_url: Optional[str] = None
    jezyk_galeria_slug: Optional[str] = None
    stats: dict[str, Any] = Field(default_factory=dict)


class StyleProfileModel(BaseModel):
    id: str
    name: str
    tag: str = "Własny"
    category: str = "Własny"
    camera_match: str = ""
    swatch: list[str] = Field(default_factory=lambda: ["#f2efe9", "#c9a66b", "#5c6858", "#20201e"])
    description: str = ""
    is_builtin: bool = False
    source_type: str = "reference_pack"
    force_bw: bool = False
    target_luma: float = 0.54
    exposure_bias: float = 0.22
    highlight_recovery: float = 0.58
    shadow_lift: float = 0.24
    black_point: float = 0.015
    fade: float = 0.0
    contrast: float = 1.07
    clarity: float = 0.0
    warmth: float = 0.03
    tint: float = 0.0
    wb_strength: float = 0.72
    vibrance: float = 0.08
    saturation: float = 1.02
    green_shift: float = -0.06
    green_hue_shift: float = 0.0
    blue_shift: float = 0.0
    blue_hue_shift: float = 0.0
    red_shift: float = 0.0
    skin_luma_boost: float = 0.0
    skin_hue_shift: float = 0.0
    shadow_tint_hue: float = 0.0
    shadow_tint_sat: float = 0.0
    highlight_tint_hue: float = 0.0
    highlight_tint_sat: float = 0.0
    skin_protection: float = 0.85
    sharpen_amount: float = 0.32
    vignette: float = 0.0
    grain: float = 0.0
    bw_contrast: float = 1.16
    bw_black_point: float = 0.02
    bw_red_weight: float = 0.34
    bw_green_weight: float = 0.50
    bw_blue_weight: float = 0.16
    lut_path: Optional[str] = None


class CalibrateReferenceRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=80)
    description: str = ""
    reference_folder: str
    raw_pairs_folder: Optional[str] = None


class ReviewUpdateRequest(BaseModel):
    photo_id: str
    selected: Optional[bool] = None
    is_favorite: Optional[bool] = None
    is_bw: Optional[bool] = None
    bw_pair: Optional[bool] = None
    rotation_90: Optional[int] = Field(default=None, ge=0, le=270)
    user_straighten_override: Optional[float] = Field(default=None, ge=-10.0, le=10.0)
    aspect_ratio_override: Optional[Literal["3:2", "4:5", "1:1"]] = None
    user_exposure_override: Optional[float] = Field(default=None, ge=-2.0, le=2.0)
    user_temp_override: Optional[float] = Field(default=None, ge=-30.0, le=30.0)
    user_tint_override: Optional[float] = Field(default=None, ge=-30.0, le=30.0)
    user_highlights_override: Optional[float] = Field(default=None, ge=-1.0, le=1.0)
    user_shadows_override: Optional[float] = Field(default=None, ge=-1.0, le=1.0)
    user_contrast_override: Optional[float] = Field(default=None, ge=-0.35, le=0.35)


class ImportPicksRequest(BaseModel):
    raw_text: str
    mark_others_rejected: bool = False


class SceneNamesRequest(BaseModel):
    scene_names: dict[str, str] = Field(default_factory=dict)


class SyncAdjustmentsRequest(BaseModel):
    source_photo_id: str
    scope: Literal["scene", "selected", "all"] = "scene"


class CreateProfileFromAdjustmentsRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=80)
    base_profile_id: str = "jezyk_clean_bright_natural"
    description: str = ""
    edit_intensity: float = Field(default=0.75, ge=0.0, le=1.5)
    user_exposure_override: float = Field(default=0.0, ge=-2.0, le=2.0)
    user_temp_override: float = Field(default=0.0, ge=-30.0, le=30.0)
    user_tint_override: float = Field(default=0.0, ge=-30.0, le=30.0)
    user_highlights_override: float = Field(default=0.0, ge=-1.0, le=1.0)
    user_shadows_override: float = Field(default=0.0, ge=-1.0, le=1.0)
    user_contrast_override: float = Field(default=0.0, ge=-0.35, le=0.35)


class LivePreviewRequest(BaseModel):
    filepath: str
    profile_id: str = "jezyk_clean_bright_natural"
    edit_intensity: float = Field(default=0.75, ge=0.0, le=1.5)
    denoise_strength: float = Field(default=0.5, ge=0.0, le=1.0)
    crop_mode: CropMode = CropMode.STRAIGHTEN_ONLY
    aspect_ratio_override: Optional[Literal["3:2", "4:5", "1:1"]] = None
    rotation_90: int = Field(default=0, ge=0, le=270)
    user_straighten_override: float = Field(default=0.0, ge=-10.0, le=10.0)
    watermark_text: Optional[str] = None
    is_bw: bool = False
    user_exposure_override: float = Field(default=0.0, ge=-2.0, le=2.0)
    user_temp_override: float = Field(default=0.0, ge=-30.0, le=30.0)
    user_tint_override: float = Field(default=0.0, ge=-30.0, le=30.0)
    user_highlights_override: float = Field(default=0.0, ge=-1.0, le=1.0)
    user_shadows_override: float = Field(default=0.0, ge=-1.0, le=1.0)
    user_contrast_override: float = Field(default=0.0, ge=-0.35, le=0.35)
    max_dim: int = Field(default=1920, ge=320, le=4096)
    job_id: Optional[str] = None
    photo_id: Optional[str] = None


class JezykGaleriaConfigRequest(BaseModel):
    endpoint_url: Optional[str] = None
    admin_token: Optional[str] = None
    studio_name: Optional[str] = None
    default_expiry_days: Optional[int] = Field(default=None, ge=0, le=1825)
    default_downloads_enabled: Optional[bool] = None


class JezykGaleriaUploadRequest(BaseModel):
    local_folder: str
    gallery_name: Optional[str] = None
    gallery_password: Optional[str] = None
    slug: Optional[str] = None
    subtitle: str = "Reportaż fotograficzny"
    event_date: str = ""
    location: str = ""
    downloads_enabled: Optional[bool] = None
    expiry_days: Optional[int] = Field(default=None, ge=0, le=1825)
    session_id: Optional[str] = None


class JezykGaleriaPatchRequest(BaseModel):
    title: Optional[str] = None
    downloads_enabled: Optional[bool] = None
    proofing_enabled: Optional[bool] = None
    expires_at: Optional[str] = None
    password: Optional[str] = None
    cover_photo_id: Optional[str] = None
    studio_session_id: Optional[str] = None


class JezykGaleriaPullSelectionsRequest(BaseModel):
    session_id: Optional[str] = None
    job_id: Optional[str] = None
    mark_others_rejected: bool = False
