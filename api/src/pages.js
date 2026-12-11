// HTML pages for the client portal (portal.moneymakersmen.org) and the owner's order page.
import { esc, money } from "./lib.js";

const CSS = `
:root{--bg:#07090f;--card:#131829;--line:#232a40;--text:#eef1f8;--dim:#a3abc2;--gold:#f5b83d;--gold2:#ffd677;--green:#3ddc97;--red:#ff8f8f}
*{box-sizing:border-box;margin:0}body{background:var(--bg);color:var(--text);font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
a{color:var(--gold2)}.wrap{width:min(860px,92vw);margin:0 auto;padding:28px 0 60px}
.top{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:24px}.logo{font-weight:800;color:var(--text);text-decoration:none}
.mark{background:var(--gold);color:#07090f;border-radius:6px;padding:2px 6px;margin-right:6px}
h1{font-size:clamp(1.6rem,4vw,2.3rem);line-height:1.15;margin:4px 0 8px}h2{font-size:1.2rem;margin-bottom:10px}
.dim{color:var(--dim)}.card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:22px;margin:16px 0}
.steps{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0}.steps span{border:1px solid var(--line);border-radius:999px;padding:4px 12px;font-size:.85rem;color:var(--dim)}
.steps span.done{border-color:var(--green);color:var(--green)}.steps span.now{border-color:var(--gold);color:var(--gold)}
table{width:100%;border-collapse:collapse;font-size:.95rem}td{padding:6px 0;border-bottom:1px solid var(--line);vertical-align:top}td.r{text-align:right;white-space:nowrap}
tr.t td{font-weight:700;border-bottom:0}
.btn{display:inline-block;background:linear-gradient(90deg,var(--gold),var(--gold2));color:#07090f;font-weight:700;border:0;border-radius:999px;padding:12px 20px;cursor:pointer;text-decoration:none;font-size:1rem}
.btn:disabled{opacity:.6;cursor:wait}.btn.ghost{background:transparent;color:var(--text);border:1px solid var(--line)}.btn.red{background:#3a1820;color:var(--red);border:1px solid #6b2a35}
label{display:grid;gap:6px;font-size:.9rem;font-weight:600;color:var(--dim);margin:12px 0}
input,select,textarea{background:var(--bg);border:1px solid var(--line);color:var(--text);border-radius:10px;padding:11px;font:inherit;width:100%}
.files{list-style:none;padding:0;margin:10px 0}.files li{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid var(--line);font-size:.92rem}
.bar{height:6px;background:var(--line);border-radius:6px;overflow:hidden;margin-top:6px}.bar i{display:block;height:100%;width:0;background:var(--gold)}
.note{padding:12px 14px;border-radius:12px;background:#0f2a20;color:var(--green);font-weight:600;margin:12px 0}.warn{background:#2c2410;color:var(--gold2)}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}.pill{font-size:.8rem;border:1px solid var(--line);border-radius:999px;padding:2px 10px;color:var(--dim)}
pre{white-space:pre-wrap;font:inherit}
`;

function page(title, body, script = "") {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(title)} | M3 Media</title><style>${CSS}</style></head><body><div class="wrap">
<div class="top"><a class="logo" href="https://moneymakersmen.org/"><span class="mark">M3</span>M3 Media</a><span class="dim">Client portal</span></div>
${body}</div>${script ? `<script>${script}</script>` : ""}</body></html>`;
}

function quoteTable(quote, order) {
  const rows = quote.lines.map((l) => `<tr><td>${esc(l.service)}<br><span class="dim">${esc(l.label)}</span></td><td class="r">${money(l.amount)}${l.monthly ? "/mo" : ""}</td></tr>`).join("");
  const paid = (order.paid_cents || 0) / 100;
  return `<table>${rows}
${quote.oneTime ? `<tr class="t"><td>Project total</td><td class="r">${money(quote.oneTime)}</td></tr>` : ""}
${quote.monthly ? `<tr class="t"><td>Monthly services</td><td class="r">${money(quote.monthly)}/mo</td></tr>` : ""}
<tr class="t"><td>Due to start (${quote.depositPercent}% deposit${quote.monthly ? " + first month" : ""})</td><td class="r">${money(quote.dueToday)}</td></tr>
${quote.dueAtDelivery ? `<tr class="t"><td>Due at delivery</td><td class="r">${money(quote.dueAtDelivery)}</td></tr>` : ""}
${paid ? `<tr class="t"><td>Paid so far</td><td class="r" style="color:var(--green)">${money(paid)}</td></tr>` : ""}
</table>`;
}

const IN_PRODUCTION = ["approved", "building", "on_hold", "review", "delivered", "complete"];

function steps(order) {
  const s = [
    ["Quote", true],
    ["Deposit paid", !!order.deposit_paid],
    ["Files in", !!order.submitted_at],
    ["In production", IN_PRODUCTION.includes(order.status)],
    ["Delivered", ["delivered", "complete"].includes(order.status)],
    ["Complete", order.status === "complete"],
  ];
  const next = s.findIndex(([, done]) => !done);
  return `<div class="steps">${s.map(([label, done], i) => `<span class="${done ? "done" : i === next ? "now" : ""}">${done ? "✓ " : ""}${label}</span>`).join("")}</div>`;
}

const BRIEF_FIELDS = [
  ["about", "Tell us about your business and what you sell", 3],
  ["goal", "What should people do after watching or visiting? (call, book, buy, visit)", 2],
  ["details", "Details to include: phone, address, hours, offers, links", 3],
  ["style", "Look and feel: brand colors, fonts, or videos and sites you like", 3],
  ["siteName", "For websites: the address you'd like (for example yourbusiness.moneymakersmen.org, or your own domain)", 1],
  ["deadline", "Any deadline or launch date?", 1],
];

export function portalPage({ order, quote, files, brief, stripeOn, justPaid }) {
  const uploads = files.filter((f) => f.role === "upload" && f.complete);
  const deliverables = files.filter((f) => f.role === "deliverable" && f.complete);
  const canUpload = (!IN_PRODUCTION.includes(order.status) || order.status === "on_hold") && order.status !== "cancelled";
  const balanceDue = quote.oneTime - quote.deposit;
  const locked = !order.balance_paid && balanceDue > 0;
  const first = esc(String(order.client_name).split(" ")[0]);
  const dl = (f) => `/api/portal/${order.id}/files/${f.id}?t=${encodeURIComponent(order.token)}`;
  const size = (n) => (n > 1e9 ? (n / 1e9).toFixed(1) + " GB" : n > 1e6 ? (n / 1e6).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1e3)) + " KB");

  let action = "";
  if (order.status === "cancelled") {
    action = `<div class="card"><h2>This order was cancelled.</h2><p class="dim">Questions? Email us any time.</p></div>`;
  } else if (!order.deposit_paid) {
    action = `<div class="card"><h2>Pay your deposit to get started</h2><p class="dim">Secure checkout by Stripe. Pay with card, Apple Pay or Google Pay.</p>
${stripeOn ? `<p style="margin-top:14px"><button class="btn" data-pay="deposit">Pay ${money(quote.dueToday)} now</button></p>` : `<p class="note warn">Online payment is being set up. We'll send you a payment link shortly.</p>`}
<p class="dim" style="margin-top:10px">You can upload your files below now, too.</p></div>`;
  }
  if (["delivered", "complete"].includes(order.status)) {
    action += `<div class="card"><h2>Your finished work</h2>
${order.preview_url ? `<p>${order.site_slug ? "Your live site" : "Preview"}: <a href="${esc(order.preview_url)}" target="_blank" rel="noopener">${esc(order.preview_url)}</a></p>` : ""}
${locked ? `<p class="dim">Your downloads unlock as soon as the remaining balance of ${money(balanceDue)} is paid.</p>` : ""}
<ul class="files">${deliverables.map((f) => `<li><span>${esc(f.name)} <span class="dim">${size(f.size || 0)}</span></span>${locked ? `<span class="dim">Locked</span>` : `<a href="${dl(f)}">Download</a>`}</li>`).join("") || `<li class="dim">Files will appear here.</li>`}</ul>
${locked ? (stripeOn ? `<p style="margin-top:14px"><button class="btn" data-pay="balance">Pay remaining ${money(balanceDue)}</button></p>` : `<p class="note warn">Remaining balance: ${money(balanceDue)}. We'll send a payment link.</p>`) : ""}
</div>`;
  } else if (IN_PRODUCTION.includes(order.status)) {
    action += `<div class="card"><h2>We're building your project</h2><p class="dim">You'll get an email the moment it's ready.</p></div>`;
  }

  const uploadCard = canUpload
    ? `<div class="card"><h2>Upload your footage, photos and logo</h2>
<p class="dim">Large video files are fine. Keep this page open while files upload.</p>
<label>What are you uploading?<select id="kind"><option value="footage">Video footage</option><option value="photos">Photos</option><option value="brand">Logo and brand files</option><option value="other">Other</option></select></label>
<label>Choose files<input type="file" id="pick" multiple></label>
<ul class="files" id="queue"></ul>
<h2 style="margin-top:18px">Uploaded</h2>
<ul class="files" id="done">${uploads.map((f) => `<li><span>${esc(f.name)}</span><span class="dim">${esc(f.kind || "")} · ${size(f.size || 0)}</span></li>`).join("") || `<li class="dim" id="none">Nothing yet.</li>`}</ul>
</div>
<form class="card" id="brief"><h2>A few quick questions</h2>
${BRIEF_FIELDS.map(([k, label, rows]) => `<label>${esc(label)}${rows > 1 ? `<textarea name="${k}" rows="${rows}">${esc(brief[k] || "")}</textarea>` : `<input name="${k}" value="${esc(brief[k] || "")}">`}</label>`).join("")}
<div class="row" style="margin-top:12px"><button class="btn ghost" type="submit">Save answers</button><span id="briefMsg" class="dim"></span></div>
</form>
<div class="card"><h2>All set?</h2><p class="dim">When your files are uploaded and your answers are saved, send everything to our team.${order.submitted_at ? " (You already submitted. You can add more files and submit again.)" : ""}</p>
<p style="margin-top:14px"><button class="btn" id="submit">Submit for production</button></p><p id="submitMsg"></p></div>`
    : "";

  const body = `<p class="dim">Order ${esc(order.id)}</p><h1>Hi ${first}, here's your project.</h1><p class="dim">${esc(order.business)}</p>
${justPaid ? `<p class="note">Payment received. Thank you! It can take a minute to show below.</p>` : ""}
${steps(order)}${action}${uploadCard}
<div class="card"><h2>Your quote</h2>${quoteTable(quote, order)}</div>
<p class="dim">Questions? Reply to any email from us.</p>`;

  const script = `
const ID=${JSON.stringify(order.id)},T=${JSON.stringify(order.token)};
const api=async(path,opt={})=>{const r=await fetch('/api/portal/'+ID+path,{method:opt.method||'GET',headers:{'X-Order-Token':T,...(opt.json?{'Content-Type':'application/json'}:{})},body:opt.json?JSON.stringify(opt.json):opt.body});const j=await r.json().catch(()=>({}));if(!r.ok||j.ok===false)throw new Error(j.message||('Error '+r.status));return j;};
document.querySelectorAll('[data-pay]').forEach(b=>b.addEventListener('click',async()=>{b.disabled=true;const t=b.textContent;b.textContent='Opening secure checkout...';try{const j=await api('/pay',{method:'POST',json:{part:b.dataset.pay}});location.href=j.url;}catch(e){alert(e.message);b.disabled=false;b.textContent=t;}}));
const pick=document.getElementById('pick');
if(pick){
 const q=document.getElementById('queue'),done=document.getElementById('done');let busy=0;
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 async function up(file,kind){
  const li=document.createElement('li');li.innerHTML='<div style="flex:1"><div></div><div class="bar"><i></i></div></div><span class="dim">waiting</span>';li.querySelector('div div').textContent=file.name;q.appendChild(li);
  const bar=li.querySelector('i'),st=li.querySelector('span.dim');
  try{
   if(!file.size)throw new Error('empty file');
   const s=await api('/uploads',{method:'POST',json:{name:file.name,size:file.size,type:file.type,kind}});
   const parts=[];let n=1;
   for(let off=0;off<file.size;off+=s.partSize,n++){
    const chunk=file.slice(off,off+s.partSize);let tries=0;
    while(true){try{const j=await api('/uploads/'+s.fileId+'/'+n,{method:'PUT',body:chunk});parts.push({partNumber:n,etag:j.etag});break;}catch(e){if(++tries>=4)throw e;await sleep(1500*tries);}}
    const pct=Math.min(100,Math.round((off+chunk.size)/file.size*100));bar.style.width=pct+'%';st.textContent=pct+'%';
   }
   await api('/uploads/'+s.fileId+'/complete',{method:'POST',json:{parts}});
   st.textContent='done';li.remove();document.getElementById('none')?.remove();
   const d=document.createElement('li');d.innerHTML='<span></span><span class="dim"></span>';d.firstChild.textContent=file.name;d.lastChild.textContent=kind;done.appendChild(d);
  }catch(e){st.textContent='failed: '+e.message;st.style.color='var(--red)';}
 }
 pick.addEventListener('change',async()=>{const kind=document.getElementById('kind').value;const files=[...pick.files];pick.value='';busy++;for(const f of files)await up(f,kind);busy--;});
 window.addEventListener('beforeunload',e=>{if(busy){e.preventDefault();e.returnValue='';}});
 const brief=document.getElementById('brief'),bm=document.getElementById('briefMsg');
 const saveBrief=async()=>api('/brief',{method:'POST',json:Object.fromEntries(new FormData(brief))});
 brief.addEventListener('submit',async e=>{e.preventDefault();bm.textContent='Saving...';try{await saveBrief();bm.textContent='Saved.';}catch(err){bm.textContent=err.message;}});
 document.getElementById('submit').addEventListener('click',async e=>{const b=e.target,m=document.getElementById('submitMsg');if(busy){m.textContent='Please wait for uploads to finish.';return;}b.disabled=true;m.textContent='Sending...';try{await saveBrief();const j=await api('/submit',{method:'POST'});m.className='note';m.textContent=j.message;}catch(err){m.className='note warn';m.textContent=err.message;b.disabled=false;}});
}`;
  return page(`Order ${order.id}`, body, script);
}

export function portalHome() {
  return page("Client portal", `<h1>M3 Media client portal</h1><p class="dim">Open your project with the link in your quote or receipt email. Need a quote? <a href="https://moneymakersmen.org/#quote">Get your price</a>.</p>`);
}

export function messagePage(title, text) {
  return page(title, `<div class="card"><h1>${esc(title)}</h1><p class="dim">${esc(text)}</p></div>`);
}

const STATUS_LABEL = {
  quote: "Quote (not paid)", awaiting_payment: "At checkout", paid: "Deposit paid, waiting for files", submitted: "Files submitted",
  approved: "Approved, waiting for the Mac to build", building: "Building now", on_hold: "On hold: the build needs you", review: "Ready for your review",
  delivered: "Delivered to client", complete: "Complete", cancelled: "Cancelled",
};

export function adminPage({ order, quote, files, brief, events, sig, exp, flash }) {
  const f = (file) => `/admin/o/${order.id}/files/${file.id}?exp=${exp}&sig=${sig}`;
  const list = (role) => files.filter((x) => x.role === role && x.complete).map((x) => `<li><span>${esc(x.name)} <span class="dim">${esc(x.kind || "")}</span></span><a href="${f(x)}">Download</a></li>`).join("") || `<li class="dim">None</li>`;
  const act = (action, label, cls = "btn", confirmText = "") =>
    `<form method="post" style="display:inline"><input type="hidden" name="sig" value="${sig}"><input type="hidden" name="exp" value="${exp}"><input type="hidden" name="action" value="${action}"><button class="${cls}"${confirmText ? ` onclick="return confirm('${esc(confirmText)}')"` : ""}>${esc(label)}</button></form>`;
  const s = order.status;
  const actions = [
    ["paid", "submitted", "quote", "awaiting_payment", "on_hold"].includes(s) ? act("approve", s === "on_hold" ? "Build again" : "Approve and build", "btn", order.deposit_paid ? "" : "No deposit recorded. Approve anyway?") : "",
    s === "review" ? act("deliver", "Send to client") : "",
    s === "review" ? act("rebuild", "Rebuild", "btn ghost") : "",
    !order.deposit_paid ? act("mark_deposit", "Mark deposit paid (cash, Cash App...)", "btn ghost") : "",
    order.deposit_paid && !order.balance_paid && quote.dueAtDelivery > 0 ? act("mark_balance", "Mark balance paid", "btn ghost") : "",
    !["complete", "cancelled"].includes(s) ? act("cancel", "Cancel order", "btn red", "Cancel this order?") : "",
  ].filter(Boolean).join(" ");
  const body = `<p class="dim">Owner view · ${esc(order.id)}</p><h1>${esc(order.business)}</h1>
<p>${esc(order.client_name)} · <a href="mailto:${esc(order.client_email)}">${esc(order.client_email)}</a>${order.phone ? ` · <a href="tel:${esc(order.phone)}">${esc(order.phone)}</a>` : ""}</p>
<p class="dim"><a href="/o/${esc(order.id)}?t=${encodeURIComponent(order.token)}">Client's project page</a> (upload files for them, or resend them this link)</p>
${flash ? `<p class="note">${esc(flash)}</p>` : ""}
<div class="card"><div class="row"><span class="pill">${esc(STATUS_LABEL[s] || s)}</span><span class="pill">${order.deposit_paid ? "Deposit paid" : "Deposit not paid"}</span><span class="pill">${order.balance_paid ? "Balance paid" : "Balance open"}</span><span class="pill">Paid ${money((order.paid_cents || 0) / 100)}</span></div>
${order.preview_url ? `<p style="margin-top:12px">Preview: <a href="${esc(order.preview_url)}" target="_blank" rel="noopener">${esc(order.preview_url)}</a></p>` : ""}
<div class="row" style="margin-top:16px">${actions}</div>
${s === "approved" ? `<p class="dim" style="margin-top:12px">Your Mac picks this up at its next check, or tell Claude: "build order ${esc(order.id)}".</p>` : ""}</div>
<div class="card"><h2>Their answers</h2>${BRIEF_FIELDS.map(([k, label]) => brief[k] ? `<p class="dim" style="margin-top:8px">${esc(label)}</p><pre>${esc(brief[k])}</pre>` : "").join("") || `<p class="dim">Not answered yet.</p>`}</div>
<div class="card"><h2>Client uploads</h2><ul class="files">${list("upload")}</ul></div>
<div class="card"><h2>Deliverables</h2><ul class="files">${list("deliverable")}</ul></div>
<div class="card"><h2>Quote</h2>${quoteTable(quote, order)}</div>
<div class="card"><h2>History</h2><ul class="files">${events.map((e) => `<li><span>${esc(e.type)} <span class="dim">${esc(e.detail || "")}</span></span><span class="dim">${esc(e.at.replace("T", " ").slice(0, 16))}</span></li>`).join("")}</ul></div>`;
  return page(`Order ${order.id}`, body);
}
