// Contact form endpoint for moneymakersmen.org.
// Runs on the route moneymakersmen.org/api/contact (and www) in front of the
// Cloudflare Pages site, and emails each lead to the inbox below.

const TO = "orders@moneymakersmen.org";
const FROM = { email: "leads@books.moneymakersmen.org", name: "M3 Media Website" };
const ALLOWED_ORIGINS = new Set(["https://moneymakersmen.org", "https://www.moneymakersmen.org"]);
const MAX_BODY_BYTES = 20_000;

// Field name -> [label, max length, required]
const FIELDS = {
  name: ["Name", 120, true],
  business: ["Business", 160, true],
  email: ["Email", 254, true],
  goal: ["Main goal", 80, false],
  budget: ["Monthly budget", 80, false],
  notes: ["Notes", 4000, false],
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/api/contact") return new Response("Not found", { status: 404 });

    const wantsJson = (request.headers.get("Accept") || "").includes("application/json");
    const reply = (status, ok, message) =>
      wantsJson
        ? Response.json({ ok, message }, { status, headers: { "Cache-Control": "no-store" } })
        : Response.redirect(`${url.origin}/?lead=${ok ? "sent" : "error"}#contact`, 303);

    if (request.method !== "POST") {
      return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
    }

    const origin = request.headers.get("Origin");
    if (origin && !ALLOWED_ORIGINS.has(origin)) return reply(403, false, "Forbidden.");

    if (Number(request.headers.get("Content-Length") || 0) > MAX_BODY_BYTES) {
      return reply(413, false, "That message is too long.");
    }

    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    if (env.LIMITER) {
      const { success } = await env.LIMITER.limit({ key: ip });
      if (!success) return reply(429, false, "Too many requests. Please try again in a minute.");
    }

    let form;
    try {
      form = await request.formData();
    } catch {
      return reply(400, false, "Could not read the form.");
    }

    // Honeypot: real visitors never see or fill the "website" field.
    if (String(form.get("website") || "").trim()) return reply(200, true, "Thanks!");

    const lead = {};
    for (const [key, [label, max, required]] of Object.entries(FIELDS)) {
      const value = String(form.get(key) || "").trim().slice(0, max);
      if (required && !value) return reply(400, false, `Please fill in ${label.toLowerCase()}.`);
      lead[key] = value;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email)) {
      return reply(400, false, "Please enter a valid email address.");
    }

    const rows = Object.entries(FIELDS).map(([key, [label]]) => [label, lead[key] || "—"]);
    const text = rows.map(([k, v]) => `${k}: ${v}`).join("\n") + "\n\nReply to this email to answer the lead directly.";
    const html =
      `<h2 style="font-family:sans-serif">New growth plan request</h2>` +
      `<table cellpadding="6" style="font-family:sans-serif;border-collapse:collapse">` +
      rows.map(([k, v]) => `<tr><td style="color:#666;vertical-align:top"><b>${esc(k)}</b></td><td style="white-space:pre-wrap">${esc(v)}</td></tr>`).join("") +
      `</table><p style="font-family:sans-serif;color:#666">Reply to this email to answer the lead directly.</p>`;

    let sent;
    try {
      sent = await env.EMAIL.send({
        to: TO,
        from: FROM,
        replyTo: { email: lead.email, name: lead.name },
        subject: `New lead: ${oneLine(lead.business)} — ${oneLine(lead.goal || "growth plan")}`,
        text,
        html,
      });
    } catch (err) {
      console.error(JSON.stringify({ event: "lead_email_failed", error: String(err?.message || err), lead }));
      return reply(502, false, "We couldn't send that right now.");
    }

    // Kept in Workers Logs as a backup copy of every lead.
    // (`cf email-sending get <messageId>` shows whether the email was delivered.)
    console.log(JSON.stringify({ event: "lead_received", messageId: sent?.messageId, lead }));
    return reply(200, true, "Thanks! Your request is in.");
  },
};

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function oneLine(s) {
  return String(s).replace(/[\r\n]+/g, " ").slice(0, 80);
}
