// moneymakersmen-sites: client websites built by M3 Media.
// https://<slug>.moneymakersmen.org/<path> is served from public/<slug>/<path>.
// builder/m3.py adds each site's address to wrangler.json and redeploys.

const ZONE = ".moneymakersmen.org";
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?$/;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const host = url.hostname.toLowerCase();
    const slug = host.endsWith(ZONE) ? host.slice(0, -ZONE.length) : "";
    if (!SLUG.test(slug)) return new Response("Not found", { status: 404 });
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
    }

    // url.pathname is already normalized (no "..") by the URL parser.
    const assetUrl = new URL(`/${slug}${url.pathname}`, url.origin);
    let res = await env.ASSETS.fetch(new Request(assetUrl, { method: request.method, headers: request.headers }));

    if (res.status >= 300 && res.status < 400) {
      // e.g. /about -> /about/ ; strip the /<slug> folder from the redirect.
      const to = new URL(res.headers.get("Location") || "/", assetUrl);
      let path = to.pathname.startsWith(`/${slug}/`) ? to.pathname.slice(slug.length + 1) : to.pathname === `/${slug}` ? "/" : to.pathname;
      return new Response(null, { status: res.status, headers: { Location: path + to.search } });
    }
    if (res.status === 404) {
      const page = await env.ASSETS.fetch(new Request(new URL(`/${slug}/404.html`, url.origin)));
      if (!page.ok) return new Response("Not found", { status: 404 });
      res = new Response(page.body, { status: 404, headers: page.headers });
    }

    const headers = new Headers(res.headers);
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    headers.set("X-Frame-Options", "SAMEORIGIN");
    return new Response(res.body, { status: res.status, headers });
  },
};
