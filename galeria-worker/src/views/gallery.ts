import type { GalleryRow, PhotoRow, SiteProfile } from "../db";
import {
  escapeHtml,
  formatEditorialTitle,
  formatPlDate,
  formatShortPlDate,
  phoneHref,
  SHARED_FONTS_HEAD,
  SHARED_TOKENS_CSS,
} from "./shared";

export function renderPasswordGate(
  gallery: GalleryRow,
  profile: SiteProfile,
  coverUrl: string | null,
  errorMessage = ""
): string {
  const titleHtml = formatEditorialTitle(gallery.title);
  const studioName = escapeHtml(profile.studio_name);

  return `<!DOCTYPE html>
<html lang="pl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <title>${escapeHtml(gallery.title)} — ${studioName}</title>
  ${SHARED_FONTS_HEAD}
  <style>
    ${SHARED_TOKENS_CSS}
    body {
      min-height: 100svh;
      background:
        radial-gradient(circle at 22% 20%, rgba(184, 148, 90, 0.18), transparent 44%),
        radial-gradient(circle at 80% 82%, rgba(184, 148, 90, 0.14), transparent 48%),
        #151412;
      color: #f4f0e8;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 28px 16px;
    }
    .gate-brand {
      font-size: 10.5px;
      letter-spacing: 0.28em;
      text-transform: uppercase;
      color: rgba(229, 203, 148, 0.85);
      margin-bottom: 22px;
      text-decoration: none;
    }
    .pw-card {
      width: 100%;
      max-width: 440px;
      background: var(--alabaster);
      color: var(--ink);
      border-radius: 14px;
      overflow: hidden;
      box-shadow: 0 34px 80px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 255, 255, 0.08);
      text-align: center;
    }
    .pw-cover-top {
      height: 196px;
      position: relative;
      overflow: hidden;
      background: linear-gradient(145deg, #2d2823 0%, #1c1a17 100%);
    }
    .pw-cover-top img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      object-position: center 38%;
    }
    .pw-cover-top::after {
      content: '';
      position: absolute;
      inset: 0;
      background: linear-gradient(to bottom, transparent 35%, rgba(250, 248, 245, 0.98) 100%);
    }
    .pw-lock-badge {
      position: relative;
      z-index: 2;
      width: 46px;
      height: 46px;
      border-radius: 50%;
      margin: -23px auto 12px;
      background: var(--ink);
      border: 3px solid var(--alabaster);
      color: var(--gold-soft);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 16px;
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.16);
    }
    .pw-content { padding: 0 34px 34px; }
    .pw-kicker {
      font-size: 9.5px;
      letter-spacing: 0.24em;
      text-transform: uppercase;
      color: var(--gold);
      font-weight: 600;
      margin-bottom: 6px;
    }
    .pw-title {
      font-family: var(--serif);
      font-size: 40px;
      font-weight: 500;
      line-height: 1.02;
      margin-bottom: 8px;
    }
    .pw-title em { font-style: italic; color: var(--gold); }
    .pw-desc {
      font-size: 12.5px;
      color: var(--muted);
      margin-bottom: 22px;
      line-height: 1.5;
    }
    .pw-input-wrap {
      position: relative;
      margin-bottom: 12px;
    }
    .pw-input {
      width: 100%;
      height: 48px;
      border-radius: 6px;
      border: 1px solid rgba(28, 27, 25, 0.18);
      background: #fff;
      padding: 0 68px 0 16px;
      font-size: 15px;
      color: var(--ink);
      outline: none;
    }
    .pw-input:focus { border-color: var(--gold); }
    .pw-toggle {
      position: absolute;
      right: 12px;
      top: 50%;
      transform: translateY(-50%);
      background: none;
      border: none;
      font-size: 12px;
      color: var(--muted);
      padding: 4px 6px;
    }
    .pw-btn {
      width: 100%;
      height: 48px;
      border: none;
      border-radius: 6px;
      background: var(--ink);
      color: var(--alabaster);
      font-size: 11px;
      font-weight: 500;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      margin-bottom: 14px;
    }
    .pw-btn:hover { background: #2c2a26; }
    .pw-err {
      color: #a94438;
      font-size: 12.5px;
      min-height: 18px;
      margin-bottom: 10px;
    }
    .pw-security {
      font-size: 10.5px;
      color: var(--subtle);
      line-height: 1.55;
      border-top: 1px solid var(--line);
      padding-top: 14px;
    }
    .pw-security strong { color: var(--muted); font-weight: 500; }
  </style>
</head>
<body>
  <a class="gate-brand" href="/">${studioName}</a>
  <div class="pw-card">
    <div class="pw-cover-top">
      ${coverUrl ? `<img src="${escapeHtml(coverUrl)}" alt="${escapeHtml(gallery.title)}" />` : ""}
    </div>
    <div class="pw-lock-badge" aria-hidden="true">🔒</div>
    <div class="pw-content">
      <div class="pw-kicker">Galeria prywatna</div>
      <h1 class="pw-title">${titleHtml}</h1>
      <p class="pw-desc">Wpisz hasło otrzymane od fotografki, aby obejrzeć zdjęcia i wybrać ulubione ujęcia.</p>

      <form id="gate-form">
        <div class="pw-input-wrap">
          <input class="pw-input" id="pw-field" name="password" type="password" placeholder="Hasło do galerii" required autofocus autocomplete="current-password" />
          <button class="pw-toggle" id="pw-toggle" type="button">Pokaż</button>
        </div>
        <div class="pw-err" id="pw-err" role="alert">${escapeHtml(errorMessage)}</div>
        <button class="pw-btn" type="submit" id="pw-submit">Wejdź do galerii</button>
      </form>

      <div class="pw-security">
        <strong>Zdjęcia chronione hasłem</strong> · Prywatny dostęp wyłącznie dla zaproszonych gości (strona nieindeksowana).
      </div>
    </div>
  </div>

  <script>
    const field = document.getElementById('pw-field');
    const toggle = document.getElementById('pw-toggle');
    const errEl = document.getElementById('pw-err');
    const submitBtn = document.getElementById('pw-submit');
    toggle.addEventListener('click', () => {
      const show = field.type === 'password';
      field.type = show ? 'text' : 'password';
      toggle.textContent = show ? 'Ukryj' : 'Pokaż';
    });
    document.getElementById('gate-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      errEl.textContent = '';
      submitBtn.disabled = true;
      submitBtn.textContent = 'Sprawdzanie...';
      try {
        const res = await fetch('/api/g/${encodeURIComponent(gallery.slug)}/auth', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: field.value }),
        });
        const data = await res.json();
        if (!res.ok || !data.authenticated) {
          errEl.textContent = data.error || 'Niepoprawne hasło. Spróbuj ponownie.';
          submitBtn.disabled = false;
          submitBtn.textContent = 'Wejdź do galerii';
          field.focus();
          field.select();
          return;
        }
        window.location.reload();
      } catch {
        errEl.textContent = 'Błąd połączenia. Spróbuj ponownie.';
        submitBtn.disabled = false;
        submitBtn.textContent = 'Wejdź do galerii';
      }
    });
  </script>
</body>
</html>`;
}

export function renderExpiredGallery(gallery: GalleryRow, profile: SiteProfile): string {
  return `<!DOCTYPE html>
<html lang="pl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Galeria wygasła — ${escapeHtml(profile.studio_name)}</title>
  ${SHARED_FONTS_HEAD}
  <style>
    ${SHARED_TOKENS_CSS}
    body {
      min-height: 100svh;
      background: #151412;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .card {
      max-width: 460px;
      width: 100%;
      background: var(--alabaster);
      border-radius: 12px;
      padding: 40px 34px;
      text-align: center;
      box-shadow: 0 28px 70px rgba(0,0,0,0.5);
    }
    .kicker { font-size: 10px; letter-spacing: 0.24em; text-transform: uppercase; color: var(--gold); font-weight: 600; margin-bottom: 10px; }
    h1 { font-family: var(--serif); font-size: 38px; font-weight: 500; margin-bottom: 12px; }
    h1 em { font-style: italic; color: var(--gold); }
    p { font-size: 13.5px; color: var(--muted); line-height: 1.6; margin-bottom: 22px; }
    .contact { display: flex; flex-direction: column; gap: 6px; padding-top: 16px; border-top: 1px solid var(--line); font-size: 13px; }
    .contact a { color: var(--ink); text-decoration: none; font-weight: 500; }
    .contact a:hover { color: var(--gold); }
  </style>
</head>
<body>
  <div class="card">
    <div class="kicker">${escapeHtml(profile.studio_name)}</div>
    <h1>${formatEditorialTitle(gallery.title)}</h1>
    <p>Ta prywatna galeria była aktywna do <strong>${escapeHtml(formatShortPlDate(gallery.expires_at))}</strong> i została zarchiwizowana. Jeśli chcesz przedłużyć dostęp lub pobrać zdjęcia ponownie, skontaktuj się ze mną.</p>
    <div class="contact">
      <a href="${escapeHtml(phoneHref(profile.phone))}">Tel. ${escapeHtml(profile.phone)}</a>
      <a href="mailto:${escapeHtml(profile.email)}">${escapeHtml(profile.email)}</a>
    </div>
  </div>
</body>
</html>`;
}

export function renderClientGallery(
  gallery: GalleryRow,
  photos: PhotoRow[],
  selectedIds: string[],
  profile: SiteProfile
): string {
  const titleHtml = formatEditorialTitle(gallery.title);
  const studioName = escapeHtml(profile.studio_name);
  const studioInitial = escapeHtml(profile.brand_initial || "M");
  const dateFull = formatPlDate(gallery.event_date);
  const dateShort = formatShortPlDate(gallery.event_date);
  const expiresShort = formatShortPlDate(gallery.expires_at);

  const coverPhoto =
    photos.find((p) => p.id === gallery.cover_photo_id) ||
    photos.find((p) => p.is_cover === 1) ||
    photos.find((p) => p.is_teaser === 1) ||
    photos[0] ||
    null;

  const coverUrl = coverPhoto
    ? `/api/g/${encodeURIComponent(gallery.slug)}/photos/${encodeURIComponent(coverPhoto.id)}/full`
    : "";

  const metaParts = [
    `${photos.length} zdjęć`,
    gallery.location ? gallery.location : "",
    "Pełna rozdzielczość sRGB",
  ].filter(Boolean);

  const bootstrapPayload = JSON.stringify({
    slug: gallery.slug,
    title: gallery.title,
    downloads_enabled: Boolean(gallery.downloads_enabled),
    proofing_enabled: Boolean(gallery.proofing_enabled),
    client_note: gallery.client_note || "",
    selection_submitted_at: gallery.selection_submitted_at || null,
    selected_ids: selectedIds,
    cover_photo_id: coverPhoto?.id || null,
    photos: photos.map((p) => ({
      id: p.id,
      filename: p.filename,
      chapter: p.chapter || "Galeria",
      is_teaser: Boolean(p.is_teaser),
      is_cover: p.id === coverPhoto?.id,
      width: p.width || 1200,
      height: p.height || 800,
      thumb_url: `/api/g/${encodeURIComponent(gallery.slug)}/photos/${encodeURIComponent(p.id)}/thumb`,
      full_url: `/api/g/${encodeURIComponent(gallery.slug)}/photos/${encodeURIComponent(p.id)}/full`,
      download_url: `/api/g/${encodeURIComponent(gallery.slug)}/photos/${encodeURIComponent(p.id)}/download`,
    })),
  }).replace(/</g, "\\u003c");

  return `<!DOCTYPE html>
<html lang="pl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <title>${escapeHtml(gallery.title)} — ${studioName}</title>
  ${SHARED_FONTS_HEAD}
  <style>
    ${SHARED_TOKENS_CSS}

    /* ============================================================
       HERO COVER (matches approved galeria_mockup_1_okladka.png)
       ============================================================ */
    .cover-stage {
      position: relative;
      height: 100svh;
      min-height: 600px;
      background: #1c1b19;
      overflow: hidden;
    }
    .cover-photo {
      width: 100%;
      height: 100%;
      object-fit: cover;
      object-position: center 40%;
      filter: contrast(1.03) saturate(0.98);
    }
    .cover-vignette {
      position: absolute;
      inset: 0;
      background: linear-gradient(
        to bottom,
        rgba(16, 14, 12, 0.48) 0%,
        rgba(16, 14, 12, 0.08) 28%,
        rgba(16, 14, 12, 0.16) 55%,
        rgba(14, 12, 10, 0.76) 100%
      );
    }
    .cover-topbar {
      position: absolute;
      top: 0; left: 0; right: 0;
      padding: 26px clamp(20px, 4vw, 52px);
      display: flex;
      justify-content: space-between;
      align-items: center;
      color: rgba(255, 252, 247, 0.92);
      font-size: 11px;
      font-weight: 500;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      z-index: 3;
    }
    .cover-brand {
      display: flex;
      align-items: center;
      gap: 12px;
      text-decoration: none;
    }
    .cover-brand-mark {
      width: 30px;
      height: 30px;
      border-radius: 50%;
      border: 1px solid rgba(243, 223, 186, 0.55);
      background: rgba(20, 19, 17, 0.55);
      color: var(--gold-bright);
      font-family: var(--serif);
      font-size: 16px;
      font-weight: 500;
      letter-spacing: 0;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .cover-right-nav {
      display: flex;
      align-items: center;
      gap: 24px;
      font-size: 10.5px;
      letter-spacing: 0.18em;
    }
    .cover-right-nav a, .cover-right-nav button {
      background: none;
      border: none;
      color: inherit;
      text-decoration: none;
      text-transform: uppercase;
      letter-spacing: inherit;
      font-size: inherit;
      opacity: 0.9;
    }
    .cover-right-nav a:hover, .cover-right-nav button:hover { opacity: 1; color: var(--gold-bright); }

    .cover-hero-content {
      position: absolute;
      left: 0; right: 0; bottom: clamp(78px, 10vh, 104px);
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      color: #fffcf7;
      padding: 0 24px;
      z-index: 3;
    }
    .cover-kicker {
      font-size: 11px;
      letter-spacing: 0.34em;
      text-transform: uppercase;
      color: rgba(255, 248, 236, 0.88);
      margin-bottom: 14px;
      display: flex;
      align-items: center;
      gap: 14px;
    }
    .cover-kicker::before, .cover-kicker::after {
      content: '';
      width: 30px;
      height: 1px;
      background: rgba(235, 214, 174, 0.65);
    }
    .cover-title {
      font-family: var(--serif);
      font-size: clamp(50px, 7.5vw, 98px);
      font-weight: 400;
      line-height: 0.95;
      letter-spacing: 0.02em;
      text-shadow: 0 6px 36px rgba(0, 0, 0, 0.36);
      margin-bottom: 16px;
    }
    .cover-title em {
      font-style: italic;
      color: var(--gold-bright);
      font-size: 0.92em;
      padding: 0 6px;
    }
    .cover-meta {
      font-size: 11px;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      color: rgba(255, 250, 242, 0.84);
      margin-bottom: 30px;
    }
    .cover-btn {
      display: inline-flex;
      align-items: center;
      gap: 12px;
      padding: 15px 38px;
      border: 1px solid rgba(243, 223, 186, 0.78);
      background: rgba(20, 18, 15, 0.38);
      backdrop-filter: blur(12px);
      color: #fffcf7;
      text-decoration: none;
      font-size: 11px;
      font-weight: 500;
      letter-spacing: 0.26em;
      text-transform: uppercase;
      border-radius: 2px;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.26);
      transition: background 180ms ease, color 180ms ease;
    }
    .cover-btn:hover { background: var(--gold-bright); color: #16140f; }

    .cover-footer {
      position: absolute;
      left: clamp(20px, 4vw, 52px);
      right: clamp(20px, 4vw, 52px);
      bottom: 24px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      font-size: 10px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: rgba(255, 250, 242, 0.72);
      z-index: 3;
    }
    .cover-pill-badge {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 5px 12px;
      border-radius: 999px;
      background: rgba(18, 16, 14, 0.48);
      border: 1px solid rgba(243, 223, 186, 0.28);
      backdrop-filter: blur(8px);
      color: rgba(248, 242, 232, 0.88);
      font-size: 10px;
    }
    .dot-gold {
      width: 6px; height: 6px; border-radius: 50%;
      background: var(--gold-soft);
      box-shadow: 0 0 8px rgba(229, 203, 148, 0.8);
    }

    /* ============================================================
       GALLERY SHELL (matches galeria_mockup_2_galeria_wybor.png)
       ============================================================ */
    .gal-shell {
      min-height: 100svh;
      background: var(--alabaster);
      padding-bottom: 112px;
    }
    .gal-header {
      position: sticky;
      top: 0;
      z-index: 30;
      min-height: 74px;
      padding: 0 clamp(16px, 3.5vw, 48px);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 18px;
      border-bottom: 1px solid var(--line);
      background: rgba(250, 248, 245, 0.95);
      backdrop-filter: blur(12px);
    }
    .gal-title-wrap {
      display: flex;
      align-items: baseline;
      gap: 12px;
      flex-shrink: 0;
    }
    .gal-title {
      font-family: var(--serif);
      font-size: clamp(24px, 2.4vw, 30px);
      font-weight: 500;
      color: var(--ink);
      text-decoration: none;
    }
    .gal-title em { font-style: italic; color: var(--gold); }
    .gal-date {
      font-size: 10.5px;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: var(--subtle);
    }

    .gal-tabs {
      display: flex;
      align-items: center;
      gap: 22px;
      overflow-x: auto;
      scrollbar-width: none;
      height: 74px;
    }
    .gal-tabs::-webkit-scrollbar { display: none; }
    .gal-tab {
      background: none;
      border: none;
      border-bottom: 2px solid transparent;
      height: 100%;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 11px;
      font-weight: 500;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--muted);
      white-space: nowrap;
      padding: 0 2px;
    }
    .gal-tab.active { color: var(--ink); border-bottom-color: var(--gold); }
    .gal-tab .cnt { color: var(--subtle); font-weight: 400; }

    .gal-actions {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-shrink: 0;
    }
    .gal-btn-ghost {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 8px 14px;
      border-radius: 999px;
      border: 1px solid var(--line-strong);
      background: #fff;
      font-size: 11.5px;
      font-weight: 500;
      color: var(--ink);
      white-space: nowrap;
    }
    .gal-btn-ghost.active { background: var(--ink); color: #faf8f5; border-color: var(--ink); }
    .gal-btn-ghost .heart { color: #b85c55; }
    .gal-btn-ghost.active .heart { color: var(--gold-soft); }

    .gal-btn-dark {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 9px 18px;
      border-radius: 999px;
      border: none;
      background: var(--ink);
      color: var(--alabaster);
      text-decoration: none;
      font-size: 11.5px;
      font-weight: 500;
      white-space: nowrap;
    }
    .gal-btn-dark:hover { background: #302d28; }
    .gal-lock-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 8px 14px;
      border-radius: 999px;
      background: var(--paper);
      border: 1px solid var(--line);
      font-size: 11px;
      color: var(--muted);
      white-space: nowrap;
    }

    .gal-subbar {
      padding: 16px clamp(16px, 3.5vw, 48px) 12px;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      font-size: 12px;
      color: var(--muted);
    }
    .gal-subbar strong { color: var(--ink); font-weight: 600; }
    .gal-hint-pills { display: flex; flex-wrap: wrap; gap: 8px; }
    .mini-chip {
      padding: 4px 11px;
      border-radius: 999px;
      background: var(--paper);
      font-size: 11px;
      color: var(--muted);
    }

    /* Responsive Editorial Masonry */
    .gal-masonry {
      padding: 6px clamp(14px, 3.5vw, 48px) 24px;
      column-count: 3;
      column-gap: 18px;
    }
    .photo-card {
      break-inside: avoid;
      margin-bottom: 18px;
      position: relative;
      overflow: hidden;
      background: #e8e2d9;
      border-radius: 3px;
      box-shadow: 0 2px 14px rgba(28, 27, 25, 0.06);
      cursor: zoom-in;
    }
    .photo-card img {
      width: 100%;
      height: auto;
      display: block;
      transition: transform 320ms ease;
    }
    .photo-card:hover img { transform: scale(1.015); }

    .card-star-tag {
      position: absolute;
      top: 12px;
      left: 12px;
      padding: 4px 9px;
      border-radius: 3px;
      background: rgba(28, 27, 25, 0.74);
      backdrop-filter: blur(6px);
      color: var(--gold-bright);
      font-size: 9.5px;
      font-weight: 500;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      pointer-events: none;
    }
    .card-heart {
      position: absolute;
      top: 12px;
      right: 12px;
      z-index: 4;
      width: 36px;
      height: 36px;
      border-radius: 50%;
      border: none;
      background: rgba(255, 255, 255, 0.92);
      backdrop-filter: blur(8px);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 16px;
      color: var(--ink);
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.16);
      transition: transform 140ms ease, background 160ms ease, color 160ms ease;
    }
    .card-heart:hover { transform: scale(1.08); }
    .card-heart.selected { background: var(--ink); color: var(--gold-soft); }

    .hover-overlay {
      position: absolute;
      inset: auto 0 0 0;
      padding: 28px 14px 12px;
      background: linear-gradient(to top, rgba(18, 17, 15, 0.74) 0%, transparent 100%);
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: 8px;
      color: #fffcf7;
      opacity: 0;
      transition: opacity 180ms ease;
    }
    .photo-card:hover .hover-overlay { opacity: 1; }
    .hover-filename {
      font-size: 11px;
      letter-spacing: 0.04em;
      font-weight: 500;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .hover-btns { display: flex; gap: 6px; flex-shrink: 0; }
    .hbtn {
      padding: 5px 10px;
      border-radius: 999px;
      border: none;
      background: rgba(255, 252, 247, 0.94);
      color: var(--ink);
      text-decoration: none;
      font-size: 10.5px;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .hbtn.gold { background: var(--gold-soft); color: #191612; }

    .gal-empty {
      text-align: center;
      padding: 64px 24px;
      color: var(--muted);
      font-size: 14px;
    }

    /* Floating dark-glass proofing bar */
    .proofing-bar {
      position: fixed;
      left: 50%;
      bottom: 20px;
      transform: translateX(-50%);
      z-index: 35;
      display: flex;
      align-items: center;
      gap: 16px;
      padding: 10px 12px 10px 20px;
      border-radius: 999px;
      background: rgba(22, 21, 19, 0.93);
      backdrop-filter: blur(18px);
      border: 1px solid rgba(232, 199, 139, 0.36);
      box-shadow: 0 22px 48px rgba(18, 16, 12, 0.36);
      color: var(--alabaster);
      max-width: calc(100vw - 24px);
    }
    .pb-heart { color: var(--gold-soft); font-size: 15px; }
    .pb-info {
      display: flex;
      align-items: center;
      gap: 10px;
      font-size: 12.5px;
      white-space: nowrap;
    }
    .pb-info strong { color: #fff; font-weight: 600; }
    .pb-divider { width: 1px; height: 18px; background: rgba(255, 255, 255, 0.16); }
    .pb-extra { font-size: 12px; color: #ebd09b; font-weight: 500; }
    .pb-send {
      border: none;
      padding: 10px 18px;
      border-radius: 999px;
      background: linear-gradient(135deg, #ebd29d 0%, #c9a66b 100%);
      color: #16140f;
      text-decoration: none;
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.02em;
      white-space: nowrap;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      box-shadow: 0 6px 18px rgba(201, 166, 107, 0.3);
      transition: opacity 160ms ease, transform 160ms ease;
    }
    .pb-send.disabled {
      opacity: 0.45;
      box-shadow: none;
    }
    .pb-ghost {
      border: 1px solid rgba(255, 255, 255, 0.22);
      background: rgba(255, 255, 255, 0.08);
      color: var(--alabaster);
      padding: 9px 14px;
      border-radius: 999px;
      font-size: 11.5px;
      font-weight: 500;
      white-space: nowrap;
    }
    .pb-ghost:hover { border-color: rgba(232, 199, 139, 0.6); color: var(--gold-bright); }
    .pb-actions {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    /* Fullscreen Lightbox */
    .lightbox {
      position: fixed;
      inset: 0;
      z-index: 90;
      background: rgba(14, 13, 12, 0.96);
      display: none;
      flex-direction: column;
      color: #faf8f5;
      touch-action: pan-y;
    }
    .lightbox.open { display: flex; }
    .lb-top {
      height: 62px;
      padding: 0 22px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      font-size: 12px;
    }
    .lb-meta { display: flex; align-items: center; gap: 14px; color: rgba(250, 248, 245, 0.78); }
    .lb-actions { display: flex; align-items: center; gap: 10px; }
    .lb-btn {
      padding: 7px 14px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.18);
      background: rgba(255, 255, 255, 0.08);
      color: #faf8f5;
      text-decoration: none;
      font-size: 12px;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .lb-btn.selected { background: var(--gold-soft); border-color: var(--gold-soft); color: #16140f; font-weight: 600; }
    .lb-stage {
      flex: 1;
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 18px 64px;
      min-height: 0;
    }
    .lb-img {
      max-width: 100%;
      max-height: 100%;
      object-fit: contain;
      border-radius: 2px;
      box-shadow: 0 20px 60px rgba(0, 0, 0, 0.6);
      user-select: none;
    }
    .lb-nav {
      position: absolute;
      top: 50%;
      transform: translateY(-50%);
      width: 44px;
      height: 44px;
      border-radius: 50%;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(20, 19, 17, 0.72);
      color: #fffcf7;
      font-size: 18px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .lb-prev { left: 16px; }
    .lb-next { right: 16px; }

    /* Submit Selection Modal */
    .modal-backdrop {
      position: fixed;
      inset: 0;
      z-index: 100;
      background: rgba(14, 13, 12, 0.74);
      backdrop-filter: blur(6px);
      display: none;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .modal-backdrop.open { display: flex; }
    .modal-card {
      width: 100%;
      max-width: 460px;
      background: var(--alabaster);
      color: var(--ink);
      border-radius: 12px;
      padding: 30px 28px;
      box-shadow: 0 28px 70px rgba(0, 0, 0, 0.45);
    }
    .modal-card h3 {
      font-family: var(--serif);
      font-size: 32px;
      font-weight: 500;
      margin-bottom: 8px;
    }
    .modal-summary {
      background: var(--paper);
      border-radius: 8px;
      padding: 14px 16px;
      font-size: 13px;
      margin: 14px 0 16px;
      line-height: 1.65;
    }
    .modal-card textarea {
      width: 100%;
      min-height: 86px;
      padding: 10px 12px;
      border-radius: 6px;
      border: 1px solid var(--line-strong);
      background: #fff;
      font-family: inherit;
      font-size: 13px;
      margin-bottom: 16px;
    }
    .modal-row { display: flex; gap: 10px; justify-content: flex-end; }
    .toast {
      position: fixed;
      top: 86px;
      right: 24px;
      z-index: 110;
      background: rgba(22, 21, 19, 0.94);
      color: var(--gold-bright);
      padding: 10px 18px;
      border-radius: 999px;
      font-size: 12px;
      opacity: 0;
      transform: translateY(-8px);
      pointer-events: none;
      transition: all 200ms ease;
    }
    .toast.show { opacity: 1; transform: translateY(0); }

    @media (max-width: 1024px) {
      .gal-header { flex-wrap: wrap; padding-top: 10px; padding-bottom: 8px; gap: 8px; }
      .gal-tabs { order: 3; width: 100%; height: 42px; border-top: 1px solid var(--line); }
      .gal-masonry { column-count: 2; column-gap: 12px; }
      .photo-card { margin-bottom: 12px; }
    }
    @media (max-width: 640px) {
      .cover-right-nav { display: none; }
      .gal-date { display: none; }
      .gal-btn-dark span.full-lbl { display: none; }
      .pb-divider, .pb-extra { display: none; }
      .pb-info { flex-direction: row; align-items: center; gap: 6px; font-size: 12px; }
      .proofing-bar {
        flex-wrap: wrap;
        border-radius: 16px;
        padding: 10px 12px;
        gap: 8px;
        width: calc(100vw - 20px);
        justify-content: flex-start;
        bottom: 12px;
      }
      .pb-actions { width: 100%; justify-content: space-between; gap: 8px; }
      .pb-send, .pb-ghost {
        flex: 1 1 auto;
        justify-content: center;
        text-align: center;
        padding: 9px 10px;
        font-size: 11px;
      }
      .lb-stage { padding: 12px 12px; }
      .lb-nav { width: 36px; height: 36px; }
      .hover-overlay { display: none; }
      .card-heart { width: 30px; height: 30px; font-size: 14px; top: 8px; right: 8px; }
    }
  </style>
</head>
<body>
  <section class="cover-stage" id="cover">
    ${coverUrl ? `<img class="cover-photo" src="${escapeHtml(coverUrl)}" alt="${escapeHtml(gallery.title)}" />` : ""}
    <div class="cover-vignette"></div>

    <div class="cover-topbar">
      <a class="cover-brand" href="/">
        <div class="cover-brand-mark">${studioInitial}</div>
        <span>${studioName}</span>
      </a>
      <div class="cover-right-nav">
        ${dateFull ? `<span>${escapeHtml(dateFull)}</span>` : ""}
        ${gallery.proofing_enabled ? `<button type="button" id="cover-fav-link">Ulubione (${selectedIds.length})</button>` : ""}
        ${
          gallery.downloads_enabled
            ? `<a href="/g/${encodeURIComponent(gallery.slug)}/download.zip">Pobierz całą galerię (.ZIP)</a>`
            : `<span>Podgląd</span>`
        }
      </div>
    </div>

    <div class="cover-hero-content">
      <div class="cover-kicker">${escapeHtml(gallery.subtitle || "Galeria zdjęć")}</div>
      <h1 class="cover-title">${titleHtml}</h1>
      <div class="cover-meta">${escapeHtml(metaParts.join(" · "))}</div>
      <a class="cover-btn" href="#galeria">Otwórz galerię <span>↓</span></a>
    </div>

    <div class="cover-footer">
      <span>${expiresShort ? `Galeria ważna do ${escapeHtml(expiresShort)}` : escapeHtml(studioName)}</span>
      <span class="cover-pill-badge"><span class="dot-gold"></span> Prywatna galeria · jeżyk</span>
    </div>
  </section>

  <main class="gal-shell" id="galeria">
    <header class="gal-header">
      <div class="gal-title-wrap">
        <a class="gal-title" href="#cover">${titleHtml}</a>
        ${dateShort ? `<span class="gal-date">${escapeHtml(dateShort)}</span>` : ""}
      </div>

      <nav class="gal-tabs" id="gal-tabs" aria-label="Rozdziały galerii"></nav>

      <div class="gal-actions">
        ${
          gallery.proofing_enabled
            ? `<button class="gal-btn-ghost" id="btn-filter-favs" type="button">
          <span class="heart">♥</span> Ulubione (<span id="hdr-fav-count">${selectedIds.length}</span>)
        </button>`
            : ""
        }
        ${
          gallery.downloads_enabled
            ? `<a class="gal-btn-dark" id="btn-download-zip" href="/g/${encodeURIComponent(gallery.slug)}/download.zip">↓ <span class="full-lbl">Pobierz całą galerię (.ZIP)</span><span class="short-lbl">ZIP</span></a>`
            : `<span class="gal-lock-pill">Podgląd galerii</span>`
        }
      </div>
    </header>

    <div class="gal-subbar">
      <div>${
        gallery.proofing_enabled
          ? "Kliknij <strong>♥</strong> na ulubionych zdjęciach, aby utworzyć własną listę i pobrać zaznaczone kadry jako paczkę .ZIP."
          : "Kliknij dowolne zdjęcie, aby otworzyć podgląd pełnoekranowy."
      }</div>
    </div>

    <div class="gal-masonry" id="gal-masonry"></div>
    <div class="gal-empty" id="gal-empty" style="display:none;">Brak zdjęć w tym widoku.</div>
  </main>

  ${
    gallery.proofing_enabled
      ? `<div class="proofing-bar" id="proofing-bar">
    <span class="pb-heart">♥</span>
    <div class="pb-info">
      <span id="pb-count-text">Zaznaczono: <strong>0</strong> zdjęć</span>
      <span class="pb-divider"></span>
      <span class="pb-extra" id="pb-extra-text">Kliknij ♥ na wybranych kadrach</span>
    </div>
    <div class="pb-actions">
      ${
        gallery.downloads_enabled
          ? `<a class="pb-send${selectedIds.length ? "" : " disabled"}" id="btn-download-selected-zip" href="/g/${encodeURIComponent(gallery.slug)}/download.zip?only=favorites">↓ Pobierz zaznaczone (.ZIP)</a>`
          : ""
      }
      <button class="${gallery.downloads_enabled ? "pb-ghost" : "pb-send"}" id="btn-open-submit" type="button">Wyślij wybór</button>
    </div>
  </div>`
      : ""
  }

  <div class="lightbox" id="lightbox" role="dialog" aria-modal="true" aria-label="Podgląd zdjęcia">
    <div class="lb-top">
      <div class="lb-meta">
        <span id="lb-counter">1 / 1</span>
        <span id="lb-filename"></span>
      </div>
      <div class="lb-actions">
        ${gallery.proofing_enabled ? `<button class="lb-btn" id="lb-heart" type="button">♡ Wybierz</button>` : ""}
        ${gallery.downloads_enabled ? `<a class="lb-btn" id="lb-download" href="#" download>↓ Pobierz</a>` : ""}
        <button class="lb-btn" id="lb-close" type="button">✕ Zamknij</button>
      </div>
    </div>
    <div class="lb-stage" id="lb-stage">
      <button class="lb-nav lb-prev" id="lb-prev" type="button" aria-label="Poprzednie">‹</button>
      <img class="lb-img" id="lb-img" src="" alt="" />
      <button class="lb-nav lb-next" id="lb-next" type="button" aria-label="Następne">›</button>
    </div>
  </div>

  <div class="modal-backdrop" id="submit-modal">
    <div class="modal-card">
      <h3>Wyślij wybór zdjęć</h3>
      <p style="font-size:13px; color:var(--muted);">Po wysłaniu fotografka zobaczy Twoje wybrane serduszka bezpośrednio w aplikacji jeżyk.</p>
      <div class="modal-summary" id="modal-summary"></div>
      <textarea id="client-note-input" placeholder="Opcjonalna wiadomość do fotografki (np. uwagi do albumu lub kadru okładkowego)..."></textarea>
      <div class="modal-row">
        <button class="gal-btn-ghost" id="btn-cancel-submit" type="button">Wróć</button>
        <button class="pb-send" id="btn-confirm-submit" type="button">Potwierdź i wyślij</button>
      </div>
    </div>
  </div>

  <div class="toast" id="toast"></div>

  <script>
    const DATA = ${bootstrapPayload};
    const selectedSet = new Set(DATA.selected_ids || []);
    let activeTab = 'all';
    let onlyFavorites = false;
    let visiblePhotos = [];
    let lbIndex = -1;

    const $ = (id) => document.getElementById(id);

    function escHtml(s) {
      return String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function syncZipLink() {
      const base = '/g/' + encodeURIComponent(DATA.slug) + '/download.zip';
      const zipBtn = $('btn-download-zip');
      if (zipBtn) {
        const fullLbl = zipBtn.querySelector('.full-lbl');
        const shortLbl = zipBtn.querySelector('.short-lbl');
        if (onlyFavorites && selectedSet.size > 0) {
          zipBtn.href = base + '?only=favorites';
          if (fullLbl) fullLbl.textContent = 'Pobierz zaznaczone (.ZIP)';
          if (shortLbl) shortLbl.textContent = 'ZIP ♥';
        } else {
          zipBtn.href = base;
          if (fullLbl) fullLbl.textContent = 'Pobierz całą galerię (.ZIP)';
          if (shortLbl) shortLbl.textContent = 'ZIP';
        }
      }
      const selZipBtn = $('btn-download-selected-zip');
      if (selZipBtn) {
        selZipBtn.href = base + '?only=favorites';
        const cnt = selectedSet.size;
        selZipBtn.classList.toggle('disabled', cnt === 0);
        selZipBtn.textContent = cnt > 0 ? '↓ Pobierz zaznaczone (' + cnt + ') (.ZIP)' : '↓ Pobierz zaznaczone (.ZIP)';
      }
    }

    // Hide short-lbl on desktop via media query helper
    const styleShort = document.createElement('style');
    styleShort.textContent = '@media(min-width:641px){.short-lbl{display:none;}}';
    document.head.appendChild(styleShort);

    function showToast(msg) {
      const t = $('toast');
      t.textContent = msg;
      t.classList.add('show');
      clearTimeout(showToast._t);
      showToast._t = setTimeout(() => t.classList.remove('show'), 2600);
    }

    // Build chapter tabs
    function buildTabs() {
      const tabsEl = $('gal-tabs');
      const teasers = DATA.photos.filter((p) => p.is_teaser);
      const chapterCounts = new Map();
      for (const p of DATA.photos) {
        const ch = p.chapter || 'Galeria';
        chapterCounts.set(ch, (chapterCounts.get(ch) || 0) + 1);
      }

      const tabs = [];
      if (teasers.length > 0) {
        tabs.push({ id: '__teaser__', label: 'Zajawka ★', count: teasers.length });
      }
      if (chapterCounts.size > 1) {
        for (const [ch, cnt] of chapterCounts.entries()) {
          tabs.push({ id: 'ch:' + ch, label: ch, count: cnt });
        }
      }
      tabs.push({ id: 'all', label: 'Wszystkie', count: DATA.photos.length });

      activeTab = teasers.length > 0 ? '__teaser__' : 'all';

      tabsEl.innerHTML = tabs.map((t) =>
        '<button class="gal-tab' + (t.id === activeTab ? ' active' : '') + '" type="button" data-tab="' + escHtml(t.id) + '">'
        + escHtml(t.label) + ' <span class="cnt">(' + t.count + ')</span></button>'
      ).join('');

      tabsEl.addEventListener('click', (e) => {
        const btn = e.target.closest('.gal-tab');
        if (!btn) return;
        onlyFavorites = false;
        if ($('btn-filter-favs')) $('btn-filter-favs').classList.remove('active');
        activeTab = btn.dataset.tab || 'all';
        tabsEl.querySelectorAll('.gal-tab').forEach((b) => b.classList.toggle('active', b === btn));
        syncZipLink();
        renderGrid();
      });
    }

    function getFilteredPhotos() {
      if (onlyFavorites) {
        return DATA.photos.filter((p) => selectedSet.has(p.id));
      }
      if (activeTab === '__teaser__') {
        return DATA.photos.filter((p) => p.is_teaser);
      }
      if (activeTab.startsWith('ch:')) {
        const ch = activeTab.slice(3);
        return DATA.photos.filter((p) => (p.chapter || 'Galeria') === ch);
      }
      return DATA.photos;
    }

    function updateProofingSummary() {
      const count = selectedSet.size;

      if ($('hdr-fav-count')) $('hdr-fav-count').textContent = String(count);
      const covFav = $('cover-fav-link');
      if (covFav) covFav.textContent = 'Ulubione (' + count + ')';
      syncZipLink();

      const countEl = $('pb-count-text');
      const extraEl = $('pb-extra-text');
      if (countEl) {
        countEl.innerHTML = 'Zaznaczono: <strong>' + count + '</strong> zdjęć';
      }
      if (extraEl) {
        if (count > 0) {
          extraEl.textContent = DATA.selection_submitted_at ? 'Ulubione zapisane ✓' : 'Gotowe do pobrania w .ZIP';
        } else {
          extraEl.textContent = 'Kliknij ♥ na wybranych kadrach';
        }
      }
    }

    function renderGrid() {
      visiblePhotos = getFilteredPhotos();
      const grid = $('gal-masonry');
      const empty = $('gal-empty');

      if (!visiblePhotos.length) {
        grid.innerHTML = '';
        empty.style.display = 'block';
        empty.textContent = onlyFavorites
          ? 'Nie zaznaczono jeszcze żadnych ulubionych zdjęć. Kliknij ♥ na wybranych kadrach.'
          : 'Brak zdjęć w tym rozdziale.';
        return;
      }
      empty.style.display = 'none';

      grid.innerHTML = visiblePhotos.map((p, idx) => {
        const sel = selectedSet.has(p.id);
        const tag = p.is_cover ? '★ Okładka' : (p.is_teaser ? '★ Zajawka' : '');
        const safeId = escHtml(p.id);
        const safeFn = escHtml(p.filename);
        return '<article class="photo-card" data-idx="' + idx + '" data-id="' + safeId + '">'
          + '<img src="' + escHtml(p.thumb_url) + '" alt="' + safeFn + '" width="' + Number(p.width || 1200) + '" height="' + Number(p.height || 800) + '" loading="lazy" />'
          + (tag ? '<span class="card-star-tag">' + tag + '</span>' : '')
          + (DATA.proofing_enabled ? '<button class="card-heart' + (sel ? ' selected' : '') + '" type="button" data-heart="' + safeId + '" aria-label="Wybierz zdjęcie">' + (sel ? '♥' : '♡') + '</button>' : '')
          + '<div class="hover-overlay">'
            + '<span class="hover-filename">' + safeFn + '</span>'
            + '<div class="hover-btns">'
              + (DATA.downloads_enabled ? '<a class="hbtn" href="' + escHtml(p.download_url) + '" download onclick="event.stopPropagation()">↓ Pobierz</a>' : '')
              + (DATA.proofing_enabled ? '<button class="hbtn' + (sel ? ' gold' : '') + '" type="button" data-heart="' + safeId + '">' + (sel ? '♥ Wybrane' : '♡ Wybierz') + '</button>' : '')
            + '</div>'
          + '</div>'
          + '</article>';
      }).join('');
    }

    let toggleQueue = Promise.resolve();
    let pendingToggles = 0;

    function toggleHeart(photoId) {
      if (!DATA.proofing_enabled) return;
      const willSelect = !selectedSet.has(photoId);
      if (willSelect) selectedSet.add(photoId);
      else selectedSet.delete(photoId);
      updateProofingSummary();
      syncHeartButtons(photoId, willSelect);

      pendingToggles += 1;
      toggleQueue = toggleQueue.then(async () => {
        try {
          const res = await fetch('/api/g/' + encodeURIComponent(DATA.slug) + '/toggle-selection', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ photo_id: photoId, selected: willSelect }),
          });
          if (!res.ok) throw new Error('Save failed');
          if (onlyFavorites && !willSelect) renderGrid();
        } catch {
          // Revert on error only if state still reflects this toggle
          if (willSelect && selectedSet.has(photoId)) selectedSet.delete(photoId);
          else if (!willSelect && !selectedSet.has(photoId)) selectedSet.add(photoId);
          updateProofingSummary();
          syncHeartButtons(photoId, selectedSet.has(photoId));
          showToast('Nie udało się zapisać wyboru — sprawdź połączenie.');
        } finally {
          pendingToggles = Math.max(0, pendingToggles - 1);
        }
      });
    }

    function syncHeartButtons(photoId, isSel) {
      document.querySelectorAll('[data-heart="' + photoId + '"]').forEach((btn) => {
        if (btn.classList.contains('card-heart')) {
          btn.classList.toggle('selected', isSel);
          btn.textContent = isSel ? '♥' : '♡';
        } else {
          btn.classList.toggle('gold', isSel);
          btn.textContent = isSel ? '♥ Wybrane' : '♡ Wybierz';
        }
      });
      if (lbIndex >= 0 && visiblePhotos[lbIndex]?.id === photoId) {
        updateLightboxHeart();
      }
    }

    $('gal-masonry').addEventListener('click', (e) => {
      const heartBtn = e.target.closest('[data-heart]');
      if (heartBtn) {
        e.stopPropagation();
        toggleHeart(heartBtn.dataset.heart);
        return;
      }
      if (e.target.closest('a')) return;
      const card = e.target.closest('.photo-card');
      if (card) openLightbox(Number(card.dataset.idx));
    });

    function toggleFavoritesView() {
      if (!DATA.proofing_enabled) return;
      onlyFavorites = !onlyFavorites;
      if ($('btn-filter-favs')) $('btn-filter-favs').classList.toggle('active', onlyFavorites);
      $('gal-tabs').querySelectorAll('.gal-tab').forEach((b) => b.classList.toggle('active', !onlyFavorites && b.dataset.tab === activeTab));
      syncZipLink();
      renderGrid();
    }
    if ($('btn-filter-favs')) $('btn-filter-favs').addEventListener('click', toggleFavoritesView);
    if ($('cover-fav-link')) {
      $('cover-fav-link').addEventListener('click', () => {
        if (!onlyFavorites) toggleFavoritesView();
        document.getElementById('galeria').scrollIntoView({ behavior: 'smooth' });
      });
    }

    // Lightbox
    function updateLightboxHeart() {
      const btn = $('lb-heart');
      const p = visiblePhotos[lbIndex];
      if (!btn || !p) return;
      const sel = selectedSet.has(p.id);
      btn.classList.toggle('selected', sel);
      btn.textContent = sel ? '♥ Wybrane' : '♡ Wybierz';
    }

    function openLightbox(idx) {
      if (!visiblePhotos.length) return;
      lbIndex = (idx + visiblePhotos.length) % visiblePhotos.length;
      const p = visiblePhotos[lbIndex];
      $('lb-img').src = p.full_url;
      $('lb-img').alt = p.filename;
      $('lb-counter').textContent = (lbIndex + 1) + ' / ' + visiblePhotos.length;
      $('lb-filename').textContent = p.filename;
      const dl = $('lb-download');
      if (dl) dl.href = p.download_url;
      updateLightboxHeart();
      $('lightbox').classList.add('open');
      document.body.style.overflow = 'hidden';
    }

    function closeLightbox() {
      $('lightbox').classList.remove('open');
      document.body.style.overflow = '';
      lbIndex = -1;
    }

    $('lb-close').addEventListener('click', closeLightbox);
    $('lb-prev').addEventListener('click', () => openLightbox(lbIndex - 1));
    $('lb-next').addEventListener('click', () => openLightbox(lbIndex + 1));
    if ($('lb-heart')) {
      $('lb-heart').addEventListener('click', () => {
        const p = visiblePhotos[lbIndex];
        if (p) toggleHeart(p.id);
      });
    }
    $('lb-stage').addEventListener('click', (e) => {
      if (e.target === $('lb-stage')) closeLightbox();
    });

    // Touch swipe in Lightbox
    let touchStartX = 0;
    $('lb-stage').addEventListener('touchstart', (e) => {
      if (e.touches.length === 1) touchStartX = e.touches[0].clientX;
    }, { passive: true });
    $('lb-stage').addEventListener('touchend', (e) => {
      if (!touchStartX || !e.changedTouches.length) return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      touchStartX = 0;
      if (Math.abs(dx) > 48) {
        openLightbox(lbIndex + (dx < 0 ? 1 : -1));
      }
    }, { passive: true });

    document.addEventListener('keydown', (e) => {
      if (!$('lightbox').classList.contains('open')) return;
      if (e.key === 'Escape') closeLightbox();
      else if (e.key === 'ArrowRight') openLightbox(lbIndex + 1);
      else if (e.key === 'ArrowLeft') openLightbox(lbIndex - 1);
      else if ((e.key === ' ' || e.key.toLowerCase() === 'h') && DATA.proofing_enabled) {
        e.preventDefault();
        const p = visiblePhotos[lbIndex];
        if (p) toggleHeart(p.id);
      } else if (e.key.toLowerCase() === 'd' && DATA.downloads_enabled) {
        const dl = $('lb-download');
        if (dl) dl.click();
      }
    });

    if ($('btn-download-selected-zip')) {
      $('btn-download-selected-zip').addEventListener('click', async (e) => {
        if (selectedSet.size === 0) {
          e.preventDefault();
          showToast('Najpierw zaznacz ulubione zdjęcia serduszkiem ♥');
          return;
        }
        if (pendingToggles > 0) {
          e.preventDefault();
          await toggleQueue;
          if (selectedSet.size > 0) {
            window.location.href = $('btn-download-selected-zip').href;
          }
        }
      });
    }
    if ($('btn-download-zip')) {
      $('btn-download-zip').addEventListener('click', async (e) => {
        if (onlyFavorites && pendingToggles > 0) {
          e.preventDefault();
          await toggleQueue;
          window.location.href = $('btn-download-zip').href;
        }
      });
    }

    // Submit Selection Modal
    if ($('btn-open-submit')) {
      $('btn-open-submit').addEventListener('click', () => {
        const count = selectedSet.size;
        $('modal-summary').innerHTML =
          '<div>Zaznaczone ulubione zdjęcia: <strong>' + count + '</strong></div>'
          + (DATA.selection_submitted_at ? '<div style="margin-top:6px; font-size:12px; color:var(--muted);">Poprzednie wysłanie: ' + escHtml(String(DATA.selection_submitted_at).slice(0, 16).replace('T', ' ')) + '</div>' : '');
        $('client-note-input').value = DATA.client_note || '';
        $('submit-modal').classList.add('open');
      });
    }
    $('btn-cancel-submit').addEventListener('click', () => $('submit-modal').classList.remove('open'));
    $('submit-modal').addEventListener('click', (e) => {
      if (e.target === $('submit-modal')) $('submit-modal').classList.remove('open');
    });
    $('btn-confirm-submit').addEventListener('click', async () => {
      const btn = $('btn-confirm-submit');
      btn.disabled = true;
      btn.textContent = 'Wysyłanie...';
      try {
        const note = $('client-note-input').value.trim();
        const res = await fetch('/api/g/' + encodeURIComponent(DATA.slug) + '/submit-selection', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ client_note: note }),
        });
        const out = await res.json();
        if (!res.ok) throw new Error(out.error || 'Błąd');
        DATA.client_note = note;
        DATA.selection_submitted_at = out.submitted_at;
        $('submit-modal').classList.remove('open');
        updateProofingSummary();
        showToast('Wybór (' + out.selected_count + ' zdjęć) został wysłany do fotografki ♥');
      } catch {
        showToast('Nie udało się wysłać wyboru. Spróbuj ponownie.');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Potwierdź i wyślij';
      }
    });

    buildTabs();
    renderGrid();
    updateProofingSummary();
  </script>
</body>
</html>`;
}
