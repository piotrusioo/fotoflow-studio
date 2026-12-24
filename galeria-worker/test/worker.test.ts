import { env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import schemaSql from "../migrations/0001_init.sql?raw";
import { ensureStatsSchema } from "../src/db";

const ADMIN_TOKEN = "dev-jezyk-admin-token-change-me";

function adminHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    Authorization: `Bearer ${ADMIN_TOKEN}`,
    ...(extra || {}),
  };
}

function makeFakeJpeg(tag: string): Uint8Array {
  const bytes = new TextEncoder().encode(`\xff\xd8\xff\xe0JEZYK_TEST_JPEG_${tag}\xff\xd9`);
  return bytes;
}

describe("jeżyk Galeria + Portfolio Worker", () => {
  beforeAll(async () => {
    // Strip SQL line comments before splitting statements
    const cleaned = schemaSql.replace(/--[^\n]*/g, "");
    const statements = cleaned
      .split(";")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const stmt of statements) {
      await env.DB.prepare(stmt).run();
    }
  });

  it("renders editorial portfolio on / with neutral default studio profile (no personal PII)", async () => {
    const res = await SELF.fetch("https://twojadomena.pl/");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Moje Studio");
    expect(html).toContain("+48 000 000 000");
    expect(html).toContain("kontakt@twojadomena.pl");
    expect(html).toContain("Polska · Plenery");
    expect(html).toContain("Strefa Klienta");
    expect(html).not.toContain("/brand/avatar.jpg");
    expect(html).not.toContain("/brand/logo_light.jpg");
    expect(html).not.toContain("/brand/hero_cover.jpg");
  });

  it("accepts public contact inquiry and rejects unauthorized admin calls", async () => {
    const unauth = await SELF.fetch("https://twojadomena.pl/api/admin/ping");
    expect(unauth.status).toBe(401);

    const wrong = await SELF.fetch("https://twojadomena.pl/api/admin/ping", {
      headers: { Authorization: "Bearer wrong-token" },
    });
    expect(wrong.status).toBe(401);

    const ping = await SELF.fetch("https://twojadomena.pl/api/admin/ping", {
      headers: adminHeaders(),
    });
    expect(ping.status).toBe(200);
    const pingJson = await ping.json<{ ok: boolean; studio_name: string }>();
    expect(pingJson.ok).toBe(true);
    expect(pingJson.studio_name).toContain("Moje Studio");

    const inq = await SELF.fetch("https://twojadomena.pl/api/public/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Klient Testowy",
        email: "klient@example.com",
        event_date: "2026-08-22",
        message: "Pytamy o reportaż ślubny!",
      }),
    });
    expect(inq.status).toBe(201);
  });

  it("enforces password gate, download lock, heart favorites (no surcharge/limit), selected ZIP, full ZIP, expiry, and subdomain routing", async () => {
    // 1. Create password-protected gallery with downloads initially locked
    const createRes = await SELF.fetch("https://twojadomena.pl/api/admin/galleries", {
      method: "POST",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        slug: "sesja-slubna",
        title: "Sesja Ślubna",
        subtitle: "Reportaż ślubny",
        event_date: "2026-06-14",
        location: "Plener",
        password: "slub2026",
        downloads_enabled: false,
        studio_session_id: "ses_demo_1",
        expires_at: "2027-12-31",
      }),
    });
    expect(createRes.status).toBe(201);
    const createdJson = await createRes.json<Record<string, unknown>>();
    expect(createdJson).not.toHaveProperty("package_limit");
    expect(createdJson).not.toHaveProperty("extra_photo_price");

    // 2. Upload 3 photos to R2 + D1
    const photoPayloads: Array<{ name: string; bytes: Uint8Array; chapter: string; teaser: boolean; cover: boolean }> = [
      { name: "001_DSC001.jpg", bytes: makeFakeJpeg("001"), chapter: "Przygotowania", teaser: true, cover: true },
      { name: "002_DSC002.jpg", bytes: makeFakeJpeg("002"), chapter: "Ceremonia", teaser: true, cover: false },
      { name: "003_DSC003.jpg", bytes: makeFakeJpeg("003"), chapter: "Wesele", teaser: false, cover: false },
    ];
    const uploadedIds: string[] = [];
    for (let i = 0; i < photoPayloads.length; i++) {
      const p = photoPayloads[i];
      const fd = new FormData();
      fd.append("full", new File([p.bytes], p.name, { type: "image/jpeg" }));
      fd.append("thumb", new File([p.bytes], `thumb_${p.name}`, { type: "image/jpeg" }));
      fd.append("filename", p.name);
      fd.append("chapter", p.chapter);
      fd.append("is_teaser", p.teaser ? "1" : "0");
      fd.append("is_cover", p.cover ? "1" : "0");
      fd.append("sort_order", String(i));
      fd.append("width", "1600");
      fd.append("height", "1067");

      const upRes = await SELF.fetch("https://twojadomena.pl/api/admin/galleries/sesja-slubna/photos", {
        method: "POST",
        headers: adminHeaders(),
        body: fd,
      });
      expect(upRes.status).toBe(201);
      const upJson = await upRes.json<{ id: string }>();
      uploadedIds.push(upJson.id);
    }

    // 3. Unauthenticated visit renders Password Gate with noindex header & blocks photo access
    const gateRes = await SELF.fetch("https://twojadomena.pl/g/sesja-slubna");
    expect(gateRes.status).toBe(200);
    expect(gateRes.headers.get("X-Robots-Tag")).toContain("noindex");
    const gateHtml = await gateRes.text();
    expect(gateHtml).toContain("Galeria prywatna");
    expect(gateHtml).toContain("Wejdź do galerii");

    const blockedPhoto = await SELF.fetch(`https://twojadomena.pl/api/g/sesja-slubna/photos/${uploadedIds[0]}/full`);
    expect(blockedPhoto.status).toBe(401);

    // 4. Wrong password rejected, right password issues HttpOnly cookie
    const badPw = await SELF.fetch("https://twojadomena.pl/api/g/sesja-slubna/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "wrong" }),
    });
    expect(badPw.status).toBe(401);

    const goodPw = await SELF.fetch("https://twojadomena.pl/api/g/sesja-slubna/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "slub2026" }),
    });
    expect(goodPw.status).toBe(200);
    const setCookie = goodPw.headers.get("Set-Cookie") || "";
    expect(setCookie).toContain("jezyk_g_sesja-slubna=");
    expect(setCookie).toContain("HttpOnly");
    const cookieHeader = setCookie.split(";")[0];

    // 5. Unlocked gallery HTML (also test subdomain routing!) — no package limits or surcharge copy
    const unlockedRes = await SELF.fetch("https://galeria.twojadomena.pl/sesja-slubna", {
      headers: { Cookie: cookieHeader },
    });
    expect(unlockedRes.status).toBe(200);
    expect(unlockedRes.headers.get("X-Robots-Tag")).toContain("noindex");
    const unlockedHtml = await unlockedRes.text();
    expect(unlockedHtml).toContain("Otwórz galerię");
    expect(unlockedHtml).toContain("Podgląd galerii");
    expect(unlockedHtml).toContain('id="btn-filter-favs"');
    expect(unlockedHtml).not.toContain("Pobieranie po rozliczeniu");
    expect(unlockedHtml).not.toContain("Pakiet:");
    expect(unlockedHtml).not.toContain("Dodatkowe:");
    expect(unlockedHtml).not.toContain("dodatkowych");
    expect(unlockedHtml).not.toContain("w pakiecie");

    // 6. Downloads blocked while downloads_enabled === false
    const lockedDl = await SELF.fetch(`https://twojadomena.pl/api/g/sesja-slubna/photos/${uploadedIds[0]}/download`, {
      headers: { Cookie: cookieHeader },
    });
    expect(lockedDl.status).toBe(403);

    const lockedZip = await SELF.fetch("https://twojadomena.pl/g/sesja-slubna/download.zip", {
      headers: { Cookie: cookieHeader },
    });
    expect(lockedZip.status).toBe(403);

    // 7. Heart favorites selection: select 2 of 3 photos (no surcharge/limit fields)
    for (const pid of uploadedIds.slice(0, 2)) {
      const selRes = await SELF.fetch("https://twojadomena.pl/api/g/sesja-slubna/toggle-selection", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieHeader },
        body: JSON.stringify({ photo_id: pid, selected: true }),
      });
      expect(selRes.status).toBe(200);
      const selBody = await selRes.json<Record<string, unknown>>();
      expect(selBody).not.toHaveProperty("extra_count");
      expect(selBody).not.toHaveProperty("extra_total");
      expect(selBody).not.toHaveProperty("package_limit");
    }

    const submitRes = await SELF.fetch("https://twojadomena.pl/api/g/sesja-slubna/submit-selection", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader },
      body: JSON.stringify({ client_note: "Prosimy o okładkę na płótnie!" }),
    });
    expect(submitRes.status).toBe(200);
    const subJson = await submitRes.json<{ selected_count: number }>();
    expect(subJson.selected_count).toBe(2);

    // Admin pulls selections
    const adminSel = await SELF.fetch("https://twojadomena.pl/api/admin/galleries/sesja-slubna/selections", {
      headers: adminHeaders(),
    });
    expect(adminSel.status).toBe(200);
    const adminSelJson = await adminSel.json<{
      filenames: string[];
      selected_count: number;
      studio_session_id: string;
      client_note: string;
    }>();
    expect(adminSelJson.filenames).toEqual(["001_DSC001.jpg", "002_DSC002.jpg"]);
    expect(adminSelJson.selected_count).toBe(2);
    expect(adminSelJson.studio_session_id).toBe("ses_demo_1");
    expect(adminSelJson.client_note).toBe("Prosimy o okładkę na płótnie!");

    // 8. Enable downloads -> UI shows both full ZIP and selected favorites ZIP, and both endpoints stream valid ZIPs!
    const unlockRes = await SELF.fetch("https://twojadomena.pl/api/admin/galleries/sesja-slubna", {
      method: "PATCH",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ downloads_enabled: true }),
    });
    expect(unlockRes.status).toBe(200);

    const enabledPage = await SELF.fetch("https://twojadomena.pl/g/sesja-slubna", {
      headers: { Cookie: cookieHeader },
    });
    const enabledHtml = await enabledPage.text();
    expect(enabledHtml).toContain('id="btn-download-zip"');
    expect(enabledHtml).toContain("Pobierz całą galerię (.ZIP)");
    expect(enabledHtml).toContain('id="btn-download-selected-zip"');
    expect(enabledHtml).toContain("/g/sesja-slubna/download.zip?only=favorites");
    expect(enabledHtml).toContain("Pobierz zaznaczone (.ZIP)");
    expect(enabledHtml).not.toContain('id="btn-open-submit"');
    expect(enabledHtml).not.toContain('id="submit-modal"');
    expect(enabledHtml).not.toContain("Wyślij wybór");
    expect(enabledHtml).toContain("flex-wrap: wrap");
    expect(enabledHtml).toContain("pendingToggles");

    const singleDl = await SELF.fetch(`https://twojadomena.pl/api/g/sesja-slubna/photos/${uploadedIds[0]}/download`, {
      headers: { Cookie: cookieHeader },
    });
    expect(singleDl.status).toBe(200);
    expect(singleDl.headers.get("Content-Disposition")).toContain("001_DSC001.jpg");
    const dlBytes = new Uint8Array(await singleDl.arrayBuffer());
    expect(dlBytes).toEqual(photoPayloads[0].bytes);

    // Full gallery ZIP via /g/<slug>/download.zip
    const zipRes = await SELF.fetch("https://twojadomena.pl/g/sesja-slubna/download.zip", {
      headers: { Cookie: cookieHeader },
    });
    expect(zipRes.status).toBe(200);
    expect(zipRes.headers.get("Content-Type")).toBe("application/zip");
    const zipBuf = new Uint8Array(await zipRes.arrayBuffer());
    expect(zipBuf[0]).toBe(0x50);
    expect(zipBuf[1]).toBe(0x4b);
    expect(zipBuf[2]).toBe(0x03);
    expect(zipBuf[3]).toBe(0x04);
    const zipLatin = new TextDecoder("latin1").decode(zipBuf);
    expect(zipLatin).toContain("001_DSC001.jpg");
    expect(zipLatin).toContain("002_DSC002.jpg");
    expect(zipLatin).toContain("003_DSC003.jpg");
    expect(zipLatin).toContain("JEZYK_TEST_JPEG_003");

    // Selected favorites ZIP via /g/<slug>/download.zip?only=favorites contains ONLY hearted 001 & 002
    const favZipRes = await SELF.fetch("https://twojadomena.pl/g/sesja-slubna/download.zip?only=favorites", {
      headers: { Cookie: cookieHeader },
    });
    expect(favZipRes.status).toBe(200);
    const favZipLatin = new TextDecoder("latin1").decode(new Uint8Array(await favZipRes.arrayBuffer()));
    expect(favZipLatin).toContain("001_DSC001.jpg");
    expect(favZipLatin).toContain("002_DSC002.jpg");
    expect(favZipLatin).not.toContain("003_DSC003.jpg");

    // Selected favorites ZIP also works directly on the galeria.<domain> subdomain!
    const subFavZipRes = await SELF.fetch("https://galeria.twojadomena.pl/sesja-slubna/download.zip?only=favorites", {
      headers: { Cookie: cookieHeader },
    });
    expect(subFavZipRes.status).toBe(200);
    const subFavZipLatin = new TextDecoder("latin1").decode(new Uint8Array(await subFavZipRes.arrayBuffer()));
    expect(subFavZipLatin).toContain("001_DSC001.jpg");
    expect(subFavZipLatin).toContain("002_DSC002.jpg");
    expect(subFavZipLatin).not.toContain("003_DSC003.jpg");

    // Admin thumbnail endpoint works even for password-protected galleries, and PATCH cover_photo_id updates is_cover
    const adminThumbRes = await SELF.fetch(
      `https://twojadomena.pl/api/admin/galleries/sesja-slubna/photos/${uploadedIds[0]}/thumb`,
      { headers: adminHeaders() }
    );
    expect(adminThumbRes.status).toBe(200);
    expect(adminThumbRes.headers.get("Content-Type")).toContain("image/jpeg");

    const patchCoverRes = await SELF.fetch("https://twojadomena.pl/api/admin/galleries/sesja-slubna", {
      method: "PATCH",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ cover_photo_id: uploadedIds[1] }),
    });
    expect(patchCoverRes.status).toBe(200);
    const detailAfterCover = await SELF.fetch("https://twojadomena.pl/api/admin/galleries/sesja-slubna", {
      headers: adminHeaders(),
    });
    const detailJson = await detailAfterCover.json<{
      gallery: {
        views_count: number;
        downloads_count: number;
        last_viewed_at: string | null;
        last_downloaded_at: string | null;
      };
      photos: Array<{ id: string; is_cover: boolean; downloads_count: number }>;
    }>();
    expect(detailJson.photos.find((p) => p.id === uploadedIds[1])?.is_cover).toBe(true);
    expect(detailJson.photos.find((p) => p.id === uploadedIds[0])?.is_cover).toBe(false);
    // Visit & download counters (unlockedRes + enabledPage = 2 views; singleDl + full zip + fav zip + sub fav zip = 4 downloads)
    expect(detailJson.gallery.views_count).toBeGreaterThanOrEqual(2);
    expect(detailJson.gallery.last_viewed_at).toBeTruthy();
    expect(detailJson.gallery.downloads_count).toBeGreaterThanOrEqual(4);
    expect(detailJson.gallery.last_downloaded_at).toBeTruthy();
    expect(detailJson.photos.find((p) => p.id === uploadedIds[0])?.downloads_count).toBeGreaterThanOrEqual(1);

    const listStatsRes = await SELF.fetch("https://twojadomena.pl/api/admin/galleries", {
      headers: adminHeaders(),
    });
    expect(listStatsRes.status).toBe(200);
    const listStatsJson = await listStatsRes.json<{
      galleries: Array<{ slug: string; views_count: number; downloads_count: number }>;
    }>();
    const targetStat = listStatsJson.galleries.find((g) => g.slug === "sesja-slubna");
    expect(targetStat?.views_count).toBeGreaterThanOrEqual(2);
    expect(targetStat?.downloads_count).toBeGreaterThanOrEqual(4);

    // Public site asset upload (Hero / portfolio) stored in R2 and served via /api/site/assets/:name
    const heroBytes = new TextEncoder().encode("JEZYK_HERO_TEST_BYTES");
    const siteForm = new FormData();
    siteForm.append("file", new File([heroBytes], "hero.jpg", { type: "image/jpeg" }));
    const uploadSiteRes = await SELF.fetch("https://twojadomena.pl/api/admin/site-assets/hero", {
      method: "POST",
      headers: adminHeaders(),
      body: siteForm,
    });
    expect(uploadSiteRes.status).toBe(201);
    const uploadSiteJson = await uploadSiteRes.json<{ ok: boolean; name: string; url: string }>();
    expect(uploadSiteJson.ok).toBe(true);
    expect(uploadSiteJson.name).toBe("hero.jpg");
    const publicAssetRes = await SELF.fetch(`https://twojadomena.pl${uploadSiteJson.url}`);
    expect(publicAssetRes.status).toBe(200);
    expect(new Uint8Array(await publicAssetRes.arrayBuffer())).toEqual(heroBytes);

    // 9. Expiration date enforcement
    await SELF.fetch("https://twojadomena.pl/api/admin/galleries/sesja-slubna", {
      method: "PATCH",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ expires_at: "2020-01-01" }),
    });
    const expRes = await SELF.fetch("https://twojadomena.pl/g/sesja-slubna", {
      headers: { Cookie: cookieHeader },
    });
    expect(expRes.status).toBe(410);

    // 10. Delete cleans up gallery & R2 objects
    const delRes = await SELF.fetch("https://twojadomena.pl/api/admin/galleries/sesja-slubna", {
      method: "DELETE",
      headers: adminHeaders(),
    });
    expect(delRes.status).toBe(200);
    const delJson = await delRes.json<{ deleted: boolean; removed_objects: number }>();
    expect(delJson.deleted).toBe(true);
    expect(delJson.removed_objects).toBe(6); // 3 full + 3 thumb
  });

  it("handles malformed percent-encoding, password preservation on resume upsert, proofing=false, cover sync, and favorites ZIP", async () => {
    // 1. Malformed URL encoding returns 400 (not 500) and malformed cookies never crash
    const badUrl = await SELF.fetch("https://twojadomena.pl/g/%E0%A4%A");
    expect(badUrl.status).toBe(400);

    const badApi = await SELF.fetch("https://twojadomena.pl/api/g/%ZZ/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "x" }),
    });
    expect(badApi.status).toBe(400);

    // 2. Create password-protected gallery with proofing=true
    const createRes = await SELF.fetch("https://twojadomena.pl/api/admin/galleries", {
      method: "POST",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        slug: "edge-case-test",
        title: "Plener Letni",
        password: "tajne",
        downloads_enabled: true,
        proofing_enabled: true,
      }),
    });
    expect(createRes.status).toBe(201);

    // Malformed unrelated Cookie header must not crash with 500
    const badCookieGate = await SELF.fetch("https://twojadomena.pl/g/edge-case-test", {
      headers: { Cookie: "analytics=%E0%A4%A; other=1" },
    });
    expect(badCookieGate.status).toBe(200);

    // 3. Resume upsert with empty string password="" MUST preserve existing password!
    const upsertEmptyPw = await SELF.fetch("https://twojadomena.pl/api/admin/galleries", {
      method: "POST",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        slug: "edge-case-test",
        title: "Plener Letni",
        password: "",
      }),
    });
    expect(upsertEmptyPw.status).toBe(200);
    const upJson = await upsertEmptyPw.json<{ has_password: boolean }>();
    expect(upJson.has_password).toBe(true);

    // Upload 2 photos (one with HTML characters in chapter to verify safe handling)
    const ids: string[] = [];
    for (const [idx, fn, ch] of [
      [0, "001_A.jpg", "Plener <script>alert(1)</script>"],
      [1, "002_B.jpg", "Wesele"],
    ] as const) {
      const fd = new FormData();
      fd.append("full", new File([makeFakeJpeg(fn)], fn, { type: "image/jpeg" }));
      fd.append("filename", fn);
      fd.append("chapter", ch);
      fd.append("sort_order", String(idx));
      const r = await SELF.fetch("https://twojadomena.pl/api/admin/galleries/edge-case-test/photos", {
        method: "POST",
        headers: adminHeaders(),
        body: fd,
      });
      expect(r.status).toBe(201);
      ids.push((await r.json<{ id: string }>()).id);
    }

    // Auth with preserved password still succeeds
    const authRes = await SELF.fetch("https://twojadomena.pl/api/g/edge-case-test/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "tajne" }),
    });
    expect(authRes.status).toBe(200);
    const cookie = (authRes.headers.get("Set-Cookie") || "").split(";")[0];

    // 4. Selecting 1 photo returns selected_count=1 without any surcharge fields
    const selRes = await SELF.fetch("https://twojadomena.pl/api/g/edge-case-test/toggle-selection", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ photo_id: ids[0], selected: true }),
    });
    expect(selRes.status).toBe(200);
    const selJson = await selRes.json<{ selected_count: number }>();
    expect(selJson.selected_count).toBe(1);

    // 5. Favorites-only ZIP contains ONLY 001_A.jpg (not 002_B.jpg) via both /api/g/... and /g/...
    for (const zUrl of [
      "https://twojadomena.pl/api/g/edge-case-test/download.zip?only=favorites",
      "https://twojadomena.pl/g/edge-case-test/download.zip?only=favorites",
    ]) {
      const favZip = await SELF.fetch(zUrl, { headers: { Cookie: cookie } });
      expect(favZip.status).toBe(200);
      const favZipText = new TextDecoder("latin1").decode(new Uint8Array(await favZip.arrayBuffer()));
      expect(favZipText).toContain("001_A.jpg");
      expect(favZipText).not.toContain("002_B.jpg");
    }

    // 6. PATCH validation: invalid expires_at => 400; bogus cover_photo_id => 404; valid cover_photo_id => syncs is_cover
    const badExp = await SELF.fetch("https://twojadomena.pl/api/admin/galleries/edge-case-test", {
      method: "PATCH",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ expires_at: "not-a-date" }),
    });
    expect(badExp.status).toBe(400);

    const badCover = await SELF.fetch("https://twojadomena.pl/api/admin/galleries/edge-case-test", {
      method: "PATCH",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ cover_photo_id: "ph_nonexistent" }),
    });
    expect(badCover.status).toBe(404);

    const goodCover = await SELF.fetch("https://twojadomena.pl/api/admin/galleries/edge-case-test", {
      method: "PATCH",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ cover_photo_id: ids[1], proofing_enabled: false }),
    });
    expect(goodCover.status).toBe(200);

    const detail = await SELF.fetch("https://twojadomena.pl/api/admin/galleries/edge-case-test", {
      headers: adminHeaders(),
    });
    const detailJson = await detail.json<{ photos: Array<{ id: string; is_cover: boolean }> }>();
    expect(detailJson.photos.find((p) => p.id === ids[1])?.is_cover).toBe(true);
    expect(detailJson.photos.find((p) => p.id === ids[0])?.is_cover).toBe(false);

    // 7. proofing_enabled=false blocks submit-selection (403) and hides heart UI in HTML
    const blockedSubmit = await SELF.fetch("https://twojadomena.pl/api/g/edge-case-test/submit-selection", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ client_note: "test" }),
    });
    expect(blockedSubmit.status).toBe(403);

    const galPage = await SELF.fetch("https://twojadomena.pl/g/edge-case-test", {
      headers: { Cookie: cookie },
    });
    const galHtml = await galPage.text();
    expect(galHtml).not.toContain('id="proofing-bar"');
    expect(galHtml).not.toContain('id="btn-filter-favs"');
    expect(galHtml).not.toContain('id="lb-heart"');
    expect(galHtml).not.toContain("<script>alert(1)</script>");

    // Cleanup
    await SELF.fetch("https://twojadomena.pl/api/admin/galleries/edge-case-test", {
      method: "DELETE",
      headers: adminHeaders(),
    });
  });

  it("returns accurate days_remaining for future, today, expired, and unlimited galleries", async () => {
    const today = new Date();
    const toIso = (offsetDays: number) =>
      new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + offsetDays))
        .toISOString()
        .slice(0, 10);

    const cases = [
      { slug: "days-future", expires_at: toIso(45), expectedDays: 45, expectedExpired: false },
      { slug: "days-today", expires_at: toIso(0), expectedDays: 0, expectedExpired: false },
      { slug: "days-past", expires_at: toIso(-5), expectedDays: -5, expectedExpired: true },
      { slug: "days-forever", expires_at: null, expectedDays: null, expectedExpired: false },
    ];

    for (const c of cases) {
      const res = await SELF.fetch("https://twojadomena.pl/api/admin/galleries", {
        method: "POST",
        headers: adminHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          slug: c.slug,
          title: c.slug,
          expires_at: c.expires_at,
        }),
      });
      expect(res.status).toBe(201);
      const created = await res.json<{ days_remaining: number | null; expired: boolean }>();
      expect(created.days_remaining).toBe(c.expectedDays);
      expect(created.expired).toBe(c.expectedExpired);
    }

    const listRes = await SELF.fetch("https://twojadomena.pl/api/admin/galleries", {
      headers: adminHeaders(),
    });
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json<{
      galleries: Array<{ slug: string; days_remaining: number | null; expired: boolean; created_at: string }>;
    }>();
    for (const c of cases) {
      const found = listJson.galleries.find((g) => g.slug === c.slug);
      expect(found).toBeDefined();
      expect(found?.days_remaining).toBe(c.expectedDays);
      expect(found?.expired).toBe(c.expectedExpired);
      expect(found?.created_at).toBeTruthy();
    }

    for (const c of cases) {
      await SELF.fetch(`https://twojadomena.pl/api/admin/galleries/${c.slug}`, {
        method: "DELETE",
        headers: adminHeaders(),
      });
    }
  });

  it("renders upgraded editorial portfolio sections, lightbox & mobile drawer, and escapes hostile profile URLs/HTML", async () => {
    const updateRes = await SELF.fetch("https://twojadomena.pl/api/admin/profile", {
      method: "PUT",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        studio_name: "Atelier Światła <script>alert(1)</script> Fotografia",
        tagline: "Naturalne kadry",
        location: "Polska · Plenery",
        bio: "Dyskretny reportaż <b>bez</b> pozowania.",
        email: "studio@example.com",
        phone: "+48 111 222 333",
        instagram: "@atelier.swiatla",
        facebook_url: "javascript:alert(1)",
        hero_photo_url: "javascript:alert(2)",
        portfolio: [
          {
            id: "t1",
            category: "Śluby",
            title: "Historia </script><img src=x>",
            location: "Plener",
            aspect: "portrait",
            image_url: "/api/site/assets/hero.jpg",
            palette: ["#ede6da", "#b8945a", "#24211e"],
          },
        ],
      }),
    });
    expect(updateRes.status).toBe(200);

    const res = await SELF.fetch("https://twojadomena.pl/");
    expect(res.status).toBe(200);
    const html = await res.text();

    // All required wizytówka features present
    expect(html).toContain('id="main-nav"');
    expect(html).toContain('id="mobile-drawer"');
    expect(html).toContain('id="pf-tabs"');
    expect(html).toContain('id="pf-grid"');
    expect(html).toContain('id="o-mnie"');
    expect(html).toContain('id="oferta"');
    expect(html).toContain('id="strefa-klienta"');
    expect(html).toContain('id="client-zone-form"');
    expect(html).toContain('id="kontakt"');
    expect(html).toContain('id="contact-form"');
    expect(html).toContain('id="pf-modal"');
    expect(html).toContain('id="pf-modal-prev"');
    expect(html).toContain('id="pf-modal-next"');
    expect(html).toContain('id="pf-modal-counter"');

    // Hostile HTML and javascript: URLs strictly neutralized
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("javascript:alert(1)");
    expect(html).not.toContain("javascript:alert(2)");
    expect(html).not.toContain("</script><img");
    expect(html).toContain("Atelier Światła &lt;script&gt;alert(1)&lt;/script&gt; <em>Fotografia</em>");

    // Public gallery lookup returns 400 on empty query and 404 on unknown code
    const emptyLookup = await SELF.fetch("https://twojadomena.pl/api/public/lookup-gallery", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "   " }),
    });
    expect(emptyLookup.status).toBe(400);

    const missLookup = await SELF.fetch("https://twojadomena.pl/api/public/lookup-gallery", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "nieistniejaca-galeria" }),
    });
    expect(missLookup.status).toBe(404);

    // Cleanup custom site_profile row in test DB
    await env.DB.prepare("DELETE FROM site_profile WHERE id = 'main'").run();
  });

  it("handles empty portfolio, empty contact fields, protocol-relative hero URLs, trailing tagline dots, and balanced package counts", async () => {
    const updateRes = await SELF.fetch("https://twojadomena.pl/api/admin/profile", {
      method: "PUT",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        studio_name: "Minimal Studio Fotografia",
        tagline: "Spokojne światło.",
        location: "",
        bio: "Reportaże ślubne.",
        email: "",
        phone: "",
        instagram: "",
        facebook_url: "",
        hero_photo_url: "//evil.example/tracker.jpg",
        portfolio: [],
        packages: [
          {
            id: "p1",
            badge: "Pakiet",
            title: "Reportaż",
            price: "Indywidualnie",
            subtitle: "Cały dzień",
            features: ["Galeria online"],
          },
          {
            id: "p2",
            badge: "Pakiet",
            title: "Plener",
            price: "Indywidualnie",
            subtitle: "Złota godzina",
            features: ["Paczka ZIP"],
          },
        ],
      }),
    });
    expect(updateRes.status).toBe(200);

    const res = await SELF.fetch("https://twojadomena.pl/");
    expect(res.status).toBe(200);
    const html = await res.text();

    // Protocol-relative URL rejected
    expect(html).not.toContain("//evil.example/tracker.jpg");
    // No double dot after tagline
    expect(html).not.toContain("Spokojne światło..");
    expect(html).toContain("Spokojne światło. Ciepłe");
    // Empty contact fields do not emit broken mailto: or # links
    expect(html).not.toContain('href="mailto:"');
    // Balanced 2-package grid class applied
    expect(html).toContain('class="pkg-grid pkg-count-2"');
    // Closed overlays start inert so hidden controls cannot be tabbed into
    expect(html).toContain('id="mobile-drawer" role="dialog" aria-modal="true" aria-label="Menu nawigacji" aria-hidden="true" inert');
    expect(html).toContain('id="pf-modal" role="dialog" aria-modal="true" aria-label="Podgląd historii z portfolio" aria-hidden="true" inert');

    await env.DB.prepare("DELETE FROM site_profile WHERE id = 'main'").run();
  });

  it("supports transparent PNG logo uploads, responsive light/dark navbar+drawer+footer swapping, single-logo fallback, hostile URL rejection, and non-destructive D1 migration", async () => {
    // 1. Upload mock PNG bytes (with PNG signature) for light & dark logo slots
    const mockPngLight = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03]);
    const mockPngDark = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x04, 0x05, 0x06]);

    const fdLight = new FormData();
    fdLight.append("file", new File([mockPngLight], "logo-light.png", { type: "image/png" }));
    const upLight = await SELF.fetch("https://twojadomena.pl/api/admin/site-assets/logo-light", {
      method: "POST",
      headers: adminHeaders(),
      body: fdLight,
    });
    expect(upLight.status).toBe(201);
    const lightJson = await upLight.json<{ ok: boolean; name: string; url: string }>();
    expect(lightJson.ok).toBe(true);
    expect(lightJson.name).toBe("logo-light.png");
    expect(lightJson.url).toMatch(/^\/api\/site\/assets\/logo-light\.png\?v=\d+$/);

    const fetchedLight = await SELF.fetch(`https://twojadomena.pl${lightJson.url}`);
    expect(fetchedLight.status).toBe(200);
    expect(fetchedLight.headers.get("Content-Type")).toBe("image/png");
    expect(fetchedLight.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(fetchedLight.headers.get("Cache-Control")).toContain("immutable");
    expect(new Uint8Array(await fetchedLight.arrayBuffer())).toEqual(mockPngLight);

    // Without ?v= cache-buster, asset must NOT be cached immutable for a year
    const fetchedUnversioned = await SELF.fetch("https://twojadomena.pl/api/site/assets/logo-light.png");
    expect(fetchedUnversioned.status).toBe(200);
    expect(fetchedUnversioned.headers.get("Cache-Control")).not.toContain("immutable");

    // Empty file and SVG uploads are rejected (400), while PNG magic bytes with generic MIME still save as .png
    const fdEmpty = new FormData();
    fdEmpty.append("file", new File([], "empty.png", { type: "image/png" }));
    const upEmpty = await SELF.fetch("https://twojadomena.pl/api/admin/site-assets/logo-light", {
      method: "POST",
      headers: adminHeaders(),
      body: fdEmpty,
    });
    expect(upEmpty.status).toBe(400);

    const fdSvg = new FormData();
    fdSvg.append("file", new File([new TextEncoder().encode("<svg></svg>")], "x.svg", { type: "image/svg+xml" }));
    const upSvg = await SELF.fetch("https://twojadomena.pl/api/admin/site-assets/logo-light", {
      method: "POST",
      headers: adminHeaders(),
      body: fdSvg,
    });
    expect(upSvg.status).toBe(400);

    const fdSniff = new FormData();
    fdSniff.append("file", new File([mockPngLight], "blob", { type: "application/octet-stream" }));
    const upSniff = await SELF.fetch("https://twojadomena.pl/api/admin/site-assets/logo-sniff", {
      method: "POST",
      headers: adminHeaders(),
      body: fdSniff,
    });
    expect(upSniff.status).toBe(201);
    const sniffJson = await upSniff.json<{ name: string }>();
    expect(sniffJson.name).toBe("logo-sniff.png");

    const fdDark = new FormData();
    fdDark.append("file", new File([mockPngDark], "logo-dark.png", { type: "image/png" }));
    const upDark = await SELF.fetch("https://twojadomena.pl/api/admin/site-assets/logo-dark", {
      method: "POST",
      headers: adminHeaders(),
      body: fdDark,
    });
    expect(upDark.status).toBe(201);
    const darkJson = await upDark.json<{ ok: boolean; name: string; url: string }>();
    expect(darkJson.name).toBe("logo-dark.png");

    // 2. Both light & dark logos set: navbar auto-swaps, mobile drawer + client zone use light, footer uses dark;
    //    custom multi-letter brand_initial is preserved across partial logo-only PUT updates
    const putBoth = await SELF.fetch("https://twojadomena.pl/api/admin/profile", {
      method: "PUT",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        studio_name: "Atelier Testowe Fotografia",
        brand_initial: "AT",
        logo_light_url: lightJson.url,
        logo_dark_url: darkJson.url,
      }),
    });
    expect(putBoth.status).toBe(200);
    const profBoth = await putBoth.json<{ brand_initial: string; logo_light_url: string; logo_dark_url: string }>();
    expect(profBoth.brand_initial).toBe("AT");
    expect(profBoth.logo_light_url).toBe(lightJson.url);
    expect(profBoth.logo_dark_url).toBe(darkJson.url);

    // Partial update (as triggered by desktop logo upload) must preserve brand_initial "AT"
    const partialLogoPut = await SELF.fetch("https://twojadomena.pl/api/admin/profile", {
      method: "PUT",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ logo_light_url: lightJson.url }),
    });
    expect(partialLogoPut.status).toBe(200);
    const afterPartial = await partialLogoPut.json<{ brand_initial: string }>();
    expect(afterPartial.brand_initial).toBe("AT");

    const pageBoth = await (await SELF.fetch("https://twojadomena.pl/")).text();
    expect(pageBoth).toContain('class="nav-brand has-logo"');
    expect(pageBoth).toContain(`class="nav-logo nav-logo-light" src="${lightJson.url}"`);
    expect(pageBoth).toContain(`class="nav-logo nav-logo-dark" src="${darkJson.url}"`);
    expect(pageBoth).toContain(`class="drawer-logo" src="${lightJson.url}"`);
    expect(pageBoth).toContain(`class="cz-brand-logo" src="${lightJson.url}"`);
    expect(pageBoth).toContain(`class="footer-logo" src="${darkJson.url}"`);
    expect(pageBoth).toContain("function replaceBrokenLogo");
    expect(pageBoth).not.toContain('<span class="brand-mark">');
    expect(pageBoth).not.toContain('<span class="footer-brand-mark">');

    // Client gallery password gate & cover also pick up logo_light_url
    await SELF.fetch("https://twojadomena.pl/api/admin/galleries", {
      method: "POST",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ slug: "logo-gal-test", title: "Test Logo", password: "abc" }),
    });
    const gateHtml = await (await SELF.fetch("https://twojadomena.pl/g/logo-gal-test")).text();
    expect(gateHtml).toContain(`class="gate-brand-logo" src="${lightJson.url}"`);
    const galAuth = await SELF.fetch("https://twojadomena.pl/api/g/logo-gal-test/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "abc" }),
    });
    const galCookie = (galAuth.headers.get("Set-Cookie") || "").split(";")[0];
    const galHtml = await (await SELF.fetch("https://twojadomena.pl/g/logo-gal-test", { headers: { Cookie: galCookie } })).text();
    expect(galHtml).toContain(`class="cover-brand-logo" src="${lightJson.url}"`);
    await SELF.fetch("https://twojadomena.pl/api/admin/galleries/logo-gal-test", {
      method: "DELETE",
      headers: adminHeaders(),
    });

    // 3. Only logo_light_url set: dark slots show light logo, light slots gracefully fall back to monogram
    await SELF.fetch("https://twojadomena.pl/api/admin/profile", {
      method: "PUT",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ logo_light_url: lightJson.url, logo_dark_url: "" }),
    });
    const pageLightOnly = await (await SELF.fetch("https://twojadomena.pl/")).text();
    expect(pageLightOnly).toContain(`class="nav-logo nav-logo-light" src="${lightJson.url}"`);
    expect(pageLightOnly).not.toContain("nav-logo-dark");
    expect(pageLightOnly).toContain(`class="drawer-logo" src="${lightJson.url}"`);
    expect(pageLightOnly).toContain('<span class="brand-mark">');
    expect(pageLightOnly).toContain('<span class="footer-brand-mark">');

    // 4. Only logo_dark_url set: light slots show dark logo, dark slots gracefully fall back to monogram
    await SELF.fetch("https://twojadomena.pl/api/admin/profile", {
      method: "PUT",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ logo_light_url: "", logo_dark_url: darkJson.url }),
    });
    const pageDarkOnly = await (await SELF.fetch("https://twojadomena.pl/")).text();
    expect(pageDarkOnly).toContain(`class="nav-logo nav-logo-dark" src="${darkJson.url}"`);
    expect(pageDarkOnly).not.toContain('class="nav-logo nav-logo-light"');
    expect(pageDarkOnly).not.toContain('class="drawer-logo"');
    expect(pageDarkOnly).toContain(`class="footer-logo" src="${darkJson.url}"`);
    expect(pageDarkOnly).toContain('<span class="brand-mark">');

    // 5. Hostile logo URLs are rejected and gracefully fall back to monogram + studio name
    await SELF.fetch("https://twojadomena.pl/api/admin/profile", {
      method: "PUT",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        logo_light_url: "javascript:alert(1)",
        logo_dark_url: "//evil.example/logo.png",
      }),
    });
    const pageHostile = await (await SELF.fetch("https://twojadomena.pl/")).text();
    expect(pageHostile).not.toContain("javascript:alert(1)");
    expect(pageHostile).not.toContain("//evil.example/logo.png");
    expect(pageHostile).not.toContain('class="nav-brand has-logo"');
    expect(pageHostile).toContain('<span class="brand-mark">');
    expect(pageHostile).toContain('<span class="footer-brand-mark">');

    // 6. Non-destructive D1 migration from legacy site_profile table missing logo_light_url / logo_dark_url
    await env.DB.prepare("DROP TABLE site_profile").run();
    await env.DB.prepare(
      `CREATE TABLE site_profile (
        id TEXT PRIMARY KEY,
        studio_name TEXT NOT NULL DEFAULT 'Moje Studio Fotografia',
        brand_initial TEXT NOT NULL DEFAULT 'M',
        tagline TEXT NOT NULL DEFAULT '',
        location TEXT NOT NULL DEFAULT '',
        bio TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        instagram TEXT NOT NULL DEFAULT '',
        facebook_url TEXT NOT NULL DEFAULT '',
        hero_photo_url TEXT NOT NULL DEFAULT '',
        packages_json TEXT NOT NULL DEFAULT '[]',
        portfolio_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL
      )`
    ).run();
    await env.DB.prepare(
      "INSERT INTO site_profile (id, studio_name, brand_initial, updated_at) VALUES ('main', 'Legacy Studio', 'L', '2026-01-01T00:00:00Z')"
    ).run();

    await ensureStatsSchema(env.DB, true);
    const afterMig = await SELF.fetch("https://twojadomena.pl/api/admin/profile", { headers: adminHeaders() });
    expect(afterMig.status).toBe(200);
    const migProfile = await afterMig.json<{ studio_name: string; logo_light_url: string; logo_dark_url: string }>();
    expect(migProfile.studio_name).toBe("Legacy Studio");
    expect(migProfile.logo_light_url).toBe("");
    expect(migProfile.logo_dark_url).toBe("");

    const saveAfterMig = await SELF.fetch("https://twojadomena.pl/api/admin/profile", {
      method: "PUT",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ logo_light_url: lightJson.url, logo_dark_url: darkJson.url }),
    });
    expect(saveAfterMig.status).toBe(200);
    const savedMig = await saveAfterMig.json<{ studio_name: string; logo_light_url: string; logo_dark_url: string }>();
    expect(savedMig.studio_name).toBe("Legacy Studio");
    expect(savedMig.logo_light_url).toBe(lightJson.url);
    expect(savedMig.logo_dark_url).toBe(darkJson.url);

    // Cleanup
    await env.DB.prepare("DELETE FROM site_profile WHERE id = 'main'").run();
  });

  it("renders editorial monograph sections (vision, asymmetric portfolio rhythm, experience) with safe fallbacks for empty or hostile portfolio URLs", async () => {
    // 1. Hostile portfolio image_url must be sanitized out of vision vignette and about still, falling back to monogram plate
    const putHostile = await SELF.fetch("https://twojadomena.pl/api/admin/profile", {
      method: "PUT",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        studio_name: "Monograph Studio Fotografia",
        portfolio: [
          {
            id: "h1",
            category: "Śluby",
            title: "Test 1",
            location: "Plener",
            aspect: "portrait",
            image_url: "javascript:alert(9)",
            palette: ["#ece5da", "#bfa27a", "#24211e"],
          },
          {
            id: "h2",
            category: "Plenery",
            title: "Test 2",
            location: "Plener",
            aspect: "landscape",
            image_url: "//evil.example/x.jpg",
            palette: ["#ece5da", "#bfa27a", "#24211e"],
          },
        ],
      }),
    });
    expect(putHostile.status).toBe(200);

    const htmlHostile = await (await SELF.fetch("https://twojadomena.pl/")).text();
    expect(htmlHostile).toContain('id="wizja"');
    expect(htmlHostile).toContain('id="doswiadczenie"');
    expect(htmlHostile).toContain('class="vision-monogram-plate"');
    expect(htmlHostile).not.toContain('class="about-still"');
    expect(htmlHostile).not.toContain("javascript:alert(9)");
    expect(htmlHostile).not.toContain("//evil.example/x.jpg");
    expect(htmlHostile).toContain("editorial-rhythm");
    expect(htmlHostile).toContain("tail-wide");
    expect(htmlHostile).toContain("tail-pair");

    // 2. With 3+ valid portfolio photos, vision vignette and about still render distinct sanitized photos
    const putValid = await SELF.fetch("https://twojadomena.pl/api/admin/profile", {
      method: "PUT",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        portfolio: [
          { id: "v1", category: "Śluby", title: "Kadr 1", location: "Plener", aspect: "tall", image_url: "/api/site/assets/v1.jpg", palette: ["#ece5da", "#bfa27a", "#24211e"] },
          { id: "v2", category: "Śluby", title: "Kadr 2", location: "Plener", aspect: "portrait", image_url: "/api/site/assets/v2.jpg", palette: ["#ece5da", "#bfa27a", "#24211e"] },
          { id: "v3", category: "Plenery", title: "Kadr 3", location: "Plener", aspect: "landscape", image_url: "/api/site/assets/v3.jpg", palette: ["#ece5da", "#bfa27a", "#24211e"] },
        ],
      }),
    });
    expect(putValid.status).toBe(200);

    const htmlValid = await (await SELF.fetch("https://twojadomena.pl/")).text();
    expect(htmlValid).toContain('class="vision-photo-wrap"');
    expect(htmlValid).toContain('src="/api/site/assets/v3.jpg"');
    expect(htmlValid).toContain('class="about-still"');
    expect(htmlValid).toContain('src="/api/site/assets/v2.jpg"');
    expect(htmlValid).not.toContain('class="vision-monogram-plate"');
    expect(htmlValid).toContain('href="#main-content"');
    expect(htmlValid).toContain('<main id="main-content">');
    expect(htmlValid).toContain('tablet-odd');
    expect(htmlValid).toContain("function syncCardOrientation");
    expect(htmlValid).toContain("function createPfArtNode");
    // Mobile drawer chapter indices match actual page section numbers 01/..07/
    expect(htmlValid).toContain('<a href="#wizja"><span>Wizja</span><span class="idx">01/</span></a>');
    expect(htmlValid).toContain('<a href="#portfolio"><span>Portfolio</span><span class="idx">02/</span></a>');
    expect(htmlValid).toContain('<a href="#doswiadczenie"><span>Doświadczenie</span><span class="idx">04/</span></a>');
    expect(htmlValid).toContain('<a href="#kontakt"><span>Kontakt</span><span class="idx">07/</span></a>');

    // 3. Duplicate portfolio URLs and hero_photo_url reuse are deduplicated so editorial plates stay distinct
    const putDup = await SELF.fetch("https://twojadomena.pl/api/admin/profile", {
      method: "PUT",
      headers: adminHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        hero_photo_url: "/api/site/assets/v3.jpg",
        portfolio: [
          { id: "d1", category: "Śluby", title: "Kadr 1", location: "Plener", aspect: "tall", image_url: "/api/site/assets/v1.jpg", palette: ["#ece5da", "#bfa27a", "#24211e"] },
          { id: "d2", category: "Śluby", title: "Kadr 2", location: "Plener", aspect: "portrait", image_url: "/api/site/assets/v1.jpg", palette: ["#ece5da", "#bfa27a", "#24211e"] },
          { id: "d3", category: "Plenery", title: "Kadr 3", location: "Plener", aspect: "landscape", image_url: "/api/site/assets/v2.jpg", palette: ["#ece5da", "#bfa27a", "#24211e"] },
          { id: "d4", category: "Plenery", title: "Kadr 4", location: "Plener", aspect: "landscape", image_url: "/api/site/assets/v3.jpg", palette: ["#ece5da", "#bfa27a", "#24211e"] },
        ],
      }),
    });
    expect(putDup.status).toBe(200);
    const htmlDup = await (await SELF.fetch("https://twojadomena.pl/")).text();
    expect(htmlDup).toContain('data-hero-fallback="1"');
    // Only 2 non-hero unique URLs (v1, v2) remain -> vision picks v2 (not hero v3) and about-still is omitted rather than duplicating
    expect(htmlDup).toContain('<img src="/api/site/assets/v2.jpg" alt="Kadr 3" loading="lazy" decoding="async" data-editorial-fallback="vision" />');
    expect(htmlDup).not.toContain('class="about-still"');

    // Cleanup
    await env.DB.prepare("DELETE FROM site_profile WHERE id = 'main'").run();
  });
});
