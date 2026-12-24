/**
 * Shared HTML escaping, editorial title formatting, and CSS design tokens
 * matching the approved alabaster, charcoal & champagne-gold visual language.
 */

export function escapeHtml(input: unknown): string {
  return String(input ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function safeAssetUrl(raw: string | null | undefined): string {
  const s = String(raw || "").trim();
  if (!s) return "";
  if ((s.startsWith("/") && !s.startsWith("//")) || s.startsWith("https://") || s.startsWith("http://")) return s;
  return "";
}

/**
 * Formats couples' names like "Para A & Para B" or "Imię i Imię" with an italic champagne-gold ampersand.
 */
export function formatEditorialTitle(title: string): string {
  const escaped = escapeHtml(title.trim());
  if (escaped.includes("&amp;")) {
    return escaped.replace(/\s*&amp;\s*/, " <em>&amp;</em> ");
  }
  if (/\s+i\s+/i.test(escaped)) {
    return escaped.replace(/\s+i\s+/i, " <em>&amp;</em> ");
  }
  return escaped;
}

export function formatPlDate(dateStr: string | null | undefined): string {
  if (!dateStr) return "";
  const clean = dateStr.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(clean);
  if (!m) return clean;
  const months = [
    "stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca",
    "lipca", "sierpnia", "września", "października", "listopada", "grudnia",
  ];
  const day = parseInt(m[3], 10);
  const monthIdx = parseInt(m[2], 10) - 1;
  const year = m[1];
  if (monthIdx >= 0 && monthIdx < 12) {
    return `${day} ${months[monthIdx]} ${year}`;
  }
  return `${m[3]}.${m[2]}.${m[1]}`;
}

export function formatShortPlDate(dateStr: string | null | undefined): string {
  if (!dateStr) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  if (!m) return dateStr.trim();
  return `${m[3]}.${m[2]}.${m[1]}`;
}

export function phoneHref(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, "");
  if (!digits) return "#";
  return digits.startsWith("+") ? `tel:${digits}` : `tel:+48${digits}`;
}

export function instagramHref(handle: string): string {
  const clean = handle.trim().replace(/^@/, "");
  if (!clean) return "#";
  if (clean.startsWith("http://") || clean.startsWith("https://")) return clean;
  return `https://www.instagram.com/${encodeURIComponent(clean)}`;
}

export const SHARED_FONTS_HEAD = `
  <link rel="icon" type="image/png" href="/brand/favicon.png" />
  <link rel="apple-touch-icon" href="/brand/favicon.png" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,300;0,400;0,500;0,600;1,300;1,400;1,500&family=Inter:wght@300;400;500;600&display=swap" rel="stylesheet" />
`;

export const SHARED_TOKENS_CSS = `
  :root {
    --alabaster: #faf8f5;
    --paper: #f3efe9;
    --ink: #1c1b19;
    --charcoal: #151412;
    --muted: #6f6a61;
    --subtle: #9a948a;
    --gold: #b8945a;
    --gold-soft: #e5cb94;
    --gold-bright: #f3dfba;
    --terracotta: #b87a5e;
    --line: rgba(28, 27, 25, 0.10);
    --line-strong: rgba(28, 27, 25, 0.18);
    --serif: 'Cormorant Garamond', Georgia, 'Times New Roman', serif;
    --sans: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  }

  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  html { scroll-behavior: smooth; }
  body {
    background: var(--alabaster);
    color: var(--ink);
    font-family: var(--sans);
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
    line-height: 1.5;
  }
  img { max-width: 100%; display: block; }
  a { color: inherit; }
  button { font-family: inherit; cursor: pointer; }
`;
