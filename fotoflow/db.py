"""Lokalna baza SQLite dla aplikacji jeżyk (harmonogram sesji, albumy, finanse, ustawienia, zapisane selekcje).

- Przechowywana poza folderem aplikacji (%LOCALAPPDATA%\\jezyk\\studio.db na Windows,
  ~/Library/Application Support/jezyk/studio.db na macOS), dzięki czemu aktualizacja ZIP
  nigdy nie usunie harmonogramu ani finansów.
- Tryb WAL + synchronous=FULL + jawny wal_checkpoint(TRUNCATE) przed zamknięciem procesu.
- Zero zewnętrznych zależności (wbudowany sqlite3).
"""

from __future__ import annotations

import json
import logging
import os
import shutil
import sqlite3
import sys
import threading
import uuid
from datetime import date, datetime
from pathlib import Path
from typing import Any, Optional

logger = logging.getLogger(__name__)

_DB_LOCK = threading.RLock()
_INITIALIZED_PATH: Optional[Path] = None


def get_data_dir() -> Path:
    env_db = os.environ.get("JEZYK_DB_PATH")
    if env_db:
        p = Path(env_db).expanduser().resolve()
        p.parent.mkdir(parents=True, exist_ok=True)
        return p.parent
    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
        d = base / "jezyk"
    elif sys.platform == "darwin":
        d = Path.home() / "Library" / "Application Support" / "jezyk"
    else:
        d = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / "jezyk"
    d.mkdir(parents=True, exist_ok=True)
    return d


def get_db_path() -> Path:
    env_db = os.environ.get("JEZYK_DB_PATH")
    if env_db:
        p = Path(env_db).expanduser().resolve()
        p.parent.mkdir(parents=True, exist_ok=True)
        return p
    return get_data_dir() / "studio.db"


def _connect() -> sqlite3.Connection:
    path = get_db_path()
    conn = sqlite3.connect(str(path), timeout=15.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA synchronous = FULL;")
    return conn


def init_db() -> Path:
    global _INITIALIZED_PATH
    with _DB_LOCK:
        path = get_db_path()
        if _INITIALIZED_PATH == path and path.exists():
            return path
        conn = _connect()
        try:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS sessions (
                    id TEXT PRIMARY KEY,
                    client_name TEXT NOT NULL DEFAULT '',
                    client_phone TEXT NOT NULL DEFAULT '',
                    client_email TEXT NOT NULL DEFAULT '',
                    category TEXT NOT NULL DEFAULT 'wedding',
                    status TEXT NOT NULL DEFAULT 'confirmed',
                    delivery_deadline TEXT NOT NULL DEFAULT '',
                    teaser_deadline TEXT NOT NULL DEFAULT '',
                    package_photos INTEGER NOT NULL DEFAULT 0,
                    base_price REAL NOT NULL DEFAULT 0.0,
                    extra_photo_price REAL NOT NULL DEFAULT 0.0,
                    extra_photos_count INTEGER NOT NULL DEFAULT 0,
                    extra_fee REAL NOT NULL DEFAULT 0.0,
                    has_albums INTEGER NOT NULL DEFAULT 0,
                    album_count INTEGER NOT NULL DEFAULT 0,
                    album_note TEXT NOT NULL DEFAULT '',
                    album_cost REAL NOT NULL DEFAULT 0.0,
                    album_status TEXT NOT NULL DEFAULT 'not_ordered',
                    billing_mode TEXT NOT NULL DEFAULT 'invoice',
                    invoice_type TEXT NOT NULL DEFAULT 'exempt',
                    invoice_buyer_type TEXT NOT NULL DEFAULT 'b2c',
                    invoice_status TEXT NOT NULL DEFAULT 'to_issue',
                    invoice_number TEXT NOT NULL DEFAULT '',
                    invoice_date TEXT NOT NULL DEFAULT '',
                    invoice_buyer_name TEXT NOT NULL DEFAULT '',
                    invoice_nip TEXT NOT NULL DEFAULT '',
                    invoice_address TEXT NOT NULL DEFAULT '',
                    other_costs REAL NOT NULL DEFAULT 0.0,
                    notes TEXT NOT NULL DEFAULT '',
                    checklist_json TEXT NOT NULL DEFAULT '{}',
                    input_folders_json TEXT NOT NULL DEFAULT '[]',
                    output_folder TEXT NOT NULL DEFAULT '',
                    profile_id TEXT NOT NULL DEFAULT 'jezyk_clean_bright_natural',
                    gallery_url TEXT NOT NULL DEFAULT '',
                    gallery_password TEXT NOT NULL DEFAULT '',
                    galeria_slug TEXT NOT NULL DEFAULT '',
                    gdrive_url TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS session_dates (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL,
                    event_date TEXT NOT NULL,
                    start_time TEXT NOT NULL DEFAULT '',
                    end_time TEXT NOT NULL DEFAULT '',
                    label TEXT NOT NULL DEFAULT '',
                    location TEXT NOT NULL DEFAULT '',
                    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS payments (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL,
                    amount REAL NOT NULL,
                    paid_date TEXT NOT NULL,
                    kind TEXT NOT NULL DEFAULT 'deposit',
                    method TEXT NOT NULL DEFAULT 'transfer',
                    note TEXT NOT NULL DEFAULT '',
                    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS app_settings (
                    key TEXT PRIMARY KEY,
                    value_json TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS saved_reviews (
                    session_key TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    job_config_json TEXT NOT NULL,
                    items_json TEXT NOT NULL,
                    scene_names_json TEXT NOT NULL DEFAULT '{}',
                    updated_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_session_dates_session ON session_dates(session_id);
                CREATE INDEX IF NOT EXISTS idx_session_dates_date ON session_dates(event_date);
                CREATE INDEX IF NOT EXISTS idx_payments_session ON payments(session_id);
                CREATE INDEX IF NOT EXISTS idx_payments_date ON payments(paid_date);
                """
            )
            # Bezpieczna migracja starszych baz studio.db
            cols = {r["name"] for r in conn.execute("PRAGMA table_info(sessions)").fetchall()}
            if "galeria_slug" not in cols:
                conn.execute("ALTER TABLE sessions ADD COLUMN galeria_slug TEXT NOT NULL DEFAULT ''")
            if "photonesto_url" in cols and "gallery_url" not in cols:
                conn.execute("ALTER TABLE sessions RENAME COLUMN photonesto_url TO gallery_url")
            elif "gallery_url" not in cols:
                conn.execute("ALTER TABLE sessions ADD COLUMN gallery_url TEXT NOT NULL DEFAULT ''")
            if "photonesto_password" in cols and "gallery_password" not in cols:
                conn.execute("ALTER TABLE sessions RENAME COLUMN photonesto_password TO gallery_password")
            elif "gallery_password" not in cols:
                conn.execute("ALTER TABLE sessions ADD COLUMN gallery_password TEXT NOT NULL DEFAULT ''")
            conn.commit()
            _INITIALIZED_PATH = path
        finally:
            conn.close()
        backup_database(keep=7)
        return path


def checkpoint_and_close() -> None:
    """Wykonuje bezpieczny zapis WAL przed nagłym zamknięciem (os._exit(0))."""
    with _DB_LOCK:
        path = get_db_path()
        if not path.exists():
            return
        try:
            conn = sqlite3.connect(str(path), timeout=5.0)
            try:
                conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
            finally:
                conn.close()
        except Exception as exc:
            logger.debug("WAL checkpoint pominięty: %s", exc)


def backup_database(keep: int = 7) -> Optional[Path]:
    """Tworzy dzienną kopię zapasową studio.db (rotacja do `keep` najnowszych plików)."""
    with _DB_LOCK:
        db_path = get_db_path()
        if not db_path.exists() or db_path.stat().st_size == 0:
            return None
        try:
            backup_dir = db_path.parent / "backups"
            backup_dir.mkdir(parents=True, exist_ok=True)
            today_str = date.today().isoformat()
            dest = backup_dir / f"studio_{today_str}.db"
            if not dest.exists():
                src_conn = sqlite3.connect(str(db_path), timeout=5.0)
                dst_conn = sqlite3.connect(str(dest), timeout=5.0)
                try:
                    src_conn.backup(dst_conn)
                finally:
                    dst_conn.close()
                    src_conn.close()
            backups = sorted(backup_dir.glob("studio_*.db"), key=lambda p: p.name, reverse=True)
            for stale in backups[keep:]:
                stale.unlink(missing_ok=True)
            return dest
        except Exception as exc:
            logger.debug("Backup bazy pominięty: %s", exc)
            return None


def _now_iso() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def _hydrate_session(conn: sqlite3.Connection, row: sqlite3.Row) -> dict[str, Any]:
    s = dict(row)
    sid = s["id"]
    s["has_albums"] = bool(s.get("has_albums"))
    for jf, default in (("checklist_json", {}), ("input_folders_json", [])):
        try:
            val = json.loads(s.pop(jf) or ("{}" if isinstance(default, dict) else "[]"))
        except Exception:
            val = default
        s[jf[:-5]] = val

    dates_rows = conn.execute(
        "SELECT * FROM session_dates WHERE session_id = ? ORDER BY event_date ASC, start_time ASC",
        (sid,),
    ).fetchall()
    s["dates"] = [dict(r) for r in dates_rows]

    pay_rows = conn.execute(
        "SELECT * FROM payments WHERE session_id = ? ORDER BY paid_date ASC, rowid ASC",
        (sid,),
    ).fetchall()
    s["payments"] = [dict(r) for r in pay_rows]

    total_gross = float(s.get("base_price") or 0.0) + float(s.get("extra_fee") or 0.0)
    for legacy_col in ("package_photos", "extra_photo_price", "extra_photos_count"):
        s.pop(legacy_col, None)
    paid_total = sum(float(p["amount"] or 0.0) for p in s["payments"])
    total_costs = float(s.get("other_costs") or 0.0) + (
        float(s.get("album_cost") or 0.0) if s["has_albums"] else 0.0
    )

    s["total_price"] = round(total_gross, 2)
    s["paid_total"] = round(paid_total, 2)
    s["remaining_amount"] = round(total_gross - paid_total, 2)
    s["total_costs"] = round(total_costs, 2)
    s["net_profit"] = round(total_gross - total_costs, 2)
    if s.get("billing_mode") == "invoice" and s.get("invoice_type") == "vat23":
        net_val = total_gross / 1.23
        s["vat_net"] = round(net_val, 2)
        s["vat_amount"] = round(total_gross - net_val, 2)
    else:
        s["vat_net"] = round(total_gross, 2)
        s["vat_amount"] = 0.0
    s["primary_date"] = s["dates"][0]["event_date"] if s["dates"] else ""
    return s


def list_sessions() -> list[dict[str, Any]]:
    init_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            rows = conn.execute("SELECT * FROM sessions ORDER BY updated_at DESC").fetchall()
            out = [_hydrate_session(conn, r) for r in rows]
        finally:
            conn.close()
    out.sort(key=lambda x: (x["primary_date"] or "9999-99-99", x["client_name"].lower()))
    return out


def get_session(session_id: str) -> Optional[dict[str, Any]]:
    init_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM sessions WHERE id = ?", (session_id,)).fetchone()
            return _hydrate_session(conn, row) if row else None
        finally:
            conn.close()


def upsert_session(payload: dict[str, Any], session_id: Optional[str] = None) -> dict[str, Any]:
    init_db()
    sid = session_id or payload.get("id") or f"ses_{uuid.uuid4().hex[:8]}"
    now = _now_iso()
    has_albums = 1 if payload.get("has_albums") else 0
    album_count = max(0, int(payload.get("album_count") or 0)) if has_albums else 0
    album_cost = max(0.0, float(payload.get("album_cost") or 0.0)) if has_albums else 0.0
    album_note = str(payload.get("album_note") or "").strip() if has_albums else ""
    album_status = str(payload.get("album_status") or "not_ordered") if has_albums else "not_ordered"

    checklist = payload.get("checklist") if isinstance(payload.get("checklist"), dict) else {}
    input_folders = payload.get("input_folders") if isinstance(payload.get("input_folders"), list) else []
    input_folders_clean = [str(f).strip() for f in input_folders if str(f).strip()]

    with _DB_LOCK:
        conn = _connect()
        try:
            existing = conn.execute("SELECT created_at FROM sessions WHERE id = ?", (sid,)).fetchone()
            created_at = existing["created_at"] if existing else now
            conn.execute(
                """
                INSERT INTO sessions (
                    id, client_name, client_phone, client_email, category, status,
                    delivery_deadline, teaser_deadline, package_photos,
                    base_price, extra_photo_price, extra_photos_count, extra_fee,
                    has_albums, album_count, album_note, album_cost, album_status,
                    billing_mode, invoice_type, invoice_buyer_type, invoice_status,
                    invoice_number, invoice_date, invoice_buyer_name, invoice_nip, invoice_address,
                    other_costs, notes, checklist_json, input_folders_json, output_folder,
                    profile_id, gallery_url, gallery_password, galeria_slug, gdrive_url,
                    created_at, updated_at
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT(id) DO UPDATE SET
                    client_name=excluded.client_name,
                    client_phone=excluded.client_phone,
                    client_email=excluded.client_email,
                    category=excluded.category,
                    status=excluded.status,
                    delivery_deadline=excluded.delivery_deadline,
                    teaser_deadline=excluded.teaser_deadline,
                    package_photos=excluded.package_photos,
                    base_price=excluded.base_price,
                    extra_photo_price=excluded.extra_photo_price,
                    extra_photos_count=excluded.extra_photos_count,
                    extra_fee=excluded.extra_fee,
                    has_albums=excluded.has_albums,
                    album_count=excluded.album_count,
                    album_note=excluded.album_note,
                    album_cost=excluded.album_cost,
                    album_status=excluded.album_status,
                    billing_mode=excluded.billing_mode,
                    invoice_type=excluded.invoice_type,
                    invoice_buyer_type=excluded.invoice_buyer_type,
                    invoice_status=excluded.invoice_status,
                    invoice_number=excluded.invoice_number,
                    invoice_date=excluded.invoice_date,
                    invoice_buyer_name=excluded.invoice_buyer_name,
                    invoice_nip=excluded.invoice_nip,
                    invoice_address=excluded.invoice_address,
                    other_costs=excluded.other_costs,
                    notes=excluded.notes,
                    checklist_json=excluded.checklist_json,
                    input_folders_json=excluded.input_folders_json,
                    output_folder=excluded.output_folder,
                    profile_id=excluded.profile_id,
                    gallery_url=excluded.gallery_url,
                    gallery_password=excluded.gallery_password,
                    galeria_slug=COALESCE(NULLIF(excluded.galeria_slug, ''), sessions.galeria_slug),
                    gdrive_url=excluded.gdrive_url,
                    updated_at=excluded.updated_at
                """,
                (
                    sid,
                    str(payload.get("client_name") or "").strip(),
                    str(payload.get("client_phone") or "").strip(),
                    str(payload.get("client_email") or "").strip(),
                    str(payload.get("category") or "wedding"),
                    str(payload.get("status") or "confirmed"),
                    str(payload.get("delivery_deadline") or "").strip(),
                    str(payload.get("teaser_deadline") or "").strip(),
                    0,
                    max(0.0, float(payload.get("base_price") or 0.0)),
                    0.0,
                    0,
                    max(0.0, float(payload.get("extra_fee") or 0.0)),
                    has_albums,
                    album_count,
                    album_note,
                    album_cost,
                    album_status,
                    "no_invoice" if payload.get("billing_mode") == "no_invoice" else "invoice",
                    str(payload.get("invoice_type") or "exempt"),
                    "b2b" if payload.get("invoice_buyer_type") == "b2b" else "b2c",
                    str(payload.get("invoice_status") or "to_issue"),
                    str(payload.get("invoice_number") or "").strip(),
                    str(payload.get("invoice_date") or "").strip(),
                    str(payload.get("invoice_buyer_name") or "").strip(),
                    str(payload.get("invoice_nip") or "").strip(),
                    str(payload.get("invoice_address") or "").strip(),
                    max(0.0, float(payload.get("other_costs") or 0.0)),
                    str(payload.get("notes") or ""),
                    json.dumps(checklist, ensure_ascii=False),
                    json.dumps(input_folders_clean, ensure_ascii=False),
                    str(payload.get("output_folder") or "").strip(),
                    str(payload.get("profile_id") or "jezyk_clean_bright_natural"),
                    str(payload.get("gallery_url") or "").strip(),
                    str(payload.get("gallery_password") or "").strip(),
                    str(payload.get("galeria_slug") or "").strip(),
                    str(payload.get("gdrive_url") or "").strip(),
                    created_at,
                    now,
                ),
            )

            if "dates" in payload and isinstance(payload["dates"], list):
                conn.execute("DELETE FROM session_dates WHERE session_id = ?", (sid,))
                for d in payload["dates"]:
                    ev_date = str((d or {}).get("event_date") or "").strip()
                    if not ev_date:
                        continue
                    did = str((d or {}).get("id") or f"dt_{uuid.uuid4().hex[:8]}")
                    conn.execute(
                        """
                        INSERT INTO session_dates (id, session_id, event_date, start_time, end_time, label, location)
                        VALUES (?,?,?,?,?,?,?)
                        """,
                        (
                            did,
                            sid,
                            ev_date,
                            str((d or {}).get("start_time") or "").strip(),
                            str((d or {}).get("end_time") or "").strip(),
                            str((d or {}).get("label") or "").strip(),
                            str((d or {}).get("location") or "").strip(),
                        ),
                    )
            conn.commit()
            row = conn.execute("SELECT * FROM sessions WHERE id = ?", (sid,)).fetchone()
            return _hydrate_session(conn, row)
        finally:
            conn.close()


def update_session_links(
    session_id: str,
    output_folder: Optional[str] = None,
    gallery_url: Optional[str] = None,
    gallery_password: Optional[str] = None,
    galeria_slug: Optional[str] = None,
    gdrive_url: Optional[str] = None,
    status: Optional[str] = None,
) -> Optional[dict[str, Any]]:
    init_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM sessions WHERE id = ?", (session_id,)).fetchone()
            if not row:
                return None
            updates: dict[str, Any] = {"updated_at": _now_iso()}
            if output_folder:
                updates["output_folder"] = str(output_folder)
            if gallery_url:
                updates["gallery_url"] = str(gallery_url)
            if gallery_password is not None and str(gallery_password).strip():
                updates["gallery_password"] = str(gallery_password).strip()
            if galeria_slug:
                updates["galeria_slug"] = str(galeria_slug).strip()
            if gdrive_url:
                updates["gdrive_url"] = str(gdrive_url)
            if status:
                updates["status"] = str(status)
            set_sql = ", ".join(f"{k} = ?" for k in updates.keys())
            conn.execute(f"UPDATE sessions SET {set_sql} WHERE id = ?", (*updates.values(), session_id))
            conn.commit()
            row2 = conn.execute("SELECT * FROM sessions WHERE id = ?", (session_id,)).fetchone()
            return _hydrate_session(conn, row2)
        finally:
            conn.close()


def delete_session(session_id: str) -> bool:
    init_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            cur = conn.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
            conn.commit()
            return cur.rowcount > 0
        finally:
            conn.close()


def add_payment(session_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    init_db()
    pid = f"pay_{uuid.uuid4().hex[:8]}"
    amount = max(0.0, float(payload.get("amount") or 0.0))
    if amount <= 0:
        raise ValueError("Kwota wpłaty musi być większa od 0.")
    paid_date = str(payload.get("paid_date") or date.today().isoformat()).strip()
    kind = str(payload.get("kind") or "deposit")
    method = str(payload.get("method") or "transfer")
    note = str(payload.get("note") or "").strip()
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute("SELECT id FROM sessions WHERE id = ?", (session_id,)).fetchone()
            if not row:
                raise KeyError("Nie znaleziono sesji.")
            conn.execute(
                "INSERT INTO payments (id, session_id, amount, paid_date, kind, method, note) VALUES (?,?,?,?,?,?,?)",
                (pid, session_id, amount, paid_date, kind, method, note),
            )
            conn.execute("UPDATE sessions SET updated_at = ? WHERE id = ?", (_now_iso(), session_id))
            conn.commit()
            updated = conn.execute("SELECT * FROM sessions WHERE id = ?", (session_id,)).fetchone()
            return _hydrate_session(conn, updated)
        finally:
            conn.close()


def delete_payment(payment_id: str) -> Optional[dict[str, Any]]:
    init_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute("SELECT session_id FROM payments WHERE id = ?", (payment_id,)).fetchone()
            if not row:
                return None
            sid = row["session_id"]
            conn.execute("DELETE FROM payments WHERE id = ?", (payment_id,))
            conn.execute("UPDATE sessions SET updated_at = ? WHERE id = ?", (_now_iso(), sid))
            conn.commit()
            updated = conn.execute("SELECT * FROM sessions WHERE id = ?", (sid,)).fetchone()
            return _hydrate_session(conn, updated) if updated else None
        finally:
            conn.close()


def _matches_period(date_str: str, year: Optional[int], month: Optional[int], quarter: Optional[int]) -> bool:
    if not date_str or len(date_str) < 7:
        return False
    try:
        y = int(date_str[:4])
        m = int(date_str[5:7])
    except ValueError:
        return False
    if year is not None and y != year:
        return False
    if month is not None and m != month:
        return False
    if quarter is not None:
        q = ((m - 1) // 3) + 1
        if q != quarter:
            return False
    return True


def compute_finance_summary(
    mode: str = "payment_date",
    year: Optional[int] = None,
    month: Optional[int] = None,
    quarter: Optional[int] = None,
) -> dict[str, Any]:
    """Wylicza podsumowanie finansowe wg daty wpłaty (przepływ) albo wg daty sesji (obłożenie)."""
    sessions = list_sessions()
    settings = get_all_settings()
    limit_enabled = bool(settings.get("income_limit_enabled", False))
    limit_amount = float(settings.get("income_limit_amount") or 0.0)
    limit_period = str(settings.get("income_limit_period") or "quarter")

    total_revenue = 0.0
    invoice_revenue = 0.0
    no_invoice_revenue = 0.0
    total_costs = 0.0
    outstanding_total = 0.0
    albums_pending = 0
    albums_total_pcs = 0
    overdue_count = 0
    upcoming_7d = 0
    today_iso = date.today().isoformat()
    today_d = date.today()

    by_month: dict[str, dict[str, float]] = {}

    for s in sessions:
        if s["remaining_amount"] > 0.01 and s["status"] not in ("inquiry",):
            outstanding_total += s["remaining_amount"]
        if s["has_albums"]:
            albums_total_pcs += int(s.get("album_count") or 0)
            if s.get("album_status") != "delivered":
                albums_pending += int(s.get("album_count") or 0)
        if s.get("delivery_deadline") and s["status"] not in ("delivered", "inquiry"):
            if s["delivery_deadline"] < today_iso:
                overdue_count += 1
        for d in s.get("dates") or []:
            ed = d.get("event_date") or ""
            if ed:
                try:
                    delta = (date.fromisoformat(ed) - today_d).days
                    if 0 <= delta <= 7 and s["status"] not in ("delivered",):
                        upcoming_7d += 1
                        break
                except ValueError:
                    pass

        is_inv = s.get("billing_mode") == "invoice"
        if mode == "payment_date":
            for p in s.get("payments") or []:
                pd = p.get("paid_date") or ""
                if _matches_period(pd, year, month, quarter):
                    amt = float(p["amount"] or 0.0)
                    total_revenue += amt
                    if is_inv:
                        invoice_revenue += amt
                    else:
                        no_invoice_revenue += amt
                    mk = pd[:7]
                    bm = by_month.setdefault(mk, {"invoice": 0.0, "no_invoice": 0.0, "total": 0.0})
                    bm["total"] += amt
                    bm["invoice" if is_inv else "no_invoice"] += amt
            if _matches_period(s.get("primary_date") or "", year, month, quarter):
                total_costs += float(s.get("total_costs") or 0.0)
        else:
            pdate = s.get("primary_date") or ""
            if _matches_period(pdate, year, month, quarter) and s.get("status") != "inquiry":
                amt = float(s.get("total_price") or 0.0)
                total_revenue += amt
                if is_inv:
                    invoice_revenue += amt
                else:
                    no_invoice_revenue += amt
                total_costs += float(s.get("total_costs") or 0.0)
                mk = pdate[:7]
                bm = by_month.setdefault(mk, {"invoice": 0.0, "no_invoice": 0.0, "total": 0.0})
                bm["total"] += amt
                bm["invoice" if is_inv else "no_invoice"] += amt

    # Pasek limitu przychodu zawsze wg daty wpłaty (bieżący okres)
    cur_y = year or today_d.year
    cur_m = month or today_d.month
    cur_q = quarter or (((cur_m - 1) // 3) + 1)
    limit_used = 0.0
    if limit_enabled and limit_amount > 0:
        for s in sessions:
            for p in s.get("payments") or []:
                pd = p.get("paid_date") or ""
                if limit_period == "month" and _matches_period(pd, cur_y, cur_m, None):
                    limit_used += float(p["amount"] or 0.0)
                elif limit_period == "quarter" and _matches_period(pd, cur_y, None, cur_q):
                    limit_used += float(p["amount"] or 0.0)
                elif limit_period == "year" and _matches_period(pd, cur_y, None, None):
                    limit_used += float(p["amount"] or 0.0)

    return {
        "mode": mode,
        "year": year,
        "month": month,
        "quarter": quarter,
        "total_revenue": round(total_revenue, 2),
        "invoice_revenue": round(invoice_revenue, 2),
        "no_invoice_revenue": round(no_invoice_revenue, 2),
        "total_costs": round(total_costs, 2),
        "net_profit": round(total_revenue - total_costs, 2),
        "outstanding_total": round(outstanding_total, 2),
        "sessions_count": len(sessions),
        "albums_total_pcs": albums_total_pcs,
        "albums_pending": albums_pending,
        "overdue_count": overdue_count,
        "upcoming_7d": upcoming_7d,
        "by_month": [
            {"month": k, "invoice": round(v["invoice"], 2), "no_invoice": round(v["no_invoice"], 2), "total": round(v["total"], 2)}
            for k, v in sorted(by_month.items())
        ],
        "limit": {
            "enabled": limit_enabled,
            "period": limit_period,
            "amount": round(limit_amount, 2),
            "used": round(limit_used, 2),
            "percent": round(min(999.0, (limit_used / limit_amount) * 100.0), 1) if limit_amount > 0 else 0.0,
        },
    }


def get_all_settings() -> dict[str, Any]:
    init_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            rows = conn.execute("SELECT key, value_json FROM app_settings").fetchall()
            out: dict[str, Any] = {}
            for r in rows:
                try:
                    out[r["key"]] = json.loads(r["value_json"])
                except Exception:
                    out[r["key"]] = None
            return out
        finally:
            conn.close()


def set_settings(values: dict[str, Any]) -> dict[str, Any]:
    init_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            for k, v in values.items():
                conn.execute(
                    "INSERT INTO app_settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
                    (str(k), json.dumps(v, ensure_ascii=False)),
                )
            conn.commit()
        finally:
            conn.close()
    return get_all_settings()


def save_review_snapshot(
    session_key: str,
    title: str,
    job_config: dict[str, Any],
    items: list[dict[str, Any]],
    scene_names: Optional[dict[str, str]] = None,
) -> None:
    init_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                INSERT INTO saved_reviews (session_key, title, job_config_json, items_json, scene_names_json, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(session_key) DO UPDATE SET
                    title=excluded.title,
                    job_config_json=excluded.job_config_json,
                    items_json=excluded.items_json,
                    scene_names_json=excluded.scene_names_json,
                    updated_at=excluded.updated_at
                """,
                (
                    session_key,
                    title,
                    json.dumps(job_config, ensure_ascii=False),
                    json.dumps(items, ensure_ascii=False),
                    json.dumps(scene_names or {}, ensure_ascii=False),
                    _now_iso(),
                ),
            )
            conn.commit()
        finally:
            conn.close()


def list_review_snapshots(limit: int = 8) -> list[dict[str, Any]]:
    init_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            rows = conn.execute(
                "SELECT session_key, title, updated_at, job_config_json FROM saved_reviews ORDER BY updated_at DESC LIMIT ?",
                (int(limit),),
            ).fetchall()
            out = []
            for r in rows:
                try:
                    cfg = json.loads(r["job_config_json"])
                except Exception:
                    cfg = {}
                out.append(
                    {
                        "session_key": r["session_key"],
                        "title": r["title"],
                        "updated_at": r["updated_at"],
                        "folders": cfg.get("input_folders") or ([cfg["input_folder"]] if cfg.get("input_folder") else []),
                    }
                )
            return out
        finally:
            conn.close()


def get_review_snapshot(session_key: str) -> Optional[dict[str, Any]]:
    init_db()
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM saved_reviews WHERE session_key = ?", (session_key,)).fetchone()
            if not row:
                return None
            return {
                "session_key": row["session_key"],
                "title": row["title"],
                "updated_at": row["updated_at"],
                "job_config": json.loads(row["job_config_json"]),
                "items": json.loads(row["items_json"]),
                "scene_names": json.loads(row["scene_names_json"] or "{}"),
            }
        finally:
            conn.close()
