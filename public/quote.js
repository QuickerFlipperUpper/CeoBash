// Quote calculator: builds the service picker from pricing.json, shows a live price,
// and starts checkout (or emails the quote) through /api/orders.
import { computeQuote, money } from "./quote-core.js?v=3";

const root = document.getElementById("calc");
let pricing;
try {
  const res = await fetch("pricing.json", { cache: "no-cache" });
  if (!res.ok) throw new Error(`pricing.json ${res.status}`);
  pricing = await res.json();
} catch (err) {
  root.innerHTML = `<p class="status err">Prices didn't load. Refresh the page, or <a href="/#contact">ask us for a quote</a>.</p>`;
  throw err;
}
root.textContent = "";
document.querySelectorAll("[data-deposit]").forEach((n) => (n.textContent = `${pricing.depositPercent}%`));
const state = { items: {}, rush: false };
let stripeOn = false;

const el = (tag, attrs = {}, html = "") => Object.assign(document.createElement(tag), attrs, html ? { innerHTML: html } : {});
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function fromPrice(svc) {
  let once = 0, mo = 0;
  for (const o of svc.options) {
    const p = o.type === "choice" ? Math.min(...o.choices.map((c) => c.price)) : o.type === "fixed" ? o.price : 0;
    o.monthly ? (mo += p) : (once += p);
  }
  return [once && money(once), mo && `${money(mo)}/mo`].filter(Boolean).join(" + ");
}

function optionHtml(svc, o) {
  const name = `${svc.id}.${o.id}`;
  if (o.type === "choice") {
    return `<label>${esc(o.label)}<select data-opt="${o.id}" name="${name}">${o.choices.map((c) => `<option value="${c.id}">${esc(c.label)} · ${money(c.price)}${o.monthly ? "/mo" : ""}</option>`).join("")}</select></label>`;
  }
  if (o.type === "addon") {
    return `<label class="chk"><input type="checkbox" data-opt="${o.id}" name="${name}"><span>${esc(o.label)}</span><em>+${money(o.price)}${o.monthly ? "/mo" : ""}</em></label>`;
  }
  if (o.type === "count") {
    return `<label class="cnt"><span>${esc(o.label)} <em>${money(o.price)} each</em></span><input type="number" min="0" max="${o.max ?? 50}" value="0" data-opt="${o.id}" name="${name}" inputmode="numeric"></label>`;
  }
  return `<p class="fixed"><span>${esc(o.label)}</span><em>${money(o.price)}${o.monthly ? "/mo" : ""}</em></p>`;
}

const list = el("div", { className: "svcs" });
for (const svc of pricing.services) {
  const card = el("fieldset", { className: "svc" });
  card.dataset.id = svc.id;
  card.innerHTML = `<legend class="sr">${esc(svc.name)}</legend>
<label class="svc-head"><input type="checkbox" data-on aria-label="Add ${esc(svc.name)}"><span class="svc-t"><b>${esc(svc.name)}</b><small>${esc(svc.blurb)}</small></span><span class="from">from ${fromPrice(svc)}</span></label>
<div class="opts" hidden>${svc.options.map((o) => optionHtml(svc, o)).join("")}</div>`;
  list.appendChild(card);
}

const side = el("aside", { className: "sum" });
side.innerHTML = `<h3>Your quote</h3>
<ul class="lines" id="q-lines"><li class="muted">Pick a service to see your price.</li></ul>
<label class="chk"><input type="checkbox" id="q-rush"><span>Rush delivery</span><em>+${pricing.rushPercent}%</em></label>
<dl class="tot" id="q-tot"></dl>
<form id="q-form" novalidate>
  <div class="grid2">
    <label>Name<input name="name" required autocomplete="name"></label>
    <label>Business<input name="business" required autocomplete="organization"></label>
    <label>Email<input type="email" name="email" required autocomplete="email"></label>
    <label><span>Phone <small>(optional)</small></span><input type="tel" name="phone" autocomplete="tel"></label>
  </div>
  <label class="hp" aria-hidden="true">Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label>
  <button class="btn btn-full" type="submit" id="q-pay" disabled>Pick a service</button>
  <button class="btn btn-ghost btn-full" type="button" id="q-email" hidden>Email me this quote instead</button>
  <p class="status" id="q-status" role="status" aria-live="polite"></p>
</form>
<p class="fine" id="q-fine">${pricing.depositPercent}% deposit to start, the rest when you approve the final work.</p>`;
root.append(list, side);

const $ = (id) => document.getElementById(id);

// Phones: a floating "Due today" bar while picking services, until the summary is on screen.
const bar = el("a", { className: "btn mbar off", href: "#q-form" });
document.body.appendChild(bar);
const view = { list: false, side: false, has: false };
const placeBar = () => bar.classList.toggle("off", !(view.has && view.list && !view.side));
if ("IntersectionObserver" in window) {
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) view[e.target === list ? "list" : "side"] = e.isIntersecting;
    placeBar();
  });
  io.observe(list);
  io.observe(side);
}
const form = $("q-form"), payBtn = $("q-pay"), emailBtn = $("q-email"), status = $("q-status");

function readState() {
  state.items = {};
  for (const card of list.children) {
    const on = card.querySelector("[data-on]").checked;
    card.classList.toggle("on", on);
    card.querySelector(".opts").hidden = !on;
    if (!on) continue;
    const options = {};
    card.querySelectorAll("[data-opt]").forEach((input) => {
      options[input.dataset.opt] = input.type === "checkbox" ? input.checked : input.type === "number" ? Number(input.value) || 0 : input.value;
    });
    state.items[card.dataset.id] = { on: true, options };
  }
  state.rush = $("q-rush").checked;
}

function render() {
  readState();
  const q = computeQuote(pricing, state);
  const has = q.oneTime + q.monthly > 0;
  $("q-lines").innerHTML = has
    ? q.lines.map((l) => `<li><span>${esc(l.service)}<small>${esc(l.label)}</small></span><b>${money(l.amount)}${l.monthly ? "/mo" : ""}</b></li>`).join("")
    : `<li class="muted">Pick a service to see your price.</li>`;
  $("q-tot").innerHTML = has
    ? [
        q.oneTime ? ["Project total", money(q.oneTime)] : null,
        q.monthly ? ["Monthly", `${money(q.monthly)}/mo`] : null,
        ["Due today", money(q.dueToday), "big"],
        q.dueAtDelivery ? ["Due at delivery", money(q.dueAtDelivery)] : null,
      ].filter(Boolean).map(([k, v, c]) => `<div class="${c || ""}"><dt>${k}</dt><dd>${v}</dd></div>`).join("")
    : "";
  view.has = has;
  bar.textContent = `Due today ${money(q.dueToday)} · Continue`;
  placeBar();
  payBtn.disabled = !has;
  payBtn.textContent = !has ? "Pick a service" : stripeOn ? `Pay ${money(q.dueToday)} and get started` : "Send me this quote";
  emailBtn.hidden = !has || !stripeOn;
  $("q-fine").textContent = stripeOn
    ? `${pricing.depositPercent}% deposit today, the rest when you approve the final work. Secure checkout by Stripe: card, Apple Pay or Google Pay.`
    : `${pricing.depositPercent}% deposit to start, the rest when you approve the final work.`;
}

root.addEventListener("change", render);
root.addEventListener("input", (e) => e.target.matches("input[type=number]") && render());

async function submit(pay) {
  status.className = "status";
  status.textContent = "";
  if (!form.reportValidity()) return;
  const data = Object.fromEntries(new FormData(form));
  const btn = pay ? payBtn : emailBtn;
  const label = btn.textContent;
  payBtn.disabled = emailBtn.disabled = true;
  btn.textContent = pay ? "Opening secure checkout..." : "Sending...";
  try {
    const r = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ selection: state, contact: data, pay, website: data.website }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.message || "Something went wrong.");
    if (j.checkoutUrl) {
      location.href = j.checkoutUrl;
      return;
    }
    status.className = "status ok";
    status.innerHTML = `Your quote is on its way to ${esc(data.email)}. <a href="${esc(j.portal)}">Open your project page</a> to ${stripeOn ? "pay and " : ""}upload your files.`;
  } catch (err) {
    status.className = "status err";
    status.textContent = err.message;
  } finally {
    payBtn.disabled = emailBtn.disabled = false;
    btn.textContent = label;
    render();
  }
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  submit(stripeOn);
});
emailBtn.addEventListener("click", () => submit(false));

function applyPreset(id) {
  const preset = pricing.presets?.[id];
  if (!preset) return;
  for (const card of list.children) {
    const sel = preset.items[card.dataset.id];
    card.querySelector("[data-on]").checked = !!sel;
    card.querySelectorAll("[data-opt]").forEach((input) => {
      const v = sel?.options?.[input.dataset.opt];
      if (input.type === "checkbox") input.checked = v === true;
      else if (input.type === "number") input.value = v || 0;
      else input.value = v || input.options[0].value;
    });
  }
  $("q-rush").checked = false;
  render();
}

// Package cards: show their price and load them into the calculator.
document.querySelectorAll("[data-preset]").forEach((btn) => {
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    applyPreset(btn.dataset.preset);
    document.getElementById("quote").scrollIntoView({ behavior: "smooth" });
  });
});
document.querySelectorAll("[data-preset-price]").forEach((node) => {
  const q = computeQuote(pricing, pricing.presets?.[node.dataset.presetPrice] || {});
  node.textContent = [q.oneTime && money(q.oneTime), q.monthly && `${money(q.monthly)}/mo`].filter(Boolean).join(" + ");
});

// Links such as /packages?add=website#quote open with that service already picked.
const add = new URLSearchParams(location.search).get("add");
for (const card of list.children) if (card.dataset.id === add) card.querySelector("[data-on]").checked = true;

render();
// The calculator is taller than its placeholder, so line the page up again once it has loaded.
if (location.hash === "#quote") document.getElementById("quote").scrollIntoView({ behavior: "instant" });
fetch("/api/config")
  .then((r) => r.json())
  .then((j) => {
    stripeOn = !!j.stripe;
    document.querySelectorAll("[data-stripe-only]").forEach((n) => (n.hidden = !stripeOn));
    render();
  })
  .catch(() => {});
