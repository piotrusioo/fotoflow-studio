/**
 * Web Crypto utilities for Cloudflare Workers.
 * Uses constant-time comparison (SHA-256 + crypto.subtle.timingSafeEqual),
 * salted PBKDF2 password hashing, and HMAC-SHA256 signed gallery session cookies.
 */

const encoder = new TextEncoder();

export function toHex(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = "";
  for (let i = 0; i < arr.length; i++) {
    out += arr[i].toString(16).padStart(2, "0");
  }
  return out;
}

export function fromHex(hex: string): Uint8Array {
  const clean = hex.trim();
  if (clean.length % 2 !== 0) return new Uint8Array(0);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function randomHex(byteLength = 16): string {
  const buf = new Uint8Array(byteLength);
  crypto.getRandomValues(buf);
  return toHex(buf);
}

/**
 * Constant-time string comparison by hashing both values to a fixed 32-byte SHA-256 digest.
 */
export async function timingSafeEqualString(provided: string, expected: string): Promise<boolean> {
  if (!provided || !expected) return false;
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(provided)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

/**
 * Hash a client gallery password using PBKDF2-HMAC-SHA256 with a per-gallery salt.
 */
export async function hashPassword(password: string, existingSalt?: string): Promise<{ hash: string; salt: string }> {
  const salt = existingSalt || randomHex(16);
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: encoder.encode(salt),
      iterations: 60000,
      hash: "SHA-256",
    },
    keyMaterial,
    256
  );
  return { hash: toHex(derived), salt };
}

export async function verifyPassword(password: string, expectedHash: string, salt: string): Promise<boolean> {
  if (!expectedHash) return true;
  if (!password || !salt) return false;
  const { hash } = await hashPassword(password, salt);
  return timingSafeEqualString(hash, expectedHash);
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
}

/**
 * Signs a gallery access token bound to `slug` and `passwordHash` prefix (invalidates automatically when password changes).
 */
export async function createGallerySessionToken(
  slug: string,
  passwordHash: string,
  secret: string,
  ttlSeconds = 60 * 60 * 24 * 14
): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const pwTag = passwordHash.slice(0, 12);
  const payload = `${slug}|${pwTag}|${exp}`;
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return `${exp}.${toHex(sig)}`;
}

export async function verifyGallerySessionToken(
  token: string | null | undefined,
  slug: string,
  passwordHash: string,
  secret: string
): Promise<boolean> {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const exp = Number(parts[0]);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const pwTag = passwordHash.slice(0, 12);
  const payload = `${slug}|${pwTag}|${exp}`;
  const key = await importHmacKey(secret);
  const expectedSig = toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(payload)));
  return timingSafeEqualString(parts[1], expectedSig);
}

export function safeDecodeURIComponent(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      const decoded = safeDecodeURIComponent(v);
      out[k] = decoded !== null ? decoded : v;
    }
  }
  return out;
}

export function galleryCookieName(slug: string): string {
  const safe = slug.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48);
  return `jezyk_g_${safe}`;
}

export function slugify(input: string): string {
  const map: Record<string, string> = {
    ą: "a", ć: "c", ę: "e", ł: "l", ń: "n", ó: "o", ś: "s", ź: "z", ż: "z",
    Ą: "a", Ć: "c", Ę: "e", Ł: "l", Ń: "n", Ó: "o", Ś: "s", Ź: "z", Ż: "z",
  };
  const replaced = input
    .replace(/&/g, " i ")
    .replace(/[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/g, (ch) => map[ch] || ch);
  const cleaned = replaced
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return cleaned || `galeria-${randomHex(3)}`;
}
