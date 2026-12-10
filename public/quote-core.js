// Quote math shared by the website calculator (browser) and the order API
// (Cloudflare Worker), so the price a visitor sees is the price they pay.
// Prices live in pricing.json, in whole dollars.

export function computeQuote(pricing, selection = {}) {
  const lines = [];
  const items = (selection && selection.items) || {};
  for (const svc of pricing.services) {
    const sel = items[svc.id];
    if (!sel || sel.on !== true) continue;
    const opts = sel.options || {};
    for (const opt of svc.options) {
      const value = opts[opt.id];
      const line = { service: svc.name, monthly: !!opt.monthly };
      if (opt.type === "choice") {
        const choice = opt.choices.find((c) => c.id === value) || opt.choices[0];
        lines.push({ ...line, label: choice.label, amount: choice.price });
      } else if (opt.type === "fixed") {
        lines.push({ ...line, label: opt.label, amount: opt.price });
      } else if (opt.type === "addon") {
        if (value === true) lines.push({ ...line, label: opt.label, amount: opt.price });
      } else if (opt.type === "count") {
        const n = Math.max(0, Math.min(opt.max ?? 50, Math.floor(Number(value) || 0)));
        if (n > 0) lines.push({ ...line, label: `${opt.label} x ${n}`, amount: n * opt.price });
      }
    }
  }
  const total = (list) => list.reduce((sum, l) => sum + l.amount, 0);
  const work = total(lines.filter((l) => !l.monthly));
  const rush = selection && selection.rush === true && work > 0 ? Math.round((work * pricing.rushPercent) / 100) : 0;
  if (rush) lines.push({ service: "Rush delivery", label: `Priority turnaround (+${pricing.rushPercent}%)`, amount: rush, monthly: false });
  const oneTime = work + rush;
  const monthly = total(lines.filter((l) => l.monthly));
  const deposit = Math.round((oneTime * pricing.depositPercent) / 100);
  return {
    lines,
    oneTime,
    monthly,
    deposit,
    depositPercent: pricing.depositPercent,
    dueToday: deposit + monthly,
    dueAtDelivery: oneTime - deposit,
  };
}

export function money(n) {
  return "$" + Number(n || 0).toLocaleString("en-US");
}
