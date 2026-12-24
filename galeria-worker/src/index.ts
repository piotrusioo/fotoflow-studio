import {
  createGallerySessionToken,
  galleryCookieName,
  hashPassword,
  parseCookies,
  safeDecodeURIComponent,
  slugify,
  timingSafeEqualString,
  verifyGallerySessionToken,
  verifyPassword,
} from "./crypto";
import {
  computeDaysRemaining,
  computeSelectionSummary,
  ensureStatsSchema,
  findGalleryBySlugOrCode,
  getGalleryBySlug,
  getSiteProfile,
  isGalleryExpired,
  listGalleryPhotos,
  listGallerySelectionIds,
  nowIso,
  recordGalleryDownload,
  recordGalleryView,
  upsertSiteProfile,
  type GalleryRow,
  type PhotoRow,
} from "./db";
import { renderClientGallery, renderExpiredGallery, renderPasswordGate } from "./views/gallery";
import { renderPortfolioPage } from "./views/portfolio";
import { createStreamingZip } from "./zip";

const WORKER_VERSION = "1.0.0";

function jsonResponse(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...(extraHeaders || {}),
    },
  });
}

function htmlResponse(html: string, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      ...(extraHeaders || {}),
    },
  });
}

function getSessionSecret(env: Env): string | null {
  const s = (env.SESSION_SECRET || env.ADMIN_TOKEN || "").trim();
  return s.length > 0 ? s : null;
}

function isValidExpiryInput(value: string): boolean {
  if (!value) return true;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const ms = Date.parse(`${value}T00:00:00.000Z`);
    return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(value);
  }
  return !Number.isNaN(Date.parse(value));
}

async function isAdminAuthorized(request: Request, env: Env): Promise<boolean> {
  if (!env.ADMIN_TOKEN) return false;
  const auth = request.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  const token = auth.slice(7).trim();
  return timingSafeEqualString(token, env.ADMIN_TOKEN);
}

async function isGalleryAuthorized(
  request: Request,
  gallery: GalleryRow,
  env: Env
): Promise<boolean> {
  if (!gallery.password_hash) return true;
  if (await isAdminAuthorized(request, env)) return true;
  const secret = getSessionSecret(env);
  if (!secret) return false;
  const cookies = parseCookies(request.headers.get("Cookie"));
  const cookieVal = cookies[galleryCookieName(gallery.slug)];
  return verifyGallerySessionToken(cookieVal, gallery.slug, gallery.password_hash, secret);
}

function isGallerySubdomain(url: URL, env: Env): boolean {
  const prefix = (env.GALLERY_SUBDOMAIN_PREFIX || "galeria.").toLowerCase();
  return url.hostname.toLowerCase().startsWith(prefix);
}

function galleryPublicUrl(requestUrl: URL, slug: string, env: Env): string {
  if (isGallerySubdomain(requestUrl, env)) {
    return `${requestUrl.origin}/${encodeURIComponent(slug)}`;
  }
  return `${requestUrl.origin}/g/${encodeURIComponent(slug)}`;
}

function sanitizeHeaderFilename(name: string): string {
  return name.replace(/["\\\r\n]/g, "_").trim() || "photo.jpg";
}

function streamR2Image(
  obj: R2ObjectBody,
  contentType: string,
  cacheControl: string,
  downloadFilename?: string
): Response {
  const headers = new Headers();
  headers.set("Content-Type", obj.httpMetadata?.contentType || contentType);
  headers.set("Cache-Control", cacheControl);
  headers.set("X-Robots-Tag", "noindex, nofollow");
  if (obj.httpEtag) headers.set("ETag", obj.httpEtag);
  if (downloadFilename) {
    const safe = sanitizeHeaderFilename(downloadFilename);
    headers.set("Content-Disposition", `attachment; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(safe)}`);
  }
  return new Response(obj.body, { status: 200, headers });
}

async function handleGalleryPage(
  request: Request,
  env: Env,
  slug: string
): Promise<Response> {
  const gallery = await getGalleryBySlug(env.DB, slug);
  const profile = await getSiteProfile(env.DB, env.STUDIO_NAME, env.STUDIO_TAGLINE);
  const noIndexHeaders = { "X-Robots-Tag": "noindex, nofollow" };

  if (!gallery) {
    return htmlResponse(
      `<!DOCTYPE html><html lang="pl"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow"><title>Nie znaleziono galerii</title></head><body style="font-family:sans-serif;background:#151412;color:#faf8f5;display:flex;align-items:center;justify-content:center;min-height:100vh;text-align:center;"><div><h1>Nie znaleziono galerii</h1><p style="opacity:.75;">Sprawdź link otrzymany od fotografki.</p><p><a href="/" style="color:#e5cb94;">Wróć na stronę główną</a></p></div></body></html>`,
      404,
      noIndexHeaders
    );
  }

  if (isGalleryExpired(gallery.expires_at)) {
    return htmlResponse(renderExpiredGallery(gallery, profile), 410, noIndexHeaders);
  }

  const authorized = await isGalleryAuthorized(request, gallery, env);
  if (!authorized) {
    const coverPhoto = gallery.cover_photo_id
      ? await env.DB.prepare("SELECT id FROM photos WHERE id = ? AND gallery_slug = ?")
          .bind(gallery.cover_photo_id, gallery.slug)
          .first<{ id: string }>()
      : await env.DB.prepare("SELECT id FROM photos WHERE gallery_slug = ? ORDER BY is_cover DESC, is_teaser DESC, sort_order ASC LIMIT 1")
          .bind(gallery.slug)
          .first<{ id: string }>();

    const coverUrl = coverPhoto ? `/api/g/${encodeURIComponent(gallery.slug)}/cover` : null;
    return htmlResponse(renderPasswordGate(gallery, profile, coverUrl), 200, noIndexHeaders);
  }

  const [photos, selectedIds] = await Promise.all([
    listGalleryPhotos(env.DB, gallery.slug),
    listGallerySelectionIds(env.DB, gallery.slug),
  ]);

  if (!(await isAdminAuthorized(request, env))) {
    await recordGalleryView(env.DB, gallery.slug);
  }

  return htmlResponse(renderClientGallery(gallery, photos, selectedIds, profile), 200, noIndexHeaders);
}

async function handlePublicApi(request: Request, env: Env, path: string): Promise<Response | null> {
  if (path === "/api/public/lookup-gallery" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as { query?: string };
    const q = String(body.query || "").trim();
    if (!q) return jsonResponse({ error: "Podaj kod lub nazwę galerii." }, 400);
    const gallery = await findGalleryBySlugOrCode(env.DB, q);
    if (!gallery) {
      return jsonResponse({ error: "Nie znaleziono galerii o takim kodzie." }, 404);
    }
    return jsonResponse({ slug: gallery.slug, title: gallery.title });
  }

  if (path === "/api/public/contact" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as {
      name?: string;
      email?: string;
      event_date?: string;
      message?: string;
    };
    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim();
    const eventDate = String(body.event_date || "").trim();
    const message = String(body.message || "").trim();
    if (!name || !email || !message) {
      return jsonResponse({ error: "Wypełnij imię, e-mail i wiadomość." }, 400);
    }
    const id = `inq_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    await env.DB.prepare(
      "INSERT INTO contact_inquiries (id, name, email, event_date, message, created_at) VALUES (?, ?, ?, ?, ?, ?)"
    )
      .bind(id, name.slice(0, 160), email.slice(0, 180), eventDate.slice(0, 160), message.slice(0, 4000), nowIso())
      .run();

    console.log(JSON.stringify({ message: "contact_inquiry_saved", id, email }));
    return jsonResponse({ ok: true, id }, 201);
  }

  return null;
}

async function handleClientGalleryApi(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  url: URL,
  path: string
): Promise<Response | null> {
  const m = /^\/api\/g\/([^/]+)(?:\/(.*))?$/.exec(path);
  if (!m) return null;

  const slug = safeDecodeURIComponent(m[1]);
  if (!slug) return jsonResponse({ error: "Nieprawidłowy adres galerii." }, 400);
  const subpath = m[2] || "";
  const gallery = await getGalleryBySlug(env.DB, slug);
  const noIndex = { "X-Robots-Tag": "noindex, nofollow" };

  if (!gallery) return jsonResponse({ error: "Galeria nie istnieje." }, 404, noIndex);
  if (isGalleryExpired(gallery.expires_at)) {
    return jsonResponse({ error: "Galeria wygasła." }, 410, noIndex);
  }

  // Cover thumbnail for password gate (strictly only cover photo!)
  if (subpath === "cover" && request.method === "GET") {
    const coverPhoto = gallery.cover_photo_id
      ? await env.DB.prepare("SELECT * FROM photos WHERE id = ? AND gallery_slug = ?")
          .bind(gallery.cover_photo_id, gallery.slug)
          .first<PhotoRow>()
      : await env.DB.prepare(
          "SELECT * FROM photos WHERE gallery_slug = ? ORDER BY is_cover DESC, is_teaser DESC, sort_order ASC LIMIT 1"
        )
          .bind(gallery.slug)
          .first<PhotoRow>();

    if (!coverPhoto) return new Response("Not found", { status: 404, headers: noIndex });
    const obj = await env.PHOTOS.get(coverPhoto.r2_thumb_key) || await env.PHOTOS.get(coverPhoto.r2_full_key);
    if (!obj) return new Response("Not found", { status: 404, headers: noIndex });
    return streamR2Image(obj, "image/jpeg", "private, max-age=300");
  }

  // Password authentication
  if (subpath === "auth" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as { password?: string };
    const provided = String(body.password || "");
    const ok = await verifyPassword(provided, gallery.password_hash, gallery.password_salt);
    if (!ok) {
      return jsonResponse({ authenticated: false, error: "Niepoprawne hasło do galerii." }, 401, noIndex);
    }
    const secret = getSessionSecret(env);
    if (!secret) {
      return jsonResponse({ authenticated: false, error: "Brak konfiguracji SESSION_SECRET po stronie serwera." }, 500, noIndex);
    }
    const token = await createGallerySessionToken(gallery.slug, gallery.password_hash, secret);
    const secureFlag = url.protocol === "https:" ? "; Secure" : "";
    const cookie = `${galleryCookieName(gallery.slug)}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 14}${secureFlag}`;
    return jsonResponse({ authenticated: true }, 200, {
      ...noIndex,
      "Set-Cookie": cookie,
    });
  }

  // Everything below requires valid gallery session (or admin token)
  const authorized = await isGalleryAuthorized(request, gallery, env);
  if (!authorized) {
    return jsonResponse({ error: "Wymagane hasło do galerii." }, 401, noIndex);
  }

  // Serve photo thumb / full / download
  const photoMatch = /^photos\/([^/]+)\/(thumb|full|download)$/.exec(subpath);
  if (photoMatch && request.method === "GET") {
    const photoId = safeDecodeURIComponent(photoMatch[1]);
    if (!photoId) return jsonResponse({ error: "Nieprawidłowe ID zdjęcia." }, 400, noIndex);
    const kind = photoMatch[2];
    const photo = await env.DB.prepare("SELECT * FROM photos WHERE id = ? AND gallery_slug = ?")
      .bind(photoId, gallery.slug)
      .first<PhotoRow>();
    if (!photo) return jsonResponse({ error: "Zdjęcie nie istnieje." }, 404, noIndex);

    if (kind === "download") {
      if (!gallery.downloads_enabled) {
        return jsonResponse(
          { error: "Pobieranie zdjęć jest obecnie wyłączone dla tej galerii." },
          403,
          noIndex
        );
      }
      const obj = await env.PHOTOS.get(photo.r2_full_key);
      if (!obj) return jsonResponse({ error: "Plik niedostępny w pamięci R2." }, 404, noIndex);
      await recordGalleryDownload(env.DB, gallery.slug, photo.id);
      return streamR2Image(obj, "image/jpeg", "private, max-age=300", photo.filename);
    }

    const r2Key = kind === "thumb" ? photo.r2_thumb_key : photo.r2_full_key;
    const obj = (await env.PHOTOS.get(r2Key)) || (await env.PHOTOS.get(photo.r2_full_key));
    if (!obj) return jsonResponse({ error: "Plik niedostępny." }, 404, noIndex);
    return streamR2Image(obj, "image/jpeg", "private, max-age=3600");
  }

  // Streaming ZIP download (zero RAM buffering!)
  if (subpath === "download.zip" && request.method === "GET") {
    if (!gallery.downloads_enabled) {
      return jsonResponse(
        { error: "Pobieranie paczki ZIP jest obecnie wyłączone dla tej galerii." },
        403,
        noIndex
      );
    }
    const only = url.searchParams.get("only") || "all";
    let photos = await listGalleryPhotos(env.DB, gallery.slug);
    if (only === "favorites") {
      const selSet = new Set(await listGallerySelectionIds(env.DB, gallery.slug));
      photos = photos.filter((p) => selSet.has(p.id));
    }
    if (!photos.length) {
      return jsonResponse({ error: "Brak zdjęć do spakowania w ZIP." }, 404, noIndex);
    }

    const { readable, done } = createStreamingZip(
      photos.map((photo) => ({
        name: photo.filename,
        openStream: async () => {
          const obj = await env.PHOTOS.get(photo.r2_full_key);
          return obj ? obj.body : null;
        },
      }))
    );
    ctx.waitUntil(done);

    await recordGalleryDownload(env.DB, gallery.slug);

    const zipName = sanitizeHeaderFilename(`${gallery.slug}${only === "favorites" ? "-wybrane" : ""}.zip`);
    return new Response(readable, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${zipName}"; filename*=UTF-8''${encodeURIComponent(zipName)}`,
        "Cache-Control": "no-store",
        ...noIndex,
      },
    });
  }

  // Toggle heart selection
  if (subpath === "toggle-selection" && request.method === "POST") {
    if (!gallery.proofing_enabled) {
      return jsonResponse({ error: "Wybór zdjęć jest wyłączony dla tej galerii." }, 403, noIndex);
    }
    const body = (await request.json().catch(() => ({}))) as { photo_id?: string; selected?: boolean };
    const photoId = String(body.photo_id || "").trim();
    if (!photoId) return jsonResponse({ error: "Brak photo_id." }, 400, noIndex);

    const exists = await env.DB.prepare("SELECT id FROM photos WHERE id = ? AND gallery_slug = ?")
      .bind(photoId, gallery.slug)
      .first<{ id: string }>();
    if (!exists) return jsonResponse({ error: "Zdjęcie nie należy do tej galerii." }, 404, noIndex);

    if (body.selected) {
      await env.DB.prepare(
        "INSERT OR REPLACE INTO selections (gallery_slug, photo_id, selected_at) VALUES (?, ?, ?)"
      )
        .bind(gallery.slug, photoId, nowIso())
        .run();
    } else {
      await env.DB.prepare("DELETE FROM selections WHERE gallery_slug = ? AND photo_id = ?")
        .bind(gallery.slug, photoId)
        .run();
    }

    const ids = await listGallerySelectionIds(env.DB, gallery.slug);
    return jsonResponse(
      {
        photo_id: photoId,
        selected: Boolean(body.selected),
        ...computeSelectionSummary(ids.length),
      },
      200,
      noIndex
    );
  }

  // Submit final selection to photographer
  if (subpath === "submit-selection" && request.method === "POST") {
    if (!gallery.proofing_enabled) {
      return jsonResponse({ error: "Wybór zdjęć jest wyłączony dla tej galerii." }, 403, noIndex);
    }
    const body = (await request.json().catch(() => ({}))) as { client_note?: string };
    const note = String(body.client_note || "").trim().slice(0, 2000);
    const submittedAt = nowIso();
    await env.DB.prepare(
      "UPDATE galleries SET client_note = ?, selection_submitted_at = ?, updated_at = ? WHERE slug = ?"
    )
      .bind(note, submittedAt, submittedAt, gallery.slug)
      .run();

    const ids = await listGallerySelectionIds(env.DB, gallery.slug);
    const summary = computeSelectionSummary(ids.length);
    console.log(JSON.stringify({ message: "client_selection_submitted", slug: gallery.slug, ...summary }));
    return jsonResponse({ submitted: true, submitted_at: submittedAt, client_note: note, ...summary }, 200, noIndex);
  }

  return null;
}

async function handleAdminApi(
  request: Request,
  env: Env,
  url: URL,
  path: string
): Promise<Response | null> {
  if (!path.startsWith("/api/admin/")) return null;

  const ok = await isAdminAuthorized(request, env);
  if (!ok) {
    return jsonResponse({ error: "Brak autoryzacji (niepoprawny Admin Token)." }, 401);
  }

  // Ping & status
  if (path === "/api/admin/ping" && request.method === "GET") {
    const cnt = await env.DB.prepare("SELECT COUNT(*) AS c FROM galleries").first<{ c: number }>();
    const profile = await getSiteProfile(env.DB, env.STUDIO_NAME, env.STUDIO_TAGLINE);
    return jsonResponse({
      ok: true,
      service: "jezyk-galeria",
      version: WORKER_VERSION,
      studio_name: profile.studio_name,
      galleries_count: Number(cnt?.c || 0),
    });
  }

  // Site Profile (Portfolio / Wizytówka)
  if (path === "/api/admin/profile" && request.method === "GET") {
    const profile = await getSiteProfile(env.DB, env.STUDIO_NAME, env.STUDIO_TAGLINE);
    return jsonResponse(profile);
  }
  if (path === "/api/admin/profile" && request.method === "PUT") {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const updated = await upsertSiteProfile(env.DB, body, env.STUDIO_NAME, env.STUDIO_TAGLINE);
    return jsonResponse(updated);
  }

  // Upload public site asset (hero / logos / portfolio photos) to R2 under site/<slot>.<ext>
  const sam = /^\/api\/admin\/site-assets\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,63})$/.exec(path);
  if (sam && request.method === "POST") {
    const slot = sam[1];
    const form = await request.formData().catch(() => null);
    if (!form) {
      return jsonResponse({ error: "Oczekiwano multipart/form-data." }, 400);
    }
    const file = form.get("file");
    if (!(file instanceof File)) {
      return jsonResponse({ error: "Brak pliku w polu 'file'." }, 400);
    }
    if (file.size === 0) {
      return jsonResponse({ error: "Plik jest pusty." }, 400);
    }
    if (file.size > 20 * 1024 * 1024) {
      return jsonResponse({ error: "Plik przekracza limit 20 MB." }, 400);
    }
    const ftype = (file.type || "").toLowerCase();
    const fname = (file.name || "").toLowerCase();
    if (ftype.includes("svg") || ftype.includes("html") || fname.endsWith(".svg") || fname.endsWith(".html")) {
      return jsonResponse({ error: "Nieobsługiwany format pliku. Użyj PNG, WebP lub JPEG." }, 400);
    }
    const buf = await file.arrayBuffer();
    const head = new Uint8Array(buf.slice(0, 12));
    const isPngBytes =
      head.length >= 8 &&
      head[0] === 0x89 &&
      head[1] === 0x50 &&
      head[2] === 0x4e &&
      head[3] === 0x47 &&
      head[4] === 0x0d &&
      head[5] === 0x0a &&
      head[6] === 0x1a &&
      head[7] === 0x0a;
    const isWebpBytes =
      head.length >= 12 &&
      head[0] === 0x52 &&
      head[1] === 0x49 &&
      head[2] === 0x46 &&
      head[3] === 0x46 &&
      head[8] === 0x57 &&
      head[9] === 0x45 &&
      head[10] === 0x42 &&
      head[11] === 0x50;
    const isJpegBytes = head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;

    let ext = "jpg";
    let contentType = "image/jpeg";
    if (isPngBytes) {
      ext = "png";
      contentType = "image/png";
    } else if (isWebpBytes) {
      ext = "webp";
      contentType = "image/webp";
    } else if (isJpegBytes) {
      ext = "jpg";
      contentType = "image/jpeg";
    } else if (ftype.startsWith("image/png") || (!ftype.startsWith("image/") && fname.endsWith(".png"))) {
      ext = "png";
      contentType = "image/png";
    } else if (ftype.startsWith("image/webp") || (!ftype.startsWith("image/") && fname.endsWith(".webp"))) {
      ext = "webp";
      contentType = "image/webp";
    }
    const name = `${slot}.${ext}`;
    const key = `site/${name}`;
    await env.PHOTOS.put(key, buf, {
      httpMetadata: { contentType },
    });
    return jsonResponse({ ok: true, name, url: `/api/site/assets/${name}?v=${Date.now()}` }, 201);
  }

  // List contact inquiries
  if (path === "/api/admin/inquiries" && request.method === "GET") {
    const rows = await env.DB.prepare("SELECT * FROM contact_inquiries ORDER BY created_at DESC LIMIT 100").all();
    return jsonResponse({ inquiries: rows.results || [] });
  }

  // List all galleries
  if (path === "/api/admin/galleries" && request.method === "GET") {
    const rows = await env.DB.prepare(
      `SELECT g.*,
        (SELECT COUNT(*) FROM photos p WHERE p.gallery_slug = g.slug) AS photo_count,
        (SELECT COUNT(*) FROM selections s WHERE s.gallery_slug = g.slug) AS selected_count
       FROM galleries g
       ORDER BY g.updated_at DESC`
    ).all<GalleryRow & { photo_count: number; selected_count: number }>();

    const galleries = (rows.results || []).map((g) => {
      const sum = computeSelectionSummary(Number(g.selected_count || 0));
      return {
        slug: g.slug,
        title: g.title,
        subtitle: g.subtitle,
        event_date: g.event_date,
        location: g.location,
        has_password: Boolean(g.password_hash),
        access_code: g.access_code,
        downloads_enabled: Boolean(g.downloads_enabled),
        proofing_enabled: Boolean(g.proofing_enabled),
        currency: g.currency,
        expires_at: g.expires_at,
        expired: isGalleryExpired(g.expires_at),
        days_remaining: computeDaysRemaining(g.expires_at),
        studio_session_id: g.studio_session_id,
        cover_photo_id: g.cover_photo_id || null,
        client_note: g.client_note,
        selection_submitted_at: g.selection_submitted_at,
        photo_count: Number(g.photo_count || 0),
        selected_count: sum.selected_count,
        views_count: Number(g.views_count || 0),
        downloads_count: Number(g.downloads_count || 0),
        last_viewed_at: g.last_viewed_at || null,
        last_downloaded_at: g.last_downloaded_at || null,
        public_url: galleryPublicUrl(url, g.slug, env),
        created_at: g.created_at,
        updated_at: g.updated_at,
      };
    });
    return jsonResponse({ galleries });
  }

  // Create or upsert gallery
  if (path === "/api/admin/galleries" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const title = String(body.title || "").trim();
    if (!title) return jsonResponse({ error: "Podaj tytuł galerii (title)." }, 400);

    const slug = slugify(String(body.slug || title));
    const existing = await getGalleryBySlug(env.DB, slug);
    const now = nowIso();

    let pwHash = existing?.password_hash || "";
    let pwSalt = existing?.password_salt || "";
    if (body.clear_password === true) {
      pwHash = "";
      pwSalt = "";
    } else if (typeof body.password === "string") {
      const rawPw = body.password.trim();
      if (rawPw.length > 0) {
        const hashed = await hashPassword(rawPw);
        pwHash = hashed.hash;
        pwSalt = hashed.salt;
      } else if (!existing) {
        pwHash = "";
        pwSalt = "";
      }
      // Note: On existing gallery upsert, empty string "" preserves existing password unless clear_password: true.
    }

    const subtitle = body.subtitle !== undefined ? String(body.subtitle).trim() : (existing?.subtitle || "Reportaż ślubny");
    const eventDate = body.event_date !== undefined ? String(body.event_date).trim() : (existing?.event_date || "");
    const location = body.location !== undefined ? String(body.location).trim() : (existing?.location || "");
    const accessCode = body.access_code !== undefined ? String(body.access_code).trim() : (existing?.access_code || slug);
    const downloadsEnabled = body.downloads_enabled !== undefined
      ? (body.downloads_enabled ? 1 : 0)
      : (existing ? existing.downloads_enabled : 1);
    const proofingEnabled = body.proofing_enabled !== undefined
      ? (body.proofing_enabled ? 1 : 0)
      : (existing ? existing.proofing_enabled : 1);
    const currency = body.currency !== undefined ? String(body.currency).trim() || "zł" : (existing?.currency || "zł");
    const expiresAt = body.expires_at !== undefined
      ? (String(body.expires_at || "").trim() || null)
      : (existing?.expires_at ?? null);
    if (expiresAt && !isValidExpiryInput(expiresAt)) {
      return jsonResponse({ error: "Nieprawidłowy format daty wygaśnięcia (użyj RRRR-MM-DD)." }, 400);
    }
    const studioSessionId = body.studio_session_id !== undefined
      ? (String(body.studio_session_id || "").trim() || null)
      : (existing?.studio_session_id ?? null);

    await env.DB.prepare(
      `INSERT INTO galleries (
        slug, title, subtitle, event_date, location, password_hash, password_salt, access_code,
        downloads_enabled, proofing_enabled, package_limit, extra_photo_price, currency,
        expires_at, studio_session_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0.0, ?, ?, ?, ?, ?)
      ON CONFLICT(slug) DO UPDATE SET
        title=excluded.title,
        subtitle=excluded.subtitle,
        event_date=excluded.event_date,
        location=excluded.location,
        password_hash=excluded.password_hash,
        password_salt=excluded.password_salt,
        access_code=excluded.access_code,
        downloads_enabled=excluded.downloads_enabled,
        proofing_enabled=excluded.proofing_enabled,
        package_limit=0,
        extra_photo_price=0.0,
        currency=excluded.currency,
        expires_at=excluded.expires_at,
        studio_session_id=excluded.studio_session_id,
        updated_at=excluded.updated_at`
    )
      .bind(
        slug,
        title,
        subtitle,
        eventDate,
        location,
        pwHash,
        pwSalt,
        accessCode,
        downloadsEnabled,
        proofingEnabled,
        currency,
        expiresAt,
        studioSessionId,
        existing?.created_at || now,
        now
      )
      .run();

    console.log(JSON.stringify({ message: "gallery_upserted", slug, downloadsEnabled }));
    return jsonResponse(
      {
        slug,
        title,
        has_password: Boolean(pwHash),
        downloads_enabled: Boolean(downloadsEnabled),
        proofing_enabled: Boolean(proofingEnabled),
        expires_at: expiresAt,
        expired: isGalleryExpired(expiresAt),
        days_remaining: computeDaysRemaining(expiresAt),
        studio_session_id: studioSessionId,
        created_at: existing?.created_at || now,
        updated_at: now,
        public_url: galleryPublicUrl(url, slug, env),
      },
      existing ? 200 : 201
    );
  }

  // Gallery-specific admin routes: /api/admin/galleries/:slug[/photos|/selections]
  const gm = /^\/api\/admin\/galleries\/([^/]+)(?:\/(.*))?$/.exec(path);
  if (!gm) return null;

  const slug = safeDecodeURIComponent(gm[1]);
  if (!slug) return jsonResponse({ error: "Nieprawidłowy identyfikator galerii." }, 400);
  const subpath = gm[2] || "";
  const gallery = await getGalleryBySlug(env.DB, slug);
  if (!gallery) return jsonResponse({ error: "Nie znaleziono galerii." }, 404);

  // GET gallery detail (with photos & hashes for resume)
  if (!subpath && request.method === "GET") {
    const [photos, selectedIds] = await Promise.all([
      listGalleryPhotos(env.DB, slug),
      listGallerySelectionIds(env.DB, slug),
    ]);
    const summary = computeSelectionSummary(selectedIds.length);
    return jsonResponse({
      gallery: {
        slug: gallery.slug,
        title: gallery.title,
        subtitle: gallery.subtitle,
        event_date: gallery.event_date,
        location: gallery.location,
        has_password: Boolean(gallery.password_hash),
        downloads_enabled: Boolean(gallery.downloads_enabled),
        proofing_enabled: Boolean(gallery.proofing_enabled),
        currency: gallery.currency,
        expires_at: gallery.expires_at,
        expired: isGalleryExpired(gallery.expires_at),
        days_remaining: computeDaysRemaining(gallery.expires_at),
        studio_session_id: gallery.studio_session_id,
        client_note: gallery.client_note,
        selection_submitted_at: gallery.selection_submitted_at,
        views_count: Number(gallery.views_count || 0),
        downloads_count: Number(gallery.downloads_count || 0),
        last_viewed_at: gallery.last_viewed_at || null,
        last_downloaded_at: gallery.last_downloaded_at || null,
        created_at: gallery.created_at,
        updated_at: gallery.updated_at,
        public_url: galleryPublicUrl(url, slug, env),
      },
      photos: photos.map((p) => ({
        id: p.id,
        filename: p.filename,
        chapter: p.chapter,
        is_teaser: Boolean(p.is_teaser),
        is_cover: Boolean(p.is_cover),
        sort_order: p.sort_order,
        size_bytes: p.size_bytes,
        sha256: p.sha256,
        downloads_count: Number(p.downloads_count || 0),
      })),
      selection: {
        selected_ids: selectedIds,
        ...summary,
      },
    });
  }

  // PATCH gallery settings (toggle downloads, expiry, password, cover)
  if (!subpath && request.method === "PATCH") {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const updates: string[] = [];
    const params: unknown[] = [];

    const setField = (col: string, val: unknown) => {
      updates.push(`${col} = ?`);
      params.push(val);
    };

    if (body.title !== undefined) setField("title", String(body.title).trim());
    if (body.subtitle !== undefined) setField("subtitle", String(body.subtitle).trim());
    if (body.event_date !== undefined) setField("event_date", String(body.event_date).trim());
    if (body.location !== undefined) setField("location", String(body.location).trim());
    if (body.downloads_enabled !== undefined) setField("downloads_enabled", body.downloads_enabled ? 1 : 0);
    if (body.proofing_enabled !== undefined) setField("proofing_enabled", body.proofing_enabled ? 1 : 0);
    if (body.expires_at !== undefined) {
      const expStr = String(body.expires_at || "").trim();
      if (expStr && !isValidExpiryInput(expStr)) {
        return jsonResponse({ error: "Nieprawidłowy format daty wygaśnięcia (użyj RRRR-MM-DD)." }, 400);
      }
      setField("expires_at", expStr || null);
    }
    let nextCoverId: string | null | undefined = undefined;
    if (body.cover_photo_id !== undefined) {
      const cid = String(body.cover_photo_id || "").trim() || null;
      if (cid) {
        const exists = await env.DB.prepare("SELECT id FROM photos WHERE id = ? AND gallery_slug = ?")
          .bind(cid, slug)
          .first<{ id: string }>();
        if (!exists) {
          return jsonResponse({ error: "Wybrane zdjęcie okładkowe nie należy do tej galerii." }, 404);
        }
      }
      nextCoverId = cid;
      setField("cover_photo_id", cid);
    }
    if (body.studio_session_id !== undefined) setField("studio_session_id", String(body.studio_session_id || "").trim() || null);

    if (typeof body.password === "string") {
      const rawPw = body.password.trim();
      if (rawPw.length > 0) {
        const hashed = await hashPassword(rawPw);
        setField("password_hash", hashed.hash);
        setField("password_salt", hashed.salt);
      } else {
        setField("password_hash", "");
        setField("password_salt", "");
      }
    }

    if (updates.length > 0) {
      setField("updated_at", nowIso());
      params.push(slug);
      await env.DB.prepare(`UPDATE galleries SET ${updates.join(", ")} WHERE slug = ?`).bind(...params).run();
    }
    if (nextCoverId !== undefined) {
      await env.DB.prepare("UPDATE photos SET is_cover = 0 WHERE gallery_slug = ?").bind(slug).run();
      if (nextCoverId) {
        await env.DB.prepare("UPDATE photos SET is_cover = 1 WHERE gallery_slug = ? AND id = ?")
          .bind(slug, nextCoverId)
          .run();
      }
    }

    const updated = (await getGalleryBySlug(env.DB, slug))!;
    return jsonResponse({
      slug: updated.slug,
      title: updated.title,
      has_password: Boolean(updated.password_hash),
      downloads_enabled: Boolean(updated.downloads_enabled),
      proofing_enabled: Boolean(updated.proofing_enabled),
      expires_at: updated.expires_at,
      expired: isGalleryExpired(updated.expires_at),
      days_remaining: computeDaysRemaining(updated.expires_at),
      studio_session_id: updated.studio_session_id,
      created_at: updated.created_at,
      updated_at: updated.updated_at,
      public_url: galleryPublicUrl(url, updated.slug, env),
    });
  }

  // DELETE gallery (D1 + R2 cleanup)
  if (!subpath && request.method === "DELETE") {
    const photos = await listGalleryPhotos(env.DB, slug);
    const keys: string[] = [];
    for (const p of photos) {
      keys.push(p.r2_full_key);
      if (p.r2_thumb_key && p.r2_thumb_key !== p.r2_full_key) keys.push(p.r2_thumb_key);
    }
    if (keys.length > 0) {
      for (let i = 0; i < keys.length; i += 500) {
        await env.PHOTOS.delete(keys.slice(i, i + 500));
      }
    }
    await env.DB.prepare("DELETE FROM galleries WHERE slug = ?").bind(slug).run();
    console.log(JSON.stringify({ message: "gallery_deleted", slug, removed_objects: keys.length }));
    return jsonResponse({ deleted: true, slug, removed_objects: keys.length });
  }

  // POST upload photo (multipart/form-data: full + optional thumb + metadata)
  if (subpath === "photos" && request.method === "POST") {
    const form = await request.formData();
    const fullEntry = form.get("full");
    if (!fullEntry || typeof fullEntry === "string") {
      return jsonResponse({ error: "Brak pliku 'full' w multipart/form-data." }, 400);
    }
    const fullFile = fullEntry as File;
    const thumbEntry = form.get("thumb");
    const thumbFile = thumbEntry && typeof thumbEntry !== "string" ? (thumbEntry as File) : null;

    const filename = String(form.get("filename") || fullFile.name || "photo.jpg").trim();
    const originalFilename = String(form.get("original_filename") || filename).trim();
    const chapter = String(form.get("chapter") || "Galeria").trim() || "Galeria";
    const isTeaser = String(form.get("is_teaser") || "0") === "1" || form.get("is_teaser") === "true" ? 1 : 0;
    const isCover = String(form.get("is_cover") || "0") === "1" || form.get("is_cover") === "true" ? 1 : 0;
    const sortOrder = Math.max(0, Number(form.get("sort_order") || 0) || 0);
    const width = Math.max(0, Number(form.get("width") || 0) || 0);
    const height = Math.max(0, Number(form.get("height") || 0) || 0);
    const sha256 = String(form.get("sha256") || "").trim();

    // Reuse photo ID if same filename already uploaded to this gallery (clean idempotent resume!)
    const existingPhoto = await env.DB.prepare(
      "SELECT id, r2_full_key, r2_thumb_key FROM photos WHERE gallery_slug = ? AND filename = ?"
    )
      .bind(slug, filename)
      .first<{ id: string; r2_full_key: string; r2_thumb_key: string }>();

    const photoId = existingPhoto?.id || `ph_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const fullKey = existingPhoto?.r2_full_key || `galleries/${slug}/full/${photoId}.jpg`;
    const thumbKey = thumbFile
      ? (existingPhoto?.r2_thumb_key && existingPhoto.r2_thumb_key !== fullKey
          ? existingPhoto.r2_thumb_key
          : `galleries/${slug}/thumb/${photoId}.jpg`)
      : fullKey;

    // Stream directly into R2 without extra buffering
    await env.PHOTOS.put(fullKey, fullFile.stream(), {
      httpMetadata: { contentType: fullFile.type || "image/jpeg" },
    });
    if (thumbFile) {
      await env.PHOTOS.put(thumbKey, thumbFile.stream(), {
        httpMetadata: { contentType: thumbFile.type || "image/jpeg" },
      });
    }

    const now = nowIso();
    await env.DB.prepare(
      `INSERT INTO photos (
        id, gallery_slug, filename, original_filename, chapter, is_teaser, is_cover,
        sort_order, width, height, size_bytes, r2_full_key, r2_thumb_key, sha256, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        original_filename=excluded.original_filename,
        chapter=excluded.chapter,
        is_teaser=excluded.is_teaser,
        is_cover=excluded.is_cover,
        sort_order=excluded.sort_order,
        width=excluded.width,
        height=excluded.height,
        size_bytes=excluded.size_bytes,
        r2_full_key=excluded.r2_full_key,
        r2_thumb_key=excluded.r2_thumb_key,
        sha256=excluded.sha256`
    )
      .bind(
        photoId,
        slug,
        filename,
        originalFilename,
        chapter,
        isTeaser,
        isCover,
        sortOrder,
        width,
        height,
        fullFile.size,
        fullKey,
        thumbKey,
        sha256,
        now
      )
      .run();

    if (isCover) {
      await env.DB.prepare("UPDATE photos SET is_cover = 0 WHERE gallery_slug = ? AND id != ?")
        .bind(slug, photoId)
        .run();
      await env.DB.prepare("UPDATE galleries SET cover_photo_id = ?, updated_at = ? WHERE slug = ?")
        .bind(photoId, now, slug)
        .run();
    } else {
      await env.DB.prepare(
        "UPDATE galleries SET cover_photo_id = COALESCE(cover_photo_id, ?), updated_at = ? WHERE slug = ?"
      )
        .bind(photoId, now, slug)
        .run();
    }

    return jsonResponse(
      {
        id: photoId,
        filename,
        chapter,
        is_teaser: Boolean(isTeaser),
        is_cover: Boolean(isCover),
        size_bytes: fullFile.size,
      },
      existingPhoto ? 200 : 201
    );
  }

  // GET photo thumbnail as admin (works even for password-protected galleries, e.g. cover picker)
  const adminThumbMatch = /^photos\/([^/]+)\/thumb$/.exec(subpath);
  if (adminThumbMatch && request.method === "GET") {
    const pid = safeDecodeURIComponent(adminThumbMatch[1]);
    if (!pid) return jsonResponse({ error: "Nieprawidłowe ID zdjęcia." }, 400);
    const row = await env.DB.prepare(
      "SELECT r2_thumb_key, r2_full_key FROM photos WHERE id = ? AND gallery_slug = ?"
    )
      .bind(pid, slug)
      .first<{ r2_thumb_key: string; r2_full_key: string }>();
    if (!row) return jsonResponse({ error: "Nie znaleziono zdjęcia." }, 404);
    const key = row.r2_thumb_key || row.r2_full_key;
    const obj = await env.PHOTOS.get(key);
    if (!obj) return jsonResponse({ error: "Brak pliku w R2." }, 404);
    const headers = new Headers();
    headers.set("Content-Type", obj.httpMetadata?.contentType || "image/jpeg");
    headers.set("Cache-Control", "private, max-age=3600");
    return new Response(obj.body, { status: 200, headers });
  }

  // GET client heart selections (for jeżyk desktop app pull-selections)
  if (subpath === "selections" && request.method === "GET") {
    const rows = await env.DB.prepare(
      `SELECT p.id, p.filename, p.original_filename, p.chapter, s.selected_at
       FROM selections s
       JOIN photos p ON p.id = s.photo_id
       WHERE s.gallery_slug = ?
       ORDER BY p.sort_order ASC, p.filename ASC`
    )
      .bind(slug)
      .all<{
        id: string;
        filename: string;
        original_filename: string;
        chapter: string;
        selected_at: string;
      }>();

    const items = rows.results || [];
    const summary = computeSelectionSummary(items.length);

    return jsonResponse({
      slug: gallery.slug,
      title: gallery.title,
      studio_session_id: gallery.studio_session_id,
      client_note: gallery.client_note,
      selection_submitted_at: gallery.selection_submitted_at,
      ...summary,
      filenames: items.map((i) => i.filename),
      original_filenames: items.map((i) => i.original_filename || i.filename),
      items,
    });
  }

  return null;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      // Static brand assets (/brand/*, /favicon.ico)
      if (path === "/favicon.ico" && env.ASSETS) {
        const assetUrl = new URL("/brand/favicon.png", url.origin);
        return env.ASSETS.fetch(new Request(assetUrl.toString(), request));
      }
      if (path.startsWith("/brand/") && env.ASSETS) {
        return env.ASSETS.fetch(request);
      }

      // Health check
      if (path === "/api/health") {
        return jsonResponse({ ok: true, service: "jezyk-galeria", version: WORKER_VERSION });
      }

      // Ensure stats columns exist on older live D1 databases (cached per isolate)
      await ensureStatsSchema(env.DB);

      // Admin API
      if (path.startsWith("/api/admin/")) {
        const res = await handleAdminApi(request, env, url, path);
        if (res) return res;
        return jsonResponse({ error: "Nieznany punkt końcowy API administratora." }, 404);
      }

      // Client Gallery API
      if (path.startsWith("/api/g/")) {
        const res = await handleClientGalleryApi(request, env, ctx, url, path);
        if (res) return res;
        return jsonResponse({ error: "Nieznany punkt końcowy galerii." }, 404);
      }

      // Public site assets (hero / logos / portfolio photos stored in R2)
      const siteAssetMatch = /^\/api\/site\/assets\/([a-zA-Z0-9][a-zA-Z0-9_.-]{0,80})$/.exec(path);
      if (siteAssetMatch && request.method === "GET" && !siteAssetMatch[1].includes("..")) {
        const assetName = siteAssetMatch[1];
        const obj = await env.PHOTOS.get(`site/${assetName}`);
        if (!obj) return new Response("Not Found", { status: 404 });
        const lowerName = assetName.toLowerCase();
        const fallbackType = lowerName.endsWith(".png")
          ? "image/png"
          : lowerName.endsWith(".webp")
            ? "image/webp"
            : "image/jpeg";
        const headers = new Headers();
        headers.set("Content-Type", obj.httpMetadata?.contentType || fallbackType);
        headers.set("X-Content-Type-Options", "nosniff");
        headers.set(
          "Cache-Control",
          url.searchParams.has("v")
            ? "public, max-age=31536000, immutable"
            : "public, max-age=300, must-revalidate"
        );
        return new Response(obj.body, { status: 200, headers });
      }

      // Public Portfolio API
      if (path.startsWith("/api/public/")) {
        const res = await handlePublicApi(request, env, path);
        if (res) return res;
        return jsonResponse({ error: "Nieznany punkt końcowy." }, 404);
      }

      // Client Gallery direct ZIP download alias: /g/:slug/download.zip
      if (/^\/g\/[^/]+\/download\.zip$/.test(path) && request.method === "GET") {
        const res = await handleClientGalleryApi(request, env, ctx, url, `/api${path}`);
        if (res) return res;
      }

      // Subdomain ZIP download alias: galeria.<domain>/:slug/download.zip
      if (isGallerySubdomain(url, env) && request.method === "GET") {
        const subZipMatch = /^\/([^/]+)\/download\.zip$/.exec(path);
        if (subZipMatch) {
          const res = await handleClientGalleryApi(request, env, ctx, url, `/api/g/${subZipMatch[1]}/download.zip`);
          if (res) return res;
        }
      }

      // Client Gallery HTML via /g/:slug
      const gMatch = /^\/g\/([^/]+)\/?$/.exec(path);
      if (gMatch && request.method === "GET") {
        const gSlug = safeDecodeURIComponent(gMatch[1]);
        if (!gSlug) return htmlResponse("<h1>400 — Nieprawidłowy adres galerii</h1>", 400);
        return handleGalleryPage(request, env, gSlug);
      }

      // Subdomain routing: galeria.<domain>/:slug
      if (isGallerySubdomain(url, env) && path !== "/" && !path.startsWith("/api/") && request.method === "GET") {
        const candidateSlug = safeDecodeURIComponent(path.replace(/^\/+|\/+$/g, ""));
        if (candidateSlug && !candidateSlug.includes("/")) {
          return handleGalleryPage(request, env, candidateSlug);
        }
      }

      // Root route: Editorial Photographer Portfolio / Wizytówka
      if (path === "/" && request.method === "GET") {
        const profile = await getSiteProfile(env.DB, env.STUDIO_NAME, env.STUDIO_TAGLINE);
        const prefix = isGallerySubdomain(url, env) ? "/" : "/g/";
        return htmlResponse(renderPortfolioPage(profile, prefix), 200, {
          "Cache-Control": "public, max-age=0, must-revalidate",
        });
      }

      return htmlResponse("<h1>404 — Nie znaleziono strony</h1>", 404);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(JSON.stringify({ message: "unhandled_worker_error", path, method: request.method, error: msg }));
      return jsonResponse({ error: "Wewnętrzny błąd serwera galerii." }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
