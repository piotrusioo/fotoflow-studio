import type { SiteProfile } from "../db";
import {
  escapeHtml,
  instagramHref,
  phoneHref,
  safeAssetUrl,
  SHARED_FONTS_HEAD,
  SHARED_TOKENS_CSS,
} from "./shared";

function safeExternalUrl(raw: string | null | undefined): string {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (s.startsWith("https://") || s.startsWith("http://")) return s;
  return "";
}

function safeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function renderPortfolioPage(profile: SiteProfile, galleryPathPrefix = "/g/"): string {
  const portfolioItems = (Array.isArray(profile.portfolio) ? profile.portfolio : []).map((item) => ({
    ...item,
    image_url: safeAssetUrl(item.image_url),
  }));
  const packageItems = Array.isArray(profile.packages) ? profile.packages : [];
  const categoryNames = Array.from(
    new Set(portfolioItems.map((item) => item.category).filter(Boolean))
  );
  const categories = [
    { name: "Wszystkie", count: portfolioItems.length },
    ...categoryNames.map((name) => ({
      name,
      count: portfolioItems.filter((item) => item.category === name).length,
    })),
  ];

  const portfolioJson = safeInlineJson(portfolioItems);
  const galleryPrefixJson = safeInlineJson(galleryPathPrefix);

  const studioInitial = escapeHtml(profile.brand_initial || "M");
  const studioName = escapeHtml(profile.studio_name);
  const studioInitialJson = safeInlineJson(profile.brand_initial || "M");
  const studioNameJson = safeInlineJson(profile.studio_name || "Moje Studio Fotografia");
  const heroTitleHtml = studioName.replace(/\s+Fotografia$/i, " <em>Fotografia</em>");
  const rawTaglineClean = String(profile.tagline || "").trim().replace(/\.+$/, "");
  const tagline = escapeHtml(rawTaglineClean);
  const heroLeadText = tagline
    ? `${tagline}. Ciepłe, ponadczasowe reportaże ślubne, plenery, uroczystości rodzinne oraz sesje portretowe.`
    : "Ciepłe, ponadczasowe reportaże ślubne, plenery, uroczystości rodzinne oraz sesje portretowe.";
  const metaDesc = tagline
    ? `${studioName} — ${tagline}. Śluby, sesje narzeczeńskie, uroczystości rodzinne i sesje portretowe.`
    : `${studioName} — Śluby, sesje narzeczeńskie, uroczystości rodzinne i sesje portretowe.`;
  const rawLocation = String(profile.location || "").trim();
  const location = escapeHtml(rawLocation);
  const bio = escapeHtml(profile.bio);
  const rawPhone = String(profile.phone || "").trim();
  const phone = escapeHtml(rawPhone);
  const phoneUrl = escapeHtml(phoneHref(rawPhone));
  const rawEmail = String(profile.email || "").trim();
  const email = escapeHtml(rawEmail);
  const rawIg = String(profile.instagram || "").trim();
  const ig = escapeHtml(rawIg);
  const igUrl = escapeHtml(instagramHref(rawIg));
  const fbHref = escapeHtml(safeExternalUrl(profile.facebook_url));
  const rawHeroUrl = safeAssetUrl(profile.hero_photo_url);
  const heroUrl = escapeHtml(rawHeroUrl);
  const logoLightUrl = escapeHtml(safeAssetUrl(profile.logo_light_url));
  const logoDarkUrl = escapeHtml(safeAssetUrl(profile.logo_dark_url));
  const hasAnyLogo = Boolean(logoLightUrl || logoDarkUrl);

  // Pick curated dynamic editorial frames from portfolio items (strictly sanitized, deduplicated URLs)
  const seenEditorialUrls = new Set<string>();
  const uniquePhotoItems = portfolioItems
    .map((item) => ({
      item,
      url: safeAssetUrl(item.image_url),
    }))
    .filter((entry) => {
      if (!entry.url || seenEditorialUrls.has(entry.url)) return false;
      seenEditorialUrls.add(entry.url);
      return true;
    });
  const nonHeroPhotoItems = rawHeroUrl
    ? uniquePhotoItems.filter((entry) => entry.url !== rawHeroUrl)
    : uniquePhotoItems;
  const editorialPool = nonHeroPhotoItems.length >= 2 ? nonHeroPhotoItems : uniquePhotoItems;
  const visionEntry =
    editorialPool.length >= 2
      ? editorialPool[editorialPool.length - 1]
      : editorialPool[0] || null;
  const aboutEntry =
    editorialPool.length >= 3
      ? editorialPool[Math.floor(editorialPool.length / 2)]
      : null;

  const pkgCountClass =
    packageItems.length === 1
      ? " pkg-count-1"
      : packageItems.length === 2
        ? " pkg-count-2"
        : packageItems.length === 4
          ? " pkg-count-4"
          : "";
  const currentYear = new Date().getFullYear();

  return `<!DOCTYPE html>
<html lang="pl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${studioName} — Fotografia ślubna i plenerowa</title>
  <meta name="description" content="${metaDesc}" />
  ${SHARED_FONTS_HEAD}
  <style>
    ${SHARED_TOKENS_CSS}

    :root {
      --parchment: #f5f1ea;
      --parchment-deep: #ece5da;
      --cotton: #fbf9f5;
      --espresso: #1c1916;
      --espresso-deep: #141210;
      --espresso-soft: #282420;
      --ink-main: #211e1b;
      --ink-muted: #655d54;
      --ink-subtle: #92897e;
      --bronze: #8e724d;
      --bronze-soft: #bfa27a;
      --sand: #e3d3ba;
      --rule: rgba(33, 30, 27, 0.11);
      --rule-strong: rgba(33, 30, 27, 0.22);
      --rule-light: rgba(251, 249, 245, 0.16);
      --ease-cinema: cubic-bezier(0.22, 1, 0.36, 1);
      --container: 1380px;
    }

    body {
      background: var(--parchment);
      color: var(--ink-main);
      overflow-x: hidden;
      position: relative;
    }

    /* Ultra-subtle analog fine-art paper texture (below overlays and lightbox) */
    body::before {
      content: '';
      position: fixed;
      inset: 0;
      z-index: 45;
      pointer-events: none;
      opacity: 0.028;
      background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 180 180' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='g'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.82' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23g)'/%3E%3C/svg%3E");
    }

    ::selection {
      background: rgba(191, 162, 122, 0.28);
      color: var(--ink-main);
    }

    a:focus-visible,
    button:focus-visible,
    input:focus-visible,
    textarea:focus-visible {
      outline: 2px solid var(--bronze-soft);
      outline-offset: 3px;
    }

    .sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      white-space: nowrap;
      border: 0;
    }

    .skip-link {
      position: fixed;
      top: -64px;
      left: 16px;
      z-index: 120;
      padding: 10px 18px;
      background: var(--espresso);
      color: var(--cotton);
      font-size: 11px;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      text-decoration: none;
      transition: top 180ms ease;
    }
    .skip-link:focus { top: 16px; }

    /* Delicate top reading hairline */
    .scroll-progress {
      position: fixed;
      top: 0;
      left: 0;
      height: 1.5px;
      width: 100%;
      z-index: 70;
      background: linear-gradient(90deg, var(--bronze-soft), var(--sand));
      transform: scaleX(0);
      transform-origin: left center;
      pointer-events: none;
      transition: transform 90ms linear;
    }

    /* =====================================================================
       EDITORIAL MINIMALIST NAVIGATION
       ===================================================================== */
    .nav {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      z-index: 50;
      height: 86px;
      padding: 0 clamp(22px, 5vw, 72px);
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      align-items: center;
      gap: 20px;
      color: var(--cotton);
      border-bottom: 1px solid rgba(251, 249, 245, 0.14);
      background: linear-gradient(to bottom, rgba(18, 16, 14, 0.58) 0%, rgba(18, 16, 14, 0.24) 60%, rgba(18, 16, 14, 0) 100%);
      transition: background 420ms var(--ease-cinema),
                  border-color 420ms var(--ease-cinema),
                  color 420ms var(--ease-cinema),
                  height 420ms var(--ease-cinema),
                  backdrop-filter 420ms var(--ease-cinema);
    }
    .nav.scrolled {
      height: 70px;
      background: rgba(245, 241, 234, 0.92);
      color: var(--ink-main);
      border-bottom-color: var(--rule);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
    }
    .nav-brand {
      justify-self: start;
      display: inline-flex;
      align-items: center;
      gap: 12px;
      text-decoration: none;
      font-size: 11px;
      font-weight: 500;
      letter-spacing: 0.24em;
      text-transform: uppercase;
      white-space: nowrap;
    }
    .brand-mark {
      width: 34px;
      height: 34px;
      border-radius: 50%;
      border: 1px solid rgba(227, 211, 186, 0.54);
      background: rgba(20, 18, 16, 0.28);
      color: var(--sand);
      font-family: var(--serif);
      font-size: 17px;
      font-weight: 400;
      letter-spacing: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      transition: background 280ms ease, color 280ms ease, border-color 280ms ease;
    }
    .nav.scrolled .brand-mark {
      background: var(--espresso);
      color: var(--sand);
      border-color: var(--espresso);
    }
    .nav-brand .brand-slot {
      display: inline-flex;
      align-items: center;
      gap: 12px;
    }
    .nav-brand .brand-on-light {
      display: none;
    }
    .nav.scrolled:not(.drawer-open) .nav-brand .brand-on-dark {
      display: none;
    }
    .nav.scrolled:not(.drawer-open) .nav-brand .brand-on-light {
      display: inline-flex;
    }
    .nav-logo {
      display: block;
      height: 56px;
      width: auto;
      max-width: min(230px, 36vw);
      object-fit: contain;
      object-position: left center;
      transition: height 420ms var(--ease-cinema), opacity 220ms ease;
    }
    .nav:not(.scrolled):not(.drawer-open) .brand-on-dark .nav-logo {
      filter: drop-shadow(0 1px 10px rgba(0, 0, 0, 0.28));
    }
    .nav.scrolled .nav-logo {
      height: 46px;
    }
    .nav-brand:hover .nav-logo {
      opacity: 0.82;
    }

    .nav-links {
      justify-self: center;
      display: flex;
      align-items: center;
      gap: clamp(24px, 3vw, 42px);
      font-size: 11px;
      font-weight: 400;
      letter-spacing: 0.18em;
      text-transform: uppercase;
    }
    .nav-links a {
      position: relative;
      text-decoration: none;
      padding: 6px 0;
      opacity: 0.88;
      transition: opacity 240ms ease;
    }
    .nav:not(.scrolled):not(.drawer-open) .nav-links a {
      text-shadow: 0 1px 10px rgba(0, 0, 0, 0.34);
    }
    .nav-links a::after {
      content: '';
      position: absolute;
      left: 0;
      right: 0;
      bottom: 1px;
      height: 1px;
      background: currentColor;
      transform: scaleX(0);
      transform-origin: right center;
      transition: transform 360ms var(--ease-cinema);
    }
    .nav-links a:hover,
    .nav-links a.active {
      opacity: 1;
    }
    .nav-links a:hover::after,
    .nav-links a.active::after {
      transform: scaleX(1);
      transform-origin: left center;
    }

    .nav-right {
      justify-self: end;
      display: flex;
      align-items: center;
      gap: 14px;
    }
    .nav-client-btn {
      padding: 9px 18px;
      border-radius: 0;
      border: 1px solid rgba(251, 249, 245, 0.42);
      background: transparent;
      color: var(--cotton);
      text-decoration: none;
      font-size: 10px;
      font-weight: 500;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      white-space: nowrap;
      transition: background 280ms var(--ease-cinema),
                  color 280ms var(--ease-cinema),
                  border-color 280ms var(--ease-cinema);
    }
    .nav.scrolled .nav-client-btn {
      color: var(--ink-main);
      border-color: var(--rule-strong);
    }
    .nav-client-btn:hover,
    .nav.scrolled .nav-client-btn:hover,
    .nav-client-btn.active,
    .nav.scrolled .nav-client-btn.active {
      background: var(--espresso);
      border-color: var(--espresso);
      color: var(--cotton);
    }
    .nav.drawer-open,
    .nav.scrolled.drawer-open {
      background: rgba(20, 18, 16, 0.96);
      color: var(--cotton);
      border-bottom-color: rgba(251, 249, 245, 0.12);
    }
    .nav.drawer-open .brand-mark,
    .nav.scrolled.drawer-open .brand-mark {
      background: rgba(251, 249, 245, 0.06);
      color: var(--sand);
      border-color: rgba(227, 211, 186, 0.5);
    }
    .nav.drawer-open .nav-client-btn,
    .nav.scrolled.drawer-open .nav-client-btn {
      display: none;
    }
    .nav.drawer-open .nav-toggle,
    .nav.scrolled.drawer-open .nav-toggle {
      border-color: rgba(251, 249, 245, 0.34);
      color: var(--cotton);
    }

    /* Mobile Menu Toggle */
    .nav-toggle {
      display: none;
      width: 40px;
      height: 40px;
      border: 1px solid rgba(251, 249, 245, 0.32);
      border-radius: 0;
      background: transparent;
      color: inherit;
      align-items: center;
      justify-content: center;
      flex-direction: column;
      gap: 6px;
      padding: 0;
      transition: border-color 220ms ease;
    }
    .nav.scrolled .nav-toggle {
      border-color: var(--rule-strong);
    }
    .nav-toggle span {
      display: block;
      width: 18px;
      height: 1px;
      background: currentColor;
      transition: transform 280ms var(--ease-cinema), opacity 200ms ease;
    }
    .nav-toggle[aria-expanded="true"] span:first-child {
      transform: translateY(3.5px) rotate(45deg);
    }
    .nav-toggle[aria-expanded="true"] span:last-child {
      transform: translateY(-3.5px) rotate(-45deg);
    }

    /* Fullscreen Editorial Mobile Drawer */
    .mobile-drawer {
      position: fixed;
      inset: 0;
      z-index: 48;
      background: rgba(20, 18, 16, 0.97);
      backdrop-filter: blur(18px);
      -webkit-backdrop-filter: blur(18px);
      color: var(--cotton);
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: 112px clamp(24px, 7vw, 48px) 38px;
      overflow-y: auto;
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transform: translateY(-8px);
      transition: opacity 380ms var(--ease-cinema), transform 380ms var(--ease-cinema), visibility 0s linear 380ms;
    }
    .mobile-drawer.open {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
      transform: translateY(0);
      transition: opacity 380ms var(--ease-cinema), transform 380ms var(--ease-cinema), visibility 0s linear 0s;
    }
    .mobile-drawer-links {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .mobile-drawer-links a {
      font-family: var(--serif);
      font-size: clamp(26px, 6.2vw, 38px);
      font-weight: 300;
      line-height: 1.2;
      text-decoration: none;
      color: var(--cotton);
      padding: 8px 0;
      border-bottom: 1px solid rgba(251, 249, 245, 0.08);
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      transition: color 220ms ease, padding-left 280ms var(--ease-cinema);
    }
    .mobile-drawer-links a span.idx {
      font-family: var(--serif);
      font-style: italic;
      font-size: 16px;
      letter-spacing: 0.08em;
      color: var(--bronze-soft);
    }
    .mobile-drawer-links a:hover {
      color: var(--sand);
      padding-left: 10px;
    }
    .mobile-drawer-foot {
      padding-top: 24px;
      border-top: 1px solid rgba(251, 249, 245, 0.14);
      font-size: 11px;
      letter-spacing: 0.2em;
      text-transform: uppercase;
      color: rgba(251, 249, 245, 0.62);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .drawer-logo {
      display: block;
      height: 54px;
      width: auto;
      max-width: min(230px, 72vw);
      object-fit: contain;
      object-position: left center;
      margin-bottom: 4px;
      opacity: 0.92;
    }

    /* =====================================================================
       CINEMATIC FULL-BLEED ALBUM HERO
       ===================================================================== */
    .hero {
      position: relative;
      min-height: 100svh;
      max-height: 1140px;
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
      padding: 140px clamp(22px, 5vw, 72px) clamp(42px, 6vh, 72px);
      background:
        radial-gradient(circle at 72% 24%, rgba(191, 162, 122, 0.22), transparent 46%),
        radial-gradient(circle at 20% 80%, rgba(142, 114, 77, 0.18), transparent 52%),
        linear-gradient(160deg, #2b2621 0%, #1a1714 54%, #12100e 100%);
      overflow: hidden;
      color: var(--cotton);
    }
    .hero-bg-img {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: cover;
      object-position: center 32%;
      filter: contrast(1.02) saturate(0.94);
      transform: scale(1.02);
      animation: heroBreath 28s ease-in-out infinite alternate;
      will-change: transform;
    }
    @keyframes heroBreath {
      from { transform: scale(1.015); }
      to { transform: scale(1.06); }
    }
    .hero-overlay {
      position: absolute;
      inset: 0;
      background:
        linear-gradient(
          to bottom,
          rgba(18, 16, 14, 0.44) 0%,
          rgba(18, 16, 14, 0.06) 24%,
          rgba(18, 16, 14, 0.12) 44%,
          rgba(16, 14, 12, 0.48) 62%,
          rgba(15, 13, 11, 0.76) 80%,
          rgba(14, 12, 10, 0.89) 100%
        );
      pointer-events: none;
    }

    .hero-shell {
      position: relative;
      z-index: 2;
      width: 100%;
      max-width: var(--container);
      margin: 0 auto;
    }
    .hero-top-meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding-bottom: 18px;
      margin-bottom: clamp(22px, 3vw, 34px);
      border-bottom: 1px solid rgba(251, 249, 245, 0.28);
      font-size: 10.5px;
      font-weight: 400;
      letter-spacing: 0.24em;
      text-transform: uppercase;
      color: rgba(251, 249, 245, 0.88);
      text-shadow: 0 1px 14px rgba(0, 0, 0, 0.56);
    }
    .hero-loc {
      display: inline-flex;
      align-items: center;
      gap: 12px;
      color: var(--sand);
    }
    .hero-loc::before {
      content: '';
      width: 24px;
      height: 1px;
      background: rgba(227, 211, 186, 0.72);
    }
    .hero-tagline-note {
      font-family: var(--serif);
      font-style: italic;
      font-size: 16px;
      letter-spacing: 0.04em;
      text-transform: none;
      color: rgba(251, 249, 245, 0.82);
    }

    .hero-inner {
      display: grid;
      grid-template-columns: minmax(0, 1.28fr) minmax(0, 0.78fr);
      gap: clamp(24px, 4.5vw, 72px);
      align-items: end;
    }
    .hero h1 {
      font-family: var(--serif);
      font-size: clamp(44px, 6.4vw, 94px);
      font-weight: 300;
      line-height: 0.94;
      letter-spacing: -0.01em;
      color: var(--cotton);
      overflow-wrap: break-word;
      text-shadow: 0 12px 42px rgba(0, 0, 0, 0.32);
    }
    .hero h1 em {
      font-style: italic;
      font-weight: 300;
      color: var(--sand);
    }

    .hero-side {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 24px;
      padding-bottom: 4px;
    }
    .hero-sub {
      font-size: clamp(14px, 1.15vw, 15.5px);
      font-weight: 300;
      color: rgba(251, 249, 245, 0.9);
      line-height: 1.76;
      max-width: 44ch;
      text-shadow: 0 1px 14px rgba(0, 0, 0, 0.45);
    }
    .hero-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 14px;
    }
    .btn-editorial-light {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      padding: 14px 28px;
      border-radius: 0;
      border: 1px solid rgba(245, 237, 224, 0.92);
      background: #f5ede0;
      color: var(--espresso-deep);
      text-decoration: none;
      font-size: 10.5px;
      font-weight: 500;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      transition: background 260ms var(--ease-cinema),
                  border-color 260ms var(--ease-cinema),
                  transform 260ms var(--ease-cinema);
    }
    .btn-editorial-light:hover {
      background: var(--cotton);
      border-color: var(--cotton);
      transform: translateY(-1px);
    }
    .btn-outline-light {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      padding: 14px 26px;
      border-radius: 0;
      border: 1px solid rgba(251, 249, 245, 0.42);
      background: rgba(20, 18, 16, 0.22);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      color: var(--cotton);
      text-decoration: none;
      font-size: 10.5px;
      font-weight: 400;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      transition: border-color 260ms ease, color 260ms ease, background 260ms ease;
    }
    .btn-outline-light:hover {
      border-color: var(--sand);
      color: var(--sand);
      background: rgba(20, 18, 16, 0.44);
    }
    .hero-footer-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      width: 100%;
    }
    .hero-client-link {
      font-size: 10.5px;
      font-weight: 400;
      letter-spacing: 0.2em;
      text-transform: uppercase;
      color: rgba(251, 249, 245, 0.78);
      text-decoration: none;
      padding: 4px 0;
      border-bottom: 1px solid rgba(227, 211, 186, 0.45);
      transition: color 220ms ease, border-color 220ms ease;
    }
    .hero-client-link:hover {
      color: var(--sand);
      border-bottom-color: var(--sand);
    }
    .hero-scroll-cue {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      font-size: 10px;
      letter-spacing: 0.24em;
      text-transform: uppercase;
      color: rgba(251, 249, 245, 0.56);
      text-decoration: none;
      transition: color 220ms ease;
    }
    .hero-scroll-cue::after {
      content: '';
      width: 28px;
      height: 1px;
      background: currentColor;
    }
    .hero-scroll-cue:hover {
      color: var(--sand);
    }

    /* =====================================================================
       SHARED EDITORIAL SECTION GRAMMAR (01/ .. 07/)
       ===================================================================== */
    .section {
      padding: clamp(82px, 9.5vw, 144px) clamp(22px, 5vw, 72px);
      max-width: calc(var(--container) + clamp(44px, 10vw, 144px));
      margin: 0 auto;
    }
    #wizja,
    #portfolio,
    #o-mnie,
    #doswiadczenie,
    #oferta,
    #strefa-klienta,
    #kontakt {
      scroll-margin-top: 70px;
    }
    .band-linen {
      background: var(--parchment-deep);
      border-top: 1px solid var(--rule);
      border-bottom: 1px solid var(--rule);
    }
    .band-cotton {
      background: var(--cotton);
      border-top: 1px solid var(--rule);
      border-bottom: 1px solid var(--rule);
    }

    /* Minimalist slash-numbered section kicker (01/ Label) */
    .sec-eyebrow {
      display: inline-flex;
      align-items: baseline;
      gap: 10px;
      margin-bottom: 18px;
    }
    .sec-num {
      font-family: var(--serif);
      font-style: italic;
      font-size: 18px;
      font-weight: 400;
      color: var(--bronze);
      letter-spacing: 0.02em;
    }
    .sec-label {
      font-size: 10.5px;
      font-weight: 500;
      letter-spacing: 0.24em;
      text-transform: uppercase;
      color: var(--ink-muted);
    }

    .sec-title {
      font-family: var(--serif);
      font-size: clamp(40px, 5.2vw, 68px);
      font-weight: 300;
      line-height: 0.99;
      letter-spacing: -0.01em;
      color: var(--ink-main);
    }
    .sec-title em {
      font-style: italic;
      font-weight: 300;
      color: var(--bronze);
    }
    .sec-desc {
      font-size: 15px;
      font-weight: 300;
      color: var(--ink-muted);
      line-height: 1.82;
      max-width: 48ch;
    }

    .sec-head-editorial {
      display: grid;
      grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
      gap: clamp(20px, 4.5vw, 68px);
      align-items: end;
      padding-bottom: clamp(30px, 4vw, 48px);
      margin-bottom: clamp(38px, 5vw, 64px);
      border-bottom: 1px solid var(--rule);
    }

    /* =====================================================================
       01/ VISION — INTIMATE EDITORIAL OPENING SPREAD
       ===================================================================== */
    .vision-grid {
      display: grid;
      grid-template-columns: minmax(0, 0.82fr) minmax(0, 1.18fr);
      gap: clamp(36px, 6.5vw, 104px);
      align-items: center;
    }
    .vision-vignette {
      position: relative;
      padding: 16px;
      border: 1px solid var(--rule);
      background: var(--cotton);
    }
    /* Delicate album-corner hairlines */
    .vision-vignette::before,
    .vision-vignette::after {
      content: '';
      position: absolute;
      width: 18px;
      height: 18px;
      pointer-events: none;
    }
    .vision-vignette::before {
      top: -1px;
      left: -1px;
      border-top: 1.5px solid var(--bronze);
      border-left: 1.5px solid var(--bronze);
    }
    .vision-vignette::after {
      bottom: -1px;
      right: -1px;
      border-bottom: 1.5px solid var(--bronze);
      border-right: 1.5px solid var(--bronze);
    }
    .vision-photo-wrap {
      display: block;
      position: relative;
      aspect-ratio: 4 / 5;
      overflow: hidden;
      background: var(--parchment-deep);
      text-decoration: none;
    }
    .vision-photo-wrap img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      object-position: center 24%;
      transition: transform 1100ms var(--ease-cinema);
    }
    .vision-photo-wrap:hover img {
      transform: scale(1.035);
    }
    .vision-monogram-plate {
      aspect-ratio: 4 / 5;
      background:
        radial-gradient(circle at 30% 25%, rgba(191, 162, 122, 0.24), transparent 55%),
        var(--espresso);
      color: var(--sand);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 14px;
      padding: 32px;
      text-align: center;
    }
    .vision-monogram {
      font-family: var(--serif);
      font-size: clamp(68px, 7vw, 96px);
      font-weight: 300;
      font-style: italic;
      line-height: 1;
      color: var(--sand);
    }
    .vision-monogram-sub {
      font-size: 10px;
      letter-spacing: 0.28em;
      text-transform: uppercase;
      color: rgba(251, 249, 245, 0.64);
    }
    .vision-caption {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      padding-top: 14px;
      font-size: 10.5px;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: var(--ink-subtle);
    }
    .vision-caption em {
      font-family: var(--serif);
      font-style: italic;
      font-size: 15px;
      letter-spacing: 0.02em;
      text-transform: none;
      color: var(--ink-main);
    }

    .vision-statement {
      font-family: var(--serif);
      font-size: clamp(30px, 3.6vw, 48px);
      font-weight: 300;
      line-height: 1.22;
      color: var(--ink-main);
      margin-bottom: 36px;
    }
    .vision-statement em {
      font-style: italic;
      color: var(--bronze);
    }
    .vision-tenets {
      border-top: 1px solid var(--rule-strong);
    }
    .tenet-row {
      display: grid;
      grid-template-columns: 44px minmax(0, 180px) minmax(0, 1fr);
      gap: 12px 22px;
      align-items: baseline;
      padding: 20px 0;
      border-bottom: 1px solid var(--rule);
    }
    .tenet-idx {
      font-family: var(--serif);
      font-style: italic;
      font-size: 18px;
      color: var(--bronze);
    }
    .tenet-title {
      font-family: var(--serif);
      font-size: 22px;
      font-weight: 400;
      color: var(--ink-main);
      line-height: 1.2;
    }
    .tenet-desc {
      font-size: 13.5px;
      font-weight: 300;
      line-height: 1.72;
      color: var(--ink-muted);
    }

    /* =====================================================================
       02/ PORTFOLIO — ASYMMETRIC EDITORIAL BOOK SPREADS
       ===================================================================== */
    .pf-toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 18px;
      margin-bottom: clamp(40px, 5vw, 64px);
    }
    .pf-tabs {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: clamp(18px, 2.6vw, 38px);
    }
    .pf-tab {
      position: relative;
      padding: 10px 0;
      border: none;
      background: transparent;
      color: var(--ink-muted);
      font-size: 11px;
      font-weight: 400;
      letter-spacing: 0.2em;
      text-transform: uppercase;
      display: inline-flex;
      align-items: baseline;
      gap: 7px;
      transition: color 240ms ease;
    }
    .pf-tab-count {
      font-family: var(--serif);
      font-style: italic;
      font-size: 14px;
      letter-spacing: 0;
      color: var(--ink-subtle);
      transition: color 240ms ease;
    }
    .pf-tab::after {
      content: '';
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      height: 1px;
      background: var(--ink-main);
      transform: scaleX(0);
      transform-origin: left center;
      transition: transform 340ms var(--ease-cinema);
    }
    .pf-tab:hover,
    .pf-tab.active {
      color: var(--ink-main);
    }
    .pf-tab.active .pf-tab-count {
      color: var(--bronze);
    }
    .pf-tab.active::after {
      transform: scaleX(1);
    }
    .pf-count-note {
      font-family: var(--serif);
      font-style: italic;
      font-size: 15px;
      color: var(--ink-subtle);
    }

    /* 12-column editorial magazine rhythm on desktop */
    .pf-grid {
      display: grid;
      grid-template-columns: repeat(12, minmax(0, 1fr));
      column-gap: clamp(24px, 3.6vw, 56px);
      row-gap: clamp(56px, 6.5vw, 96px);
      align-items: start;
      transition: opacity 240ms ease;
    }
    .pf-grid.switching {
      opacity: 0.22;
    }
    .pf-grid.cols-1 {
      grid-template-columns: minmax(0, 680px);
      justify-content: center;
    }
    .pf-grid.cols-2 {
      grid-template-columns: repeat(2, minmax(0, 560px));
      justify-content: center;
    }
    .pf-grid.cols-1 .pf-card,
    .pf-grid.cols-2 .pf-card {
      grid-column: auto;
      margin-top: 0;
    }

    /* Editorial asymmetric cadence for 3+ photographs (inspired by print lookbooks) */
    @media (min-width: 961px) {
      .pf-grid.editorial-rhythm .pf-card:nth-child(5n + 1) {
        grid-column: 1 / span 7;
      }
      .pf-grid.editorial-rhythm .pf-card:nth-child(5n + 2) {
        grid-column: 8 / span 5;
        margin-top: clamp(48px, 6vw, 88px);
      }
      .pf-grid.editorial-rhythm .pf-card:nth-child(5n + 3) {
        grid-column: 1 / span 5;
        margin-top: clamp(24px, 3vw, 44px);
      }
      .pf-grid.editorial-rhythm .pf-card:nth-child(5n + 4) {
        grid-column: 6 / span 7;
      }
      .pf-grid.editorial-rhythm .pf-card:nth-child(5n + 5) {
        grid-column: 2 / span 10;
      }
      .pf-grid.editorial-rhythm .pf-card:nth-child(5n + 5) .pf-frame {
        aspect-ratio: 16 / 10;
        max-height: 76vh;
      }
      .pf-grid.editorial-rhythm .pf-card.is-portrait:nth-child(5n + 5),
      .pf-grid.editorial-rhythm .pf-card.tall:not(.is-landscape):nth-child(5n + 5) {
        grid-column: 4 / span 6;
      }
      .pf-grid.editorial-rhythm .pf-card.is-portrait:nth-child(5n + 5) .pf-frame,
      .pf-grid.editorial-rhythm .pf-card.tall:not(.is-landscape):nth-child(5n + 5) .pf-frame {
        aspect-ratio: 4 / 5;
        max-height: 78vh;
      }
      /* When count % 5 === 3 (e.g. 3, 8, 13), center the trailing card as a wide feature */
      .pf-grid.editorial-rhythm.tail-wide .pf-card:last-child {
        grid-column: 2 / span 10;
        margin-top: 0;
      }
      .pf-grid.editorial-rhythm.tail-wide .pf-card:last-child .pf-frame {
        aspect-ratio: 16 / 10;
        max-height: 76vh;
      }
      .pf-grid.editorial-rhythm.tail-wide .pf-card.is-portrait:last-child,
      .pf-grid.editorial-rhythm.tail-wide .pf-card.tall:not(.is-landscape):last-child {
        grid-column: 4 / span 6;
      }
      .pf-grid.editorial-rhythm.tail-wide .pf-card.is-portrait:last-child .pf-frame,
      .pf-grid.editorial-rhythm.tail-wide .pf-card.tall:not(.is-landscape):last-child .pf-frame {
        aspect-ratio: 4 / 5;
        max-height: 78vh;
      }
      /* When count % 5 === 1 (e.g. 6, 11), pair the final two cards evenly so there is never an orphan */
      .pf-grid.editorial-rhythm.tail-pair .pf-card:nth-last-child(2) {
        grid-column: 1 / span 6;
        margin-top: 0;
      }
      .pf-grid.editorial-rhythm.tail-pair .pf-card:nth-last-child(2) .pf-frame {
        aspect-ratio: 4 / 5;
        max-height: none;
      }
      .pf-grid.editorial-rhythm.tail-pair .pf-card.landscape:nth-last-child(2) .pf-frame,
      .pf-grid.editorial-rhythm.tail-pair .pf-card.is-landscape:nth-last-child(2) .pf-frame {
        aspect-ratio: 4 / 3;
        max-height: none;
      }
      .pf-grid.editorial-rhythm.tail-pair .pf-card:last-child {
        grid-column: 7 / span 6;
        margin-top: clamp(28px, 3.6vw, 52px);
      }
    }

    .pf-card {
      cursor: pointer;
      display: flex;
      flex-direction: column;
      background: transparent;
      transition: opacity 420ms var(--ease-cinema);
    }
    .pf-frame {
      position: relative;
      width: 100%;
      overflow: hidden;
      background: var(--parchment-deep);
      aspect-ratio: 4 / 5;
    }
    .pf-card.tall .pf-frame { aspect-ratio: 3 / 4; }
    .pf-card.landscape .pf-frame { aspect-ratio: 4 / 3; }
    .pf-card.is-landscape .pf-frame { aspect-ratio: 4 / 3; }
    .pf-card.is-portrait .pf-frame { aspect-ratio: 4 / 5; }

    .pf-frame img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      object-position: center 22%;
      transition: transform 1100ms var(--ease-cinema), filter 600ms ease;
      will-change: transform;
    }
    .pf-card:hover .pf-frame img,
    .pf-card:focus-visible .pf-frame img {
      transform: scale(1.036);
    }
    .pf-hover-cue {
      position: absolute;
      right: 16px;
      bottom: 16px;
      padding: 8px 14px;
      background: rgba(20, 18, 16, 0.72);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      color: var(--cotton);
      font-size: 9.5px;
      font-weight: 400;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      opacity: 0;
      transform: translateY(6px);
      transition: opacity 340ms var(--ease-cinema), transform 340ms var(--ease-cinema);
      pointer-events: none;
    }
    .pf-card:hover .pf-hover-cue,
    .pf-card:focus-visible .pf-hover-cue {
      opacity: 1;
      transform: translateY(0);
    }
    .pf-art {
      width: 100%;
      height: 100%;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: 28px;
      position: relative;
      transition: transform 1000ms var(--ease-cinema);
    }
    .pf-card:hover .pf-art {
      transform: scale(1.028);
    }
    .pf-art-badge {
      align-self: flex-start;
      padding: 5px 12px;
      background: rgba(251, 249, 245, 0.9);
      color: var(--ink-main);
      font-size: 9.5px;
      letter-spacing: 0.2em;
      text-transform: uppercase;
      font-weight: 500;
    }

    /* Fine-Art Monograph Caption Under Each Plate */
    .pf-meta {
      padding-top: 18px;
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 16px;
      border-bottom: 1px solid var(--rule);
      padding-bottom: 16px;
    }
    .pf-meta-left {
      min-width: 0;
    }
    .pf-meta-top {
      display: flex;
      align-items: baseline;
      gap: 10px;
      margin-bottom: 6px;
    }
    .pf-index {
      font-family: var(--serif);
      font-style: italic;
      font-size: 15px;
      color: var(--bronze);
    }
    .pf-cat {
      font-size: 9.5px;
      font-weight: 500;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      color: var(--ink-subtle);
    }
    .pf-caption-title {
      font-family: var(--serif);
      font-size: clamp(24px, 2.3vw, 31px);
      font-weight: 400;
      line-height: 1.14;
      color: var(--ink-main);
      transition: color 240ms ease;
    }
    .pf-card:hover .pf-caption-title {
      color: var(--bronze);
    }
    .pf-caption-loc {
      font-size: 10.5px;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: var(--ink-muted);
      text-align: right;
      flex-shrink: 0;
      max-width: 44%;
    }
    .pf-empty {
      grid-column: 1 / -1;
      text-align: center;
      padding: 68px 24px;
      border: 1px solid var(--rule);
      background: var(--cotton);
      font-family: var(--serif);
      font-size: 26px;
      font-style: italic;
      color: var(--ink-muted);
    }

    /* =====================================================================
       03/ ABOUT — PERSONAL EDITORIAL MONOGRAPH SPREAD
       ===================================================================== */
    .about-grid {
      display: grid;
      grid-template-columns: minmax(0, 0.94fr) minmax(0, 1.06fr);
      gap: clamp(36px, 6.5vw, 96px);
      align-items: start;
    }
    .about-visual-col {
      display: flex;
      flex-direction: column;
      gap: 24px;
    }
    .about-plaque {
      background: var(--espresso);
      color: var(--cotton);
      padding: clamp(40px, 5vw, 64px) clamp(28px, 4vw, 52px);
      position: relative;
      overflow: hidden;
      min-height: 360px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .about-plaque::before {
      content: '';
      position: absolute;
      inset: 14px;
      border: 1px solid rgba(227, 211, 186, 0.18);
      pointer-events: none;
    }
    .about-plaque::after {
      content: '';
      position: absolute;
      inset: 0;
      background: radial-gradient(circle at 86% 12%, rgba(191, 162, 122, 0.2), transparent 52%);
      pointer-events: none;
    }
    .about-quote-rule {
      position: relative;
      z-index: 1;
      width: 34px;
      height: 1px;
      background: var(--bronze-soft);
      margin-bottom: 26px;
    }
    .about-quote {
      position: relative;
      z-index: 1;
      font-family: var(--serif);
      font-size: clamp(27px, 2.7vw, 38px);
      font-weight: 300;
      font-style: italic;
      line-height: 1.28;
      color: var(--cotton);
      margin-bottom: 36px;
    }
    .about-meta {
      position: relative;
      z-index: 1;
      padding-top: 20px;
      border-top: 1px solid rgba(251, 249, 245, 0.14);
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .about-meta-studio {
      font-size: 11px;
      font-weight: 500;
      letter-spacing: 0.24em;
      text-transform: uppercase;
      color: var(--sand);
    }
    .about-meta-loc {
      font-size: 11px;
      letter-spacing: 0.14em;
      color: rgba(251, 249, 245, 0.62);
    }
    .about-still {
      position: relative;
      overflow: hidden;
      background: var(--cotton);
      padding: 12px;
      border: 1px solid var(--rule);
    }
    .about-still img {
      width: 100%;
      aspect-ratio: 16 / 10;
      object-fit: cover;
      object-position: center 30%;
    }

    .about-copy {
      padding-top: 8px;
    }
    .about-copy .sec-title {
      margin-bottom: 28px;
    }
    .about-lead {
      font-size: 16.5px;
      font-weight: 300;
      line-height: 1.88;
      color: var(--ink-main);
      margin-bottom: 20px;
      max-width: 52ch;
    }
    .about-secondary {
      font-size: 14.5px;
      font-weight: 300;
      line-height: 1.82;
      color: var(--ink-muted);
      margin-bottom: 38px;
      max-width: 52ch;
    }
    .spec-index {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0 32px;
      border-top: 1px solid var(--rule-strong);
    }
    .spec-item {
      padding: 14px 0;
      border-bottom: 1px solid var(--rule);
      font-size: 11px;
      font-weight: 400;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: var(--ink-main);
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .spec-item::before {
      content: '';
      width: 10px;
      height: 1px;
      background: var(--bronze);
      flex-shrink: 0;
    }

    /* =====================================================================
       04/ EXPERIENCE — CALM EDITORIAL CLIENT JOURNEY (01/ .. 04/)
       ===================================================================== */
    .journey-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: clamp(22px, 3vw, 40px);
    }
    .journey-step {
      padding-top: 24px;
      border-top: 1px solid var(--rule-strong);
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .journey-num {
      font-family: var(--serif);
      font-style: italic;
      font-size: 32px;
      font-weight: 300;
      line-height: 1;
      color: var(--bronze);
    }
    .journey-step h3 {
      font-family: var(--serif);
      font-size: 26px;
      font-weight: 400;
      line-height: 1.15;
      color: var(--ink-main);
    }
    .journey-step p {
      font-size: 13.5px;
      font-weight: 300;
      line-height: 1.76;
      color: var(--ink-muted);
    }

    /* =====================================================================
       05/ INVESTMENT & COLLECTIONS — FINE-ART PAPER FOLIOS
       ===================================================================== */
    .pkg-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: clamp(20px, 2.8vw, 34px);
      align-items: stretch;
    }
    .pkg-grid.pkg-count-1 {
      grid-template-columns: minmax(0, 580px);
      justify-content: center;
    }
    .pkg-grid.pkg-count-2,
    .pkg-grid.pkg-count-4 {
      grid-template-columns: repeat(2, minmax(0, 520px));
      justify-content: center;
    }
    .pkg-card {
      background: var(--cotton);
      border: 1px solid var(--rule);
      padding: clamp(36px, 4.2vw, 50px) clamp(26px, 3.2vw, 38px);
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      position: relative;
      transition: transform 400ms var(--ease-cinema), border-color 300ms ease;
    }
    .pkg-card:hover {
      transform: translateY(-4px);
      border-color: var(--rule-strong);
    }
    .pkg-card.featured {
      background: var(--espresso);
      color: var(--cotton);
      border-color: rgba(191, 162, 122, 0.36);
    }
    .pkg-card.featured::before {
      content: '';
      position: absolute;
      inset: 10px;
      border: 1px solid rgba(227, 211, 186, 0.16);
      pointer-events: none;
    }
    .pkg-badge {
      font-size: 9.5px;
      font-weight: 500;
      letter-spacing: 0.24em;
      text-transform: uppercase;
      color: var(--bronze);
      margin-bottom: 14px;
    }
    .pkg-card.featured .pkg-badge {
      color: var(--sand);
    }
    .pkg-title {
      font-family: var(--serif);
      font-size: clamp(30px, 2.8vw, 38px);
      font-weight: 300;
      line-height: 1.08;
      margin-bottom: 12px;
    }
    .pkg-price {
      font-family: var(--serif);
      font-style: italic;
      font-size: 22px;
      font-weight: 400;
      color: var(--bronze);
      margin-bottom: 18px;
    }
    .pkg-card.featured .pkg-price {
      color: var(--sand);
    }
    .pkg-sub {
      font-size: 13.5px;
      font-weight: 300;
      color: var(--ink-muted);
      margin-bottom: 24px;
      line-height: 1.72;
    }
    .pkg-card.featured .pkg-sub {
      color: rgba(251, 249, 245, 0.72);
    }
    .pkg-list {
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: 12px;
      font-size: 13px;
      font-weight: 300;
      line-height: 1.62;
      color: var(--ink-main);
      margin-bottom: 36px;
      border-top: 1px solid var(--rule);
      padding-top: 22px;
    }
    .pkg-card.featured .pkg-list {
      color: rgba(251, 249, 245, 0.88);
      border-top-color: var(--rule-light);
    }
    .pkg-list li {
      position: relative;
      padding-left: 18px;
    }
    .pkg-list li::before {
      content: '';
      position: absolute;
      left: 0;
      top: 0.72em;
      width: 9px;
      height: 1px;
      background: var(--bronze-soft);
    }
    .pkg-cta {
      position: relative;
      z-index: 1;
      display: block;
      text-align: center;
      text-decoration: none;
      padding: 15px 20px;
      border: 1px solid var(--ink-main);
      color: var(--ink-main);
      font-size: 10.5px;
      font-weight: 500;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      transition: background 260ms var(--ease-cinema),
                  color 260ms var(--ease-cinema),
                  border-color 260ms var(--ease-cinema);
    }
    .pkg-cta:hover {
      background: var(--espresso);
      border-color: var(--espresso);
      color: var(--cotton);
    }
    .pkg-card.featured .pkg-cta {
      background: #f5ede0;
      border-color: #f5ede0;
      color: var(--espresso-deep);
    }
    .pkg-card.featured .pkg-cta:hover {
      background: var(--cotton);
      border-color: var(--cotton);
      color: var(--espresso-deep);
    }

    /* =====================================================================
       06/ CLIENT ZONE — HEIRLOOM ESPRESSO VAULT
       ===================================================================== */
    .client-zone {
      background:
        radial-gradient(circle at 22% 18%, rgba(191, 162, 122, 0.14), transparent 46%),
        radial-gradient(circle at 80% 84%, rgba(142, 114, 77, 0.12), transparent 48%),
        var(--espresso-deep);
      color: var(--cotton);
      padding: clamp(78px, 9vw, 124px) clamp(22px, 5vw, 72px);
    }
    .client-zone-inner {
      max-width: 840px;
      margin: 0 auto;
      text-align: center;
      padding: clamp(40px, 5.5vw, 68px) clamp(22px, 4.5vw, 60px);
      border: 1px solid rgba(227, 211, 186, 0.2);
      position: relative;
    }
    .client-zone-inner::before {
      content: '';
      position: absolute;
      inset: 10px;
      border: 1px solid rgba(227, 211, 186, 0.08);
      pointer-events: none;
    }
    .client-zone .sec-eyebrow {
      justify-content: center;
    }
    .client-zone .sec-num {
      color: var(--sand);
    }
    .client-zone .sec-label {
      color: rgba(251, 249, 245, 0.68);
    }
    .cz-brand-logo {
      display: block;
      height: 54px;
      width: auto;
      max-width: min(230px, 70vw);
      object-fit: contain;
      margin: 0 auto 24px;
      opacity: 0.92;
    }
    .client-zone .sec-title {
      color: var(--cotton);
      margin-bottom: 18px;
    }
    .client-zone .sec-title em {
      color: var(--sand);
    }
    .cz-desc {
      font-size: 14.5px;
      font-weight: 300;
      color: rgba(251, 249, 245, 0.74);
      line-height: 1.78;
      max-width: 52ch;
      margin: 0 auto;
    }
    .cz-desc strong {
      color: var(--cotton);
      font-weight: 500;
      white-space: nowrap;
    }
    .cz-form {
      position: relative;
      z-index: 1;
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      margin: 34px auto 0;
      max-width: 560px;
      border: 1px solid rgba(251, 249, 245, 0.24);
      background: rgba(255, 255, 255, 0.03);
      transition: border-color 240ms ease;
    }
    .cz-form:focus-within {
      border-color: var(--sand);
    }
    .cz-input {
      flex: 1 1 250px;
      height: 54px;
      padding: 0 20px;
      border: none;
      background: transparent;
      color: var(--cotton);
      font-family: inherit;
      font-size: 14px;
      font-weight: 300;
      outline: none;
    }
    .cz-input::placeholder {
      color: rgba(251, 249, 245, 0.42);
    }
    .cz-submit {
      height: 54px;
      padding: 0 28px;
      border: none;
      background: #f5ede0;
      color: var(--espresso-deep);
      font-size: 10.5px;
      font-weight: 500;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      transition: background 240ms ease;
      white-space: nowrap;
    }
    .cz-submit:hover {
      background: var(--cotton);
    }
    .cz-msg {
      margin-top: 14px;
      font-size: 13px;
      min-height: 20px;
      color: var(--sand);
    }
    .cz-trust {
      margin-top: 30px;
      padding-top: 22px;
      border-top: 1px solid rgba(251, 249, 245, 0.1);
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 10px 28px;
      font-size: 10px;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      color: rgba(251, 249, 245, 0.56);
    }

    /* =====================================================================
       07/ CONTACT — LOW-FRICTION EDITORIAL INQUIRY FOLIO
       ===================================================================== */
    .contact-grid {
      display: grid;
      grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
      gap: clamp(38px, 6.5vw, 96px);
      align-items: start;
    }
    .contact-intro .sec-title {
      margin-bottom: 20px;
    }
    .contact-intro .sec-desc {
      margin-bottom: 38px;
    }
    .contact-directory {
      border-top: 1px solid var(--rule-strong);
    }
    .contact-item {
      padding: 18px 0;
      border-bottom: 1px solid var(--rule);
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .contact-label {
      font-size: 9.5px;
      letter-spacing: 0.24em;
      text-transform: uppercase;
      color: var(--ink-subtle);
      font-weight: 500;
    }
    .contact-val {
      font-family: var(--serif);
      font-size: clamp(23px, 2.2vw, 29px);
      font-weight: 400;
      text-decoration: none;
      color: var(--ink-main);
      word-break: break-word;
      transition: color 220ms ease;
    }
    a.contact-val:hover {
      color: var(--bronze);
    }

    .contact-folio {
      background: var(--cotton);
      border: 1px solid var(--rule);
      padding: clamp(34px, 4.8vw, 56px) clamp(24px, 4.2vw, 52px);
      position: relative;
    }
    .folio-head {
      font-family: var(--serif);
      font-size: clamp(28px, 2.6vw, 34px);
      font-weight: 300;
      color: var(--ink-main);
      margin-bottom: 6px;
    }
    .folio-sub {
      font-size: 13.5px;
      font-weight: 300;
      color: var(--ink-muted);
      margin-bottom: 32px;
    }
    .field {
      margin-bottom: 24px;
    }
    .field label {
      display: block;
      font-size: 10px;
      font-weight: 500;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      color: var(--ink-subtle);
      margin-bottom: 6px;
    }
    .field input,
    .field textarea {
      width: 100%;
      padding: 12px 0 11px;
      border: none;
      border-bottom: 1px solid var(--rule-strong);
      border-radius: 0;
      background: transparent;
      font-family: inherit;
      font-size: 15px;
      font-weight: 300;
      color: var(--ink-main);
      outline: none;
      transition: border-color 240ms ease;
    }
    .field input::placeholder,
    .field textarea::placeholder {
      color: rgba(101, 93, 84, 0.5);
    }
    .field input:focus,
    .field textarea:focus {
      border-bottom-color: var(--bronze);
    }
    .field textarea {
      min-height: 116px;
      resize: vertical;
      line-height: 1.68;
    }
    .btn-dark {
      width: 100%;
      height: 54px;
      margin-top: 8px;
      border: 1px solid var(--espresso);
      background: var(--espresso);
      color: var(--cotton);
      font-size: 10.5px;
      font-weight: 500;
      letter-spacing: 0.24em;
      text-transform: uppercase;
      transition: background 260ms var(--ease-cinema), color 260ms var(--ease-cinema);
    }
    .btn-dark:hover:not(:disabled) {
      background: var(--espresso-soft);
      color: var(--sand);
    }
    .btn-dark:disabled {
      opacity: 0.65;
      cursor: wait;
    }
    .contact-status {
      margin-top: 14px;
      font-size: 13px;
      color: var(--bronze);
      min-height: 20px;
    }

    /* =====================================================================
       EDITORIAL COLOPHON FOOTER
       ===================================================================== */
    footer {
      border-top: 1px solid var(--rule);
      background: var(--parchment-deep);
      padding: clamp(48px, 6vw, 76px) clamp(22px, 5vw, 72px) 34px;
    }
    .footer-inner {
      max-width: var(--container);
      margin: 0 auto;
    }
    .footer-top {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 28px;
      padding-bottom: 34px;
      border-bottom: 1px solid var(--rule);
    }
    .footer-brand-wrap {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .footer-brand {
      display: inline-flex;
      align-items: center;
      gap: 12px;
      text-decoration: none;
      font-size: 11px;
      font-weight: 500;
      letter-spacing: 0.24em;
      text-transform: uppercase;
      color: var(--ink-main);
    }
    .footer-brand-mark {
      width: 30px;
      height: 30px;
      border-radius: 50%;
      background: var(--espresso);
      color: var(--sand);
      font-family: var(--serif);
      font-size: 15px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .footer-logo {
      display: block;
      height: 58px;
      width: auto;
      max-width: min(250px, 72vw);
      object-fit: contain;
      object-position: left center;
      transition: opacity 220ms ease;
    }
    .footer-brand:hover .footer-logo {
      opacity: 0.8;
    }
    .footer-tagline {
      font-family: var(--serif);
      font-style: italic;
      font-size: 17px;
      color: var(--ink-muted);
    }
    .footer-nav {
      display: flex;
      flex-wrap: wrap;
      gap: 14px 30px;
      font-size: 10.5px;
      font-weight: 400;
      letter-spacing: 0.2em;
      text-transform: uppercase;
      color: var(--ink-muted);
    }
    .footer-nav a {
      text-decoration: none;
      transition: color 220ms ease;
    }
    .footer-nav a:hover {
      color: var(--ink-main);
    }
    .footer-bottom {
      padding-top: 24px;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      font-size: 11px;
      letter-spacing: 0.06em;
      color: var(--ink-subtle);
    }

    /* =====================================================================
       FULLSCREEN MUSEUM LIGHTBOX
       ===================================================================== */
    .modal-bg {
      position: fixed;
      inset: 0;
      background: rgba(16, 14, 12, 0.96);
      backdrop-filter: blur(18px);
      -webkit-backdrop-filter: blur(18px);
      z-index: 90;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: clamp(16px, 2.5vw, 30px) clamp(18px, 4vw, 48px);
      color: var(--cotton);
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transition: opacity 340ms var(--ease-cinema), visibility 0s linear 340ms;
    }
    .modal-bg.open {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
      transition: opacity 340ms var(--ease-cinema), visibility 0s linear 0s;
    }
    .lb-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding-bottom: 12px;
      border-bottom: 1px solid rgba(251, 249, 245, 0.1);
    }
    .lb-meta-top {
      display: flex;
      align-items: center;
      gap: 16px;
      font-size: 10.5px;
      letter-spacing: 0.24em;
      text-transform: uppercase;
      color: rgba(251, 249, 245, 0.68);
    }
    .lb-counter {
      font-family: var(--serif);
      font-style: italic;
      font-size: 17px;
      letter-spacing: 0.08em;
      color: var(--sand);
    }
    .modal-close {
      width: 42px;
      height: 42px;
      border-radius: 50%;
      border: 1px solid rgba(251, 249, 245, 0.24);
      background: transparent;
      color: var(--cotton);
      font-size: 15px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: border-color 220ms ease, background 220ms ease, color 220ms ease;
    }
    .modal-close:hover {
      border-color: var(--sand);
      color: var(--sand);
      background: rgba(255, 255, 255, 0.06);
    }
    .lb-stage {
      flex: 1;
      min-height: 0;
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 18px 56px;
    }
    .lb-media {
      max-width: 100%;
      max-height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: opacity 240ms ease;
    }
    .lb-media img {
      max-height: 70vh;
      max-width: min(82vw, 1140px);
      width: auto;
      height: auto;
      object-fit: contain;
      box-shadow: 0 28px 90px rgba(0, 0, 0, 0.65);
    }
    .lb-media .pf-art {
      width: min(76vw, 680px);
      aspect-ratio: 4 / 3;
      max-height: 68vh;
    }
    .lb-nav {
      position: absolute;
      top: 50%;
      transform: translateY(-50%);
      width: 46px;
      height: 46px;
      border-radius: 50%;
      border: 1px solid rgba(251, 249, 245, 0.24);
      background: rgba(16, 14, 12, 0.56);
      color: var(--cotton);
      font-size: 20px;
      line-height: 1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: border-color 220ms ease, color 220ms ease, background 220ms ease;
    }
    .lb-nav:hover {
      border-color: var(--sand);
      color: var(--sand);
      background: rgba(16, 14, 12, 0.85);
    }
    .lb-prev { left: 0; }
    .lb-next { right: 0; }
    .lb-nav[hidden] { display: none; }

    .lb-bottom {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding-top: 14px;
      border-top: 1px solid rgba(251, 249, 245, 0.1);
    }
    .lb-title {
      font-family: var(--serif);
      font-size: clamp(24px, 3vw, 34px);
      font-weight: 300;
      line-height: 1.1;
      color: var(--cotton);
      margin-bottom: 3px;
    }
    .lb-loc {
      font-size: 11px;
      letter-spacing: 0.18em;
      text-transform: uppercase;
      color: rgba(251, 249, 245, 0.62);
    }

    /* Gentle Scroll Reveal */
    .js-ready .reveal {
      opacity: 0;
      transform: translateY(20px);
      transition: opacity 780ms var(--ease-cinema), transform 780ms var(--ease-cinema);
    }
    .js-ready .reveal.in-view {
      opacity: 1;
      transform: translateY(0);
    }

    @media (prefers-reduced-motion: reduce) {
      .hero-bg-img { animation: none; transform: none; }
      .js-ready .reveal { opacity: 1; transform: none; transition: none; }
      .pf-frame img, .pf-art, .pkg-card, .btn-editorial-light, .vision-photo-wrap img { transition: none; }
    }

    /* =====================================================================
       RESPONSIVE BREAKPOINTS
       ===================================================================== */
    @media (max-width: 1120px) {
      .journey-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      .pkg-grid,
      .pkg-grid.pkg-count-1,
      .pkg-grid.pkg-count-2,
      .pkg-grid.pkg-count-4 {
        grid-template-columns: 1fr;
        max-width: 620px;
        margin: 0 auto;
      }
    }

    @media (max-width: 960px) {
      .nav {
        grid-template-columns: 1fr auto;
      }
      .nav-links { display: none; }
      .nav-toggle { display: inline-flex; }
      .hero-inner,
      .sec-head-editorial,
      .vision-grid,
      .about-grid,
      .contact-grid {
        grid-template-columns: 1fr;
      }
      .vision-vignette {
        max-width: 480px;
      }
      .tenet-row {
        grid-template-columns: 36px 1fr;
      }
      .tenet-desc {
        grid-column: 2;
      }
      .about-plaque {
        min-height: 300px;
      }
      .pf-grid,
      .pf-grid.cols-2 {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        column-gap: 22px;
        row-gap: 44px;
      }
      .pf-grid.cols-1 {
        grid-template-columns: minmax(0, 560px);
        justify-content: center;
      }
      .pf-grid.tablet-odd .pf-card:last-child {
        grid-column: 1 / -1;
        width: min(100%, 540px);
        justify-self: center;
      }
      .pf-grid.tablet-odd .pf-card.is-landscape:last-child,
      .pf-grid.tablet-odd .pf-card.landscape:not(.is-portrait):last-child {
        width: min(100%, 660px);
      }
      .pf-meta {
        flex-direction: column;
        gap: 6px;
      }
      .pf-caption-loc {
        text-align: left;
        max-width: 100%;
      }
      .lb-stage {
        padding: 14px 44px;
      }
    }

    @media (max-width: 640px) {
      .nav {
        height: 68px;
      }
      .nav-brand {
        font-size: 10px;
        letter-spacing: 0.16em;
        gap: 10px;
      }
      .nav-brand .brand-slot {
        gap: 10px;
      }
      .nav-brand .brand-text {
        max-width: calc(100vw - 148px);
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .nav-logo,
      .nav.scrolled .nav-logo {
        height: 44px;
        max-width: min(200px, calc(100vw - 104px));
      }
      .nav-client-btn {
        display: none;
      }
      .hero {
        min-height: 100svh;
        padding-top: 108px;
        padding-bottom: 32px;
      }
      .hero-overlay {
        background:
          linear-gradient(
            to bottom,
            rgba(18, 16, 14, 0.46) 0%,
            rgba(18, 16, 14, 0.06) 22%,
            rgba(18, 16, 14, 0.18) 40%,
            rgba(16, 14, 12, 0.64) 62%,
            rgba(14, 12, 10, 0.92) 100%
          );
      }
      .hero-top-meta {
        flex-direction: column;
        align-items: flex-start;
        gap: 6px;
        padding-bottom: 14px;
        margin-bottom: 18px;
      }
      .hero-loc::before {
        display: none;
      }
      .hero-tagline-note {
        font-size: 14.5px;
      }
      .hero-side {
        gap: 18px;
      }
      .hero-sub {
        font-size: 13.5px;
        line-height: 1.66;
      }
      .hero-actions {
        width: 100%;
        gap: 10px;
      }
      .btn-editorial-light,
      .btn-outline-light {
        flex: 1 1 140px;
        padding: 13px 14px;
        font-size: 9.5px;
        letter-spacing: 0.16em;
      }
      .hero-scroll-cue {
        display: none;
      }
      .journey-grid,
      .spec-index {
        grid-template-columns: 1fr;
      }
      .pf-grid,
      .pf-grid.cols-1,
      .pf-grid.cols-2 {
        grid-template-columns: 1fr;
        row-gap: 44px;
      }
      .pf-grid.tablet-odd .pf-card:last-child,
      .pf-grid.tablet-odd .pf-card.is-landscape:last-child,
      .pf-grid.tablet-odd .pf-card.landscape:not(.is-portrait):last-child {
        grid-column: auto;
        width: 100%;
      }
      .cz-form {
        flex-direction: column;
      }
      .cz-submit {
        width: 100%;
      }
      .lb-stage {
        padding: 12px 0;
      }
      .lb-media img {
        max-width: 94vw;
        max-height: 62vh;
      }
      .lb-nav {
        width: 38px;
        height: 38px;
        font-size: 17px;
      }
      .lb-prev { left: 6px; }
      .lb-next { right: 6px; }
      .lb-bottom {
        flex-direction: column;
        align-items: stretch;
        gap: 12px;
      }
      .lb-bottom .btn-editorial-light {
        width: 100%;
        flex: 0 0 auto;
      }
    }

    @media (max-width: 420px) {
      .nav-logo,
      .nav.scrolled .nav-logo {
        height: 40px;
        max-width: min(180px, calc(100vw - 100px));
      }
      .hero {
        padding-top: 94px;
        padding-bottom: 24px;
      }
      .hero h1 {
        font-size: clamp(34px, 10vw, 44px);
        line-height: 1.0;
      }
      .hero-sub {
        font-size: 13px;
        line-height: 1.6;
      }
      .hero-client-link {
        display: inline-block;
        line-height: 1.45;
      }
    }
  </style>
</head>
<body>
  <a class="skip-link" href="#main-content">Przejdź do treści</a>
  <div class="scroll-progress" id="scroll-progress" aria-hidden="true"></div>

  <header class="nav" id="main-nav">
    ${
      hasAnyLogo
        ? `<a class="nav-brand has-logo" href="#top" aria-label="${studioName}">
      <span class="brand-slot brand-on-dark">
        ${
          logoLightUrl
            ? `<img class="nav-logo nav-logo-light" src="${logoLightUrl}" alt="${studioName}" decoding="async" data-logo-fallback="nav" />`
            : `<span class="brand-mark">${studioInitial}</span><span class="brand-text">${studioName}</span>`
        }
      </span>
      <span class="brand-slot brand-on-light">
        ${
          logoDarkUrl
            ? `<img class="nav-logo nav-logo-dark" src="${logoDarkUrl}" alt="${studioName}" decoding="async" data-logo-fallback="nav" />`
            : `<span class="brand-mark">${studioInitial}</span><span class="brand-text">${studioName}</span>`
        }
      </span>
    </a>`
        : `<a class="nav-brand" href="#top">
      <span class="brand-mark">${studioInitial}</span>
      <span class="brand-text">${studioName}</span>
    </a>`
    }
    <nav class="nav-links" aria-label="Nawigacja główna">
      <a href="#portfolio">Portfolio</a>
      <a href="#o-mnie">O mnie</a>
      <a href="#oferta">Oferta</a>
      <a href="#kontakt">Kontakt</a>
    </nav>
    <div class="nav-right">
      <a class="nav-client-btn" href="#strefa-klienta">Strefa Klienta</a>
      <button class="nav-toggle" id="nav-toggle" type="button" aria-label="Otwórz menu" aria-expanded="false" aria-controls="mobile-drawer">
        <span></span>
        <span></span>
      </button>
    </div>
  </header>

  <div class="mobile-drawer" id="mobile-drawer" role="dialog" aria-modal="true" aria-label="Menu nawigacji" aria-hidden="true" inert>
    <nav class="mobile-drawer-links" aria-label="Menu mobilne">
      <a href="#wizja"><span>Wizja</span><span class="idx">01/</span></a>
      <a href="#portfolio"><span>Portfolio</span><span class="idx">02/</span></a>
      <a href="#o-mnie"><span>O mnie</span><span class="idx">03/</span></a>
      <a href="#doswiadczenie"><span>Doświadczenie</span><span class="idx">04/</span></a>
      <a href="#oferta"><span>Oferta</span><span class="idx">05/</span></a>
      <a href="#strefa-klienta"><span>Strefa Klienta</span><span class="idx">06/</span></a>
      <a href="#kontakt"><span>Kontakt</span><span class="idx">07/</span></a>
    </nav>
    <div class="mobile-drawer-foot">
      ${
        logoLightUrl
          ? `<img class="drawer-logo" src="${logoLightUrl}" alt="${studioName}" loading="lazy" decoding="async" data-logo-fallback="drawer" />`
          : `<span>${studioName}</span>`
      }
      ${location ? `<span>${location}</span>` : ""}
    </div>
  </div>

  <main id="main-content">
    <!-- CINEMATIC FULL-BLEED HERO -->
    <section class="hero" id="top">
      ${heroUrl ? `<img class="hero-bg-img" src="${heroUrl}" alt="${studioName}" fetchpriority="high" data-hero-fallback="1" />` : ""}
      <div class="hero-overlay"></div>
      <div class="hero-shell">
        <div class="hero-top-meta">
          ${location ? `<span class="hero-loc">${location}</span>` : `<span class="hero-loc">Reportaż &amp; Plener</span>`}
          <span class="hero-tagline-note">Fotografia, która wraca do emocji tamtego dnia</span>
        </div>
        <div class="hero-inner">
          <div>
            <h1>${heroTitleHtml}</h1>
          </div>
          <div class="hero-side">
            <p class="hero-sub">${heroLeadText}</p>
            <div class="hero-actions">
              <a class="btn-editorial-light" href="#portfolio">Odkryj historie</a>
              <a class="btn-outline-light" href="#kontakt">Zapytaj o termin</a>
            </div>
            <div class="hero-footer-bar">
              <a class="hero-client-link" href="#strefa-klienta">Strefa Klienta · Prywatna galeria →</a>
              <a class="hero-scroll-cue" href="#wizja" aria-label="Przewiń niżej">Przewiń</a>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 01/ EDITORIAL VISION & APPROACH -->
    <section class="section" id="wizja" aria-label="Wizja i podejście studia">
      <div class="vision-grid">
        <div class="vision-vignette reveal">
          ${
            visionEntry
              ? `<a class="vision-photo-wrap" href="#portfolio" aria-label="Przejdź do portfolio">
            <img src="${escapeHtml(visionEntry.url)}" alt="${escapeHtml(visionEntry.item.title || studioName)}" loading="lazy" decoding="async" data-editorial-fallback="vision" />
          </a>
          <div class="vision-caption">
            <em>${escapeHtml(visionEntry.item.title)}</em>
            <span>${escapeHtml(visionEntry.item.category || "Portfolio")}</span>
          </div>`
              : `<div class="vision-monogram-plate">
            <span class="vision-monogram">${studioInitial}</span>
            <span class="vision-monogram-sub">${studioName}</span>
          </div>
          <div class="vision-caption">
            <em>Naturalne światło</em>
            <span>Archiwum wspomnień</span>
          </div>`
          }
        </div>

        <div class="reveal">
          <div class="sec-eyebrow"><span class="sec-num">01/</span><span class="sec-label">Wizja i uważność</span></div>
          <p class="vision-statement">
            Zamiast reżyserować idealne kadry, zatrzymuję <em>prawdziwą atmosferę</em> — czułe spojrzenia, drżenie głosu i ciszę pomiędzy chwilami.
          </p>
          <div class="vision-tenets">
            <div class="tenet-row">
              <span class="tenet-idx">i.</span>
              <div class="tenet-title">Ludzie przed detalami</div>
              <p class="tenet-desc">Najważniejsze są relacje, bliskość i emocje — detale stanowią tło dla Waszej historii, nigdy jej nie przysłaniają.</p>
            </div>
            <div class="tenet-row">
              <span class="tenet-idx">ii.</span>
              <div class="tenet-title">Uważna obserwacja</div>
              <p class="tenet-desc">Naturalne światło, spokojne kolory i dyskretna obecność pozwalają zachować autentyczność bez sztucznego pozowania.</p>
            </div>
            <div class="tenet-row">
              <span class="tenet-idx">iii.</span>
              <div class="tenet-title">Zaufanie i swoboda</div>
              <p class="tenet-desc">Gdy czujecie się bezpiecznie i bez pośpiechu, aparat znika — a na zdjęciach zostaje czysta prawda tamtego dnia.</p>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 02/ ASYMMETRIC EDITORIAL PORTFOLIO -->
    <div class="band-cotton">
      <section class="section" id="portfolio">
        <div class="sec-head-editorial reveal">
          <div>
            <div class="sec-eyebrow"><span class="sec-num">02/</span><span class="sec-label">Wybrane historie</span></div>
            <h2 class="sec-title">Portfolio <em>&amp;</em> Światło</h2>
          </div>
          <p class="sec-desc">Każdy reportaż i plener układam jak spójną, ponadczasową opowieść — w miękkim świetle, ciepłej tonacji i z przestrzenią na prawdziwe emocje.</p>
        </div>

        <div class="pf-toolbar reveal"${portfolioItems.length === 0 ? " hidden" : ""}>
          <div class="pf-tabs" id="pf-tabs" role="tablist" aria-label="Kategorie portfolio">
            ${categories
              .map(
                (cat, i) =>
                  `<button class="pf-tab${i === 0 ? " active" : ""}" type="button" role="tab" aria-selected="${i === 0 ? "true" : "false"}" aria-controls="pf-grid" tabindex="${i === 0 ? "0" : "-1"}" data-cat="${escapeHtml(cat.name)}"><span>${escapeHtml(cat.name)}</span><span class="pf-tab-count">${String(cat.count).padStart(2, "0")}</span></button>`
              )
              .join("")}
          </div>
          <div class="pf-count-note" id="pf-count-note">Kliknij kadr, aby obejrzeć go w pełnym formacie</div>
        </div>

        <div class="pf-grid" id="pf-grid" role="tabpanel" aria-label="Galeria portfolio"></div>
      </section>
    </div>

    <!-- 03/ ABOUT — PERSONAL MONOGRAPH -->
    <div class="band-linen">
      <section class="section" id="o-mnie">
        <div class="about-grid">
          <div class="about-visual-col reveal">
            <div class="about-plaque">
              <div>
                <div class="about-quote-rule" aria-hidden="true"></div>
                <blockquote class="about-quote">„Najpiękniejsze fotografie powstają wtedy, gdy zapominacie o aparacie i po prostu jesteście blisko siebie.”</blockquote>
              </div>
              <div class="about-meta">
                <span class="about-meta-studio">${studioName}</span>
                ${location ? `<span class="about-meta-loc">${location}</span>` : ""}
              </div>
            </div>
            ${
              aboutEntry
                ? `<div class="about-still">
              <img src="${escapeHtml(aboutEntry.url)}" alt="${escapeHtml(aboutEntry.item.title || studioName)}" loading="lazy" decoding="async" data-editorial-fallback="hide-parent" />
            </div>`
                : ""
            }
          </div>

          <div class="about-copy reveal">
            <div class="sec-eyebrow"><span class="sec-num">03/</span><span class="sec-label">O studiu</span></div>
            <h2 class="sec-title">Poznajmy się <em>bliżej</em></h2>
            <p class="about-lead">${bio}</p>
            <p class="about-secondary">Po każdej sesji otrzymujecie dostęp do prywatnej, eleganckiej galerii online na hasło — z wygodnym zaznaczaniem ulubionych kadrów serduszkiem i pobieraniem pełnej rozdzielczości sRGB bez utraty jakości.</p>
            <div class="spec-index">
              <span class="spec-item">Śluby &amp; Reportaże</span>
              <span class="spec-item">Sesje narzeczeńskie</span>
              <span class="spec-item">Plenery wyjazdowe</span>
              <span class="spec-item">Chrzty &amp; Komunie</span>
              <span class="spec-item">Sesje ciążowe &amp; rodzinne</span>
              <span class="spec-item">Portrety &amp; lifestyle</span>
            </div>
          </div>
        </div>
      </section>
    </div>

    <!-- 04/ EXPERIENCE & CLIENT JOURNEY -->
    <section class="section" id="doswiadczenie" aria-label="Jak przebiega współpraca">
      <div class="sec-head-editorial reveal">
        <div>
          <div class="sec-eyebrow"><span class="sec-num">04/</span><span class="sec-label">Doświadczenie</span></div>
          <h2 class="sec-title">Spokojnie, <em>krok po kroku</em></h2>
        </div>
        <p class="sec-desc">Od pierwszej wiadomości aż po moment, gdy otworzycie gotową galerię — dbam o jasną komunikację, komfort i brak pośpiechu na każdym etapie.</p>
      </div>
      <div class="journey-grid">
        <article class="journey-step reveal">
          <div class="journey-num">01/</div>
          <h3>Rozmowa</h3>
          <p>Poznaję Wasz termin, miejsce i marzenia — doradzam w sprawie światła, rytmu dnia oraz wyboru pleneru.</p>
        </article>
        <article class="journey-step reveal">
          <div class="journey-num">02/</div>
          <h3>Przygotowanie</h3>
          <p>Ustalamy spokojny, naturalny plan zdjęć bez sztywnych scenariuszy, tak abyście mieli czas dla siebie i bliskich.</p>
        </article>
        <article class="journey-step reveal">
          <div class="journey-num">03/</div>
          <h3>Dzień zdjęć</h3>
          <p>Towarzyszę dyskretnie, łapiąc prawdziwe gesty i ciepłe światło — subtelnie prowadzę tylko wtedy, gdy tego potrzebujecie.</p>
        </article>
        <article class="journey-step reveal">
          <div class="journey-num">04/</div>
          <h3>Prywatna galeria</h3>
          <p>Gotowe, autorsko opracowane fotografie trafiają do galerii na hasło z rozdziałami, serduszkami i paczką ZIP.</p>
        </article>
      </div>
    </section>

    <!-- 05/ INVESTMENT & COLLECTIONS -->
    <div class="band-cotton">
      <section class="section" id="oferta">
        <div class="sec-head-editorial reveal">
          <div>
            <div class="sec-eyebrow"><span class="sec-num">05/</span><span class="sec-label">Oferta &amp; Sesje</span></div>
            <h2 class="sec-title">Inwestycja we <em>wspomnienia</em></h2>
          </div>
          <p class="sec-desc">Każdą historię traktuję indywidualnie — napisz datę i miejsce Waszego wydarzenia, a przygotuję szczegółową ofertę oraz sprawdzę dostępność terminu.</p>
        </div>

        <div class="pkg-grid${pkgCountClass}">
          ${
            packageItems.length
              ? packageItems
                  .map(
                    (pkg) => `
            <article class="pkg-card${pkg.featured ? " featured" : ""} reveal">
              <div>
                <div class="pkg-badge">${escapeHtml(pkg.badge)}</div>
                <h3 class="pkg-title">${escapeHtml(pkg.title)}</h3>
                <div class="pkg-price">${escapeHtml(pkg.price)}</div>
                <p class="pkg-sub">${escapeHtml(pkg.subtitle)}</p>
                <ul class="pkg-list">
                  ${(Array.isArray(pkg.features) ? pkg.features : []).map((f) => `<li>${escapeHtml(f)}</li>`).join("")}
                </ul>
              </div>
              <a class="pkg-cta" href="#kontakt" data-pkg="${escapeHtml(pkg.title)}">Zapytaj o ofertę</a>
            </article>`
                  )
                  .join("")
              : `<div class="pf-empty">Oferta przygotowywana jest indywidualnie — zapytaj o szczegóły w sekcji Kontakt.</div>`
          }
        </div>
      </section>
    </div>

    <!-- 06/ CLIENT ZONE — PRIVATE GALLERY VAULT -->
    <section class="client-zone" id="strefa-klienta">
      <div class="client-zone-inner reveal">
        ${
          logoLightUrl
            ? `<img class="cz-brand-logo" src="${logoLightUrl}" alt="${studioName}" loading="lazy" decoding="async" data-logo-fallback="hide" />`
            : ""
        }
        <div class="sec-eyebrow"><span class="sec-num">06/</span><span class="sec-label">Strefa Klienta</span></div>
        <h2 class="sec-title">Otwórz swoją <em>prywatną galerię</em></h2>
        <p class="cz-desc">
          Wpisz nazwę lub kod swojej galerii otrzymany po sesji (np. <strong>sesja-plenerowa</strong>), aby obejrzeć zdjęcia, zaznaczyć ulubione serduszkiem i pobrać paczkę ZIP.
        </p>
        <form class="cz-form" id="client-zone-form">
          <label class="sr-only" for="cz-query">Kod lub nazwa galerii</label>
          <input class="cz-input" id="cz-query" type="text" placeholder="Kod lub nazwa galerii (np. sesja-plenerowa)" required autocomplete="off" />
          <button class="cz-submit" type="submit">Wejdź do galerii →</button>
        </form>
        <div class="cz-msg" id="cz-msg" role="status" aria-live="polite"></div>
        <div class="cz-trust">
          <span>Dostęp chroniony hasłem</span>
          <span>Pełna rozdzielczość sRGB</span>
          <span>Pobieranie ZIP jednym kliknięciem</span>
        </div>
      </div>
    </section>

    <!-- 07/ CONTACT & DATE INQUIRY -->
    <section class="section" id="kontakt">
      <div class="contact-grid">
        <div class="contact-intro reveal">
          <div class="sec-eyebrow"><span class="sec-num">07/</span><span class="sec-label">Kontakt</span></div>
          <h2 class="sec-title">Porozmawiajmy o <em>Waszym dniu</em></h2>
          <p class="sec-desc">Odpowiadam zazwyczaj w ciągu 24 godzin. Napisz kilka słów o planowanym terminie i miejscu, wyślij e-mail lub zadzwoń bezpośrednio.</p>

          <div class="contact-directory">
            ${
              location
                ? `<div class="contact-item">
              <span class="contact-label">Obszar działania</span>
              <span class="contact-val">${location}</span>
            </div>`
                : ""
            }
            ${
              rawPhone
                ? `<div class="contact-item">
              <span class="contact-label">Telefon</span>
              <a class="contact-val" href="${phoneUrl}">${phone}</a>
            </div>`
                : ""
            }
            ${
              rawEmail
                ? `<div class="contact-item">
              <span class="contact-label">E-mail</span>
              <a class="contact-val" href="mailto:${email}">${email}</a>
            </div>`
                : ""
            }
            ${
              rawIg
                ? `<div class="contact-item">
              <span class="contact-label">Instagram</span>
              <a class="contact-val" href="${igUrl}" target="_blank" rel="noopener noreferrer">${ig}</a>
            </div>`
                : ""
            }
            ${
              fbHref
                ? `<div class="contact-item">
              <span class="contact-label">Facebook</span>
              <a class="contact-val" href="${fbHref}" target="_blank" rel="noopener noreferrer">${studioName}</a>
            </div>`
                : ""
            }
          </div>
        </div>

        <form class="contact-folio reveal" id="contact-form">
          <h3 class="folio-head">Zapytanie o termin</h3>
          <p class="folio-sub">Każda wiadomość trafia bezpośrednio do studia.</p>
          <div class="field">
            <label for="c-name">Imię / Para</label>
            <input id="c-name" name="name" type="text" required placeholder="np. Imię i nazwisko" />
          </div>
          <div class="field">
            <label for="c-email">Adres e-mail</label>
            <input id="c-email" name="email" type="email" required placeholder="twoj@email.pl" />
          </div>
          <div class="field">
            <label for="c-date">Planowana data i rodzaj sesji</label>
            <input id="c-date" name="event_date" type="text" placeholder="np. 14 czerwca 2026 · Reportaż ślubny" />
          </div>
          <div class="field">
            <label for="c-msg">Wiadomość</label>
            <textarea id="c-msg" name="message" required placeholder="Opowiedz krótko o Waszym dniu, lokalizacji lub wymarzonym plenerze..."></textarea>
          </div>
          <button class="btn-dark" type="submit" id="c-submit">Wyślij wiadomość</button>
          <div class="contact-status" id="c-status" role="status" aria-live="polite"></div>
        </form>
      </div>
    </section>
  </main>

  <footer>
    <div class="footer-inner">
      <div class="footer-top">
        <div class="footer-brand-wrap">
          <a class="footer-brand${logoDarkUrl ? " has-logo" : ""}" href="#top"${logoDarkUrl ? ` aria-label="${studioName}"` : ""}>
            ${
              logoDarkUrl
                ? `<img class="footer-logo" src="${logoDarkUrl}" alt="${studioName}" loading="lazy" decoding="async" data-logo-fallback="footer" />`
                : `<span class="footer-brand-mark">${studioInitial}</span><span>${studioName}</span>`
            }
          </a>
          ${tagline ? `<span class="footer-tagline">${tagline}</span>` : ""}
        </div>
        <nav class="footer-nav" aria-label="Nawigacja w stopce">
          <a href="#portfolio">Portfolio</a>
          <a href="#o-mnie">O mnie</a>
          <a href="#oferta">Oferta</a>
          <a href="#strefa-klienta">Strefa Klienta</a>
          <a href="#kontakt">Kontakt</a>
        </nav>
      </div>
      <div class="footer-bottom">
        <span>© ${currentYear} ${studioName} · Wszystkie prawa zastrzeżone</span>
        <span>Prywatne galerie klientów · jeżyk Galeria</span>
      </div>
    </div>
  </footer>

  <div class="modal-bg" id="pf-modal" role="dialog" aria-modal="true" aria-label="Podgląd historii z portfolio" aria-hidden="true" inert>
    <div class="lb-top">
      <div class="lb-meta-top">
        <span class="lb-counter" id="pf-modal-counter">01 / 01</span>
        <span id="pf-modal-cat"></span>
      </div>
      <button class="modal-close" id="pf-modal-close" type="button" aria-label="Zamknij podgląd">✕</button>
    </div>

    <div class="lb-stage" id="pf-modal-stage">
      <button class="lb-nav lb-prev" id="pf-modal-prev" type="button" aria-label="Poprzednie zdjęcie">‹</button>
      <div class="lb-media" id="pf-modal-media"></div>
      <button class="lb-nav lb-next" id="pf-modal-next" type="button" aria-label="Następne zdjęcie">›</button>
    </div>

    <div class="lb-bottom">
      <div>
        <h3 class="lb-title" id="pf-modal-title"></h3>
        <div class="lb-loc" id="pf-modal-loc"></div>
      </div>
      <a class="btn-editorial-light" id="pf-modal-cta" href="#kontakt">Zapytaj o podobną sesję →</a>
    </div>
  </div>

  <script>
    document.documentElement.classList.add('js-ready');

    const PORTFOLIO_ITEMS = ${portfolioJson};
    const GALLERY_PREFIX = ${galleryPrefixJson};
    const STUDIO_INITIAL = ${studioInitialJson};
    const STUDIO_NAME = ${studioNameJson};

    // Graceful DOM fallback if a configured logo asset fails to load (404 / broken URL)
    function replaceBrokenLogo(img) {
      if (!img || img.dataset.fallbackApplied === '1') return;
      img.dataset.fallbackApplied = '1';
      const kind = img.dataset.logoFallback || '';
      if (kind === 'hide') {
        img.remove();
        return;
      }
      const frag = document.createDocumentFragment();
      if (kind === 'nav' || kind === 'footer') {
        const mark = document.createElement('span');
        mark.className = kind === 'footer' ? 'footer-brand-mark' : 'brand-mark';
        mark.textContent = STUDIO_INITIAL;
        const text = document.createElement('span');
        if (kind === 'nav') text.className = 'brand-text';
        text.textContent = STUDIO_NAME;
        frag.appendChild(mark);
        frag.appendChild(text);
      } else {
        const text = document.createElement('span');
        text.textContent = STUDIO_NAME;
        frag.appendChild(text);
      }
      img.replaceWith(frag);
    }
    document.querySelectorAll('img[data-logo-fallback]').forEach((img) => {
      img.addEventListener('error', () => replaceBrokenLogo(img), { once: true });
      if (img.complete && img.naturalWidth === 0) replaceBrokenLogo(img);
    });

    // Graceful fallback if an editorial accent photograph fails to load
    function handleEditorialPhotoError(img) {
      if (!img || img.dataset.fallbackApplied === '1') return;
      img.dataset.fallbackApplied = '1';
      const mode = img.dataset.editorialFallback || '';
      if (mode === 'hide-parent') {
        const parent = img.closest('.about-still');
        if (parent) parent.remove();
        return;
      }
      if (mode === 'vision') {
        const wrap = img.closest('.vision-photo-wrap');
        if (!wrap) return;
        const vignette = wrap.closest('.vision-vignette');
        const plate = document.createElement('div');
        plate.className = 'vision-monogram-plate';
        const mono = document.createElement('span');
        mono.className = 'vision-monogram';
        mono.textContent = STUDIO_INITIAL;
        const sub = document.createElement('span');
        sub.className = 'vision-monogram-sub';
        sub.textContent = STUDIO_NAME;
        plate.appendChild(mono);
        plate.appendChild(sub);
        wrap.replaceWith(plate);
        if (vignette) {
          const cap = vignette.querySelector('.vision-caption');
          if (cap) {
            cap.textContent = '';
            const em = document.createElement('em');
            em.textContent = 'Naturalne światło';
            const sp = document.createElement('span');
            sp.textContent = 'Archiwum wspomnień';
            cap.appendChild(em);
            cap.appendChild(sp);
          }
        }
      }
    }
    document.querySelectorAll('img[data-editorial-fallback]').forEach((img) => {
      img.addEventListener('error', () => handleEditorialPhotoError(img), { once: true });
      if (img.complete && img.naturalWidth === 0) handleEditorialPhotoError(img);
    });

    // Graceful removal if hero background photo fails to load so radial dark backdrop shines cleanly
    document.querySelectorAll('img[data-hero-fallback]').forEach((img) => {
      const dropHero = () => {
        if (img.parentNode) img.remove();
      };
      img.addEventListener('error', dropHero, { once: true });
      if (img.complete && img.naturalWidth === 0) dropHero();
    });

    function escHtml(s) {
      return String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function safeUrl(u) {
      const s = String(u || '').trim();
      if (!s) return '';
      if ((s.startsWith('/') && !s.startsWith('//')) || s.startsWith('https://') || s.startsWith('http://')) return s;
      return '';
    }

    function safeHex(c, fallback) {
      return /^#[0-9a-fA-F]{3,8}$/.test(String(c || '').trim()) ? String(c).trim() : fallback;
    }

    function padIndex(n) {
      return String(n).padStart(2, '0');
    }

    function getFocusableElements(nodes) {
      return nodes.filter((el) => {
        if (!el || el.hidden || el.disabled) return false;
        if (el.getAttribute('aria-hidden') === 'true') return false;
        const style = window.getComputedStyle(el);
        return style.display !== 'none' && style.visibility !== 'hidden';
      });
    }

    function trapTabKey(focusables, e) {
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first || !focusables.includes(document.activeElement)) {
          e.preventDefault();
          last.focus();
        }
      } else {
        if (document.activeElement === last || !focusables.includes(document.activeElement)) {
          e.preventDefault();
          first.focus();
        }
      }
    }

    // Sticky navigation & top reading hairline
    const nav = document.getElementById('main-nav');
    const progressEl = document.getElementById('scroll-progress');
    const navToggle = document.getElementById('nav-toggle');
    const mobileDrawer = document.getElementById('mobile-drawer');
    const pfModal = document.getElementById('pf-modal');

    function syncBodyLock() {
      const locked =
        (mobileDrawer && mobileDrawer.classList.contains('open')) ||
        (pfModal && pfModal.classList.contains('open'));
      document.body.style.overflow = locked ? 'hidden' : '';
    }

    const syncScroll = () => {
      const y = window.scrollY || 0;
      nav.classList.toggle('scrolled', y > 48);
      if (progressEl) {
        const docH = document.documentElement.scrollHeight - window.innerHeight;
        const ratio = docH > 0 ? Math.min(1, Math.max(0, y / docH)) : 0;
        progressEl.style.transform = 'scaleX(' + ratio.toFixed(4) + ')';
      }
    };
    window.addEventListener('scroll', syncScroll, { passive: true });
    syncScroll();

    // Mobile editorial menu drawer
    function setDrawerOpen(open, restoreFocus = true) {
      if (!navToggle || !mobileDrawer) return;
      const wasOpen = mobileDrawer.classList.contains('open');
      if (open === wasOpen) return;
      navToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      navToggle.setAttribute('aria-label', open ? 'Zamknij menu' : 'Otwórz menu');
      nav.classList.toggle('drawer-open', open);
      mobileDrawer.classList.toggle('open', open);
      mobileDrawer.setAttribute('aria-hidden', open ? 'false' : 'true');
      mobileDrawer.inert = !open;
      syncBodyLock();
      if (open) {
        const firstLink = mobileDrawer.querySelector('a[href]');
        if (firstLink) firstLink.focus();
      } else if (restoreFocus) {
        navToggle.focus();
      }
    }
    if (navToggle && mobileDrawer) {
      mobileDrawer.inert = true;
      navToggle.addEventListener('click', () => {
        setDrawerOpen(!mobileDrawer.classList.contains('open'));
      });
      mobileDrawer.querySelectorAll('a').forEach((link) => {
        link.addEventListener('click', () => setDrawerOpen(false, false));
      });
      nav.querySelectorAll('.nav-brand, .nav-client-btn').forEach((link) => {
        link.addEventListener('click', () => {
          if (mobileDrawer.classList.contains('open')) {
            setDrawerOpen(false, false);
          }
        });
      });
      const desktopMq = window.matchMedia('(min-width: 961px)');
      const handleDesktopSwitch = (ev) => {
        if (ev.matches && mobileDrawer.classList.contains('open')) {
          setDrawerOpen(false, false);
        }
      };
      if (desktopMq.addEventListener) {
        desktopMq.addEventListener('change', handleDesktopSwitch);
      } else if (desktopMq.addListener) {
        desktopMq.addListener(handleDesktopSwitch);
      }
    }

    // Active chapter indicator in sticky nav
    const navAnchors = Array.from(document.querySelectorAll('.nav-links a[href^="#"]'));
    const navClientBtn = document.querySelector('.nav-client-btn');
    const trackedSectionIds = ['top', 'wizja', 'portfolio', 'o-mnie', 'doswiadczenie', 'oferta', 'strefa-klienta', 'kontakt'];
    const trackedSections = trackedSectionIds
      .map((id) => document.getElementById(id))
      .filter(Boolean);
    if ('IntersectionObserver' in window && trackedSections.length) {
      const navIo = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const id = '#' + entry.target.id;
            navAnchors.forEach((a) => a.classList.toggle('active', a.getAttribute('href') === id));
            if (navClientBtn) {
              navClientBtn.classList.toggle('active', id === '#strefa-klienta');
            }
          }
        });
      }, { rootMargin: '-32% 0px -55% 0px', threshold: 0 });
      trackedSections.forEach((el) => navIo.observe(el));
    }

    // Editorial Scroll Reveal
    const revealEls = Array.from(document.querySelectorAll('.reveal'));
    if ('IntersectionObserver' in window && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const io = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('in-view');
            io.unobserve(entry.target);
          }
        });
      }, { threshold: 0.08, rootMargin: '0px 0px -28px 0px' });
      revealEls.forEach((el) => io.observe(el));
    } else {
      revealEls.forEach((el) => el.classList.add('in-view'));
    }

    // Portfolio rendering & asymmetric editorial spreads
    let activeCat = 'Wszystkie';
    let currentList = PORTFOLIO_ITEMS;
    let activeModalIdx = -1;
    let lastModalTrigger = null;
    let switchTimer = null;
    const pfGrid = document.getElementById('pf-grid');

    function createPfArtNode(item) {
      const rawP = Array.isArray(item.palette) && item.palette.length >= 3 ? item.palette : ['#ece5da', '#bfa27a', '#24211e'];
      const p0 = safeHex(rawP[0], '#ece5da');
      const p1 = safeHex(rawP[1], '#bfa27a');
      const p2 = safeHex(rawP[2], '#24211e');
      const art = document.createElement('div');
      art.className = 'pf-art';
      art.style.background = 'radial-gradient(circle at 28% 24%, ' + p0 + ' 0%, ' + p1 + ' 55%, ' + p2 + ' 100%)';
      const badge = document.createElement('span');
      badge.className = 'pf-art-badge';
      badge.textContent = item.category || '';
      art.appendChild(badge);
      return art;
    }

    function syncCardOrientation(img, card) {
      if (!img || !card || !img.naturalWidth || !img.naturalHeight) return;
      const ratio = img.naturalWidth / img.naturalHeight;
      if (ratio > 1.08) {
        card.classList.add('is-landscape');
        card.classList.remove('is-portrait');
      } else if (ratio < 0.92) {
        card.classList.add('is-portrait');
        card.classList.remove('is-landscape');
      }
    }

    function renderPortfolio() {
      currentList = activeCat === 'Wszystkie'
        ? PORTFOLIO_ITEMS
        : PORTFOLIO_ITEMS.filter((it) => it.category === activeCat);

      pfGrid.classList.remove('editorial-rhythm', 'tail-wide', 'tail-pair', 'tablet-odd', 'cols-1', 'cols-2');
      if (currentList.length === 1) {
        pfGrid.classList.add('cols-1');
      } else if (currentList.length === 2) {
        pfGrid.classList.add('cols-2');
      } else if (currentList.length >= 3) {
        pfGrid.classList.add('editorial-rhythm');
        if (currentList.length % 5 === 3) {
          pfGrid.classList.add('tail-wide');
        } else if (currentList.length % 5 === 1) {
          pfGrid.classList.add('tail-pair');
        }
        if (currentList.length % 2 === 1) {
          pfGrid.classList.add('tablet-odd');
        }
      }

      if (!currentList.length) {
        pfGrid.innerHTML = PORTFOLIO_ITEMS.length === 0
          ? '<div class="pf-empty">Wybrane historie wkrótce pojawią się w portfolio.</div>'
          : '<div class="pf-empty">Brak zdjęć w wybranej kategorii.</div>';
        return;
      }

      pfGrid.innerHTML = currentList.map((it, idx) => {
        const aspectCls = it.aspect === 'landscape' ? ' landscape' : (it.aspect === 'tall' ? ' tall' : '');
        const rawP = Array.isArray(it.palette) && it.palette.length >= 3 ? it.palette : ['#ece5da', '#bfa27a', '#24211e'];
        const p0 = safeHex(rawP[0], '#ece5da');
        const p1 = safeHex(rawP[1], '#bfa27a');
        const p2 = safeHex(rawP[2], '#24211e');
        const imgUrl = safeUrl(it.image_url);
        const inner = imgUrl
          ? '<img src="' + escHtml(imgUrl) + '" alt="' + escHtml(it.title) + '" loading="lazy" decoding="async" />'
          : '<div class="pf-art" style="background:radial-gradient(circle at 28% 24%, ' + p0 + ' 0%, ' + p1 + ' 55%, ' + p2 + ' 100%);">'
              + '<span class="pf-art-badge">' + escHtml(it.category) + '</span>'
            + '</div>';
        return '<article class="pf-card' + aspectCls + '" data-pf-idx="' + idx + '" tabindex="0" role="button" aria-label="Otwórz kadr: ' + escHtml(it.title) + '">'
          + '<div class="pf-frame">' + inner + '<span class="pf-hover-cue">Zobacz kadr</span></div>'
          + '<div class="pf-meta">'
            + '<div class="pf-meta-left">'
              + '<div class="pf-meta-top">'
                + '<span class="pf-index">' + padIndex(idx + 1) + '/</span>'
                + '<span class="pf-cat">' + escHtml(it.category) + '</span>'
              + '</div>'
              + '<h3 class="pf-caption-title">' + escHtml(it.title) + '</h3>'
            + '</div>'
            + (it.location ? '<div class="pf-caption-loc">' + escHtml(it.location) + '</div>' : '')
          + '</div>'
          + '</article>';
      }).join('');

      pfGrid.querySelectorAll('.pf-card').forEach((card) => {
        const img = card.querySelector('.pf-frame > img');
        if (!img) return;
        const item = currentList[Number(card.dataset.pfIdx)];
        const onImgError = () => {
          if (img.dataset.fallbackApplied === '1' || !item) return;
          img.dataset.fallbackApplied = '1';
          card.classList.remove('is-landscape', 'is-portrait');
          img.replaceWith(createPfArtNode(item));
        };
        img.addEventListener('load', () => syncCardOrientation(img, card));
        img.addEventListener('error', onImgError, { once: true });
        if (img.complete) {
          if (img.naturalWidth > 0) syncCardOrientation(img, card);
          else onImgError();
        }
      });
    }
    renderPortfolio();

    // Smart contact subject/date autofill (updates on new selection unless manually edited)
    const dateInput = document.getElementById('c-date');
    function prefillDateInput(text) {
      if (!dateInput || !text) return;
      if (!dateInput.value.trim() || dateInput.dataset.autofilled === '1') {
        dateInput.value = text;
        dateInput.dataset.autofilled = '1';
      }
    }
    if (dateInput) {
      dateInput.addEventListener('input', () => {
        delete dateInput.dataset.autofilled;
      });
    }

    // Fullscreen Museum Lightbox with Prev/Next, Keyboard, Focus Trap & Touch Swipe
    const lbMedia = document.getElementById('pf-modal-media');
    const lbCounter = document.getElementById('pf-modal-counter');
    const lbCat = document.getElementById('pf-modal-cat');
    const lbTitle = document.getElementById('pf-modal-title');
    const lbLoc = document.getElementById('pf-modal-loc');
    const lbCta = document.getElementById('pf-modal-cta');
    const lbPrev = document.getElementById('pf-modal-prev');
    const lbNext = document.getElementById('pf-modal-next');
    const lbClose = document.getElementById('pf-modal-close');
    const lbStage = document.getElementById('pf-modal-stage');

    function renderLightboxIndex(idx) {
      if (!currentList.length || !pfModal) return;
      const total = currentList.length;
      activeModalIdx = ((idx % total) + total) % total;
      const item = currentList[activeModalIdx];
      const imgUrl = safeUrl(item.image_url);

      lbMedia.style.opacity = '0.35';
      lbMedia.textContent = '';
      if (imgUrl) {
        const lbImg = document.createElement('img');
        lbImg.src = imgUrl;
        lbImg.alt = item.title || '';
        lbImg.addEventListener('error', () => {
          if (lbImg.parentNode === lbMedia) {
            lbImg.replaceWith(createPfArtNode(item));
          }
        }, { once: true });
        lbMedia.appendChild(lbImg);
      } else {
        lbMedia.appendChild(createPfArtNode(item));
      }
      requestAnimationFrame(() => { lbMedia.style.opacity = '1'; });

      lbCounter.textContent = padIndex(activeModalIdx + 1) + ' / ' + padIndex(total);
      lbCat.textContent = item.category || '';
      lbTitle.textContent = item.title || '';
      lbLoc.textContent = item.location || '';
      lbCta.dataset.story = (item.category || '') + ' — ' + (item.title || '');
      const showNav = total > 1;
      lbPrev.hidden = !showNav;
      lbNext.hidden = !showNav;
    }

    function openPfModal(idx, triggerEl) {
      if (!pfModal || !currentList.length) return;
      lastModalTrigger = triggerEl || document.activeElement;
      renderLightboxIndex(idx);
      pfModal.inert = false;
      pfModal.classList.add('open');
      pfModal.setAttribute('aria-hidden', 'false');
      syncBodyLock();
      lbClose.focus();
    }

    function closePfModal(restoreFocus = true) {
      if (!pfModal || !pfModal.classList.contains('open')) return;
      pfModal.classList.remove('open');
      pfModal.setAttribute('aria-hidden', 'true');
      pfModal.inert = true;
      syncBodyLock();
      if (restoreFocus && lastModalTrigger && document.contains(lastModalTrigger)) {
        lastModalTrigger.focus();
      }
      lastModalTrigger = null;
    }

    pfGrid.addEventListener('click', (e) => {
      const card = e.target.closest('.pf-card');
      if (!card) return;
      openPfModal(Number(card.dataset.pfIdx), card);
    });
    pfGrid.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = e.target.closest('.pf-card');
      if (!card) return;
      e.preventDefault();
      openPfModal(Number(card.dataset.pfIdx), card);
    });

    if (pfModal) {
      pfModal.inert = true;
      lbClose.addEventListener('click', () => closePfModal(true));
      lbPrev.addEventListener('click', () => renderLightboxIndex(activeModalIdx - 1));
      lbNext.addEventListener('click', () => renderLightboxIndex(activeModalIdx + 1));

      pfModal.addEventListener('click', (e) => {
        if (e.target === pfModal || e.target === lbStage) closePfModal(true);
      });

      lbCta.addEventListener('click', (e) => {
        prefillDateInput(e.currentTarget.dataset.story || '');
        closePfModal(false);
      });

      let touchStartX = null;
      let touchStartY = null;
      lbStage.addEventListener('touchstart', (e) => {
        if (e.touches && e.touches.length === 1) {
          touchStartX = e.touches[0].clientX;
          touchStartY = e.touches[0].clientY;
        }
      }, { passive: true });
      lbStage.addEventListener('touchend', (e) => {
        if (touchStartX === null || touchStartY === null || !e.changedTouches || !e.changedTouches.length) return;
        const dx = e.changedTouches[0].clientX - touchStartX;
        const dy = e.changedTouches[0].clientY - touchStartY;
        touchStartX = null;
        touchStartY = null;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.25 && currentList.length > 1) {
          renderLightboxIndex(dx < 0 ? activeModalIdx + 1 : activeModalIdx - 1);
        }
      }, { passive: true });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (pfModal && pfModal.classList.contains('open')) {
          closePfModal(true);
        } else if (mobileDrawer && mobileDrawer.classList.contains('open')) {
          setDrawerOpen(false, true);
        }
      } else if (e.key === 'Tab') {
        if (pfModal && pfModal.classList.contains('open')) {
          const modalFocusables = getFocusableElements(
            Array.from(pfModal.querySelectorAll('a[href], button, [tabindex]:not([tabindex="-1"])'))
          );
          trapTabKey(modalFocusables, e);
        } else if (mobileDrawer && mobileDrawer.classList.contains('open')) {
          const drawerFocusables = getFocusableElements([
            navToggle,
            ...Array.from(mobileDrawer.querySelectorAll('a[href], button, [tabindex]:not([tabindex="-1"])')),
          ]);
          trapTabKey(drawerFocusables, e);
        }
      } else if (pfModal && pfModal.classList.contains('open')) {
        if (e.key === 'ArrowLeft') renderLightboxIndex(activeModalIdx - 1);
        if (e.key === 'ArrowRight') renderLightboxIndex(activeModalIdx + 1);
      }
    });

    const pfTabsEl = document.getElementById('pf-tabs');
    function selectCategoryTab(btn) {
      if (!btn) return;
      const nextCat = btn.dataset.cat || 'Wszystkie';
      if (nextCat === activeCat) return;
      activeCat = nextCat;
      document.querySelectorAll('.pf-tab').forEach((b) => {
        const isActive = b === btn;
        b.classList.toggle('active', isActive);
        b.setAttribute('aria-selected', isActive ? 'true' : 'false');
        b.setAttribute('tabindex', isActive ? '0' : '-1');
      });
      if (switchTimer) clearTimeout(switchTimer);
      pfGrid.classList.add('switching');
      switchTimer = setTimeout(() => {
        switchTimer = null;
        renderPortfolio();
        requestAnimationFrame(() => pfGrid.classList.remove('switching'));
      }, 120);
    }

    if (pfTabsEl) {
      pfTabsEl.addEventListener('click', (e) => {
        const btn = e.target.closest('.pf-tab');
        if (btn) selectCategoryTab(btn);
      });
      pfTabsEl.addEventListener('keydown', (e) => {
        const tabs = Array.from(pfTabsEl.querySelectorAll('.pf-tab'));
        const curIdx = tabs.indexOf(document.activeElement);
        if (curIdx === -1 || !tabs.length) return;
        let nextIdx = -1;
        if (e.key === 'ArrowRight') nextIdx = (curIdx + 1) % tabs.length;
        else if (e.key === 'ArrowLeft') nextIdx = (curIdx - 1 + tabs.length) % tabs.length;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = tabs.length - 1;
        if (nextIdx !== -1) {
          e.preventDefault();
          tabs[nextIdx].focus();
          selectCategoryTab(tabs[nextIdx]);
        }
      });
    }

    document.querySelectorAll('[data-pkg]').forEach((a) => {
      a.addEventListener('click', () => {
        prefillDateInput(a.dataset.pkg || '');
      });
    });

    document.getElementById('client-zone-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const q = document.getElementById('cz-query').value.trim();
      const msg = document.getElementById('cz-msg');
      if (!q) return;
      msg.textContent = 'Szukam galerii...';
      try {
        const res = await fetch('/api/public/lookup-gallery', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: q }),
        });
        const data = await res.json();
        if (!res.ok || !data.slug) {
          msg.textContent = data.error || 'Nie znaleziono galerii o takim kodzie. Sprawdź link od fotografki.';
          return;
        }
        window.location.href = GALLERY_PREFIX + encodeURIComponent(data.slug);
      } catch {
        msg.textContent = 'Błąd połączenia. Spróbuj ponownie.';
      }
    });

    document.getElementById('contact-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('c-submit');
      const st = document.getElementById('c-status');
      btn.disabled = true;
      st.textContent = 'Wysyłanie wiadomości...';
      try {
        const res = await fetch('/api/public/contact', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: document.getElementById('c-name').value.trim(),
            email: document.getElementById('c-email').value.trim(),
            event_date: document.getElementById('c-date').value.trim(),
            message: document.getElementById('c-msg').value.trim(),
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Błąd wysyłki');
        st.textContent = 'Dziękuję! Wiadomość została wysłana — odezwę się najszybciej jak to możliwe.';
        e.target.reset();
        if (dateInput) delete dateInput.dataset.autofilled;
      } catch (err) {
        st.textContent = err.message || 'Nie udało się wysłać wiadomości. Napisz bezpośrednio na e-mail.';
      } finally {
        btn.disabled = false;
      }
    });
  </script>
</body>
</html>`;
}
