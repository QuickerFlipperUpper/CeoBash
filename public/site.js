// Shared by the inner pages: phone menu, footer year and live "from" prices.
import { money } from "./quote-core.js?v=3";

document.getElementById("yr").textContent = new Date().getFullYear();
const menu = document.querySelector(".menu"), links = document.getElementById("links");
menu.addEventListener("click", () => menu.setAttribute("aria-expanded", links.classList.toggle("open")));
links.addEventListener("click", (e) => {
  if (e.target.tagName !== "A") return;
  links.classList.remove("open");
  menu.setAttribute("aria-expanded", false);
});

const nodes = document.querySelectorAll("[data-from]");
if (nodes.length) {
  const { services } = await (await fetch("/pricing.json", { cache: "no-cache" })).json();
  for (const node of nodes) {
    let once = 0, monthly = 0;
    for (const o of services.find((s) => s.id === node.dataset.from)?.options ?? []) {
      const p = o.type === "choice" ? Math.min(...o.choices.map((c) => c.price)) : o.type === "fixed" ? o.price : 0;
      o.monthly ? (monthly += p) : (once += p);
    }
    if (once || monthly) node.textContent = [once && money(once), monthly && `${money(monthly)}/mo`].filter(Boolean).join(" + ");
  }
}
