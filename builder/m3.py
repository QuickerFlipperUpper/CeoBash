#!/usr/bin/env python3
"""M3 Media order builder: the Mac side of the order pipeline.

Talks to the orders API (moneymakersmen-api Worker) with the admin key kept in
~/.config/m3/admin_key. Python standard library only.

  m3.py next                 claim the oldest approved order, download its files, print the brief
                             (prints NO_ORDERS when the queue is empty, BUSY while another build runs)
  m3.py queue                approved orders waiting for a build
  m3.py orders [STATUS]      recent orders
  m3.py show ID              everything about one order (JSON)
  m3.py pull ID              (re)download an order's uploads into ~/M3Orders/ID/uploads
  m3.py deliver ID FILE...   upload finished files; the client downloads them after you deliver
        [--kind KIND]        (video, reels, photos, site, doc ...)
  m3.py site ID SLUG         publish ~/CeoBash/sites/public/SLUG at https://SLUG.moneymakersmen.org
  m3.py review ID [--preview URL] [--note TEXT]
                             build finished: the owner gets a "ready to review" email
  m3.py hold ID --note TEXT  build can't go on: the owner gets a "needs you" email
  m3.py clean ID             delete the local work folder
  m3.py stripe-setup         register the Stripe webhook (after STRIPE_SECRET_KEY is set)

See RUNBOOK.md for how an order is built.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

API = "https://moneymakersmen.org/api/admin"
HOME = Path.home()
WORK = HOME / "M3Orders"
REPO = Path(__file__).resolve().parent.parent
SITES = REPO / "sites"
LOCK = WORK / ".build.lock"
LOCK_STALE_SECONDS = 4 * 3600
ZONE = "moneymakersmen.org"
RESERVED = {
    "www", "portal", "artists", "mail", "books", "api", "admin", "app", "email", "ftp", "smtp", "imap", "pop",
    "mx", "ns1", "ns2", "cdn", "static", "assets", "sites", "dev", "staging", "test", "cf-bounce", "autodiscover",
    "autoconfig", "webmail", "m3", "orders", "billing", "pay", "status", "help", "support", "login",
}
UA = "m3-builder/1.0"


def die(msg, code=1):
    print(f"ERROR: {msg}", file=sys.stderr)
    sys.exit(code)


def admin_key():
    p = HOME / ".config/m3/admin_key"
    if not p.exists():
        die(f"missing {p} (the admin key; same value as the Worker secret ADMIN_KEY)")
    return p.read_text().strip()


def call(method, path, body=None, raw_body=None, stream_to=None, tries=3):
    headers = {"Authorization": f"Bearer {admin_key()}", "User-Agent": UA}
    data = None
    if raw_body is not None:
        data = raw_body
        headers["Content-Type"] = "application/octet-stream"
    elif body is not None:
        data = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    for attempt in range(1, tries + 1):
        req = urllib.request.Request(API + path, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=300) as res:
                if stream_to:
                    tmp = Path(str(stream_to) + ".part")
                    with open(tmp, "wb") as f:
                        shutil.copyfileobj(res, f, 1024 * 1024)
                    tmp.rename(stream_to)
                    return {"ok": True}
                return json.loads(res.read() or b"{}")
        except urllib.error.HTTPError as e:
            detail = e.read()[:500].decode(errors="replace")
            if e.code < 500 or attempt == tries:
                die(f"{method} {path} -> {e.code} {detail}")
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            if attempt == tries:
                die(f"{method} {path} failed: {e}")
        time.sleep(2 * attempt)


def order_dir(oid):
    return WORK / oid


def state(oid, **updates):
    p = order_dir(oid) / "state.json"
    s = json.loads(p.read_text()) if p.exists() else {}
    if updates:
        s.update(updates)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(s, indent=2))
    return s


def check_id(oid):
    if not re.fullmatch(r"M3-[A-Z0-9]{6}", oid or ""):
        die(f"not an order id: {oid!r}")
    return oid


def safe_name(name):
    name = re.sub(r"[^\w.\- ()]+", "_", name).strip(" .") or "file"
    return name[:150]


# ---------------- commands ----------------

def cmd_queue(_):
    print(json.dumps(call("GET", "/queue")["orders"], indent=2))


def cmd_orders(args):
    q = f"?status={args[0]}" if args else ""
    for o in call("GET", "/orders" + q)["orders"]:
        print(f"{o['id']}  {o['status']:<17} {'dep' if o['deposit_paid'] else '   '} {'bal' if o['balance_paid'] else '   '}  {o['business']}  ({o['updated_at'][:16]})")


def cmd_show(args):
    print(json.dumps(call("GET", f"/orders/{check_id(args[0])}"), indent=2))


def pull(oid):
    d = call("GET", f"/orders/{oid}")
    base = order_dir(oid)
    up = base / "uploads"
    for sub in ("uploads", "work", "out"):
        (base / sub).mkdir(parents=True, exist_ok=True)
    (base / "order.json").write_text(json.dumps(d, indent=2))
    used, local = set(), []
    for f in d["files"]:
        if f["role"] != "upload":
            continue
        name = safe_name(f["name"])
        if name in used:
            name = f"{f['id'][:6]}-{name}"
        used.add(name)
        dest = up / name
        if not (dest.exists() and dest.stat().st_size == f["size"]):
            print(f"  downloading {name} ({f['size'] / 1e6:.1f} MB)", file=sys.stderr)
            call("GET", f"/files/{f['id']}", stream_to=dest)
        local.append({"path": str(dest), "kind": f["kind"], "size_mb": round(f["size"] / 1e6, 1)})
    return d, local


def summary(d, local):
    o = d["order"]
    out = [
        f"ORDER {o['id']}  {o['business']}  (client: {o['client_name']}, {o['client_email']}{', ' + o['phone'] if o.get('phone') else ''})",
        f"Work folder: {order_dir(o['id'])}   finished files go in out/",
        "",
        "ORDERED (build every line):",
    ]
    for l in o["quote"]["lines"]:
        out.append(f"  - {l['service']}: {l['label']}{' (monthly service)' if l['monthly'] else ''}")
    out += ["", "SELECTION (service ids and option values, see pricing.json):", "  " + json.dumps(o["selection"]), "", "CLIENT ANSWERS:"]
    for k, v in (o.get("brief") or {}).items():
        if v:
            out.append(f"  {k}: {v}")
    out += ["", "FILES:"] + [f"  [{f['kind']}] {f['path']}  {f['size_mb']} MB" for f in local] or ["  (none)"]
    out += ["", f"Owner page: {d['adminUrl']}", f"Runbook: {REPO / 'builder/RUNBOOK.md'}"]
    return "\n".join(out)


def cmd_pull(args):
    oid = check_id(args[0])
    d, local = pull(oid)
    print(summary(d, local))


def lock_busy():
    if not LOCK.exists():
        return False
    age = time.time() - LOCK.stat().st_mtime
    if age > LOCK_STALE_SECONDS:
        LOCK.unlink(missing_ok=True)
        return False
    return True


def auto_clean():
    """Delete work folders of orders that are finished, to keep the disk free."""
    if not WORK.exists():
        return
    done = {o["id"] for s in ("delivered", "complete", "cancelled") for o in call("GET", f"/orders?status={s}")["orders"]}
    for p in WORK.iterdir():
        if p.is_dir() and p.name in done:
            shutil.rmtree(p, ignore_errors=True)
            print(f"  cleaned {p.name}", file=sys.stderr)


def cmd_next(_):
    WORK.mkdir(exist_ok=True)
    if lock_busy():
        print("BUSY")
        return
    queue = call("GET", "/queue")["orders"]
    if not queue:
        print("NO_ORDERS")
        return
    oid = queue[0]["id"]
    LOCK.write_text(json.dumps({"order": oid, "pid": os.getpid(), "at": time.time()}))
    subprocess.run(["git", "-C", str(REPO), "pull", "--ff-only", "-q"], check=False)
    call("POST", f"/orders/{oid}/status", {"status": "building", "note": "picked up by the Mac"})
    auto_clean()
    d, local = pull(oid)
    state(oid, claimed_at=time.strftime("%Y-%m-%d %H:%M"))
    print(summary(d, local))


def cmd_deliver(args):
    oid = check_id(args[0])
    kind = "file"
    files = []
    it = iter(args[1:])
    for a in it:
        if a == "--kind":
            kind = next(it, "file")
        else:
            files.append(Path(a).expanduser())
    if not files:
        die("no files given")
    for p in files:
        if not p.is_file():
            die(f"not a file: {p}")
    for p in files:
        size = p.stat().st_size
        ctype = {".mp4": "video/mp4", ".mov": "video/quicktime", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
                 ".webp": "image/webp", ".pdf": "application/pdf", ".zip": "application/zip", ".mp3": "audio/mpeg", ".wav": "audio/wav",
                 ".md": "text/markdown", ".txt": "text/plain"}.get(p.suffix.lower(), "application/octet-stream")
        s = call("POST", f"/orders/{oid}/deliverables", {"name": p.name, "size": size, "type": ctype, "kind": kind})
        fid, part_size, parts = s["fileId"], s["partSize"], []
        with open(p, "rb") as f:
            n = 1
            while True:
                chunk = f.read(part_size)
                if not chunk:
                    break
                r = call("PUT", f"/orders/{oid}/deliverables/{fid}/{n}", raw_body=chunk, tries=4)
                parts.append({"partNumber": n, "etag": r["etag"]})
                print(f"  {p.name}: part {n} ({min(100, round(n * part_size / max(size, 1) * 100))}%)", file=sys.stderr)
                n += 1
        call("POST", f"/orders/{oid}/deliverables/{fid}/complete", {"parts": parts})
        print(f"delivered {p.name} ({size / 1e6:.1f} MB) as {kind}")


def wrangler():
    bin_ = REPO / "api/node_modules/.bin/wrangler"
    if not bin_.exists():
        subprocess.run(["npm", "install", "--prefix", str(REPO / "api"), "--no-audit", "--no-fund"], check=True)
    return str(bin_)


def cmd_site(args):
    oid, slug = check_id(args[0]), (args[1] if len(args) > 1 else "").lower()
    if not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?", slug) or slug in RESERVED:
        die(f"pick another site name: {slug!r} (lowercase letters, numbers and dashes; not {', '.join(sorted(RESERVED))})")
    folder = SITES / "public" / slug
    if not (folder / "index.html").exists():
        die(f"build the site first: {folder}/index.html is missing")
    cfg_path = SITES / "wrangler.json"
    cfg = json.loads(cfg_path.read_text())
    host = f"{slug}.{ZONE}"
    owners_path = SITES / "owners.json"  # which order each site address belongs to
    owners = json.loads(owners_path.read_text()) if owners_path.exists() else {}
    if owners.get(slug, oid) != oid:
        die(f"{host} already belongs to order {owners[slug]}; pick another name")
    owners[slug] = oid
    owners_path.write_text(json.dumps(owners, indent=2, sort_keys=True) + "\n")
    if not any(r.get("pattern") == host for r in cfg["routes"]):
        cfg["routes"].append({"pattern": host, "custom_domain": True})
        cfg_path.write_text(json.dumps(cfg, indent=2) + "\n")
    subprocess.run([wrangler(), "deploy", "--config", str(cfg_path)], cwd=SITES, check=True)
    url = f"https://{host}/"
    for _ in range(36):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=20) as r:
                if r.status == 200:
                    break
        except Exception:
            pass
        time.sleep(5)
    else:
        print(f"WARNING: {url} is not answering yet (new addresses can take a few minutes)", file=sys.stderr)
    state(oid, site_slug=slug, preview_url=url)
    subprocess.run(["git", "-C", str(REPO), "add", "sites"], check=True)
    if subprocess.run(["git", "-C", str(REPO), "diff", "--cached", "--quiet"]).returncode:
        subprocess.run(["git", "-C", str(REPO), "commit", "-q", "-m", f"Client site {slug} ({oid})"], check=True)
        subprocess.run(["git", "-C", str(REPO), "push", "-q", "origin", "HEAD"], check=False)
    print(f"live: {url}")


def release_lock(oid):
    if LOCK.exists():
        try:
            if json.loads(LOCK.read_text()).get("order") == oid:
                LOCK.unlink()
        except Exception:
            LOCK.unlink(missing_ok=True)


def cmd_review(args):
    oid = check_id(args[0])
    opts = dict(zip(args[1::2], args[2::2]))
    st = state(oid)
    body = {"status": "review", "note": opts.get("--note", "")}
    preview = opts.get("--preview") or st.get("preview_url")
    if preview:
        body["preview_url"] = preview
    if st.get("site_slug"):
        body["site_slug"] = st["site_slug"]
    call("POST", f"/orders/{oid}/status", body)
    state(oid, sent_for_review=time.strftime("%Y-%m-%d %H:%M"))
    release_lock(oid)
    print(f"{oid} sent for review; the owner has been emailed.")


def cmd_hold(args):
    oid = check_id(args[0])
    opts = dict(zip(args[1::2], args[2::2]))
    if not opts.get("--note"):
        die("say what's wrong: m3.py hold ID --note \"...\"")
    call("POST", f"/orders/{oid}/status", {"status": "on_hold", "note": opts["--note"]})
    release_lock(oid)
    print(f"{oid} is on hold; the owner has been emailed.")


def cmd_clean(args):
    oid = check_id(args[0])
    shutil.rmtree(order_dir(oid), ignore_errors=True)
    release_lock(oid)
    print(f"removed {order_dir(oid)}")


def cmd_stripe_setup(_):
    print(json.dumps(call("POST", "/stripe/setup", {}), indent=2))


COMMANDS = {
    "next": cmd_next, "queue": cmd_queue, "orders": cmd_orders, "show": cmd_show, "pull": cmd_pull,
    "deliver": cmd_deliver, "site": cmd_site, "review": cmd_review, "hold": cmd_hold, "clean": cmd_clean,
    "stripe-setup": cmd_stripe_setup,
}

if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[1] not in COMMANDS:
        print(__doc__)
        sys.exit(0 if len(sys.argv) < 2 else 2)
    needs_id = {"show", "pull", "deliver", "site", "review", "hold", "clean"}
    if sys.argv[1] in needs_id and len(sys.argv) < 3:
        die(f"usage: m3.py {sys.argv[1]} ORDER_ID ...")
    COMMANDS[sys.argv[1]](sys.argv[2:])
