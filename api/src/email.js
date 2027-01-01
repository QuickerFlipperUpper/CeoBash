// Emails sent through Cloudflare Email Service (send_email binding).
import { esc, money, oneLine, portalUrl, adminUrl } from "./lib.js";

const BRAND = "M3 Media";

function layout(title, bodyHtml) {
  return `<!doctype html><html><body style="margin:0;background:#f4f5f8;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#15192a">
<div style="max-width:560px;margin:0 auto;padding:24px">
<div style="font-weight:800;font-size:18px;margin-bottom:16px"><span style="background:#f5b83d;color:#07090f;border-radius:6px;padding:2px 6px">M3</span> Media</div>
<div style="background:#fff;border-radius:14px;padding:24px;border:1px solid #e3e6ef">
<h1 style="font-size:20px;margin:0 0 12px">${esc(title)}</h1>
${bodyHtml}
</div>
<p style="font-size:12px;color:#7a8199;margin-top:16px">${BRAND} · Money Makers Men · Pro Producer B Prod. LLC · moneymakersmen.org</p>
</div></body></html>`;
}

function button(href, label) {
  return `<p style="margin:20px 0"><a href="${esc(href)}" style="background:#f5b83d;color:#07090f;text-decoration:none;font-weight:700;padding:12px 18px;border-radius:999px;display:inline-block">${esc(label)}</a></p>`;
}

function quoteTable(quote) {
  const rows = quote.lines
    .map((l) => `<tr><td style="padding:4px 0;color:#4a5068">${esc(l.service)}: ${esc(l.label)}</td><td style="padding:4px 0;text-align:right;white-space:nowrap">${money(l.amount)}${l.monthly ? "/mo" : ""}</td></tr>`)
    .join("");
  const totals = [
    quote.oneTime ? ["Project total", money(quote.oneTime)] : null,
    quote.monthly ? ["Monthly services", `${money(quote.monthly)}/mo`] : null,
    [dueToStartLabel(quote), money(quote.dueToday)],
    quote.dueAtDelivery ? ["Due at delivery", money(quote.dueAtDelivery)] : null,
  ]
    .filter(Boolean)
    .map(([k, v]) => `<tr><td style="padding:4px 0;font-weight:700">${k}</td><td style="padding:4px 0;text-align:right;font-weight:700">${v}</td></tr>`)
    .join("");
  return `<table style="width:100%;border-collapse:collapse;font-size:14px">${rows}<tr><td colspan="2"><hr style="border:0;border-top:1px solid #e3e6ef"></td></tr>${totals}</table>${quote.monthly ? `<p style="color:#4a5068;font-size:13px">${esc(monthlyNote(quote))}</p>` : ""}`;
}

// "Due to start (50% deposit + first month)" so the client sees what the number is made of.
function dueToStartLabel(quote) {
  const pct = quote.depositPercent || 50;
  if (quote.oneTime && quote.monthly) return `Due to start (${pct}% deposit + first month)`;
  if (quote.monthly) return "Due to start (first month)";
  return `Due to start (${pct}% deposit)`;
}

function monthlyNote(quote) {
  return `Monthly services (${money(quote.monthly)}/mo) are billed again every month, starting one month after you pay to start. To change or stop a monthly service, reply to this email.`;
}

function quoteText(quote) {
  return (
    quote.lines.map((l) => `- ${l.service}: ${l.label} ${money(l.amount)}${l.monthly ? "/mo" : ""}`).join("\n") +
    (quote.oneTime ? `\nProject total: ${money(quote.oneTime)}` : "") +
    (quote.monthly ? `\nMonthly services: ${money(quote.monthly)}/mo` : "") +
    `\n${dueToStartLabel(quote)}: ${money(quote.dueToday)}` +
    (quote.dueAtDelivery ? `\nDue at delivery: ${money(quote.dueAtDelivery)}` : "") +
    (quote.monthly ? `\n${monthlyNote(quote)}` : "")
  );
}

async function send(env, { to, subject, html, text, replyTo, fromName = BRAND }) {
  try {
    const res = await env.EMAIL.send({
      to,
      from: { email: env.FROM_EMAIL, name: fromName },
      ...(replyTo ? { replyTo } : {}),
      subject,
      html,
      text,
    });
    console.log(JSON.stringify({ event: "email_sent", subject, messageId: res?.messageId }));
    return true;
  } catch (err) {
    console.error(JSON.stringify({ event: "email_failed", subject, error: String(err?.message || err) }));
    return false;
  }
}

const firstName = (order) => String(order.client_name || "").trim().split(/\s+/)[0] || "there";

const toOwner = (env, msg) => send(env, { ...msg, to: env.LEAD_INBOX, fromName: "M3 Orders" });
const toClient = (env, order, msg) => send(env, { ...msg, to: order.client_email, replyTo: env.REPLY_TO });

export async function sendLead(env, lead, rows) {
  const text = rows.map(([k, v]) => `${k}: ${v}`).join("\n") + "\n\nReply to this email to answer the lead directly.";
  const body =
    `<table style="font-size:14px">` +
    rows.map(([k, v]) => `<tr><td style="color:#7a8199;padding:4px 12px 4px 0;vertical-align:top"><b>${esc(k)}</b></td><td style="white-space:pre-wrap">${esc(v)}</td></tr>`).join("") +
    `</table><p style="color:#7a8199">Reply to this email to answer the lead directly.</p>`;
  return send(env, {
    to: env.LEAD_INBOX,
    fromName: "M3 Media Website",
    replyTo: { email: lead.email, name: lead.name },
    subject: `New lead: ${oneLine(lead.business)} - ${oneLine(lead.goal || "growth plan")}`,
    html: layout("New growth plan request", body),
    text,
  });
}

export async function quoteCreated(env, order, quote, startedCheckout) {
  const portal = portalUrl(env, order);
  const admin = await adminUrl(env, order.id);
  await Promise.all([
    toOwner(env, {
      subject: `New quote ${money(quote.dueToday)} to start: ${oneLine(order.business)} (${order.id})`,
      html: layout(`New quote from ${order.client_name}`, `<p><b>${esc(order.business)}</b> · ${esc(order.client_email)}${order.phone ? " · " + esc(order.phone) : ""}</p><p>${startedCheckout ? "They went to checkout to pay the deposit." : "They asked for this quote (no payment yet)."}</p>${quoteTable(quote)}${button(admin, "Open order")}`),
      text: `New quote from ${order.client_name} (${order.business}, ${order.client_email}).\n${quoteText(quote)}\n\nOpen order: ${admin}`,
    }),
    toClient(env, order, {
      subject: `Your M3 Media quote (${order.id})`,
      html: layout(`Hi ${firstName(order)}, here's your quote`, `<p>Thanks for choosing ${BRAND}. Your project page is where you pay, upload your footage and photos, and download your finished work.</p>${quoteTable(quote)}${button(portal, "Open your project page")}<p style="color:#7a8199;font-size:13px">Questions? Just reply to this email.</p>`),
      text: `Hi ${firstName(order)}, here's your M3 Media quote:\n${quoteText(quote)}\n\nYour project page (pay, upload files, get your finished work): ${portal}`,
    }),
  ]);
}

export async function depositPaid(env, order, amountCents) {
  const portal = portalUrl(env, order);
  const admin = await adminUrl(env, order.id);
  const ready = !!order.submitted_at;
  await Promise.all([
    toOwner(env, {
      subject: `${ready ? "READY TO BUILD" : "Paid"}: ${money(amountCents / 100)} from ${oneLine(order.business)} (${order.id})`,
      html: layout(`Payment received: ${money(amountCents / 100)}`, `<p><b>${esc(order.business)}</b> (${esc(order.client_name)}) paid.</p><p>${ready ? "Their files are already in. Approve to start the build." : "Waiting on them to upload their files. You'll get another email when they submit."}</p>${button(admin, ready ? "Review and approve" : "Open order")}`),
      text: `${order.business} paid ${money(amountCents / 100)}. ${ready ? "Files are in: approve here" : "Waiting for uploads. Order"}: ${admin}`,
    }),
    toClient(env, order, {
      subject: `Payment received: let's get started (${order.id})`,
      html: layout("Payment received. Thank you!", `<p>We've got your payment of <b>${money(amountCents / 100)}</b>.</p><p>Next step: upload your footage, photos and logo, and answer a few quick questions so we can build exactly what you need.</p>${button(portal, ready ? "View your project" : "Upload your files")}`),
      text: `We've got your payment of ${money(amountCents / 100)}, thank you! Upload your files and answer a few questions here: ${portal}`,
    }),
  ]);
}

export async function readyToBuild(env, order) {
  const admin = await adminUrl(env, order.id);
  await toOwner(env, {
    subject: `READY TO BUILD: ${oneLine(order.business)} (${order.id}) - tap to approve`,
    html: layout("Files are in. Ready to build.", `<p><b>${esc(order.business)}</b> (${esc(order.client_name)}) paid and submitted their files and answers.</p><p>Approve and the build starts on your Mac automatically.</p>${button(admin, "Review and approve")}`),
    text: `${order.business} paid and submitted their files. Review and approve: ${admin}`,
  });
}

export async function submittedUnpaid(env, order) {
  const admin = await adminUrl(env, order.id);
  await toOwner(env, {
    subject: `Files submitted, not paid yet: ${oneLine(order.business)} (${order.id})`,
    html: layout("Files submitted (no deposit yet)", `<p><b>${esc(order.business)}</b> uploaded their files but hasn't paid the deposit. If they paid you another way, mark it paid on the order page.</p>${button(admin, "Open order")}`),
    text: `${order.business} submitted files but hasn't paid. Order: ${admin}`,
  });
}

export async function previewReady(env, order) {
  const admin = await adminUrl(env, order.id);
  await toOwner(env, {
    subject: `Preview ready to review: ${oneLine(order.business)} (${order.id})`,
    html: layout("Your build is ready to review", `<p>The work for <b>${esc(order.business)}</b> is done.${order.preview_url ? ` Preview: <a href="${esc(order.preview_url)}">${esc(order.preview_url)}</a>` : ""}</p><p>If it looks right, send it to the client from the order page.</p>${button(admin, "Review and send to client")}`),
    text: `Build ready for ${order.business}.${order.preview_url ? " Preview: " + order.preview_url : ""} Review and send: ${admin}`,
  });
}

export async function delivered(env, order, quote) {
  const portal = portalUrl(env, order);
  const balance = order.balance_paid ? 0 : quote.oneTime - quote.deposit;
  // "Your site is live" only for an order that published a client site; any other link is a preview.
  const link = order.preview_url
    ? order.site_slug
      ? ` Your site is live at <a href="${esc(order.preview_url)}">${esc(order.preview_url)}</a>.`
      : ` Preview it here: <a href="${esc(order.preview_url)}">${esc(order.preview_url)}</a>.`
    : "";
  const linkText = order.preview_url ? `\n${order.site_slug ? "Your site" : "Preview"}: ${order.preview_url}` : "";
  await toClient(env, order, {
    subject: `Your project is ready (${order.id})`,
    html: layout("Your project is ready!", balance > 0
      ? `<p>Your finished work from ${BRAND} is ready to view.${link}</p><p>Pay the remaining balance of <b>${money(balance)}</b> on your project page and your downloads unlock right away.</p>${button(portal, "Pay and download")}`
      : `<p>Your finished work from ${BRAND} is ready to view and download.${link}</p>${button(portal, "View and download")}`),
    text: balance > 0
      ? `Your project is ready.${linkText}\nPay the remaining balance of ${money(balance)} on your project page to unlock your downloads: ${portal}`
      : `Your project is ready: ${portal}${linkText}`,
  });
}

export async function balancePaid(env, order, amountCents) {
  const quote = order.quote_json ? JSON.parse(order.quote_json) : null;
  const admin = await adminUrl(env, order.id);
  await Promise.all([
    toOwner(env, {
      subject: `Balance paid: ${money(amountCents / 100)} from ${oneLine(order.business)} (${order.id})`,
      html: layout("Balance paid", `<p><b>${esc(order.business)}</b> paid the final balance. This order is complete.</p>${button(admin, "Open order")}`),
      text: `${order.business} paid the balance (${money(amountCents / 100)}). ${admin}`,
    }),
    toClient(env, order, {
      subject: `Thank you! Payment received (${order.id})`,
      html: layout("Thank you!", `<p>We received your final payment of <b>${money(amountCents / 100)}</b>. It was a pleasure working with you. Your files stay available on your project page.</p>${quote?.monthly ? `<p>${esc(monthlyNote(quote))}</p>` : ""}${button(portalUrl(env, order), "Your project page")}`),
      text: `Thank you! Final payment of ${money(amountCents / 100)} received.${quote?.monthly ? " " + monthlyNote(quote) : ""} Your project page: ${portalUrl(env, order)}`,
    }),
  ]);
}

export async function buildOnHold(env, order, note) {
  const admin = await adminUrl(env, order.id);
  await toOwner(env, {
    subject: `Build on hold: ${oneLine(order.business)} (${order.id})`,
    html: layout("A build needs you", `<p>The build for <b>${esc(order.business)}</b> stopped and needs your call.</p>${note ? `<p style="white-space:pre-wrap;background:#f4f5f8;border-radius:10px;padding:12px">${esc(note)}</p>` : ""}<p>Sort it out (for example, ask the client for better files), then tap Build again.</p>${button(admin, "Open order")}`),
    text: `Build on hold for ${order.business} (${order.id}). ${note || ""}
Open order: ${admin}`,
  });
}

export async function ownerAlert(env, subject, text) {
  await toOwner(env, { subject, html: layout(subject, `<p>${esc(text)}</p>`), text });
}
