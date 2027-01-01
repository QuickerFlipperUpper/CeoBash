// moneymakersmen-api: contact form, quotes and orders, Stripe payments, the client
// portal (uploads, deliverables), the owner's approval page, and the API the build
// automation on the Mac uses. Runs on moneymakersmen.org/api/* and portal.moneymakersmen.org.

import { computeQuote } from "../../public/quote-core.js";
import {
  json, html, clean, oneLine, EMAIL_RE, nowIso, randomToken, newOrderId, newFileId, safeEqual,
  adminSigValid, adminExp, adminSig, adminUrl, getOrder, getFiles, updateOrder, logEvent, setSetting, loadPricing, cleanSelection, portalUrl,
} from "./lib.js";
import * as mail from "./email.js";
import { stripeEnabled, createCheckout, verifyStripeEvent, setupWebhook } from "./stripe.js";
import { portalPage, portalHome, messagePage, adminPage } from "./pages.js";

const PART_SIZE = 25 * 1024 * 1024; // R2 multipart part size (each request stays under the 100 MB limit)
const MAX_FILE = 20 * 1024 ** 3; // 20 GB per file
const SITE_ORIGINS = new Set(["https://moneymakersmen.org", "https://www.moneymakersmen.org"]);
const UPLOAD_KINDS = new Set(["footage", "photos", "brand", "other"]);

export default {
  async fetch(request, env, ctx) {
    try {
      return await route(request, env, ctx);
    } catch (err) {
      console.error(JSON.stringify({ event: "unhandled", path: new URL(request.url).pathname, error: String(err?.stack || err) }));
      return json({ ok: false, message: "Something went wrong. Please try again." }, 500);
    }
  },
};

async function route(request, env, ctx) {
  const url = new URL(request.url);
  const p = url.pathname;
  const m = request.method;
  let r;
  if (p === "/api/contact") return contact(request, env, url);
  if (p === "/api/config" && m === "GET") return json({ ok: true, stripe: stripeEnabled(env) });
  if (p === "/api/orders" && m === "POST") return createOrder(request, env, ctx);
  if (p === "/api/stripe/webhook" && m === "POST") return stripeWebhook(request, env, ctx);
  if ((r = p.match(/^\/api\/portal\/(M3-[A-Z0-9]{6})\/(.+)$/))) return portalApi(request, env, ctx, r[1], r[2], url);
  if (p.startsWith("/api/admin/")) return adminApi(request, env, ctx, p.slice(11), url);
  if ((r = p.match(/^\/o\/(M3-[A-Z0-9]{6})$/)) && m === "GET") return portalView(env, r[1], url);
  if ((r = p.match(/^\/admin\/o\/(M3-[A-Z0-9]{6})\/files\/([a-f0-9]{20})$/)) && m === "GET") return adminFile(env, r[1], r[2], url);
  if ((r = p.match(/^\/admin\/o\/(M3-[A-Z0-9]{6})$/))) return adminView(request, env, ctx, r[1], url);
  if (p === "/" && url.hostname.startsWith("portal.")) return html(portalHome());
  return new Response("Not found", { status: 404 });
}

async function rateLimited(request, env) {
  if (!env.LIMITER) return false;
  const { success } = await env.LIMITER.limit({ key: request.headers.get("CF-Connecting-IP") || "unknown" });
  return !success;
}

function fromOtherSite(request) {
  const origin = request.headers.get("Origin");
  return origin && !SITE_ORIGINS.has(origin);
}

// ---------------- Contact form ----------------

const LEAD_FIELDS = { name: ["Name", 120, true], business: ["Business", 160, true], email: ["Email", 254, true], goal: ["Main goal", 80, false], budget: ["Monthly budget", 80, false], notes: ["Notes", 4000, false] };

async function contact(request, env, url) {
  const wantsJson = (request.headers.get("Accept") || "").includes("application/json");
  const reply = (status, ok, message) =>
    wantsJson ? json({ ok, message }, status) : Response.redirect(`${url.origin}/?lead=${ok ? "sent" : "error"}#contact`, 303);
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
  if (fromOtherSite(request)) return reply(403, false, "Forbidden.");
  if (Number(request.headers.get("Content-Length") || 0) > 20000) return reply(413, false, "That message is too long.");
  if (await rateLimited(request, env)) return reply(429, false, "Too many requests. Please try again in a minute.");
  let form;
  try {
    form = await request.formData();
  } catch {
    return reply(400, false, "Could not read the form.");
  }
  if (String(form.get("website") || "").trim()) return reply(200, true, "Thanks!");
  const lead = {};
  for (const [key, [label, max, required]] of Object.entries(LEAD_FIELDS)) {
    lead[key] = clean(form.get(key), max);
    if (required && !lead[key]) return reply(400, false, `Please fill in ${label.toLowerCase()}.`);
  }
  if (!EMAIL_RE.test(lead.email)) return reply(400, false, "Please enter a valid email address.");
  const rows = Object.entries(LEAD_FIELDS).map(([k, [label]]) => [label, lead[k] || "-"]);
  const sent = await mail.sendLead(env, lead, rows);
  console.log(JSON.stringify({ event: sent ? "lead_received" : "lead_email_failed", lead }));
  if (!sent) return reply(502, false, "We couldn't send that right now.");
  return reply(200, true, "Thanks! Your request is in.");
}

// ---------------- Quotes and orders ----------------

async function createOrder(request, env, ctx) {
  if (fromOtherSite(request)) return json({ ok: false, message: "Forbidden." }, 403);
  if (await rateLimited(request, env)) return json({ ok: false, message: "Too many requests. Please try again in a minute." }, 429);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, message: "Could not read the request." }, 400);
  }
  if (String(body.website || "").trim()) return json({ ok: true });
  const c = body.contact || {};
  const name = clean(c.name, 120), business = clean(c.business, 160), email = clean(c.email, 254), phone = clean(c.phone, 40);
  if (!name || !business) return json({ ok: false, message: "Please add your name and business name." }, 400);
  if (!EMAIL_RE.test(email)) return json({ ok: false, message: "Please enter a valid email address." }, 400);

  const pricing = await loadPricing(env);
  const selection = cleanSelection(body.selection);
  const quote = computeQuote(pricing, selection);
  if (quote.oneTime + quote.monthly <= 0) return json({ ok: false, message: "Pick at least one service." }, 400);

  const now = nowIso();
  const order = {
    id: newOrderId(), token: randomToken(), status: "quote", created_at: now, updated_at: now,
    client_name: name, client_email: email, business, phone,
    selection_json: JSON.stringify(selection), quote_json: JSON.stringify(quote),
  };
  await env.DB.prepare(
    `INSERT INTO orders (id, token, status, created_at, updated_at, client_name, client_email, business, phone, selection_json, quote_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(order.id, order.token, order.status, now, now, name, email, business, phone, order.selection_json, order.quote_json).run();
  await logEvent(env, order.id, "quote_created", `due to start $${quote.dueToday}`);

  let checkoutUrl = null;
  if (body.pay === true && stripeEnabled(env)) {
    try {
      checkoutUrl = await createCheckout(env, order, "deposit");
      await updateOrder(env, order.id, { status: "awaiting_payment" });
    } catch (err) {
      console.error(JSON.stringify({ event: "checkout_failed", order: order.id, error: String(err?.message || err) }));
    }
  }
  ctx.waitUntil(mail.quoteCreated(env, order, quote, !!checkoutUrl));
  return json({ ok: true, id: order.id, portal: portalUrl(env, order), checkoutUrl });
}

// ---------------- Stripe webhook ----------------

async function stripeWebhook(request, env, ctx) {
  let event;
  try {
    event = await verifyStripeEvent(env, request);
  } catch (err) {
    console.error(JSON.stringify({ event: "stripe_webhook_rejected", error: String(err?.message || err) }));
    return json({ ok: false }, 400);
  }
  const seen = await env.DB.prepare("INSERT OR IGNORE INTO stripe_events (id, at) VALUES (?, ?)").bind(event.id, nowIso()).run();
  if (!seen.meta?.changes) return json({ received: true, duplicate: true });

  const obj = event.data?.object || {};
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    if (obj.payment_status !== "paid") return json({ received: true });
    const orderId = obj.metadata?.order_id;
    const part = obj.metadata?.part;
    const order = orderId && (await getOrder(env, orderId));
    if (!order) return json({ received: true });
    await recordPayment(env, ctx, order, part, obj.amount_total || 0, { stripe_customer: obj.customer || null, stripe_subscription: obj.subscription || null });
  } else if (event.type === "checkout.session.async_payment_failed" || event.type === "invoice.payment_failed" || event.type === "customer.subscription.deleted") {
    const orderId = obj.metadata?.order_id || obj.subscription_details?.metadata?.order_id || null;
    await logEvent(env, orderId, event.type, obj.id);
    ctx.waitUntil(mail.ownerAlert(env, `Stripe: ${event.type}${orderId ? " (" + orderId + ")" : ""}`, `Check Stripe for details. Object: ${obj.id}`));
  }
  return json({ received: true });
}

async function recordPayment(env, ctx, order, part, amountCents, extra = {}) {
  const fields = { paid_cents: (order.paid_cents || 0) + amountCents };
  for (const [k, v] of Object.entries(extra)) if (v) fields[k] = v;
  if (part === "balance") {
    fields.balance_paid = 1;
    if (order.status === "delivered") fields.status = "complete";
  } else {
    fields.deposit_paid = 1;
    if (["quote", "awaiting_payment"].includes(order.status)) fields.status = order.submitted_at ? "submitted" : "paid";
  }
  await updateOrder(env, order.id, fields);
  await logEvent(env, order.id, part === "balance" ? "balance_paid" : "deposit_paid", `$${(amountCents / 100).toFixed(2)}`);
  const fresh = await getOrder(env, order.id);
  ctx.waitUntil(part === "balance" ? mail.balancePaid(env, fresh, amountCents) : mail.depositPaid(env, fresh, amountCents));
}

// ---------------- Client portal ----------------

async function portalView(env, id, url) {
  const order = await getOrder(env, id);
  if (!order || !safeEqual(url.searchParams.get("t"), order.token)) return html(messagePage("Project not found", "Check the link in your email."), 404);
  const files = await getFiles(env, id);
  return html(portalPage({
    order, quote: JSON.parse(order.quote_json), files, brief: JSON.parse(order.brief_json || "{}"),
    stripeOn: stripeEnabled(env), justPaid: url.searchParams.get("paid") === "1",
  }));
}

async function portalApi(request, env, ctx, id, rest, url) {
  const order = await getOrder(env, id);
  const token = request.headers.get("X-Order-Token") || url.searchParams.get("t");
  if (!order || !safeEqual(token, order.token)) return json({ ok: false, message: "Not found." }, 404);
  const m = request.method;
  let r;
  const open = !["approved", "building", "review", "delivered", "complete", "cancelled"].includes(order.status);

  if (rest === "pay" && m === "POST") {
    if (!stripeEnabled(env)) return json({ ok: false, message: "Online payment isn't set up yet. We'll send you a link." }, 400);
    const { part } = await request.json().catch(() => ({}));
    if (part === "deposit" && order.deposit_paid) return json({ ok: false, message: "Your deposit is already paid." }, 400);
    if (part === "balance" && (order.balance_paid || !order.deposit_paid)) return json({ ok: false, message: "Nothing to pay right now." }, 400);
    if (!["deposit", "balance"].includes(part) || order.status === "cancelled") return json({ ok: false, message: "Can't pay this order." }, 400);
    const checkoutUrl = await createCheckout(env, order, part);
    await logEvent(env, id, "checkout_opened", part);
    return json({ ok: true, url: checkoutUrl });
  }

  if (rest === "uploads" && m === "POST") {
    if (!open) return json({ ok: false, message: "Uploads are closed for this order." }, 400);
    if (await rateLimited(request, env)) return json({ ok: false, message: "Too many uploads at once. Try again in a minute." }, 429);
    return startUpload(env, id, "upload", await request.json().catch(() => ({})));
  }
  if ((r = rest.match(/^uploads\/([a-f0-9]{20})\/(\d{1,5})$/)) && m === "PUT") return uploadPart(env, id, "upload", r[1], r[2], request);
  if ((r = rest.match(/^uploads\/([a-f0-9]{20})\/complete$/)) && m === "POST") {
    return completeUpload(env, id, "upload", r[1], await request.json().catch(() => ({})));
  }

  if (rest === "brief" && m === "POST") {
    if (!open) return json({ ok: false, message: "This order is already in production." }, 400);
    const b = await request.json().catch(() => ({}));
    const brief = {};
    for (const k of ["about", "goal", "details", "style", "siteName", "deadline"]) brief[k] = clean(b[k], 3000);
    await updateOrder(env, id, { brief_json: JSON.stringify(brief) });
    return json({ ok: true });
  }

  if (rest === "submit" && m === "POST") {
    if (!open) return json({ ok: false, message: "This order is already in production." }, 400);
    const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM files WHERE order_id = ? AND role = 'upload' AND complete = 1").bind(id).first();
    if (!n) return json({ ok: false, message: "Please upload at least one file first." }, 400);
    const fields = { submitted_at: nowIso() };
    if (["quote", "awaiting_payment", "paid"].includes(order.status)) fields.status = "submitted";
    await updateOrder(env, id, fields);
    await logEvent(env, id, "submitted", `${n} file(s)`);
    const fresh = await getOrder(env, id);
    ctx.waitUntil(fresh.deposit_paid ? mail.readyToBuild(env, fresh) : mail.submittedUnpaid(env, fresh));
    return json({
      ok: true,
      message: fresh.deposit_paid
        ? "Got it! Your files are with our team. We'll email you when your project is ready."
        : "Got it! We have your files. Production starts as soon as your deposit is paid.",
    });
  }

  if ((r = rest.match(/^files\/([a-f0-9]{20})$/)) && m === "GET") {
    const f = await env.DB.prepare("SELECT * FROM files WHERE id = ? AND order_id = ? AND complete = 1").bind(r[1], id).first();
    if (!f) return json({ ok: false, message: "File not found." }, 404);
    if (f.role === "deliverable" && balanceOwed(order)) return json({ ok: false, message: "Pay the remaining balance on your project page to download your finished files." }, 402);
    return streamFile(env, f);
  }

  return json({ ok: false, message: "Not found." }, 404);
}

// ---------------- Chunked uploads to R2 (client uploads and deliverables) ----------------

async function startUpload(env, orderId, role, b) {
  const size = Number(b.size) || 0;
  if (size <= 0 || size > MAX_FILE) return json({ ok: false, message: "Files must be under 20 GB." }, 400);
  const name = clean(b.name, 200).replace(/[\\/\u0000-\u001f]/g, "_") || "file";
  const kind = role === "upload" ? (UPLOAD_KINDS.has(b.kind) ? b.kind : "other") : clean(b.kind, 30) || "file";
  const type = clean(b.type, 100) || "application/octet-stream";
  const fileId = newFileId();
  const key = `orders/${orderId}/${role === "upload" ? "uploads" : "deliverables"}/${fileId}-${name}`;
  const mpu = await env.FILES.createMultipartUpload(key, { httpMetadata: { contentType: type } });
  await env.DB.prepare("INSERT INTO files (id, order_id, role, kind, name, r2_key, size, content_type, upload_id, complete, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)")
    .bind(fileId, orderId, role, kind, name, key, size, type, mpu.uploadId, nowIso()).run();
  return json({ ok: true, fileId, partSize: PART_SIZE });
}

async function uploadPart(env, orderId, role, fileId, partStr, request) {
  const f = await env.DB.prepare("SELECT * FROM files WHERE id = ? AND order_id = ? AND role = ?").bind(fileId, orderId, role).first();
  if (!f || f.complete) return json({ ok: false, message: "Upload not found." }, 404);
  const partNumber = Number(partStr);
  if (partNumber < 1 || partNumber > 10000) return json({ ok: false, message: "Bad part number." }, 400);
  const part = await env.FILES.resumeMultipartUpload(f.r2_key, f.upload_id).uploadPart(partNumber, request.body);
  return json({ ok: true, etag: part.etag });
}

async function completeUpload(env, orderId, role, fileId, b) {
  const f = await env.DB.prepare("SELECT * FROM files WHERE id = ? AND order_id = ? AND role = ?").bind(fileId, orderId, role).first();
  if (!f) return json({ ok: false, message: "Upload not found." }, 404);
  if (f.complete) return json({ ok: true, fileId });
  const parts = Array.isArray(b.parts) ? b.parts : [];
  if (!parts.length) return json({ ok: false, message: "No parts." }, 400);
  const obj = await env.FILES.resumeMultipartUpload(f.r2_key, f.upload_id).complete(parts.map((p) => ({ partNumber: Number(p.partNumber), etag: String(p.etag) })));
  await env.DB.prepare("UPDATE files SET complete = 1, size = ?, upload_id = NULL WHERE id = ?").bind(obj.size, f.id).run();
  await logEvent(env, orderId, role === "upload" ? "file_uploaded" : "deliverable_added", `${f.kind}: ${f.name}`);
  return json({ ok: true, fileId });
}

async function streamFile(env, f) {
  const obj = await env.FILES.get(f.r2_key);
  if (!obj) return json({ ok: false, message: "File not found." }, 404);
  const type = f.content_type || obj.httpMetadata?.contentType || "application/octet-stream";
  const safeType = /^(video|image|audio)\//.test(type) || type === "application/pdf" || type === "application/zip" ? type : "application/octet-stream";
  return new Response(obj.body, {
    headers: {
      "Content-Type": safeType,
      "Content-Length": String(obj.size),
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}

// ---------------- Owner order page (signed link from emails) ----------------

async function adminView(request, env, ctx, id, url) {
  const order = await getOrder(env, id);
  let sig = url.searchParams.get("sig");
  let exp = url.searchParams.get("exp");
  let form = null;
  if (request.method === "POST") {
    form = await request.formData();
    sig = form.get("sig");
    exp = form.get("exp");
  }
  if (!order || !(await adminSigValid(env, id, sig, exp))) {
    return html(messagePage("Link expired", "This order link is old or not valid. Open the newest email about this order, or ask Claude for a fresh link."), 404);
  }
  // Each visit gets a fresh 14 day signature for the page's buttons and downloads.
  const pageExp = adminExp();
  const expected = await adminSig(env, id, pageExp);
  let flash = "";
  if (form) flash = await adminAction(env, ctx, order, String(form.get("action") || ""));
  const fresh = await getOrder(env, id);
  const { results: events } = await env.DB.prepare("SELECT * FROM events WHERE order_id = ? ORDER BY id DESC LIMIT 50").bind(id).all();
  return html(adminPage({
    order: fresh, quote: JSON.parse(fresh.quote_json), files: await getFiles(env, id), brief: JSON.parse(fresh.brief_json || "{}"),
    events: events || [], sig: expected, exp: pageExp, flash,
  }));
}

async function adminAction(env, ctx, order, action) {
  const quote = JSON.parse(order.quote_json);
  switch (action) {
    case "approve":
      if (!["quote", "awaiting_payment", "paid", "submitted", "on_hold"].includes(order.status)) return "This order can't be approved from its current state.";
      await updateOrder(env, order.id, { status: "approved", approved_at: nowIso() });
      await logEvent(env, order.id, "approved", "owner");
      return "Approved. Your Mac will start the build at its next check.";
    case "rebuild":
      if (order.status !== "review") return "Only orders in review can be rebuilt.";
      await updateOrder(env, order.id, { status: "approved", approved_at: nowIso() });
      await logEvent(env, order.id, "rebuild_requested", "owner");
      return "Sent back for another build.";
    case "deliver": {
      if (order.status !== "review") return "Only orders in review can be delivered.";
      const status = order.balance_paid || quote.dueAtDelivery <= 0 ? "complete" : "delivered";
      await updateOrder(env, order.id, { status, delivered_at: nowIso() });
      await logEvent(env, order.id, "delivered", "owner");
      ctx.waitUntil(getOrder(env, order.id).then((o) => mail.delivered(env, o, quote)));
      return "Sent to the client.";
    }
    case "mark_deposit":
      if (order.deposit_paid) return "Deposit is already marked paid.";
      await recordPayment(env, ctx, order, "deposit", quote.dueToday * 100);
      await logEvent(env, order.id, "marked_paid", "deposit, by owner");
      return "Deposit marked paid.";
    case "mark_balance":
      if (order.balance_paid) return "Balance is already marked paid.";
      await recordPayment(env, ctx, order, "balance", quote.dueAtDelivery * 100);
      await logEvent(env, order.id, "marked_paid", "balance, by owner");
      return "Balance marked paid.";
    case "cancel":
      await updateOrder(env, order.id, { status: "cancelled" });
      await logEvent(env, order.id, "cancelled", "owner");
      return "Order cancelled.";
    default:
      return "Unknown action.";
  }
}

async function adminFile(env, id, fileId, url) {
  if (!(await adminSigValid(env, id, url.searchParams.get("sig"), url.searchParams.get("exp")))) return new Response("Not found", { status: 404 });
  const f = await env.DB.prepare("SELECT * FROM files WHERE id = ? AND order_id = ? AND complete = 1").bind(fileId, id).first();
  if (!f) return new Response("Not found", { status: 404 });
  return streamFile(env, f);
}

// ---------------- API for the build automation (Bearer ADMIN_KEY) ----------------

async function adminApi(request, env, ctx, rest, url) {
  const auth = request.headers.get("Authorization") || "";
  if (!env.ADMIN_KEY || !safeEqual(auth, `Bearer ${env.ADMIN_KEY}`)) return json({ ok: false, message: "Unauthorized." }, 401);
  const m = request.method;
  let r;

  if (rest === "queue" && m === "GET") {
    const { results } = await env.DB.prepare("SELECT id, business, status, approved_at FROM orders WHERE status = 'approved' ORDER BY approved_at LIMIT 10").all();
    return json({ ok: true, orders: results || [] });
  }
  if (rest === "orders" && m === "GET") {
    const status = url.searchParams.get("status");
    const q = status
      ? env.DB.prepare("SELECT id, business, client_name, status, deposit_paid, balance_paid, updated_at FROM orders WHERE status = ? ORDER BY updated_at DESC LIMIT 100").bind(status)
      : env.DB.prepare("SELECT id, business, client_name, status, deposit_paid, balance_paid, updated_at FROM orders ORDER BY updated_at DESC LIMIT 100");
    const { results } = await q.all();
    return json({ ok: true, orders: results || [] });
  }
  if ((r = rest.match(/^orders\/(M3-[A-Z0-9]{6})$/)) && m === "GET") {
    const order = await getOrder(env, r[1]);
    if (!order) return json({ ok: false, message: "Not found." }, 404);
    const { token, ...safe } = order;
    return json({
      ok: true,
      order: { ...safe, selection: JSON.parse(order.selection_json), quote: JSON.parse(order.quote_json), brief: JSON.parse(order.brief_json || "{}") },
      files: (await getFiles(env, order.id)).filter((f) => f.complete).map(({ upload_id, ...f }) => f),
      adminUrl: await adminUrl(env, order.id),
    });
  }
  if ((r = rest.match(/^files\/([a-f0-9]{20})$/)) && m === "GET") {
    const f = await env.DB.prepare("SELECT * FROM files WHERE id = ? AND complete = 1").bind(r[1]).first();
    if (!f) return json({ ok: false, message: "Not found." }, 404);
    return streamFile(env, f);
  }
  if ((r = rest.match(/^orders\/(M3-[A-Z0-9]{6})\/status$/)) && m === "POST") {
    const order = await getOrder(env, r[1]);
    if (!order) return json({ ok: false, message: "Not found." }, 404);
    const b = await request.json().catch(() => ({}));
    const allowed = { building: ["approved", "building"], review: ["building", "approved"], approved: ["building"], on_hold: ["approved", "building"] };
    if (!allowed[b.status] || !allowed[b.status].includes(order.status)) return json({ ok: false, message: `Can't move from ${order.status} to ${b.status}.` }, 400);
    const fields = { status: b.status };
    if (b.preview_url) {
      const preview = clientLink(env, b.preview_url);
      if (!preview) return json({ ok: false, message: "preview_url must be the client's own https link (their site or a preview), not the M3 Media homepage." }, 400);
      fields.preview_url = preview;
    }
    if (b.site_slug) fields.site_slug = clean(b.site_slug, 63);
    await updateOrder(env, order.id, fields);
    await logEvent(env, order.id, `status_${b.status}`, clean(b.note, 500));
    if (b.status === "review") ctx.waitUntil(getOrder(env, order.id).then((o) => mail.previewReady(env, o)));
    if (b.status === "on_hold") ctx.waitUntil(getOrder(env, order.id).then((o) => mail.buildOnHold(env, o, clean(b.note, 500))));
    return json({ ok: true });
  }
  // Remove an order and all its files (test orders, or a client asking to be forgotten).
  if ((r = rest.match(/^orders\/(M3-[A-Z0-9]{6})\/purge$/)) && m === "POST") {
    const b = await request.json().catch(() => ({}));
    if (b.confirm !== r[1]) return json({ ok: false, message: "Send {\"confirm\": \"<order id>\"} to purge." }, 400);
    let removed = 0, cursor;
    do {
      const page = await env.FILES.list({ prefix: `orders/${r[1]}/`, cursor });
      if (page.objects.length) await env.FILES.delete(page.objects.map((o) => o.key));
      removed += page.objects.length;
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM files WHERE order_id = ?").bind(r[1]),
      env.DB.prepare("DELETE FROM events WHERE order_id = ?").bind(r[1]),
      env.DB.prepare("DELETE FROM orders WHERE id = ?").bind(r[1]),
    ]);
    return json({ ok: true, removedFiles: removed });
  }
  // Deliverable uploads use the same multipart flow as client uploads.
  if ((r = rest.match(/^orders\/(M3-[A-Z0-9]{6})\/deliverables$/)) && m === "POST") {
    const order = await getOrder(env, r[1]);
    if (!order) return json({ ok: false, message: "Not found." }, 404);
    return startUpload(env, order.id, "deliverable", await request.json().catch(() => ({})));
  }
  if ((r = rest.match(/^orders\/(M3-[A-Z0-9]{6})\/deliverables\/([a-f0-9]{20})\/(\d{1,5})$/)) && m === "PUT") {
    return uploadPart(env, r[1], "deliverable", r[2], r[3], request);
  }
  if ((r = rest.match(/^orders\/(M3-[A-Z0-9]{6})\/deliverables\/([a-f0-9]{20})\/complete$/)) && m === "POST") {
    return completeUpload(env, r[1], "deliverable", r[2], await request.json().catch(() => ({})));
  }
  if ((r = rest.match(/^orders\/(M3-[A-Z0-9]{6})\/deliverables\/([a-f0-9]{20})$/)) && m === "DELETE") {
    const f = await env.DB.prepare("SELECT * FROM files WHERE id = ? AND order_id = ? AND role = 'deliverable'").bind(r[2], r[1]).first();
    if (!f) return json({ ok: false, message: "Not found." }, 404);
    await env.FILES.delete(f.r2_key);
    await env.DB.prepare("DELETE FROM files WHERE id = ?").bind(f.id).run();
    return json({ ok: true });
  }
  if (rest === "stripe/setup" && m === "POST") {
    if (!stripeEnabled(env)) return json({ ok: false, message: "Add STRIPE_SECRET_KEY first." }, 400);
    const ep = await setupWebhook(env);
    await setSetting(env, "stripe_webhook_secret", ep.secret);
    return json({ ok: true, webhook: ep.id, livemode: ep.livemode });
  }
  return json({ ok: false, message: "Not found." }, 404);
}

// The client still owes the delivery balance (downloads stay locked until it's paid).
function balanceOwed(order) {
  if (order.balance_paid) return false;
  const quote = JSON.parse(order.quote_json || "{}");
  return (quote.oneTime || 0) - (quote.deposit || 0) > 0;
}

// A link we may show a client as theirs: https, and not our own homepage.
function clientLink(env, value) {
  let u;
  try { u = new URL(clean(value, 300)); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const own = new URL(env.SITE_ORIGIN).hostname.replace(/^www\./, "");
  const host = u.hostname.replace(/^www\./, "");
  if (host === own && (u.pathname === "/" || u.pathname === "")) return null;
  return u.toString();
}
