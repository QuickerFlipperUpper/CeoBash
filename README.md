# moneymakersmen.org

Website, ordering system and client-site hosting for M3 Media (Money Makers Men),
operated by Pro Producer B Prod. LLC.

## How an order flows

1. A visitor builds a quote in the calculator on the homepage or `/packages` (`#quote`) and pays the
   deposit through Stripe Checkout (card, Apple Pay, Google Pay). Until Stripe is set up,
   the quote is emailed instead and the order waits for payment.
2. They get a private project page on `portal.moneymakersmen.org`: upload footage, photos
   and logo, answer a few questions, submit.
3. The owner gets a "READY TO BUILD" email with a signed link and taps **Approve and build**.
4. The Mac's scheduled task "M3 order builder" (hourly, 7:05 to 23:05) runs
   `builder/m3.py next`, builds the order by following `builder/RUNBOOK.md`, uploads the
   finished files, and sends it for review.
5. The owner gets "Preview ready", checks it, taps **Send to client**. The client is emailed
   their downloads (and live site) and pays the balance from the project page.

## Folders

- `public/`: the marketing site (plain HTML, CSS and JS, no build step). Cloudflare Pages
  project `moneymakersmen-site` publishes it on every push to `main`.
  - `pricing.json`: **all prices** (whole dollars). The calculator and the server's quote
    both read it, so editing this file and pushing changes prices everywhere.
  - `quote-core.js`: the quote math, shared by the browser and the API.
  - Browsers keep CSS and JS for up to 4 hours (Cloudflare's browser cache setting), so
    after changing `styles.css`, `quote.js` or `quote-core.js`, raise the `?v=` number in every page where
    they are referenced (`index.html`, and the import at the top of `quote.js`).
- `api/`: Worker `moneymakersmen-api` on `moneymakersmen.org/api/*`, `www.moneymakersmen.org/api/*`
  and `portal.moneymakersmen.org`. Contact form, quotes and orders (D1 `moneymakersmen-orders`,
  schema in `api/schema.sql`), Stripe Checkout and webhook, the client portal with chunked
  uploads to R2 (`moneymakersmen-client-files`), the owner's order page, and the admin API the
  builder uses. Deploy after changes: `cd api && npm install && npx wrangler deploy`.
- `builder/`: `m3.py` (the Mac side: claim, download, deliver, publish sites, review, hold)
  and `RUNBOOK.md` (how each service is built).
- `sites/`: Worker `moneymakersmen-sites`. Each client site lives in `sites/public/<name>/`
  and is served at `https://<name>.moneymakersmen.org` (`m3.py site` adds the address and
  deploys). `sites/owners.json` records which order owns each address.

## Private settings (never in this repo)

Worker secrets on `moneymakersmen-api`, set with `cd api && npx wrangler secret put NAME`:

- `LEAD_INBOX`: where leads, orders and approval emails go.
- `REPLY_TO`: reply-to address on emails to clients.
- `ADMIN_KEY`: signs the owner's links and authorizes the builder. Owner links in emails
  expire after 14 days; opening one gives the order page fresh links for another 14 days. The Mac keeps the same
  value in `~/.config/m3/admin_key` (mode 600).
- `STRIPE_SECRET_KEY`: from dashboard.stripe.com > Developers > API keys.

## Turning on card payments (Stripe)

1. Create the Stripe account and finish its business and bank details.
2. `cd api && npx wrangler secret put STRIPE_SECRET_KEY` and paste the secret key (`sk_live_...`).
3. `python3 builder/m3.py stripe-setup` registers the webhook
   (`https://moneymakersmen.org/api/stripe/webhook`) and stores its signing secret.

The site switches to "Pay and get started" by itself once the key is in.

## Day to day

```bash
python3 builder/m3.py orders            # recent orders
python3 builder/m3.py show M3-XXXXXX    # one order
```

Every owner email links to that order's page, which has the buttons (approve, send to client,
rebuild, mark paid for cash or Cash App, cancel).
