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
  const portfolioItems = Array.isArray(profile.portfolio) ? profile.portfolio : [];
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
  const heroUrl = escapeHtml(safeAssetUrl(profile.hero_photo_url));
  const logoLightUrl = escapeHtml(safeAssetUrl(profile.logo_light_url));
  const logoDarkUrl = escapeHtml(safeAssetUrl(profile.logo_dark_url));
  const hasAnyLogo = Boolean(logoLightUrl || logoDarkUrl);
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
      --canvas: #f9f7f3;
      --linen: #f1ece3;
      --obsidian: #141311;
      --obsidian-soft: #1d1b18;
      --ink-editorial: #1a1916;
      --muted-editorial: #635e56;
      --subtle-editorial: #8e887e;
      --gold-ink: #9c7940;
      --gold-accent: #c8a76c;
      --gold-pale: #e8d3aa;
      --hairline: rgba(26, 25, 22, 0.11);
      --hairline-strong: rgba(26, 25, 22, 0.22);
      --hairline-light: rgba(255, 251, 245, 0.16);
      --ease-editorial: cubic-bezier(0.22, 1, 0.36, 1);
    }

    body {
      background: var(--canvas);
      color: var(--ink-editorial);
      overflow-x: hidden;
    }

    ::selection {
      background: rgba(200, 167, 108, 0.26);
      color: var(--ink-editorial);
    }

    a:focus-visible,
    button:focus-visible,
    input:focus-visible,
    textarea:focus-visible {
      outline: 2px solid var(--gold-accent);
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
      background: var(--obsidian);
      color: #fffcf7;
      font-size: 11px;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      text-decoration: none;
      transition: top 180ms ease;
    }
    .skip-link:focus { top: 16px; }

    /* Ultra-subtle top reading hairline */
    .scroll-progress {
      position: fixed;
      top: 0;
      left: 0;
      height: 2px;
      width: 100%;
      z-index: 70;
      background: linear-gradient(90deg, var(--gold-accent), var(--gold-pale));
      transform: scaleX(0);
      transform-origin: left center;
      pointer-events: none;
      transition: transform 80ms linear;
    }

    /* Editorial Sticky Navigation */
    .nav {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      z-index: 50;
      height: 82px;
      padding: 0 clamp(20px, 4.5vw, 64px);
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      align-items: center;
      gap: 20px;
      color: #fffcf7;
      border-bottom: 1px solid rgba(255, 252, 247, 0.12);
      background: linear-gradient(to bottom, rgba(16, 14, 12, 0.48), rgba(16, 14, 12, 0.08));
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      transition: background 360ms var(--ease-editorial),
                  border-color 360ms var(--ease-editorial),
                  color 360ms var(--ease-editorial),
                  height 360ms var(--ease-editorial);
    }
    .nav.scrolled {
      height: 70px;
      background: rgba(249, 247, 243, 0.94);
      color: var(--ink-editorial);
      border-bottom-color: var(--hairline);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
    }
    .nav-brand {
      justify-self: start;
      display: inline-flex;
      align-items: center;
      gap: 13px;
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
      border: 1px solid rgba(232, 211, 170, 0.56);
      background: rgba(20, 19, 17, 0.34);
      color: var(--gold-pale);
      font-family: var(--serif);
      font-size: 17px;
      font-weight: 400;
      letter-spacing: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      transition: background 260ms ease, color 260ms ease, border-color 260ms ease;
    }
    .nav.scrolled .brand-mark {
      background: var(--obsidian);
      color: var(--gold-pale);
      border-color: var(--obsidian);
    }
    .nav-brand .brand-slot {
      display: inline-flex;
      align-items: center;
      gap: 13px;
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
      height: 58px;
      width: auto;
      max-width: min(240px, 38vw);
      object-fit: contain;
      object-position: left center;
      transition: height 360ms var(--ease-editorial), opacity 220ms ease;
    }
    .nav:not(.scrolled):not(.drawer-open) .brand-on-dark .nav-logo {
      filter: drop-shadow(0 1px 10px rgba(0, 0, 0, 0.34));
    }
    .nav.scrolled .nav-logo {
      height: 48px;
    }
    .nav-brand:hover .nav-logo {
      opacity: 0.84;
    }
    .nav-links {
      justify-self: center;
      display: flex;
      align-items: center;
      gap: clamp(22px, 2.8vw, 38px);
      font-size: 10.5px;
      font-weight: 500;
      letter-spacing: 0.22em;
      text-transform: uppercase;
    }
    .nav-links a {
      position: relative;
      text-decoration: none;
      padding: 6px 0;
      opacity: 0.86;
      transition: opacity 220ms ease, color 220ms ease;
    }
    .nav-links a::after {
      content: '';
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      height: 1px;
      background: var(--gold-accent);
      transform: scaleX(0);
      transform-origin: right center;
      transition: transform 320ms var(--ease-editorial);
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
      gap: 12px;
    }
    .nav-client-btn {
      padding: 10px 20px;
      border-radius: 1px;
      border: 1px solid rgba(232, 211, 170, 0.58);
      background: rgba(20, 19, 17, 0.28);
      color: #fffcf7;
      text-decoration: none;
      font-size: 10px;
      font-weight: 500;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      white-space: nowrap;
      transition: background 240ms var(--ease-editorial),
                  color 240ms var(--ease-editorial),
                  border-color 240ms var(--ease-editorial);
    }
    .nav.scrolled .nav-client-btn {
      background: transparent;
      color: var(--ink-editorial);
      border-color: var(--hairline-strong);
    }
    .nav-client-btn:hover,
    .nav.scrolled .nav-client-btn:hover,
    .nav-client-btn.active,
    .nav.scrolled .nav-client-btn.active {
      background: var(--obsidian);
      border-color: var(--obsidian);
      color: var(--gold-pale);
    }
    .nav.drawer-open,
    .nav.scrolled.drawer-open {
      background: rgba(20, 19, 17, 0.96);
      color: #fffcf7;
      border-bottom-color: rgba(255, 252, 247, 0.12);
    }
    .nav.drawer-open .brand-mark,
    .nav.scrolled.drawer-open .brand-mark {
      background: rgba(255, 252, 247, 0.06);
      color: var(--gold-pale);
      border-color: rgba(232, 211, 170, 0.52);
    }
    .nav.drawer-open .nav-client-btn,
    .nav.scrolled.drawer-open .nav-client-btn {
      background: rgba(255, 252, 247, 0.06);
      color: #fffcf7;
      border-color: rgba(232, 211, 170, 0.56);
    }
    .nav.drawer-open .nav-toggle,
    .nav.scrolled.drawer-open .nav-toggle {
      border-color: rgba(255, 252, 247, 0.34);
      color: #fffcf7;
    }

    /* Mobile Menu Toggle */
    .nav-toggle {
      display: none;
      width: 40px;
      height: 40px;
      border: 1px solid rgba(255, 252, 247, 0.3);
      border-radius: 1px;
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
      border-color: var(--hairline-strong);
    }
    .nav-toggle span {
      display: block;
      width: 18px;
      height: 1px;
      background: currentColor;
      transition: transform 280ms var(--ease-editorial), opacity 200ms ease;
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
      background: rgba(20, 19, 17, 0.97);
      backdrop-filter: blur(18px);
      -webkit-backdrop-filter: blur(18px);
      color: #fffcf7;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: 108px clamp(24px, 7vw, 48px) 36px;
      overflow-y: auto;
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transform: translateY(-10px);
      transition: opacity 360ms var(--ease-editorial), transform 360ms var(--ease-editorial), visibility 0s linear 360ms;
    }
    .mobile-drawer.open {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
      transform: translateY(0);
      transition: opacity 360ms var(--ease-editorial), transform 360ms var(--ease-editorial), visibility 0s linear 0s;
    }
    .mobile-drawer-links {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .mobile-drawer-links a {
      font-family: var(--serif);
      font-size: clamp(34px, 8vw, 46px);
      font-weight: 300;
      line-height: 1.24;
      text-decoration: none;
      color: #fffcf7;
      padding: 8px 0;
      border-bottom: 1px solid rgba(255, 252, 247, 0.08);
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      transition: color 200ms ease, padding-left 260ms var(--ease-editorial);
    }
    .mobile-drawer-links a span.idx {
      font-family: var(--sans);
      font-size: 10px;
      letter-spacing: 0.24em;
      color: var(--gold-accent);
    }
    .mobile-drawer-links a:hover {
      color: var(--gold-pale);
      padding-left: 8px;
    }
    .mobile-drawer-foot {
      padding-top: 24px;
      border-top: 1px solid rgba(255, 252, 247, 0.14);
      font-size: 11px;
      letter-spacing: 0.2em;
      text-transform: uppercase;
      color: rgba(255, 250, 242, 0.62);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .drawer-logo {
      display: block;
      height: 58px;
      width: auto;
      max-width: min(240px, 72vw);
      object-fit: contain;
      object-position: left center;
      margin-bottom: 4px;
      opacity: 0.94;
    }

    /* Fullscreen Editorial Hero */
    .hero {
      position: relative;
      min-height: 100svh;
      max-height: 1120px;
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
      padding: 132px clamp(20px, 4.5vw, 64px) clamp(44px, 6.5vh, 72px);
      background:
        radial-gradient(circle at 76% 24%, rgba(200, 167, 108, 0.28), transparent 46%),
        radial-gradient(circle at 18% 78%, rgba(164, 114, 86, 0.22), transparent 52%),
        linear-gradient(160deg, #27231f 0%, #171513 54%, #11100e 100%);
      overflow: hidden;
      color: #fffcf7;
    }
    .hero-bg-img {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: cover;
      object-position: center 34%;
      filter: contrast(1.03) saturate(0.95);
      transform: scale(1.02);
      animation: heroBreath 26s ease-in-out infinite alternate;
      will-change: transform;
    }
    @keyframes heroBreath {
      from { transform: scale(1.015); }
      to { transform: scale(1.065); }
    }
    .hero-overlay {
      position: absolute;
      inset: 0;
      background:
        linear-gradient(
          to bottom,
          rgba(16, 14, 12, 0.44) 0%,
          rgba(16, 14, 12, 0.04) 26%,
          rgba(16, 14, 12, 0.04) 52%,
          rgba(14, 12, 10, 0.58) 76%,
          rgba(12, 11, 9, 0.88) 100%
        );
      pointer-events: none;
    }
    .hero-frame-rule {
      position: relative;
      z-index: 2;
      width: 100%;
      max-width: 1360px;
      margin: 0 auto;
      padding-top: 28px;
      border-top: 1px solid rgba(255, 252, 247, 0.22);
    }
    .hero-inner {
      display: grid;
      grid-template-columns: minmax(0, 1.2fr) minmax(0, 0.85fr);
      gap: clamp(20px, 4vw, 64px);
      align-items: end;
    }
    .kicker {
      display: inline-flex;
      align-items: center;
      gap: 14px;
      font-size: 10.5px;
      font-weight: 500;
      letter-spacing: 0.28em;
      text-transform: uppercase;
      color: var(--gold-pale);
      margin-bottom: 14px;
    }
    .kicker::before {
      content: '';
      width: 26px;
      height: 1px;
      background: rgba(232, 211, 170, 0.72);
    }
    .hero h1 {
      font-family: var(--serif);
      font-size: clamp(40px, 5.8vw, 86px);
      font-weight: 300;
      line-height: 0.96;
      letter-spacing: -0.005em;
      color: #fffcf7;
      overflow-wrap: break-word;
      text-shadow: 0 10px 36px rgba(0, 0, 0, 0.34);
    }
    .hero h1 em {
      font-style: italic;
      font-weight: 300;
      color: var(--gold-pale);
    }
    .hero-side {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 22px;
      padding-bottom: 4px;
    }
    .hero-sub {
      font-size: clamp(13.5px, 1.15vw, 15px);
      font-weight: 300;
      color: rgba(255, 250, 242, 0.88);
      line-height: 1.72;
      max-width: 44ch;
    }
    .hero-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px;
    }
    .btn-editorial-light {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      padding: 14px 28px;
      border-radius: 1px;
      border: 1px solid rgba(240, 224, 193, 0.92);
      background: #f5ecdc;
      color: #161410;
      text-decoration: none;
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      transition: background 240ms var(--ease-editorial),
                  border-color 240ms var(--ease-editorial),
                  transform 240ms var(--ease-editorial);
    }
    .btn-editorial-light:hover {
      background: #fffcf7;
      border-color: #fffcf7;
      transform: translateY(-1px);
    }
    .btn-outline-light {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      padding: 14px 26px;
      border-radius: 1px;
      border: 1px solid rgba(255, 252, 247, 0.44);
      background: rgba(20, 18, 16, 0.24);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      color: #fffcf7;
      text-decoration: none;
      font-size: 10.5px;
      font-weight: 500;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      transition: border-color 240ms ease, color 240ms ease, background 240ms ease;
    }
    .btn-outline-light:hover {
      border-color: var(--gold-pale);
      color: var(--gold-pale);
      background: rgba(20, 18, 16, 0.44);
    }
    .hero-client-link {
      font-size: 10.5px;
      font-weight: 500;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      color: rgba(255, 250, 242, 0.78);
      text-decoration: none;
      padding: 4px 0;
      border-bottom: 1px solid rgba(232, 211, 170, 0.42);
      transition: color 200ms ease, border-color 200ms ease;
    }
    .hero-client-link:hover {
      color: var(--gold-pale);
      border-bottom-color: var(--gold-pale);
    }
    .hero-scroll {
      position: absolute;
      right: clamp(20px, 4.5vw, 64px);
      bottom: clamp(44px, 6.5vh, 72px);
      z-index: 2;
      display: none;
    }

    /* Editorial Manifesto Intro Band */
    .manifesto {
      padding: clamp(58px, 7.5vw, 96px) clamp(20px, 4.5vw, 64px);
      border-bottom: 1px solid var(--hairline);
      background: var(--canvas);
    }
    .manifesto-inner {
      max-width: 1360px;
      margin: 0 auto;
      display: grid;
      grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
      gap: clamp(28px, 5vw, 72px);
      align-items: center;
    }
    .manifesto-lead {
      font-family: var(--serif);
      font-size: clamp(28px, 3.2vw, 42px);
      font-weight: 300;
      line-height: 1.24;
      color: var(--ink-editorial);
    }
    .manifesto-lead em {
      font-style: italic;
      color: var(--gold-ink);
    }
    .manifesto-pillars {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 20px;
      border-left: 1px solid var(--hairline);
      padding-left: clamp(20px, 3vw, 44px);
    }
    .pillar-num {
      font-family: var(--serif);
      font-style: italic;
      font-size: 20px;
      color: var(--gold-ink);
      margin-bottom: 6px;
    }
    .pillar-label {
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.18em;
      text-transform: uppercase;
      color: var(--ink-editorial);
      margin-bottom: 5px;
    }
    .pillar-desc {
      font-size: 12.5px;
      color: var(--muted-editorial);
      line-height: 1.6;
    }

    /* Shared Editorial Section Architecture */
    .section {
      padding: clamp(72px, 8.5vw, 124px) clamp(20px, 4.5vw, 64px);
      max-width: 1440px;
      margin: 0 auto;
    }
    #portfolio,
    #o-mnie,
    #oferta,
    #strefa-klienta,
    #kontakt {
      scroll-margin-top: 76px;
    }
    .section-band {
      background: var(--linen);
      border-top: 1px solid var(--hairline);
      border-bottom: 1px solid var(--hairline);
    }
    .sec-head-split {
      display: grid;
      grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
      gap: clamp(18px, 4vw, 56px);
      align-items: end;
      padding-bottom: clamp(28px, 3.6vw, 44px);
      margin-bottom: clamp(32px, 4vw, 52px);
      border-bottom: 1px solid var(--hairline);
    }
    .sec-kicker {
      display: inline-flex;
      align-items: center;
      gap: 12px;
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.28em;
      text-transform: uppercase;
      color: var(--gold-ink);
      margin-bottom: 14px;
    }
    .sec-kicker-num {
      font-family: var(--serif);
      font-style: italic;
      font-size: 15px;
      font-weight: 400;
      letter-spacing: 0.04em;
    }
    .sec-title {
      font-family: var(--serif);
      font-size: clamp(38px, 4.8vw, 62px);
      font-weight: 300;
      line-height: 1.02;
      letter-spacing: -0.005em;
      color: var(--ink-editorial);
    }
    .sec-title em {
      font-style: italic;
      font-weight: 300;
      color: var(--gold-ink);
    }
    .sec-desc {
      font-size: 14.5px;
      font-weight: 300;
      color: var(--muted-editorial);
      line-height: 1.78;
      max-width: 48ch;
    }

    /* Portfolio Architectural Filter Bar & Staggered Museum Gallery */
    .pf-toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 18px;
      margin-bottom: clamp(36px, 4.5vw, 56px);
    }
    .pf-tabs {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: clamp(16px, 2.4vw, 34px);
    }
    .pf-tab {
      position: relative;
      padding: 10px 0;
      border: none;
      background: transparent;
      color: var(--muted-editorial);
      font-size: 11px;
      font-weight: 500;
      letter-spacing: 0.2em;
      text-transform: uppercase;
      display: inline-flex;
      align-items: baseline;
      gap: 6px;
      transition: color 220ms ease;
    }
    .pf-tab-count {
      font-family: var(--serif);
      font-style: italic;
      font-size: 13px;
      letter-spacing: 0;
      color: var(--subtle-editorial);
      transition: color 220ms ease;
    }
    .pf-tab::after {
      content: '';
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      height: 1.5px;
      background: var(--ink-editorial);
      transform: scaleX(0);
      transform-origin: left center;
      transition: transform 320ms var(--ease-editorial);
    }
    .pf-tab:hover {
      color: var(--ink-editorial);
    }
    .pf-tab.active {
      color: var(--ink-editorial);
    }
    .pf-tab.active .pf-tab-count {
      color: var(--gold-ink);
    }
    .pf-tab.active::after {
      transform: scaleX(1);
    }
    .pf-count-note {
      font-size: 10.5px;
      letter-spacing: 0.2em;
      text-transform: uppercase;
      color: var(--subtle-editorial);
    }

    .pf-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      column-gap: clamp(22px, 3vw, 44px);
      row-gap: clamp(42px, 4.8vw, 68px);
      align-items: start;
      transition: opacity 220ms ease;
    }
    .pf-grid.switching {
      opacity: 0.25;
    }
    .pf-grid.cols-1 {
      grid-template-columns: minmax(0, 560px);
      justify-content: center;
    }
    .pf-grid.cols-2 {
      grid-template-columns: repeat(2, minmax(0, 480px));
      justify-content: center;
    }
    @media (min-width: 961px) {
      .pf-grid.staggered {
        padding-bottom: 58px;
      }
      .pf-grid.staggered .pf-card:nth-child(3n + 2) {
        transform: translateY(48px);
      }
      .pf-grid.staggered .pf-card:nth-child(3n + 3) {
        transform: translateY(18px);
      }
    }

    .pf-card {
      cursor: pointer;
      display: flex;
      flex-direction: column;
      background: transparent;
      transition: opacity 420ms var(--ease-editorial);
    }
    .pf-frame {
      position: relative;
      width: 100%;
      overflow: hidden;
      background: var(--linen);
      aspect-ratio: 4 / 5;
    }
    .pf-card.tall .pf-frame { aspect-ratio: 3 / 4; }
    .pf-card.landscape .pf-frame { aspect-ratio: 4 / 3; }

    .pf-frame img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      object-position: center 22%;
      transition: transform 950ms var(--ease-editorial), filter 600ms ease;
      will-change: transform;
    }
    .pf-card:hover .pf-frame img,
    .pf-card:focus-visible .pf-frame img {
      transform: scale(1.038);
    }
    .pf-hover-cue {
      position: absolute;
      right: 14px;
      bottom: 14px;
      padding: 7px 13px;
      background: rgba(20, 19, 17, 0.78);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      color: #fffcf7;
      font-size: 9.5px;
      font-weight: 500;
      letter-spacing: 0.2em;
      text-transform: uppercase;
      opacity: 0;
      transform: translateY(6px);
      transition: opacity 320ms var(--ease-editorial), transform 320ms var(--ease-editorial);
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
      padding: 26px;
      position: relative;
      transition: transform 950ms var(--ease-editorial);
    }
    .pf-card:hover .pf-art {
      transform: scale(1.03);
    }
    .pf-art-badge {
      align-self: flex-start;
      padding: 5px 11px;
      background: rgba(249, 247, 243, 0.9);
      color: var(--ink-editorial);
      font-size: 9.5px;
      letter-spacing: 0.18em;
      text-transform: uppercase;
      font-weight: 600;
    }

    /* Magazine Cutline Caption Below Photograph */
    .pf-meta {
      padding-top: 16px;
    }
    .pf-meta-top {
      display: flex;
      align-items: center;
      gap: 10px;
      margin-bottom: 7px;
    }
    .pf-index {
      font-family: var(--serif);
      font-style: italic;
      font-size: 14px;
      color: var(--gold-ink);
      min-width: 18px;
    }
    .pf-rule {
      flex: 0 0 22px;
      height: 1px;
      background: var(--hairline-strong);
      transition: flex-basis 360ms var(--ease-editorial), background 260ms ease;
    }
    .pf-card:hover .pf-rule {
      flex-basis: 38px;
      background: var(--gold-ink);
    }
    .pf-cat {
      font-size: 9.5px;
      font-weight: 600;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      color: var(--subtle-editorial);
    }
    .pf-caption-title {
      font-family: var(--serif);
      font-size: clamp(22px, 2vw, 27px);
      font-weight: 400;
      line-height: 1.16;
      color: var(--ink-editorial);
      margin-bottom: 4px;
      transition: color 220ms ease;
    }
    .pf-card:hover .pf-caption-title {
      color: var(--gold-ink);
    }
    .pf-caption-loc {
      font-size: 11px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: var(--muted-editorial);
    }
    .pf-empty {
      grid-column: 1 / -1;
      text-align: center;
      padding: 64px 20px;
      border: 1px solid var(--hairline);
      font-family: var(--serif);
      font-size: 24px;
      font-style: italic;
      color: var(--muted-editorial);
    }

    /* About / Monograph Spread */
    .about-grid {
      display: grid;
      grid-template-columns: minmax(0, 0.92fr) minmax(0, 1.15fr);
      gap: clamp(32px, 6vw, 88px);
      align-items: center;
    }
    .about-plaque {
      background: var(--obsidian);
      color: #faf7f2;
      padding: clamp(40px, 5vw, 64px) clamp(30px, 4vw, 52px);
      position: relative;
      overflow: hidden;
      min-height: 460px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .about-plaque::before {
      content: '';
      position: absolute;
      inset: 14px;
      border: 1px solid rgba(232, 211, 170, 0.2);
      pointer-events: none;
    }
    .about-plaque::after {
      content: '';
      position: absolute;
      inset: 0;
      background: radial-gradient(circle at 86% 14%, rgba(200, 167, 108, 0.22), transparent 52%);
      pointer-events: none;
    }
    .about-quote-mark {
      position: relative;
      z-index: 1;
      width: 38px;
      height: 1px;
      background: var(--gold-accent);
      margin-bottom: 26px;
      user-select: none;
    }
    .about-quote {
      position: relative;
      z-index: 1;
      font-family: var(--serif);
      font-size: clamp(27px, 2.7vw, 37px);
      font-weight: 300;
      font-style: italic;
      line-height: 1.28;
      color: #fffcf7;
      margin-bottom: 42px;
    }
    .about-meta {
      position: relative;
      z-index: 1;
      padding-top: 22px;
      border-top: 1px solid rgba(255, 252, 247, 0.14);
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .about-meta-studio {
      font-size: 11px;
      font-weight: 500;
      letter-spacing: 0.24em;
      text-transform: uppercase;
      color: var(--gold-pale);
    }
    .about-meta-loc {
      font-size: 11px;
      letter-spacing: 0.14em;
      color: rgba(255, 250, 242, 0.62);
    }
    .about-copy .sec-title {
      margin-bottom: 24px;
    }
    .about-lead {
      font-size: 16px;
      font-weight: 300;
      line-height: 1.84;
      color: var(--ink-editorial);
      margin-bottom: 18px;
      max-width: 54ch;
    }
    .about-secondary {
      font-size: 14.5px;
      font-weight: 300;
      line-height: 1.8;
      color: var(--muted-editorial);
      margin-bottom: 34px;
      max-width: 54ch;
    }
    .spec-index {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0 28px;
      border-top: 1px solid var(--hairline-strong);
    }
    .spec-item {
      padding: 13px 0;
      border-bottom: 1px solid var(--hairline);
      font-size: 11.5px;
      font-weight: 500;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--ink-editorial);
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .spec-item::before {
      content: '';
      width: 12px;
      height: 1px;
      background: var(--gold-ink);
      flex-shrink: 0;
    }

    /* Quiet Process Strip */
    .process-band {
      padding: clamp(56px, 7vw, 88px) clamp(20px, 4.5vw, 64px);
      background: var(--canvas);
      border-bottom: 1px solid var(--hairline);
    }
    .process-inner {
      max-width: 1360px;
      margin: 0 auto;
    }
    .process-head {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: clamp(28px, 4vw, 44px);
    }
    .process-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: clamp(24px, 4vw, 56px);
    }
    .process-step {
      padding-top: 22px;
      border-top: 1px solid var(--hairline-strong);
    }
    .process-roman {
      font-family: var(--serif);
      font-style: italic;
      font-size: 28px;
      font-weight: 300;
      color: var(--gold-ink);
      margin-bottom: 12px;
    }
    .process-step h3 {
      font-family: var(--serif);
      font-size: 26px;
      font-weight: 400;
      line-height: 1.15;
      color: var(--ink-editorial);
      margin-bottom: 10px;
    }
    .process-step p {
      font-size: 13.5px;
      font-weight: 300;
      line-height: 1.75;
      color: var(--muted-editorial);
    }

    /* Investment / Packages */
    .pkg-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: clamp(20px, 2.6vw, 32px);
      align-items: stretch;
    }
    .pkg-grid.pkg-count-1 {
      grid-template-columns: minmax(0, 560px);
      justify-content: center;
    }
    .pkg-grid.pkg-count-2,
    .pkg-grid.pkg-count-4 {
      grid-template-columns: repeat(2, minmax(0, 500px));
      justify-content: center;
    }
    .pkg-card {
      background: #ffffff;
      border: 1px solid var(--hairline);
      padding: clamp(34px, 4vw, 46px) clamp(26px, 3vw, 36px);
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      transition: transform 360ms var(--ease-editorial), border-color 280ms ease;
    }
    .pkg-card:hover {
      transform: translateY(-4px);
      border-color: var(--hairline-strong);
    }
    .pkg-card.featured {
      background: var(--obsidian);
      color: #fffcf7;
      border-color: rgba(200, 167, 108, 0.45);
      position: relative;
    }
    .pkg-card.featured::before {
      content: '';
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      height: 2px;
      background: linear-gradient(90deg, var(--gold-accent), var(--gold-pale), var(--gold-accent));
    }
    .pkg-badge {
      font-size: 9.5px;
      font-weight: 600;
      letter-spacing: 0.24em;
      text-transform: uppercase;
      color: var(--gold-ink);
      margin-bottom: 14px;
    }
    .pkg-card.featured .pkg-badge {
      color: var(--gold-pale);
    }
    .pkg-title {
      font-family: var(--serif);
      font-size: clamp(30px, 2.8vw, 36px);
      font-weight: 400;
      line-height: 1.08;
      margin-bottom: 12px;
    }
    .pkg-price {
      font-family: var(--serif);
      font-style: italic;
      font-size: 21px;
      font-weight: 400;
      color: var(--gold-ink);
      margin-bottom: 16px;
    }
    .pkg-card.featured .pkg-price {
      color: var(--gold-pale);
    }
    .pkg-sub {
      font-size: 13.5px;
      font-weight: 300;
      color: var(--muted-editorial);
      margin-bottom: 24px;
      line-height: 1.7;
    }
    .pkg-card.featured .pkg-sub {
      color: rgba(255, 250, 242, 0.72);
    }
    .pkg-list {
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: 12px;
      font-size: 13px;
      font-weight: 300;
      line-height: 1.6;
      color: var(--ink-editorial);
      margin-bottom: 34px;
      border-top: 1px solid var(--hairline);
      padding-top: 22px;
    }
    .pkg-card.featured .pkg-list {
      color: rgba(255, 250, 242, 0.88);
      border-top-color: var(--hairline-light);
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
      background: var(--gold-accent);
    }
    .pkg-cta {
      display: block;
      text-align: center;
      text-decoration: none;
      padding: 15px 20px;
      border: 1px solid var(--ink-editorial);
      color: var(--ink-editorial);
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      transition: background 240ms var(--ease-editorial),
                  color 240ms var(--ease-editorial),
                  border-color 240ms var(--ease-editorial);
    }
    .pkg-cta:hover {
      background: var(--obsidian);
      border-color: var(--obsidian);
      color: #fffcf7;
    }
    .pkg-card.featured .pkg-cta {
      background: #f5ecdc;
      border-color: #f5ecdc;
      color: #161410;
    }
    .pkg-card.featured .pkg-cta:hover {
      background: #fffcf7;
      border-color: #fffcf7;
      color: #161410;
    }

    /* Private Client Zone Obsidian Vault */
    .client-zone {
      background:
        radial-gradient(circle at 20% 15%, rgba(200, 167, 108, 0.16), transparent 46%),
        radial-gradient(circle at 82% 85%, rgba(164, 114, 86, 0.12), transparent 48%),
        var(--obsidian);
      color: #fffcf7;
      padding: clamp(72px, 8.5vw, 112px) clamp(20px, 4.5vw, 64px);
    }
    .client-zone-inner {
      max-width: 820px;
      margin: 0 auto;
      text-align: center;
      padding: clamp(36px, 5vw, 62px) clamp(22px, 4vw, 56px);
      border: 1px solid rgba(232, 211, 170, 0.2);
      position: relative;
    }
    .client-zone .sec-kicker {
      color: var(--gold-pale);
      justify-content: center;
    }
    .cz-brand-logo {
      display: block;
      height: 56px;
      width: auto;
      max-width: min(240px, 70vw);
      object-fit: contain;
      margin: 0 auto 22px;
      opacity: 0.92;
    }
    .client-zone .sec-title {
      color: #fffcf7;
      margin-bottom: 16px;
    }
    .client-zone .sec-title em {
      color: var(--gold-pale);
    }
    .cz-desc {
      font-size: 14.5px;
      font-weight: 300;
      color: rgba(255, 250, 242, 0.74);
      line-height: 1.76;
      max-width: 52ch;
      margin: 0 auto;
    }
    .cz-desc strong {
      color: #fffcf7;
      font-weight: 500;
    }
    .cz-form {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      margin: 32px auto 0;
      max-width: 560px;
      border: 1px solid rgba(255, 252, 247, 0.24);
      background: rgba(255, 255, 255, 0.04);
      transition: border-color 240ms ease;
    }
    .cz-form:focus-within {
      border-color: var(--gold-pale);
    }
    .cz-input {
      flex: 1 1 250px;
      height: 54px;
      padding: 0 20px;
      border: none;
      background: transparent;
      color: #fffcf7;
      font-family: inherit;
      font-size: 14px;
      font-weight: 300;
      outline: none;
    }
    .cz-input::placeholder {
      color: rgba(255, 252, 247, 0.44);
    }
    .cz-submit {
      height: 54px;
      padding: 0 28px;
      border: none;
      background: #f5ecdc;
      color: #161410;
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      transition: background 220ms ease;
      white-space: nowrap;
    }
    .cz-submit:hover {
      background: #fffcf7;
    }
    .cz-msg {
      margin-top: 14px;
      font-size: 13px;
      min-height: 20px;
      color: var(--gold-pale);
    }
    .cz-trust {
      margin-top: 28px;
      padding-top: 22px;
      border-top: 1px solid rgba(255, 252, 247, 0.1);
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 10px 26px;
      font-size: 10px;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      color: rgba(255, 250, 242, 0.56);
    }

    /* Editorial Contact Spread */
    .contact-grid {
      display: grid;
      grid-template-columns: minmax(0, 0.92fr) minmax(0, 1.08fr);
      gap: clamp(36px, 6vw, 88px);
      align-items: start;
    }
    .contact-intro .sec-title {
      margin-bottom: 18px;
    }
    .contact-intro .sec-desc {
      margin-bottom: 36px;
    }
    .contact-directory {
      border-top: 1px solid var(--hairline-strong);
    }
    .contact-item {
      padding: 18px 0;
      border-bottom: 1px solid var(--hairline);
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .contact-label {
      font-size: 9.5px;
      letter-spacing: 0.24em;
      text-transform: uppercase;
      color: var(--subtle-editorial);
      font-weight: 600;
    }
    .contact-val {
      font-family: var(--serif);
      font-size: clamp(22px, 2vw, 27px);
      font-weight: 400;
      text-decoration: none;
      color: var(--ink-editorial);
      word-break: break-word;
      transition: color 200ms ease;
    }
    a.contact-val:hover {
      color: var(--gold-ink);
    }

    .contact-folio {
      background: #ffffff;
      border: 1px solid var(--hairline);
      padding: clamp(32px, 4.5vw, 52px) clamp(24px, 4vw, 48px);
    }
    .folio-head {
      font-family: var(--serif);
      font-size: 28px;
      font-weight: 400;
      color: var(--ink-editorial);
      margin-bottom: 6px;
    }
    .folio-sub {
      font-size: 13px;
      font-weight: 300;
      color: var(--muted-editorial);
      margin-bottom: 30px;
    }
    .field {
      margin-bottom: 22px;
    }
    .field label {
      display: block;
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      color: var(--subtle-editorial);
      margin-bottom: 6px;
    }
    .field input,
    .field textarea {
      width: 100%;
      padding: 12px 0 11px;
      border: none;
      border-bottom: 1px solid var(--hairline-strong);
      border-radius: 0;
      background: transparent;
      font-family: inherit;
      font-size: 15px;
      font-weight: 300;
      color: var(--ink-editorial);
      outline: none;
      transition: border-color 240ms ease;
    }
    .field input::placeholder,
    .field textarea::placeholder {
      color: rgba(99, 94, 86, 0.52);
    }
    .field input:focus,
    .field textarea:focus {
      border-bottom-color: var(--gold-ink);
    }
    .field textarea {
      min-height: 112px;
      resize: vertical;
      line-height: 1.68;
    }
    .btn-dark {
      width: 100%;
      height: 54px;
      margin-top: 8px;
      border: 1px solid var(--obsidian);
      background: var(--obsidian);
      color: #fffcf7;
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.24em;
      text-transform: uppercase;
      transition: background 240ms var(--ease-editorial), color 240ms var(--ease-editorial);
    }
    .btn-dark:hover:not(:disabled) {
      background: #2b2823;
      color: var(--gold-pale);
    }
    .btn-dark:disabled {
      opacity: 0.65;
      cursor: wait;
    }
    .contact-status {
      margin-top: 14px;
      font-size: 13px;
      color: var(--gold-ink);
      min-height: 20px;
    }

    /* Architectural Editorial Footer */
    footer {
      border-top: 1px solid var(--hairline);
      background: var(--linen);
      padding: clamp(40px, 5vw, 60px) clamp(20px, 4.5vw, 64px) 32px;
    }
    .footer-inner {
      max-width: 1360px;
      margin: 0 auto;
    }
    .footer-top {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 24px;
      padding-bottom: 28px;
      border-bottom: 1px solid var(--hairline);
    }
    .footer-brand {
      display: flex;
      align-items: center;
      gap: 12px;
      text-decoration: none;
      font-size: 11px;
      font-weight: 500;
      letter-spacing: 0.24em;
      text-transform: uppercase;
      color: var(--ink-editorial);
    }
    .footer-brand-mark {
      width: 30px;
      height: 30px;
      border-radius: 50%;
      background: var(--obsidian);
      color: var(--gold-pale);
      font-family: var(--serif);
      font-size: 15px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .footer-logo {
      display: block;
      height: 62px;
      width: auto;
      max-width: min(260px, 72vw);
      object-fit: contain;
      object-position: left center;
      transition: opacity 220ms ease;
    }
    .footer-brand:hover .footer-logo {
      opacity: 0.8;
    }
    .footer-nav {
      display: flex;
      flex-wrap: wrap;
      gap: 14px 28px;
      font-size: 10.5px;
      font-weight: 500;
      letter-spacing: 0.2em;
      text-transform: uppercase;
      color: var(--muted-editorial);
    }
    .footer-nav a {
      text-decoration: none;
      transition: color 200ms ease;
    }
    .footer-nav a:hover {
      color: var(--ink-editorial);
    }
    .footer-bottom {
      padding-top: 22px;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      font-size: 11px;
      letter-spacing: 0.06em;
      color: var(--subtle-editorial);
    }

    /* Fullscreen Museum Lightbox */
    .modal-bg {
      position: fixed;
      inset: 0;
      background: rgba(12, 11, 10, 0.96);
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      z-index: 90;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: clamp(16px, 2.5vw, 30px) clamp(18px, 4vw, 48px);
      color: #fffcf7;
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transition: opacity 320ms var(--ease-editorial), visibility 0s linear 320ms;
    }
    .modal-bg.open {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
      transition: opacity 320ms var(--ease-editorial), visibility 0s linear 0s;
    }
    .lb-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding-bottom: 12px;
      border-bottom: 1px solid rgba(255, 252, 247, 0.1);
    }
    .lb-meta-top {
      display: flex;
      align-items: center;
      gap: 16px;
      font-size: 10.5px;
      letter-spacing: 0.24em;
      text-transform: uppercase;
      color: rgba(255, 250, 242, 0.68);
    }
    .lb-counter {
      font-family: var(--serif);
      font-style: italic;
      font-size: 16px;
      letter-spacing: 0.08em;
      color: var(--gold-pale);
    }
    .modal-close {
      width: 42px;
      height: 42px;
      border-radius: 50%;
      border: 1px solid rgba(255, 252, 247, 0.24);
      background: transparent;
      color: #fffcf7;
      font-size: 15px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: border-color 220ms ease, background 220ms ease, color 220ms ease;
    }
    .modal-close:hover {
      border-color: var(--gold-pale);
      color: var(--gold-pale);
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
      max-width: min(82vw, 1120px);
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
      border: 1px solid rgba(255, 252, 247, 0.24);
      background: rgba(14, 13, 12, 0.56);
      color: #fffcf7;
      font-size: 20px;
      line-height: 1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: border-color 220ms ease, color 220ms ease, background 220ms ease;
    }
    .lb-nav:hover {
      border-color: var(--gold-pale);
      color: var(--gold-pale);
      background: rgba(14, 13, 12, 0.85);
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
      border-top: 1px solid rgba(255, 252, 247, 0.1);
    }
    .lb-title {
      font-family: var(--serif);
      font-size: clamp(24px, 3vw, 34px);
      font-weight: 300;
      line-height: 1.1;
      color: #fffcf7;
      margin-bottom: 3px;
    }
    .lb-loc {
      font-size: 11px;
      letter-spacing: 0.18em;
      text-transform: uppercase;
      color: rgba(255, 250, 242, 0.62);
    }

    /* Gentle Scroll Reveal (always visible without JS or reduced motion) */
    .js-ready .reveal {
      opacity: 0;
      transform: translateY(18px);
      transition: opacity 720ms var(--ease-editorial), transform 720ms var(--ease-editorial);
    }
    .js-ready .reveal.in-view {
      opacity: 1;
      transform: translateY(0);
    }

    @media (prefers-reduced-motion: reduce) {
      .hero-bg-img { animation: none; transform: none; }
      .js-ready .reveal { opacity: 1; transform: none; transition: none; }
      .pf-frame img, .pf-art, .pkg-card, .btn-editorial-light { transition: none; }
    }

    /* Responsive Breakpoints */
    @media (max-width: 1080px) {
      .manifesto-inner {
        grid-template-columns: 1fr;
      }
      .manifesto-pillars {
        border-left: none;
        border-top: 1px solid var(--hairline);
        padding-left: 0;
        padding-top: 26px;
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
      .sec-head-split,
      .about-grid,
      .process-grid,
      .contact-grid {
        grid-template-columns: 1fr;
      }
      .about-plaque {
        min-height: 360px;
      }
      .pf-grid,
      .pf-grid.cols-2 {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        column-gap: 20px;
        row-gap: 36px;
      }
      .pf-grid.cols-1 {
        grid-template-columns: 1fr;
      }
      .lb-stage {
        padding: 14px 44px;
      }
    }

    @media (max-width: 600px) {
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
        height: 46px;
        max-width: min(204px, calc(100vw - 104px));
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
            rgba(16, 14, 12, 0.44) 0%,
            rgba(16, 14, 12, 0.04) 24%,
            rgba(16, 14, 12, 0.12) 44%,
            rgba(14, 12, 10, 0.72) 68%,
            rgba(12, 11, 9, 0.92) 100%
          );
      }
      .hero-frame-rule {
        padding-top: 20px;
      }
      .kicker {
        font-size: 9.5px;
        letter-spacing: 0.2em;
        line-height: 1.5;
        margin-bottom: 10px;
      }
      .kicker::before {
        display: none;
      }
      .hero-side {
        gap: 16px;
      }
      .hero-sub {
        font-size: 13.5px;
        line-height: 1.62;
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
      .hero-client-link {
        font-size: 10px;
        letter-spacing: 0.18em;
      }
      .manifesto-pillars,
      .spec-index {
        grid-template-columns: 1fr;
      }
      .pf-grid,
      .pf-grid.cols-2 {
        grid-template-columns: 1fr;
        row-gap: 40px;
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
        height: 42px;
        max-width: min(184px, calc(100vw - 100px));
      }
      .hero {
        padding-top: 94px;
        padding-bottom: 24px;
      }
      .hero h1 {
        font-size: clamp(32px, 10vw, 42px);
        line-height: 1.02;
      }
      .hero-sub {
        font-size: 13px;
        line-height: 1.58;
      }
      .hero-client-link {
        display: inline-block;
        line-height: 1.45;
      }
    }
  </style>
</head>
<body>
  <a class="skip-link" href="#portfolio">Przejdź do treści</a>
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
      <a href="#portfolio"><span>Portfolio</span><span class="idx">01</span></a>
      <a href="#o-mnie"><span>O mnie</span><span class="idx">02</span></a>
      <a href="#oferta"><span>Oferta</span><span class="idx">03</span></a>
      <a href="#strefa-klienta"><span>Strefa Klienta</span><span class="idx">04</span></a>
      <a href="#kontakt"><span>Kontakt</span><span class="idx">05</span></a>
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

  <main>
    <section class="hero" id="top">
      ${heroUrl ? `<img class="hero-bg-img" src="${heroUrl}" alt="${studioName}" fetchpriority="high" />` : ""}
      <div class="hero-overlay"></div>
      <div class="hero-frame-rule">
        <div class="hero-inner">
          <div>
            ${location ? `<div class="kicker">${location}</div>` : ""}
            <h1>${heroTitleHtml}</h1>
          </div>
          <div class="hero-side">
            <p class="hero-sub">${heroLeadText}</p>
            <div class="hero-actions">
              <a class="btn-editorial-light" href="#portfolio">Zobacz portfolio</a>
              <a class="btn-outline-light" href="#kontakt">Zapytaj o termin</a>
            </div>
            <a class="hero-client-link" href="#strefa-klienta">Strefa Klienta · Otwórz prywatną galerię →</a>
          </div>
        </div>
      </div>
    </section>

    <section class="manifesto" aria-label="Filozofia studia">
      <div class="manifesto-inner reveal">
        <p class="manifesto-lead">
          Fotografia, która <em>nie podąża za chwilową modą</em> — spokojna, jasna i prawdziwa, do której wraca się po latach z tym samym wzruszeniem.
        </p>
        <div class="manifesto-pillars">
          <div>
            <div class="pillar-num">I.</div>
            <div class="pillar-label">Światło</div>
            <p class="pillar-desc">Naturalne tony, złota godzina i autorska, spójna obróbka bez sztucznych filtrów.</p>
          </div>
          <div>
            <div class="pillar-num">II.</div>
            <div class="pillar-label">Obecność</div>
            <p class="pillar-desc">Dyskretny reportaż pełen spokoju — bez sztywnego pozowania i stresu przed obiektywem.</p>
          </div>
          <div>
            <div class="pillar-num">III.</div>
            <div class="pillar-label">Archiwum</div>
            <p class="pillar-desc">Elegancka galeria online na hasło z pobieraniem pełnej rozdzielczości sRGB i paczką ZIP.</p>
          </div>
        </div>
      </div>
    </section>

    <section class="section" id="portfolio">
      <div class="sec-head-split reveal">
        <div>
          <div class="sec-kicker"><span class="sec-kicker-num">01</span><span>Wybrane historie</span></div>
          <h2 class="sec-title">Portfolio <em>&amp;</em> Światło</h2>
        </div>
        <p class="sec-desc">Naturalne światło, cisza między kadrami i prawdziwe emocje — od intymnych ślubów i wyjazdowych plenerów po rodzinne uroczystości i kobiece portrety.</p>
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
        <div class="pf-count-note" id="pf-count-note">Kliknij kadr, aby otworzyć pełny podgląd</div>
      </div>

      <div class="pf-grid" id="pf-grid" role="tabpanel" aria-label="Galeria portfolio"></div>
    </section>

    <div class="section-band">
      <section class="section" id="o-mnie">
        <div class="about-grid">
          <div class="about-plaque reveal">
            <div>
              <div class="about-quote-mark" aria-hidden="true"></div>
              <blockquote class="about-quote">„Najpiękniejsze zdjęcia powstają wtedy, gdy zapominacie o aparacie i po prostu jesteście blisko siebie.”</blockquote>
            </div>
            <div class="about-meta">
              <span class="about-meta-studio">${studioName}</span>
              ${location ? `<span class="about-meta-loc">${location}</span>` : ""}
            </div>
          </div>

          <div class="about-copy reveal">
            <div class="sec-kicker"><span class="sec-kicker-num">02</span><span>O studiu</span></div>
            <h2 class="sec-title">Poznajmy się <em>bliżej</em></h2>
            <p class="about-lead">${bio}</p>
            <p class="about-secondary">Po każdej sesji otrzymujecie dostęp do prywatnej, eleganckiej galerii online na hasło — z wygodnym zaznaczaniem ulubionych kadrów serduszkiem i pobieraniem w pełnej rozdzielczości sRGB bez utraty jakości.</p>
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

    <section class="process-band" aria-label="Jak przebiega współpraca">
      <div class="process-inner">
        <div class="process-head reveal">
          <div class="sec-kicker" style="margin-bottom:0;"><span class="sec-kicker-num">03</span><span>Przebieg współpracy</span></div>
          <span class="pf-count-note">Od pierwszego maila do gotowego archiwum</span>
        </div>
        <div class="process-grid">
          <article class="process-step reveal">
            <div class="process-roman">I.</div>
            <h3>Rozmowa i dobór światła</h3>
            <p>Ustalamy charakter Waszego dnia lub sesji, najpiękniejszą porę światła oraz lokalizację — bez pośpiechu i gotowych schematów.</p>
          </article>
          <article class="process-step reveal">
            <div class="process-roman">II.</div>
            <h3>Spokój w dniu zdjęć</h3>
            <p>Towarzyszę dyskretnie, podpowiadam naturalny ruch zamiast sztywnych póz i skupiam się na drobnych gestach, które budują historię.</p>
          </article>
          <article class="process-step reveal">
            <div class="process-roman">III.</div>
            <h3>Prywatna galeria online</h3>
            <p>Gotowe kadry trafiają do chronionej hasłem galerii — z podziałem na rozdziały, serduszkami do ulubionych i pobieraniem pełnej paczki ZIP.</p>
          </article>
        </div>
      </div>
    </section>

    <section class="section" id="oferta">
      <div class="sec-head-split reveal">
        <div>
          <div class="sec-kicker"><span class="sec-kicker-num">04</span><span>Oferta &amp; Sesje</span></div>
          <h2 class="sec-title">Inwestycja we <em>wspomnienia</em></h2>
        </div>
        <p class="sec-desc">Każdą historię traktuję indywidualnie — napisz datę i miejsce Waszego wydarzenia, a przygotuję pełną ofertę z wolnymi terminami.</p>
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

    <section class="client-zone" id="strefa-klienta">
      <div class="client-zone-inner reveal">
        ${
          logoLightUrl
            ? `<img class="cz-brand-logo" src="${logoLightUrl}" alt="${studioName}" loading="lazy" decoding="async" data-logo-fallback="hide" />`
            : ""
        }
        <div class="sec-kicker"><span class="sec-kicker-num">05</span><span>Strefa Klienta</span></div>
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

    <section class="section" id="kontakt">
      <div class="contact-grid">
        <div class="contact-intro reveal">
          <div class="sec-kicker"><span class="sec-kicker-num">06</span><span>Kontakt</span></div>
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
        <a class="footer-brand${logoDarkUrl ? " has-logo" : ""}" href="#top"${logoDarkUrl ? ` aria-label="${studioName}"` : ""}>
          ${
            logoDarkUrl
              ? `<img class="footer-logo" src="${logoDarkUrl}" alt="${studioName}" loading="lazy" decoding="async" data-logo-fallback="footer" />`
              : `<span class="footer-brand-mark">${studioInitial}</span><span>${studioName}</span>`
          }
        </a>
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
    const trackedSectionIds = ['top', 'portfolio', 'o-mnie', 'oferta', 'strefa-klienta', 'kontakt'];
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
      }, { threshold: 0.08, rootMargin: '0px 0px -30px 0px' });
      revealEls.forEach((el) => io.observe(el));
    } else {
      revealEls.forEach((el) => el.classList.add('in-view'));
    }

    // Portfolio rendering & editorial filter
    let activeCat = 'Wszystkie';
    let currentList = PORTFOLIO_ITEMS;
    let activeModalIdx = -1;
    let lastModalTrigger = null;
    let switchTimer = null;
    const pfGrid = document.getElementById('pf-grid');

    function renderPortfolio() {
      currentList = activeCat === 'Wszystkie'
        ? PORTFOLIO_ITEMS
        : PORTFOLIO_ITEMS.filter((it) => it.category === activeCat);

      pfGrid.classList.remove('staggered', 'cols-1', 'cols-2');
      if (currentList.length === 1) {
        pfGrid.classList.add('cols-1');
      } else if (currentList.length === 2) {
        pfGrid.classList.add('cols-2');
      } else if (currentList.length >= 4) {
        pfGrid.classList.add('staggered');
      }

      if (!currentList.length) {
        pfGrid.innerHTML = PORTFOLIO_ITEMS.length === 0
          ? '<div class="pf-empty">Wybrane historie wkrótce pojawią się w portfolio.</div>'
          : '<div class="pf-empty">Brak zdjęć w wybranej kategorii.</div>';
        return;
      }

      pfGrid.innerHTML = currentList.map((it, idx) => {
        const aspectCls = it.aspect === 'landscape' ? ' landscape' : (it.aspect === 'tall' ? ' tall' : '');
        const rawP = Array.isArray(it.palette) && it.palette.length >= 3 ? it.palette : ['#ede6da', '#b8945a', '#24211e'];
        const p0 = safeHex(rawP[0], '#ede6da');
        const p1 = safeHex(rawP[1], '#b8945a');
        const p2 = safeHex(rawP[2], '#24211e');
        const imgUrl = safeUrl(it.image_url);
        const inner = imgUrl
          ? '<img src="' + escHtml(imgUrl) + '" alt="' + escHtml(it.title) + '" loading="lazy" />'
          : '<div class="pf-art" style="background:radial-gradient(circle at 28% 24%, ' + p0 + ' 0%, ' + p1 + ' 55%, ' + p2 + ' 100%);">'
              + '<span class="pf-art-badge">' + escHtml(it.category) + '</span>'
            + '</div>';
        return '<article class="pf-card' + aspectCls + '" data-pf-idx="' + idx + '" tabindex="0" role="button" aria-label="Otwórz kadr: ' + escHtml(it.title) + '">'
          + '<div class="pf-frame">' + inner + '<span class="pf-hover-cue">Zobacz kadr</span></div>'
          + '<div class="pf-meta">'
            + '<div class="pf-meta-top">'
              + '<span class="pf-index">' + padIndex(idx + 1) + '</span>'
              + '<span class="pf-rule" aria-hidden="true"></span>'
              + '<span class="pf-cat">' + escHtml(it.category) + '</span>'
            + '</div>'
            + '<h3 class="pf-caption-title">' + escHtml(it.title) + '</h3>'
            + '<div class="pf-caption-loc">' + escHtml(it.location) + '</div>'
          + '</div>'
          + '</article>';
      }).join('');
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
      const rawP = Array.isArray(item.palette) && item.palette.length >= 3 ? item.palette : ['#ede6da', '#b8945a', '#24211e'];
      const p0 = safeHex(rawP[0], '#ede6da');
      const p1 = safeHex(rawP[1], '#b8945a');
      const p2 = safeHex(rawP[2], '#24211e');
      const imgUrl = safeUrl(item.image_url);

      lbMedia.style.opacity = '0.35';
      lbMedia.innerHTML = imgUrl
        ? '<img src="' + escHtml(imgUrl) + '" alt="' + escHtml(item.title) + '" />'
        : '<div class="pf-art" style="background:radial-gradient(circle at 28% 24%, ' + p0 + ' 0%, ' + p1 + ' 55%, ' + p2 + ' 100%);"><span class="pf-art-badge">' + escHtml(item.category) + '</span></div>';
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
