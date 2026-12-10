// Stripe Checkout (cards, Apple Pay, Google Pay, Link) via the REST API.
import { hmacHex, safeEqual, getSetting, portalUrl } from "./lib.js";

export function stripeEnabled(env) {
  return typeof env.STRIPE_SECRET_KEY === "string" && env.STRIPE_SECRET_KEY.startsWith("sk_");
}

function formEncode(obj, prefix, out = []) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === "object") formEncode(v, key, out);
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return out.join("&");
}

export async function stripeApi(env, method, path, params) {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: params ? formEncode(params) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || `Stripe error ${res.status}`);
  return data;
}

// part: "deposit" (deposit plus first month of any monthly services) or "balance".
export async function createCheckout(env, order, part) {
  const quote = JSON.parse(order.quote_json);
  const currency = "usd";
  const portal = portalUrl(env, order);
  const meta = { order_id: order.id, part };
  const params = {
    client_reference_id: order.id,
    customer_email: order.client_email,
    success_url: `${portal}&paid=1`,
    cancel_url: portal,
    metadata: meta,
    billing_address_collection: "auto",
    allow_promotion_codes: "true",
  };
  const items = [];
  if (part === "deposit") {
    if (quote.deposit > 0) {
      items.push({
        price_data: { currency, unit_amount: quote.deposit * 100, product_data: { name: `Project deposit (${quote.depositPercent}%) - ${order.id}` } },
        quantity: 1,
      });
    }
    const monthly = quote.lines.filter((l) => l.monthly);
    if (monthly.length) {
      params.mode = "subscription";
      for (const l of monthly) {
        items.push({
          price_data: { currency, unit_amount: l.amount * 100, recurring: { interval: "month" }, product_data: { name: `${l.service}: ${l.label}` } },
          quantity: 1,
        });
      }
      params.subscription_data = { metadata: meta, description: `M3 Media monthly services - ${order.id}` };
    } else {
      params.mode = "payment";
      params.payment_intent_data = { metadata: meta, description: `M3 Media deposit - ${order.id}` };
    }
  } else if (part === "balance") {
    const due = quote.oneTime - quote.deposit;
    if (due <= 0) throw new Error("Nothing left to pay.");
    params.mode = "payment";
    params.payment_intent_data = { metadata: meta, description: `M3 Media balance - ${order.id}` };
    items.push({
      price_data: { currency, unit_amount: due * 100, product_data: { name: `Project balance - ${order.id}` } },
      quantity: 1,
    });
  } else {
    throw new Error("Unknown payment part.");
  }
  if (!items.length) throw new Error("Nothing to pay.");
  params.line_items = items;
  const session = await stripeApi(env, "POST", "checkout/sessions", params);
  return session.url;
}

export async function verifyStripeEvent(env, request) {
  const secret = env.STRIPE_WEBHOOK_SECRET || (await getSetting(env, "stripe_webhook_secret"));
  if (!secret) throw new Error("Webhook secret not configured.");
  const payload = await request.text();
  const header = request.headers.get("Stripe-Signature") || "";
  const parts = Object.fromEntries(
    header.split(",").map((kv) => {
      const i = kv.indexOf("=");
      return [kv.slice(0, i).trim(), kv.slice(i + 1).trim()];
    }),
  );
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) throw new Error("Stale or missing timestamp.");
  const expected = await hmacHex(secret, `${parts.t}.${payload}`);
  const sigs = header.split(",").filter((kv) => kv.trim().startsWith("v1=")).map((kv) => kv.trim().slice(3));
  if (!sigs.some((s) => safeEqual(s, expected))) throw new Error("Bad signature.");
  return JSON.parse(payload);
}

export async function setupWebhook(env) {
  const url = `${env.SITE_ORIGIN}/api/stripe/webhook`;
  const existing = await stripeApi(env, "GET", "webhook_endpoints?limit=100");
  for (const ep of existing.data || []) {
    if (ep.url === url) await stripeApi(env, "DELETE", `webhook_endpoints/${ep.id}`);
  }
  const ep = await stripeApi(env, "POST", "webhook_endpoints", {
    url,
    description: "M3 Media orders (moneymakersmen-api Worker)",
    enabled_events: [
      "checkout.session.completed",
      "checkout.session.async_payment_succeeded",
      "checkout.session.async_payment_failed",
      "invoice.payment_failed",
      "customer.subscription.deleted",
    ],
  });
  return { id: ep.id, secret: ep.secret, livemode: ep.livemode };
}
