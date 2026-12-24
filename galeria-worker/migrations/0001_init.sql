-- jeżyk Galeria + Portfolio — D1 SQLite Schema

CREATE TABLE IF NOT EXISTS site_profile (
  id TEXT PRIMARY KEY,
  studio_name TEXT NOT NULL DEFAULT 'Moje Studio Fotografia',
  brand_initial TEXT NOT NULL DEFAULT 'M',
  tagline TEXT NOT NULL DEFAULT 'Naturalne światło, prawdziwe emocje i ponadczasowe reportaże',
  location TEXT NOT NULL DEFAULT 'Polska · Plenery',
  bio TEXT NOT NULL DEFAULT 'Tworzę jasne, romantyczne i ponadczasowe historie fotograficzne w naturalnym świetle. Towarzyszę Wam dyskretnie podczas ślubów, sesji narzeczeńskich, uroczystości rodzinnych oraz sesji portretowych.',
  email TEXT NOT NULL DEFAULT 'kontakt@twojadomena.pl',
  phone TEXT NOT NULL DEFAULT '+48 000 000 000',
  instagram TEXT NOT NULL DEFAULT '@mojestudio.fotografia',
  facebook_url TEXT NOT NULL DEFAULT '',
  hero_photo_url TEXT NOT NULL DEFAULT '',
  logo_light_url TEXT NOT NULL DEFAULT '',
  logo_dark_url TEXT NOT NULL DEFAULT '',
  packages_json TEXT NOT NULL DEFAULT '[]',
  portfolio_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS galleries (
  slug TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT 'Reportaż ślubny',
  event_date TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL DEFAULT '',
  password_salt TEXT NOT NULL DEFAULT '',
  access_code TEXT NOT NULL DEFAULT '',
  cover_photo_id TEXT DEFAULT NULL,
  downloads_enabled INTEGER NOT NULL DEFAULT 1,
  proofing_enabled INTEGER NOT NULL DEFAULT 1,
  package_limit INTEGER NOT NULL DEFAULT 0,
  extra_photo_price REAL NOT NULL DEFAULT 0.0,
  currency TEXT NOT NULL DEFAULT 'zł',
  expires_at TEXT DEFAULT NULL,
  studio_session_id TEXT DEFAULT NULL,
  client_note TEXT NOT NULL DEFAULT '',
  selection_submitted_at TEXT DEFAULT NULL,
  views_count INTEGER NOT NULL DEFAULT 0,
  downloads_count INTEGER NOT NULL DEFAULT 0,
  last_viewed_at TEXT DEFAULT NULL,
  last_downloaded_at TEXT DEFAULT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS photos (
  id TEXT PRIMARY KEY,
  gallery_slug TEXT NOT NULL,
  filename TEXT NOT NULL,
  original_filename TEXT NOT NULL DEFAULT '',
  chapter TEXT NOT NULL DEFAULT 'Galeria',
  is_teaser INTEGER NOT NULL DEFAULT 0,
  is_cover INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  width INTEGER NOT NULL DEFAULT 0,
  height INTEGER NOT NULL DEFAULT 0,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  r2_full_key TEXT NOT NULL,
  r2_thumb_key TEXT NOT NULL,
  sha256 TEXT NOT NULL DEFAULT '',
  downloads_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (gallery_slug) REFERENCES galleries(slug) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS selections (
  gallery_slug TEXT NOT NULL,
  photo_id TEXT NOT NULL,
  selected_at TEXT NOT NULL,
  PRIMARY KEY (gallery_slug, photo_id),
  FOREIGN KEY (gallery_slug) REFERENCES galleries(slug) ON DELETE CASCADE,
  FOREIGN KEY (photo_id) REFERENCES photos(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS contact_inquiries (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  event_date TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_photos_gallery_sort ON photos(gallery_slug, sort_order, filename);
CREATE INDEX IF NOT EXISTS idx_photos_gallery_filename ON photos(gallery_slug, filename);
CREATE INDEX IF NOT EXISTS idx_selections_gallery ON selections(gallery_slug);
CREATE INDEX IF NOT EXISTS idx_galleries_access_code ON galleries(access_code);
