import type { SiteProfile } from "../db";
import {
  escapeHtml,
  instagramHref,
  phoneHref,
  SHARED_FONTS_HEAD,
  SHARED_TOKENS_CSS,
} from "./shared";

export function renderPortfolioPage(profile: SiteProfile, galleryPathPrefix = "/g/"): string {
  const categories = [
    "Wszystkie",
    ...Array.from(new Set(profile.portfolio.map((item) => item.category).filter(Boolean))),
  ];

  const portfolioJson = JSON.stringify(profile.portfolio).replace(/</g, "\\u003c");
  const studioInitial = escapeHtml(profile.brand_initial || "M");
  const studioName = escapeHtml(profile.studio_name);
  const tagline = escapeHtml(profile.tagline);
  const location = escapeHtml(profile.location);
  const bio = escapeHtml(profile.bio);
  const phone = escapeHtml(profile.phone);
  const phoneUrl = escapeHtml(phoneHref(profile.phone));
  const email = escapeHtml(profile.email);
  const ig = escapeHtml(profile.instagram);
  const igUrl = escapeHtml(instagramHref(profile.instagram));
  const fbUrl = escapeHtml(profile.facebook_url || "");
  const heroUrl = escapeHtml(profile.hero_photo_url || "");

  return `<!DOCTYPE html>
<html lang="pl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${studioName} — Fotografia ślubna i plenerowa</title>
  <meta name="description" content="${studioName} — ${tagline}. Śluby, sesje narzeczeńskie, uroczystości rodzinne i sesje portretowe." />
  ${SHARED_FONTS_HEAD}
  <style>
    ${SHARED_TOKENS_CSS}

    /* Sticky Editorial Navigation */
    .nav {
      position: fixed;
      top: 0; left: 0; right: 0;
      z-index: 40;
      height: 76px;
      padding: 0 clamp(20px, 4vw, 56px);
      display: flex;
      align-items: center;
      justify-content: space-between;
      transition: background 240ms ease, border-color 240ms ease, color 240ms ease;
      color: #fffcf7;
      border-bottom: 1px solid rgba(255, 252, 247, 0.12);
      background: rgba(20, 18, 16, 0.24);
      backdrop-filter: blur(12px);
    }
    .nav.scrolled {
      background: rgba(250, 248, 245, 0.94);
      color: var(--ink);
      border-bottom-color: var(--line);
    }
    .nav-brand {
      display: flex;
      align-items: center;
      gap: 12px;
      text-decoration: none;
      font-size: 11px;
      font-weight: 500;
      letter-spacing: 0.22em;
      text-transform: uppercase;
    }
    .brand-mark {
      width: 32px;
      height: 32px;
      border-radius: 50%;
      border: 1px solid rgba(229, 203, 148, 0.55);
      background: rgba(20, 18, 16, 0.45);
      color: var(--gold-bright);
      font-family: var(--serif);
      font-size: 16px;
      font-weight: 500;
      letter-spacing: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .nav.scrolled .brand-mark {
      background: var(--ink);
      color: var(--gold-soft);
    }
    .nav-links {
      display: flex;
      align-items: center;
      gap: 28px;
      font-size: 11px;
      font-weight: 500;
      letter-spacing: 0.18em;
      text-transform: uppercase;
    }
    .nav-links a {
      text-decoration: none;
      opacity: 0.88;
      transition: opacity 160ms ease, color 160ms ease;
    }
    .nav-links a:hover { opacity: 1; color: var(--gold); }
    .nav-client-btn {
      padding: 9px 18px;
      border-radius: 999px;
      border: 1px solid rgba(229, 203, 148, 0.72);
      background: rgba(28, 27, 25, 0.35);
      color: #fffcf7;
      text-decoration: none;
      font-size: 10.5px;
      font-weight: 500;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      transition: background 180ms ease, color 180ms ease;
    }
    .nav.scrolled .nav-client-btn {
      background: var(--ink);
      color: var(--alabaster);
      border-color: var(--ink);
    }
    .nav-client-btn:hover { background: var(--gold); border-color: var(--gold); color: #16140f; }

    /* Hero */
    .hero {
      position: relative;
      min-height: 92svh;
      display: flex;
      align-items: flex-end;
      justify-content: center;
      padding: 120px clamp(20px, 5vw, 56px) 84px;
      background:
        radial-gradient(circle at 75% 24%, rgba(212, 169, 118, 0.36), transparent 46%),
        radial-gradient(circle at 22% 76%, rgba(184, 122, 94, 0.28), transparent 50%),
        linear-gradient(155deg, #2b2622 0%, #1b1815 48%, #151311 100%);
      overflow: hidden;
      color: #fffcf7;
      text-align: center;
    }
    .hero-bg-img {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: cover;
      object-position: center 38%;
      filter: contrast(1.03) saturate(0.96);
    }
    .hero-overlay {
      position: absolute;
      inset: 0;
      background: linear-gradient(
        to bottom,
        rgba(18, 15, 13, 0.42) 0%,
        rgba(18, 15, 13, 0.08) 38%,
        rgba(15, 13, 11, 0.72) 100%
      );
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
    .hero-inner {
      position: relative;
      z-index: 2;
      max-width: 860px;
    }
    .kicker {
      display: inline-flex;
      align-items: center;
      gap: 14px;
      font-size: 11px;
      letter-spacing: 0.3em;
      text-transform: uppercase;
      color: rgba(255, 248, 236, 0.88);
      margin-bottom: 18px;
    }
    .kicker::before, .kicker::after {
      content: '';
      width: 30px;
      height: 1px;
      background: rgba(235, 214, 174, 0.65);
    }
    .hero h1 {
      font-family: var(--serif);
      font-size: clamp(48px, 7.2vw, 94px);
      font-weight: 400;
      line-height: 0.96;
      letter-spacing: 0.01em;
      margin-bottom: 20px;
      text-shadow: 0 8px 34px rgba(0, 0, 0, 0.32);
    }
    .hero h1 em {
      font-style: italic;
      color: var(--gold-bright);
    }
    .hero-sub {
      font-size: clamp(14px, 1.4vw, 16px);
      font-weight: 300;
      color: rgba(255, 250, 242, 0.86);
      max-width: 620px;
      margin: 0 auto 34px;
      line-height: 1.7;
    }
    .hero-actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 12px;
    }
    .btn-gold {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      padding: 14px 32px;
      border-radius: 2px;
      border: 1px solid rgba(243, 223, 186, 0.85);
      background: linear-gradient(135deg, #ebd29d 0%, #c9a66b 100%);
      color: #16140f;
      text-decoration: none;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.22em;
      text-transform: uppercase;
    }
    .btn-outline-light {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      padding: 14px 30px;
      border-radius: 2px;
      border: 1px solid rgba(255, 252, 247, 0.45);
      background: rgba(20, 18, 15, 0.34);
      backdrop-filter: blur(10px);
      color: #fffcf7;
      text-decoration: none;
      font-size: 11px;
      font-weight: 500;
      letter-spacing: 0.22em;
      text-transform: uppercase;
    }
    .btn-outline-light:hover { border-color: var(--gold-soft); color: var(--gold-bright); }

    /* Sections */
    .section {
      padding: clamp(64px, 8vw, 108px) clamp(20px, 5vw, 56px);
      max-width: 1320px;
      margin: 0 auto;
    }
    .section-band {
      background: var(--paper);
      border-top: 1px solid var(--line);
      border-bottom: 1px solid var(--line);
    }
    .sec-head {
      text-align: center;
      max-width: 680px;
      margin: 0 auto 44px;
    }
    .sec-kicker {
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.28em;
      text-transform: uppercase;
      color: var(--gold);
      margin-bottom: 10px;
    }
    .sec-title {
      font-family: var(--serif);
      font-size: clamp(34px, 4.4vw, 54px);
      font-weight: 400;
      line-height: 1.04;
      color: var(--ink);
      margin-bottom: 12px;
    }
    .sec-title em { font-style: italic; color: var(--gold); }
    .sec-desc {
      font-size: 14px;
      color: var(--muted);
      line-height: 1.7;
    }

    /* Portfolio filter & masonry */
    .pf-tabs {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 10px;
      margin-bottom: 34px;
    }
    .pf-tab {
      padding: 8px 18px;
      border-radius: 999px;
      border: 1px solid var(--line);
      background: #fff;
      color: var(--muted);
      font-size: 11px;
      font-weight: 500;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      transition: all 160ms ease;
    }
    .pf-tab.active, .pf-tab:hover {
      background: var(--ink);
      color: var(--alabaster);
      border-color: var(--ink);
    }
    .pf-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 20px;
    }
    .pf-card {
      position: relative;
      border-radius: 4px;
      overflow: hidden;
      background: var(--paper);
      cursor: pointer;
      aspect-ratio: 4 / 5;
      box-shadow: 0 4px 20px rgba(28, 27, 25, 0.06);
      transition: transform 240ms ease, box-shadow 240ms ease;
    }
    .pf-card.landscape { aspect-ratio: 4 / 3; }
    .pf-card:hover { transform: translateY(-3px); box-shadow: 0 14px 36px rgba(28, 27, 25, 0.12); }
    .pf-card img { width: 100%; height: 100%; object-fit: cover; object-position: center 22%; }
    .pf-art {
      width: 100%;
      height: 100%;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: 24px;
      position: relative;
    }
    .pf-art-badge {
      align-self: flex-start;
      padding: 4px 10px;
      border-radius: 999px;
      background: rgba(250, 248, 245, 0.85);
      color: var(--ink);
      font-size: 9.5px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      font-weight: 600;
    }
    .pf-caption {
      position: absolute;
      inset: auto 0 0 0;
      padding: 24px 20px 18px;
      background: linear-gradient(to top, rgba(20, 18, 15, 0.72), transparent);
      color: #fffcf7;
    }
    .pf-caption h3 {
      font-family: var(--serif);
      font-size: 26px;
      font-weight: 400;
      line-height: 1.1;
      margin-bottom: 4px;
    }
    .pf-caption span {
      font-size: 10.5px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: rgba(243, 223, 186, 0.9);
    }

    /* About */
    .about-grid {
      display: grid;
      grid-template-columns: 0.95fr 1.15fr;
      gap: clamp(28px, 5vw, 72px);
      align-items: center;
    }
    .about-frame {
      background: #1c1b19;
      color: #faf8f5;
      border-radius: 6px;
      padding: 44px 36px;
      position: relative;
      overflow: hidden;
      min-height: 390px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      box-shadow: 0 24px 60px rgba(28, 27, 25, 0.16);
    }
    .about-frame::before {
      content: '';
      position: absolute;
      inset: 0;
      background: radial-gradient(circle at 80% 18%, rgba(229, 203, 148, 0.24), transparent 52%);
    }
    .about-quote {
      position: relative;
      font-family: var(--serif);
      font-size: clamp(26px, 2.8vw, 36px);
      font-style: italic;
      line-height: 1.24;
      color: #fffcf7;
    }
    .about-meta {
      position: relative;
      padding-top: 24px;
      border-top: 1px solid rgba(255, 255, 255, 0.14);
      font-size: 11px;
      letter-spacing: 0.18em;
      text-transform: uppercase;
      color: var(--gold-soft);
    }
    .pill-list {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 22px;
    }
    .pill {
      padding: 6px 14px;
      border-radius: 999px;
      background: #fff;
      border: 1px solid var(--line);
      font-size: 11.5px;
      color: var(--ink);
    }

    /* Packages */
    .pkg-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 22px;
    }
    .pkg-card {
      background: #fff;
      border: 1px solid var(--line);
      border-radius: 6px;
      padding: 34px 28px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      box-shadow: 0 4px 20px rgba(28, 27, 25, 0.04);
    }
    .pkg-card.featured {
      border-color: rgba(184, 148, 90, 0.7);
      box-shadow: 0 18px 46px rgba(184, 148, 90, 0.14);
      position: relative;
    }
    .pkg-badge {
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.2em;
      text-transform: uppercase;
      color: var(--gold);
      margin-bottom: 10px;
    }
    .pkg-title {
      font-family: var(--serif);
      font-size: 32px;
      font-weight: 500;
      line-height: 1.08;
      margin-bottom: 8px;
    }
    .pkg-price {
      font-size: 13px;
      font-weight: 600;
      color: var(--ink);
      margin-bottom: 12px;
    }
    .pkg-sub {
      font-size: 13px;
      color: var(--muted);
      margin-bottom: 20px;
      line-height: 1.6;
    }
    .pkg-list {
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: 10px;
      font-size: 13px;
      color: var(--ink);
      margin-bottom: 26px;
      border-top: 1px solid var(--line);
      padding-top: 18px;
    }
    .pkg-list li::before {
      content: '✦';
      color: var(--gold);
      margin-right: 9px;
      font-size: 10px;
    }
    .pkg-cta {
      display: block;
      text-align: center;
      text-decoration: none;
      padding: 12px 18px;
      border-radius: 4px;
      border: 1px solid var(--ink);
      font-size: 11px;
      font-weight: 500;
      letter-spacing: 0.18em;
      text-transform: uppercase;
      transition: all 160ms ease;
    }
    .pkg-card.featured .pkg-cta { background: var(--ink); color: var(--alabaster); }
    .pkg-cta:hover { background: var(--gold); border-color: var(--gold); color: #16140f; }

    /* Client Zone Strip */
    .client-zone {
      background:
        radial-gradient(circle at 18% 20%, rgba(184, 148, 90, 0.22), transparent 44%),
        #171614;
      color: #faf8f5;
      padding: 64px clamp(20px, 5vw, 56px);
    }
    .client-zone-inner {
      max-width: 920px;
      margin: 0 auto;
      text-align: center;
    }
    .cz-form {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 10px;
      margin-top: 26px;
    }
    .cz-input {
      flex: 1;
      min-width: 240px;
      max-width: 400px;
      height: 48px;
      padding: 0 18px;
      border-radius: 4px;
      border: 1px solid rgba(255, 252, 247, 0.2);
      background: rgba(255, 255, 255, 0.08);
      color: #fffcf7;
      font-size: 14px;
      outline: none;
    }
    .cz-input::placeholder { color: rgba(255, 252, 247, 0.48); }
    .cz-input:focus { border-color: var(--gold-soft); }
    .cz-msg {
      margin-top: 12px;
      font-size: 13px;
      min-height: 20px;
      color: var(--gold-soft);
    }

    /* Contact */
    .contact-grid {
      display: grid;
      grid-template-columns: 0.9fr 1.1fr;
      gap: clamp(28px, 5vw, 64px);
      align-items: start;
    }
    .contact-card {
      background: #fff;
      border: 1px solid var(--line);
      border-radius: 6px;
      padding: 32px;
    }
    .contact-item {
      padding: 14px 0;
      border-bottom: 1px solid var(--line);
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .contact-item:last-child { border-bottom: none; }
    .contact-label {
      font-size: 10px;
      letter-spacing: 0.2em;
      text-transform: uppercase;
      color: var(--subtle);
      font-weight: 600;
    }
    .contact-val {
      font-family: var(--serif);
      font-size: 24px;
      text-decoration: none;
      color: var(--ink);
    }
    .contact-val:hover { color: var(--gold); }
    .field { margin-bottom: 14px; }
    .field label {
      display: block;
      font-size: 11px;
      font-weight: 500;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--muted);
      margin-bottom: 6px;
    }
    .field input, .field textarea {
      width: 100%;
      padding: 12px 14px;
      border-radius: 4px;
      border: 1px solid var(--line-strong);
      background: var(--alabaster);
      font-family: inherit;
      font-size: 14px;
      color: var(--ink);
      outline: none;
    }
    .field input:focus, .field textarea:focus { border-color: var(--gold); background: #fff; }
    .field textarea { min-height: 118px; resize: vertical; }
    .btn-dark {
      width: 100%;
      height: 48px;
      border: none;
      border-radius: 4px;
      background: var(--ink);
      color: var(--alabaster);
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.22em;
      text-transform: uppercase;
    }
    .btn-dark:hover { background: #2f2c27; }

    footer {
      border-top: 1px solid var(--line);
      padding: 28px clamp(20px, 5vw, 56px);
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      font-size: 11.5px;
      color: var(--subtle);
    }

    /* Modal Lightbox for Portfolio */
    .modal-bg {
      position: fixed;
      inset: 0;
      background: rgba(14, 13, 12, 0.88);
      backdrop-filter: blur(8px);
      z-index: 80;
      display: none;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .modal-bg.open { display: flex; }
    .modal-box {
      max-width: 720px;
      width: 100%;
      background: var(--alabaster);
      border-radius: 8px;
      overflow: hidden;
      color: var(--ink);
      box-shadow: 0 32px 80px rgba(0, 0, 0, 0.55);
    }
    .modal-media {
      width: 100%;
      aspect-ratio: 16 / 10;
      position: relative;
      overflow: hidden;
      background: #1c1b19;
    }
    .modal-media img { width: 100%; height: 100%; object-fit: cover; }
    .modal-close {
      position: absolute;
      top: 14px;
      right: 14px;
      width: 36px;
      height: 36px;
      border-radius: 50%;
      border: 1px solid rgba(255, 255, 255, 0.25);
      background: rgba(20, 18, 16, 0.7);
      color: #fffcf7;
      font-size: 16px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .modal-body {
      padding: 26px 28px 28px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
    }
    .modal-body h3 {
      font-family: var(--serif);
      font-size: 32px;
      font-weight: 400;
      line-height: 1.08;
      margin: 4px 0;
    }
    .about-crest {
      width: 210px;
      aspect-ratio: 5 / 3;
      object-fit: cover;
      object-position: center 52%;
      margin-bottom: 14px;
      mix-blend-mode: multiply;
      filter: brightness(1.06) contrast(1.08);
    }

    @media (max-width: 960px) {
      .nav-links { display: none; }
      .pf-grid { grid-template-columns: repeat(2, 1fr); gap: 14px; }
      .about-grid, .pkg-grid, .contact-grid { grid-template-columns: 1fr; }
    }
    @media (max-width: 560px) {
      .pf-grid { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <header class="nav" id="main-nav">
    <a class="nav-brand" href="#top">
      <span class="brand-mark">${studioInitial}</span>
      <span>${studioName}</span>
    </a>
    <nav class="nav-links" aria-label="Nawigacja główna">
      <a href="#portfolio">Portfolio</a>
      <a href="#o-mnie">O mnie</a>
      <a href="#oferta">Oferta</a>
      <a href="#kontakt">Kontakt</a>
    </nav>
    <a class="nav-client-btn" href="#strefa-klienta">Strefa Klienta</a>
  </header>

  <section class="hero" id="top">
    ${heroUrl ? `<img class="hero-bg-img" src="${heroUrl}" alt="${studioName}" />` : ""}
    <div class="hero-overlay"></div>
    <div class="hero-inner">
      <div class="kicker">${location}</div>
      <h1>${studioName.replace(/\s+Fotografia$/i, " <em>Fotografia</em>")}</h1>
      <p class="hero-sub">${tagline}. Tworzę ciepłe, ponadczasowe reportaże ślubne, plenery, uroczystości rodzinne oraz sesje portretowe.</p>
      <div class="hero-actions">
        <a class="btn-gold" href="#portfolio">Zobacz portfolio</a>
        <a class="btn-outline-light" href="#kontakt">Zapytaj o termin</a>
        <a class="btn-outline-light" href="#strefa-klienta">Strefa Klienta 🔒</a>
      </div>
    </div>
  </section>

  <section class="section" id="portfolio">
    <div class="sec-head">
      <div class="sec-kicker">Wybrane historie</div>
      <h2 class="sec-title">Portfolio <em>&amp;</em> Światło</h2>
      <p class="sec-desc">Naturalne światło, spokój i prawdziwe emocje — od intymnych ślubów i wyjazdowych plenerów po rodzinne uroczystości i kobiece portrety.</p>
    </div>

    <div class="pf-tabs" id="pf-tabs">
      ${categories
        .map(
          (cat, i) =>
            `<button class="pf-tab${i === 0 ? " active" : ""}" type="button" data-cat="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`
        )
        .join("")}
    </div>

    <div class="pf-grid" id="pf-grid"></div>
  </section>

  <div class="section-band">
    <section class="section" id="o-mnie">
      <div class="about-grid">
        <div class="about-frame">
          <div class="about-quote">„Najpiękniejsze zdjęcia powstają wtedy, gdy zapominacie o aparacie i po prostu jesteście blisko siebie.”</div>
          <div class="about-meta">${studioName} · ${location}</div>
        </div>
        <div>
          <div class="sec-kicker">O studiu</div>
          <h2 class="sec-title">Poznajmy się <em>bliżej</em></h2>
          <p class="sec-desc" style="font-size:15px; color:var(--ink); margin-bottom:16px;">${bio}</p>
          <p class="sec-desc">Po każdej sesji otrzymujecie dostęp do prywatnej, eleganckiej galerii online na hasło — z wygodnym zaznaczaniem ulubionych kadrów serduszkiem i pobieraniem w pełnej rozdzielczości sRGB bez utraty jakości.</p>
          <div class="pill-list">
            <span class="pill">Polska &amp; Plenery</span>
            <span class="pill">Śluby &amp; Reportaże</span>
            <span class="pill">Sesje narzeczeńskie</span>
            <span class="pill">Plenery wyjazdowe</span>
            <span class="pill">Chrzty &amp; Komunie</span>
            <span class="pill">Sesje ciążowe &amp; rodzinne</span>
            <span class="pill">Portrety &amp; lifestyle</span>
          </div>
        </div>
      </div>
    </section>
  </div>

  <section class="section" id="oferta">
    <div class="sec-head">
      <div class="sec-kicker">Oferta &amp; Sesje</div>
      <h2 class="sec-title">Inwestycja we <em>wspomnienia</em></h2>
      <p class="sec-desc">Każdą historię traktuję indywidualnie — napisz datę i miejsce Waszego wydarzenia, a przygotuję pełną ofertę z wolnymi terminami.</p>
    </div>

    <div class="pkg-grid">
      ${profile.packages
        .map(
          (pkg) => `
        <article class="pkg-card${pkg.featured ? " featured" : ""}">
          <div>
            <div class="pkg-badge">${escapeHtml(pkg.badge)}</div>
            <h3 class="pkg-title">${escapeHtml(pkg.title)}</h3>
            <div class="pkg-price">${escapeHtml(pkg.price)}</div>
            <p class="pkg-sub">${escapeHtml(pkg.subtitle)}</p>
            <ul class="pkg-list">
              ${pkg.features.map((f) => `<li>${escapeHtml(f)}</li>`).join("")}
            </ul>
          </div>
          <a class="pkg-cta" href="#kontakt" data-pkg="${escapeHtml(pkg.title)}">Zapytaj o ofertę</a>
        </article>`
        )
        .join("")}
    </div>
  </section>

  <section class="client-zone" id="strefa-klienta">
    <div class="client-zone-inner">
      <div class="sec-kicker" style="color:var(--gold-soft);">Strefa Klienta</div>
      <h2 class="sec-title" style="color:#fffcf7;">Otwórz swoją <em>prywatną galerię</em></h2>
      <p class="sec-desc" style="color:rgba(255,250,242,0.72); max-width:560px; margin:0 auto;">
        Wpisz nazwę lub kod swojej galerii otrzymany po sesji (np. <strong>sesja-plenerowa</strong>), aby obejrzeć zdjęcia, zaznaczyć ulubione serduszkiem i pobrać paczkę ZIP.
      </p>
      <form class="cz-form" id="client-zone-form">
        <input class="cz-input" id="cz-query" type="text" placeholder="Kod lub nazwa galerii (np. sesja-plenerowa)" required autocomplete="off" />
        <button class="btn-gold" type="submit">Wejdź do galerii →</button>
      </form>
      <div class="cz-msg" id="cz-msg" role="status"></div>
    </div>
  </section>

  <section class="section" id="kontakt">
    <div class="sec-head">
      <div class="sec-kicker">Kontakt</div>
      <h2 class="sec-title">Porozmawiajmy o <em>Waszym dniu</em></h2>
      <p class="sec-desc">Odpowiadam zazwyczaj w ciągu 24 godzin. Możesz napisać przez formularz, wysłać e-mail lub zadzwonić bezpośrednio.</p>
    </div>

    <div class="contact-grid">
      <div class="contact-card">
        <div class="contact-item">
          <span class="contact-label">Obszar działania</span>
          <span class="contact-val" style="font-size:20px;">${location}</span>
        </div>
        <div class="contact-item">
          <span class="contact-label">Telefon</span>
          <a class="contact-val" href="${phoneUrl}">${phone}</a>
        </div>
        <div class="contact-item">
          <span class="contact-label">E-mail</span>
          <a class="contact-val" style="font-size:20px; word-break:break-word;" href="mailto:${email}">${email}</a>
        </div>
        <div class="contact-item">
          <span class="contact-label">Instagram</span>
          <a class="contact-val" style="font-size:21px;" href="${igUrl}" target="_blank" rel="noopener">${ig}</a>
        </div>
        ${
          fbUrl
            ? `<div class="contact-item">
          <span class="contact-label">Facebook</span>
          <a class="contact-val" style="font-size:21px;" href="${fbUrl}" target="_blank" rel="noopener">${studioName}</a>
        </div>`
            : ""
        }
      </div>

      <form class="contact-card" id="contact-form">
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
        <div id="c-status" style="margin-top:12px; font-size:13px; color:var(--gold); min-height:20px;"></div>
      </form>
    </div>
  </section>

  <footer>
    <span>© ${new Date().getFullYear()} ${studioName} · Wszystkie prawa zastrzeżone</span>
    <span>Prywatne galerie klientów · jeżyk Galeria</span>
  </footer>

  <div class="modal-bg" id="pf-modal" role="dialog" aria-modal="true" aria-label="Podgląd historii z portfolio">
    <div class="modal-box">
      <div class="modal-media" id="pf-modal-media">
        <button class="modal-close" id="pf-modal-close" type="button" aria-label="Zamknij">✕</button>
      </div>
      <div class="modal-body">
        <div>
          <div class="sec-kicker" id="pf-modal-cat" style="margin-bottom:4px;"></div>
          <h3 id="pf-modal-title"></h3>
          <div id="pf-modal-loc" style="font-size:12.5px; color:var(--muted);"></div>
        </div>
        <a class="btn-gold" id="pf-modal-cta" href="#kontakt">Zapytaj o podobną sesję →</a>
      </div>
    </div>
  </div>

  <script>
    const PORTFOLIO_ITEMS = ${portfolioJson};
    const GALLERY_PREFIX = ${JSON.stringify(galleryPathPrefix)};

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
      if (s.startsWith('/') || s.startsWith('https://') || s.startsWith('http://')) return s;
      return '';
    }

    function safeHex(c, fallback) {
      return /^#[0-9a-fA-F]{3,8}$/.test(String(c || '').trim()) ? String(c).trim() : fallback;
    }

    const nav = document.getElementById('main-nav');
    const syncNav = () => nav.classList.toggle('scrolled', window.scrollY > 40);
    window.addEventListener('scroll', syncNav, { passive: true });
    syncNav();

    let activeCat = 'Wszystkie';
    let currentList = PORTFOLIO_ITEMS;
    const pfGrid = document.getElementById('pf-grid');

    function renderPortfolio() {
      currentList = activeCat === 'Wszystkie'
        ? PORTFOLIO_ITEMS
        : PORTFOLIO_ITEMS.filter((it) => it.category === activeCat);
      pfGrid.innerHTML = currentList.map((it, idx) => {
        const cls = it.aspect === 'landscape' ? 'pf-card landscape' : 'pf-card';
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
        return '<article class="' + cls + '" data-pf-idx="' + idx + '">'
          + inner
          + '<div class="pf-caption"><h3>' + escHtml(it.title) + '</h3><span>' + escHtml(it.location) + '</span></div>'
          + '</article>';
      }).join('');
    }
    renderPortfolio();

    const pfModal = document.getElementById('pf-modal');
    function openPfModal(item) {
      if (!item || !pfModal) return;
      const media = document.getElementById('pf-modal-media');
      const rawP = Array.isArray(item.palette) && item.palette.length >= 3 ? item.palette : ['#ede6da', '#b8945a', '#24211e'];
      const p0 = safeHex(rawP[0], '#ede6da');
      const p1 = safeHex(rawP[1], '#b8945a');
      const p2 = safeHex(rawP[2], '#24211e');
      const imgUrl = safeUrl(item.image_url);
      media.innerHTML = (imgUrl
        ? '<img src="' + escHtml(imgUrl) + '" alt="' + escHtml(item.title) + '" />'
        : '<div class="pf-art" style="background:radial-gradient(circle at 28% 24%, ' + p0 + ' 0%, ' + p1 + ' 55%, ' + p2 + ' 100%);"><span class="pf-art-badge">' + escHtml(item.category) + '</span></div>')
        + '<button class="modal-close" id="pf-modal-close" type="button" aria-label="Zamknij">✕</button>';
      document.getElementById('pf-modal-cat').textContent = item.category || '';
      document.getElementById('pf-modal-title').textContent = item.title || '';
      document.getElementById('pf-modal-loc').textContent = item.location || '';
      document.getElementById('pf-modal-cta').dataset.story = (item.category || '') + ' — ' + (item.title || '');
      pfModal.classList.add('open');
      document.getElementById('pf-modal-close').addEventListener('click', closePfModal);
    }
    function closePfModal() {
      if (pfModal) pfModal.classList.remove('open');
    }
    pfGrid.addEventListener('click', (e) => {
      const card = e.target.closest('.pf-card');
      if (!card) return;
      const item = currentList[Number(card.dataset.pfIdx)];
      if (item) openPfModal(item);
    });
    if (pfModal) {
      pfModal.addEventListener('click', (e) => {
        if (e.target === pfModal) closePfModal();
      });
      document.getElementById('pf-modal-cta').addEventListener('click', (e) => {
        const inp = document.getElementById('c-date');
        if (inp && !inp.value.trim()) inp.value = e.currentTarget.dataset.story || '';
        closePfModal();
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && pfModal.classList.contains('open')) closePfModal();
      });
    }

    document.getElementById('pf-tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('.pf-tab');
      if (!btn) return;
      activeCat = btn.dataset.cat || 'Wszystkie';
      document.querySelectorAll('.pf-tab').forEach((b) => b.classList.toggle('active', b === btn));
      renderPortfolio();
    });

    document.querySelectorAll('[data-pkg]').forEach((a) => {
      a.addEventListener('click', () => {
        const inp = document.getElementById('c-date');
        if (inp && !inp.value.trim()) inp.value = a.dataset.pkg;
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
