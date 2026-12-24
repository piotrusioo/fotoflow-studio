/**
 * D1 data access layer for jeżyk Galeria & Studio Portfolio.
 */

export interface PackageOffer {
  id: string;
  badge: string;
  title: string;
  price: string;
  subtitle: string;
  features: string[];
  featured?: boolean;
}

export interface PortfolioItem {
  id: string;
  category: string;
  title: string;
  location: string;
  aspect: "portrait" | "landscape" | "tall";
  image_url: string;
  palette: [string, string, string];
}

export interface SiteProfile {
  id: string;
  studio_name: string;
  brand_initial: string;
  tagline: string;
  location: string;
  bio: string;
  email: string;
  phone: string;
  instagram: string;
  facebook_url: string;
  hero_photo_url: string;
  logo_light_url: string;
  logo_dark_url: string;
  packages: PackageOffer[];
  portfolio: PortfolioItem[];
  updated_at: string;
}

export interface GalleryRow {
  slug: string;
  title: string;
  subtitle: string;
  event_date: string;
  location: string;
  password_hash: string;
  password_salt: string;
  access_code: string;
  cover_photo_id: string | null;
  downloads_enabled: number;
  proofing_enabled: number;
  package_limit: number;
  extra_photo_price: number;
  currency: string;
  expires_at: string | null;
  studio_session_id: string | null;
  client_note: string;
  selection_submitted_at: string | null;
  views_count?: number;
  downloads_count?: number;
  last_viewed_at?: string | null;
  last_downloaded_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface PhotoRow {
  id: string;
  gallery_slug: string;
  filename: string;
  original_filename: string;
  chapter: string;
  is_teaser: number;
  is_cover: number;
  sort_order: number;
  width: number;
  height: number;
  size_bytes: number;
  r2_full_key: string;
  r2_thumb_key: string;
  sha256: string;
  downloads_count?: number;
  created_at: string;
}

export const DEFAULT_PACKAGES: PackageOffer[] = [
  {
    id: "slub-reportaz",
    badge: "Najczęściej wybierany",
    title: "Reportaż Ślubny",
    price: "Zapytaj o termin",
    subtitle: "Pełna opowieść od przygotowań po oczepiny, w naturalnym świetle i ciepłych barwach",
    featured: true,
    features: [
      "Reportaż od przygotowań do oczepin (10–12 godzin)",
      "Zajawka gotowa w 48 godzin w prywatnej galerii online",
      "Wszystkie najlepsze, autorsko obrobione ujęcia (kolor + klasyczne B&W)",
      "Krótka sesja plenerowa w dniu ślubu lub w innym terminie",
      "Prywatna galeria online na hasło z pobieraniem w pełnej jakości",
    ],
  },
  {
    id: "plenery-narzeczenskie",
    badge: "Polska & Plenery",
    title: "Sesje Narzeczeńskie & Plenery",
    price: "Indywidualna wycena",
    subtitle: "Romantyczne sesje o złotej godzinie — Polska oraz plenery wyjazdowe",
    features: [
      "Kameralna sesja par lub poślubny plener wyjazdowy",
      "Pomoc w doborze lokalizacji, światła i stylizacji",
      "Prywatna galeria online z możliwością zaznaczania ulubionych kadrów",
      "Pełna rozdzielczość sRGB gotowa do druku i odbitek",
    ],
  },
  {
    id: "rodzinne-uroczystosci",
    badge: "Uroczystości · Portrety",
    title: "Uroczystości & Sesje Portretowe",
    price: "Stała opłata za sesję",
    subtitle: "Chrzty, komunie, sesje rodzinne, ciążowe i kobiece sesje portretowe",
    features: [
      "Reportaż z uroczystości (chrzest, komunia, kameralne przyjęcie)",
      "Subtelne sesje ciążowe, rodzinne i portretowe",
      "Naturalny retusz z poszanowaniem prawdziwych rysów i światła",
      "Możliwość zamówienia lnianych fotoalbumów i odbitek",
    ],
  },
];

export const DEFAULT_PORTFOLIO: PortfolioItem[] = [
  {
    id: "pf-1",
    category: "Śluby",
    title: "Złota godzina w ogrodzie",
    location: "Reportaż ślubny",
    aspect: "tall",
    image_url: "",
    palette: ["#e8dfd1", "#c5a474", "#3d362d"],
  },
  {
    id: "pf-2",
    category: "Plenery wyjazdowe",
    title: "Poranek nad morzem",
    location: "Plener nadmorski · Sesja narzeczeńska",
    aspect: "landscape",
    image_url: "",
    palette: ["#efe6d8", "#d19b72", "#4b3c33"],
  },
  {
    id: "pf-3",
    category: "Śluby",
    title: "Detale i cisza przed ceremonią",
    location: "Przygotowania · Naturalne światło",
    aspect: "portrait",
    image_url: "",
    palette: ["#f2ece2", "#b8945a", "#262320"],
  },
  {
    id: "pf-4",
    category: "Plenery wyjazdowe",
    title: "Światło nad jeziorem",
    location: "Plener wyjazdowy · Złota godzina",
    aspect: "tall",
    image_url: "",
    palette: ["#e6d4c3", "#c48462", "#3e2f28"],
  },
  {
    id: "pf-5",
    category: "Portrety & Ciążowe",
    title: "Subtelny portret kobiecy",
    location: "Sesja ciążowa i portretowa",
    aspect: "portrait",
    image_url: "",
    palette: ["#f3ede4", "#c8ab87", "#36312b"],
  },
  {
    id: "pf-6",
    category: "Chrzty & Komunie",
    title: "Rodzinna bliskość",
    location: "Reportaż komunijny i chrzest",
    aspect: "landscape",
    image_url: "",
    palette: ["#ede7dd", "#b59a74", "#2f2c28"],
  },
];

export function nowIso(): string {
  return new Date().toISOString();
}

export function isGalleryExpired(expiresAt: string | null | undefined): boolean {
  if (!expiresAt) return false;
  const clean = expiresAt.trim();
  if (!clean) return false;
  // Support both YYYY-MM-DD (valid through end of day UTC) and full ISO timestamps
  const expMs = /^\d{4}-\d{2}-\d{2}$/.test(clean)
    ? Date.parse(`${clean}T23:59:59.999Z`)
    : Date.parse(clean);
  if (Number.isNaN(expMs)) return false;
  return Date.now() > expMs;
}

export function computeDaysRemaining(expiresAt: string | null | undefined, nowMs = Date.now()): number | null {
  if (!expiresAt) return null;
  const clean = expiresAt.trim();
  if (!clean) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    const [y, m, d] = clean.split("-").map(Number);
    const expUtc = Date.UTC(y, m - 1, d);
    const nowDate = new Date(nowMs);
    const todayUtc = Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), nowDate.getUTCDate());
    return Math.round((expUtc - todayUtc) / 86_400_000);
  }
  const expMs = Date.parse(clean);
  if (Number.isNaN(expMs)) return null;
  const diff = expMs - nowMs;
  if (diff < 0) {
    return -Math.max(1, Math.ceil(-diff / 86_400_000));
  }
  return Math.floor(diff / 86_400_000);
}

export async function getSiteProfile(db: D1Database, envStudioName?: string, envTagline?: string): Promise<SiteProfile> {
  const row = await db
    .prepare("SELECT * FROM site_profile WHERE id = 'main'")
    .first<Record<string, unknown>>();

  const defaultName = envStudioName || "Moje Studio Fotografia";
  const defaultTagline = envTagline || "Naturalne światło, prawdziwe emocje i ponadczasowe reportaże";

  if (!row) {
    return {
      id: "main",
      studio_name: defaultName,
      brand_initial: defaultName.trim().charAt(0).toUpperCase() || "M",
      tagline: defaultTagline,
      location: "Polska · Plenery",
      bio: "Tworzę jasne, romantyczne i ponadczasowe historie fotograficzne w naturalnym świetle. Towarzyszę Wam dyskretnie podczas ślubów, sesji narzeczeńskich, uroczystości rodzinnych oraz sesji portretowych.",
      email: "kontakt@twojadomena.pl",
      phone: "+48 000 000 000",
      instagram: "@mojestudio.fotografia",
      facebook_url: "",
      hero_photo_url: "",
      logo_light_url: "",
      logo_dark_url: "",
      packages: DEFAULT_PACKAGES,
      portfolio: DEFAULT_PORTFOLIO,
      updated_at: nowIso(),
    };
  }

  let packages = DEFAULT_PACKAGES;
  let portfolio = DEFAULT_PORTFOLIO;
  try {
    const parsed = JSON.parse(String(row.packages_json || "[]"));
    if (Array.isArray(parsed) && parsed.length > 0) packages = parsed;
  } catch {
    // fallback to defaults
  }
  try {
    const parsed = JSON.parse(String(row.portfolio_json || "[]"));
    if (Array.isArray(parsed) && parsed.length > 0) portfolio = parsed;
  } catch {
    // fallback to defaults
  }

  const studioName = String(row.studio_name || defaultName);
  return {
    id: "main",
    studio_name: studioName,
    brand_initial: String(row.brand_initial || studioName.trim().charAt(0).toUpperCase() || "M"),
    tagline: String(row.tagline || defaultTagline),
    location: String(row.location || "Polska · Plenery"),
    bio: String(row.bio || ""),
    email: String(row.email || "kontakt@twojadomena.pl"),
    phone: String(row.phone || "+48 000 000 000"),
    instagram: String(row.instagram || "@mojestudio.fotografia"),
    facebook_url: String(row.facebook_url || ""),
    hero_photo_url: String(row.hero_photo_url || ""),
    logo_light_url: String(row.logo_light_url || ""),
    logo_dark_url: String(row.logo_dark_url || ""),
    packages,
    portfolio,
    updated_at: String(row.updated_at || nowIso()),
  };
}

export async function upsertSiteProfile(
  db: D1Database,
  patch: Partial<SiteProfile>,
  envStudioName?: string,
  envTagline?: string
): Promise<SiteProfile> {
  const cur = await getSiteProfile(db, envStudioName, envTagline);
  const nextStudioName = patch.studio_name?.trim() || cur.studio_name;
  const curDefaultInitial = cur.studio_name.trim().charAt(0).toUpperCase() || "M";
  let nextBrandInitial: string;
  if (patch.brand_initial !== undefined) {
    const cleaned = String(patch.brand_initial).trim().slice(0, 4).toUpperCase();
    nextBrandInitial = cleaned || nextStudioName.trim().charAt(0).toUpperCase() || "M";
  } else if (patch.studio_name?.trim() && cur.brand_initial.toUpperCase() === curDefaultInitial) {
    nextBrandInitial = nextStudioName.trim().charAt(0).toUpperCase() || "M";
  } else {
    nextBrandInitial = cur.brand_initial || nextStudioName.trim().charAt(0).toUpperCase() || "M";
  }

  const next: SiteProfile = {
    ...cur,
    studio_name: nextStudioName,
    brand_initial: nextBrandInitial,
    tagline: patch.tagline !== undefined ? String(patch.tagline).trim() : cur.tagline,
    location: patch.location !== undefined ? String(patch.location).trim() : cur.location,
    bio: patch.bio !== undefined ? String(patch.bio).trim() : cur.bio,
    email: patch.email !== undefined ? String(patch.email).trim() : cur.email,
    phone: patch.phone !== undefined ? String(patch.phone).trim() : cur.phone,
    instagram: patch.instagram !== undefined ? String(patch.instagram).trim() : cur.instagram,
    facebook_url: patch.facebook_url !== undefined ? String(patch.facebook_url).trim() : cur.facebook_url,
    hero_photo_url: patch.hero_photo_url !== undefined ? String(patch.hero_photo_url).trim() : cur.hero_photo_url,
    logo_light_url: patch.logo_light_url !== undefined ? String(patch.logo_light_url).trim() : cur.logo_light_url,
    logo_dark_url: patch.logo_dark_url !== undefined ? String(patch.logo_dark_url).trim() : cur.logo_dark_url,
    packages: Array.isArray(patch.packages) && patch.packages.length ? patch.packages : cur.packages,
    portfolio: Array.isArray(patch.portfolio) && patch.portfolio.length ? patch.portfolio : cur.portfolio,
    updated_at: nowIso(),
  };

  await db
    .prepare(
      `INSERT INTO site_profile (
        id, studio_name, brand_initial, tagline, location, bio, email, phone,
        instagram, facebook_url, hero_photo_url, logo_light_url, logo_dark_url,
        packages_json, portfolio_json, updated_at
      ) VALUES ('main', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        studio_name=excluded.studio_name,
        brand_initial=excluded.brand_initial,
        tagline=excluded.tagline,
        location=excluded.location,
        bio=excluded.bio,
        email=excluded.email,
        phone=excluded.phone,
        instagram=excluded.instagram,
        facebook_url=excluded.facebook_url,
        hero_photo_url=excluded.hero_photo_url,
        logo_light_url=excluded.logo_light_url,
        logo_dark_url=excluded.logo_dark_url,
        packages_json=excluded.packages_json,
        portfolio_json=excluded.portfolio_json,
        updated_at=excluded.updated_at`
    )
    .bind(
      next.studio_name,
      next.brand_initial,
      next.tagline,
      next.location,
      next.bio,
      next.email,
      next.phone,
      next.instagram,
      next.facebook_url,
      next.hero_photo_url,
      next.logo_light_url,
      next.logo_dark_url,
      JSON.stringify(next.packages),
      JSON.stringify(next.portfolio),
      next.updated_at
    )
    .run();

  return next;
}

export async function getGalleryBySlug(db: D1Database, slug: string): Promise<GalleryRow | null> {
  return db.prepare("SELECT * FROM galleries WHERE slug = ?").bind(slug).first<GalleryRow>();
}

export async function findGalleryBySlugOrCode(db: D1Database, query: string): Promise<GalleryRow | null> {
  const clean = query.trim().toLowerCase();
  if (!clean) return null;
  const bySlug = await db.prepare("SELECT * FROM galleries WHERE LOWER(slug) = ?").bind(clean).first<GalleryRow>();
  if (bySlug) return bySlug;
  return db
    .prepare("SELECT * FROM galleries WHERE LOWER(access_code) = ?")
    .bind(clean)
    .first<GalleryRow>();
}

export async function listGalleryPhotos(db: D1Database, slug: string): Promise<PhotoRow[]> {
  const res = await db
    .prepare("SELECT * FROM photos WHERE gallery_slug = ? ORDER BY sort_order ASC, filename ASC")
    .bind(slug)
    .all<PhotoRow>();
  return res.results || [];
}

export async function listGallerySelectionIds(db: D1Database, slug: string): Promise<string[]> {
  const res = await db
    .prepare("SELECT photo_id FROM selections WHERE gallery_slug = ? ORDER BY selected_at ASC")
    .bind(slug)
    .all<{ photo_id: string }>();
  return (res.results || []).map((r) => r.photo_id);
}

export function computeSelectionSummary(selectedCount: number): {
  selected_count: number;
} {
  return {
    selected_count: Math.max(0, Number(selectedCount || 0)),
  };
}

const ensuredStatsDbs = new WeakSet<D1Database>();

export async function ensureStatsSchema(db: D1Database, force = false): Promise<void> {
  if (!force && ensuredStatsDbs.has(db)) return;
  const [gInfo, pInfo, spInfo] = await Promise.all([
    db.prepare("PRAGMA table_info(galleries)").all<{ name: string }>(),
    db.prepare("PRAGMA table_info(photos)").all<{ name: string }>(),
    db.prepare("PRAGMA table_info(site_profile)").all<{ name: string }>(),
  ]);
  const gCols = new Set((gInfo.results || []).map((c) => c.name));
  const pCols = new Set((pInfo.results || []).map((c) => c.name));
  const spCols = new Set((spInfo.results || []).map((c) => c.name));

  const alters: string[] = [];
  if (gCols.size > 0) {
    if (!gCols.has("views_count")) alters.push("ALTER TABLE galleries ADD COLUMN views_count INTEGER NOT NULL DEFAULT 0");
    if (!gCols.has("downloads_count")) alters.push("ALTER TABLE galleries ADD COLUMN downloads_count INTEGER NOT NULL DEFAULT 0");
    if (!gCols.has("last_viewed_at")) alters.push("ALTER TABLE galleries ADD COLUMN last_viewed_at TEXT DEFAULT NULL");
    if (!gCols.has("last_downloaded_at")) alters.push("ALTER TABLE galleries ADD COLUMN last_downloaded_at TEXT DEFAULT NULL");
  }
  if (pCols.size > 0) {
    if (!pCols.has("downloads_count")) alters.push("ALTER TABLE photos ADD COLUMN downloads_count INTEGER NOT NULL DEFAULT 0");
  }
  if (spCols.size > 0) {
    if (!spCols.has("logo_light_url")) alters.push("ALTER TABLE site_profile ADD COLUMN logo_light_url TEXT NOT NULL DEFAULT ''");
    if (!spCols.has("logo_dark_url")) alters.push("ALTER TABLE site_profile ADD COLUMN logo_dark_url TEXT NOT NULL DEFAULT ''");
  }

  for (const sql of alters) {
    try {
      await db.prepare(sql).run();
    } catch (err) {
      const msg = String(err instanceof Error ? err.message : err).toLowerCase();
      if (!msg.includes("duplicate column")) throw err;
    }
  }
  if (gCols.size > 0 && pCols.size > 0 && spCols.size > 0) {
    ensuredStatsDbs.add(db);
  }
}

export async function recordGalleryView(db: D1Database, slug: string): Promise<void> {
  await db
    .prepare("UPDATE galleries SET views_count = COALESCE(views_count, 0) + 1, last_viewed_at = ? WHERE slug = ?")
    .bind(nowIso(), slug)
    .run();
}

export async function recordGalleryDownload(
  db: D1Database,
  slug: string,
  photoId?: string | null
): Promise<void> {
  await db
    .prepare("UPDATE galleries SET downloads_count = COALESCE(downloads_count, 0) + 1, last_downloaded_at = ? WHERE slug = ?")
    .bind(nowIso(), slug)
    .run();
  if (photoId) {
    await db
      .prepare("UPDATE photos SET downloads_count = COALESCE(downloads_count, 0) + 1 WHERE id = ? AND gallery_slug = ?")
      .bind(photoId, slug)
      .run();
  }
}
