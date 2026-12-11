// Small helpers shared by the API.
import bundledPricing from "../../public/pricing.json";

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

export function html(body, status = 200) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

export function oneLine(value, max = 80) {
  return String(value ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, max);
}

export function money(n) {
  return "$" + Number(n || 0).toLocaleString("en-US");
}

export function nowIso() {
  return new Date().toISOString();
}

function b64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function randomToken(bytes = 24) {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

const ID_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export function newOrderId() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return "M3-" + [...bytes].map((b) => ID_ALPHABET[b % ID_ALPHABET.length]).join("");
}

export function newFileId() {
  return [...crypto.getRandomValues(new Uint8Array(10))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hmacHex(key, message) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function safeEqual(a, b) {
  a = String(a ?? "");
  b = String(b ?? "");
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function clean(value, max) {
  return String(value ?? "").trim().slice(0, max);
}

export function portalUrl(env, order) {
  return `${env.PORTAL_ORIGIN}/o/${order.id}?t=${order.token}`;
}

// Owner links in emails expire, so an old or forwarded email can't open the order page forever.
export const ADMIN_LINK_DAYS = 14;

export async function adminSig(env, orderId, exp) {
  return hmacHex(env.ADMIN_KEY, `admin:${orderId}:${exp}`);
}

export function adminExp(days = ADMIN_LINK_DAYS) {
  return String(Math.floor(Date.now() / 1000) + days * 86400);
}

// True when sig is valid for this order and exp hasn't passed.
export async function adminSigValid(env, orderId, sig, exp) {
  if (!sig || !/^\d{9,11}$/.test(String(exp || ""))) return false;
  if (Number(exp) < Date.now() / 1000) return false;
  return safeEqual(sig, await adminSig(env, orderId, exp));
}

export async function adminUrl(env, orderId) {
  const exp = adminExp();
  return `${env.PORTAL_ORIGIN}/admin/o/${orderId}?exp=${exp}&sig=${await adminSig(env, orderId, exp)}`;
}

// ---- Database helpers ----

export async function getOrder(env, id) {
  return env.DB.prepare("SELECT * FROM orders WHERE id = ?").bind(id).first();
}

export async function getFiles(env, orderId) {
  const { results } = await env.DB.prepare("SELECT * FROM files WHERE order_id = ? ORDER BY created_at").bind(orderId).all();
  return results || [];
}

export async function updateOrder(env, id, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  const sets = keys.map((k) => `${k} = ?`).join(", ");
  await env.DB.prepare(`UPDATE orders SET ${sets}, updated_at = ? WHERE id = ?`)
    .bind(...keys.map((k) => fields[k]), nowIso(), id)
    .run();
}

export async function logEvent(env, orderId, type, detail = "") {
  try {
    await env.DB.prepare("INSERT INTO events (order_id, at, type, detail) VALUES (?, ?, ?, ?)")
      .bind(orderId, nowIso(), type, typeof detail === "string" ? detail : JSON.stringify(detail))
      .run();
  } catch (err) {
    console.error(JSON.stringify({ event: "log_event_failed", error: String(err) }));
  }
}

export async function getSetting(env, key) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first();
  return row ? row.value : null;
}

export async function setSetting(env, key, value) {
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(key, value)
    .run();
}

// ---- Pricing ----

// Prices live in public/pricing.json on the site, so an edit there changes the
// calculator and the server's quote together. The bundled copy is a fallback.
let pricingCache = { at: 0, data: null };
export async function loadPricing(env) {
  if (pricingCache.data && Date.now() - pricingCache.at < 60_000) return pricingCache.data;
  try {
    const res = await fetch(`${env.SITE_ORIGIN}/pricing.json`, { cf: { cacheTtl: 60 } });
    if (!res.ok) throw new Error(`pricing.json ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data.services)) throw new Error("pricing.json has no services");
    pricingCache = { at: Date.now(), data };
    return data;
  } catch (err) {
    console.error(JSON.stringify({ event: "pricing_fetch_failed", error: String(err?.message || err) }));
    return bundledPricing;
  }
}

// Keep only the shape computeQuote reads, so stored selections stay small and safe.
export function cleanSelection(raw) {
  const out = { items: {}, rush: raw?.rush === true };
  const items = raw && typeof raw.items === "object" && raw.items ? raw.items : {};
  for (const [id, sel] of Object.entries(items).slice(0, 20)) {
    if (!/^[a-z0-9_-]{1,30}$/i.test(id) || !sel || sel.on !== true) continue;
    const options = {};
    for (const [k, v] of Object.entries(sel.options || {}).slice(0, 20)) {
      if (!/^[a-z0-9_-]{1,30}$/i.test(k)) continue;
      if (typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) options[k] = v;
      else if (typeof v === "string") options[k] = v.slice(0, 30);
    }
    out.items[id] = { on: true, options };
  }
  return out;
}
