# moneymakersmen.org

Website for M3 Media (Money Makers Men).

- `public/`: the site (plain HTML and CSS, no build step). Cloudflare Pages project `moneymakersmen-site` publishes this folder automatically on every push to `main`.
- `contact-worker/`: the contact form endpoint. It runs as the Cloudflare Worker `moneymakersmen-contact` on `moneymakersmen.org/api/contact` (and `www`) and emails each lead to orders@moneymakersmen.org through Cloudflare Email Service. It is not deployed by pushes: after changing it, run `npm install` and `npx wrangler deploy` inside `contact-worker/`.

Leads also appear in the Worker's logs (Workers & Pages > moneymakersmen-contact > Logs) as `lead_received` events.
