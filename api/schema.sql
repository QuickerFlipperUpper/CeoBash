-- D1 database "moneymakersmen-orders". Apply with:
--   cf d1 query 5e0b471e-766d-4481-824e-1579b5f91f7f --sql "$(cat schema.sql)"
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  client_name TEXT NOT NULL,
  client_email TEXT NOT NULL,
  business TEXT NOT NULL,
  phone TEXT,
  selection_json TEXT NOT NULL,
  quote_json TEXT NOT NULL,
  paid_cents INTEGER NOT NULL DEFAULT 0,
  deposit_paid INTEGER NOT NULL DEFAULT 0,
  balance_paid INTEGER NOT NULL DEFAULT 0,
  stripe_customer TEXT,
  stripe_subscription TEXT,
  brief_json TEXT,
  submitted_at TEXT,
  approved_at TEXT,
  delivered_at TEXT,
  site_slug TEXT,
  preview_url TEXT
);
CREATE INDEX IF NOT EXISTS orders_status ON orders(status, approved_at);

CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  role TEXT NOT NULL,
  kind TEXT,
  name TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  size INTEGER,
  content_type TEXT,
  upload_id TEXT,
  complete INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS files_order ON files(order_id, role);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT,
  at TEXT NOT NULL,
  type TEXT NOT NULL,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS events_order ON events(order_id, id);

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS stripe_events (id TEXT PRIMARY KEY, at TEXT NOT NULL);
