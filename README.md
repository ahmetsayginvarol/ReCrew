# ReCrew – Crew Assigner, cloud edition

The Crew Assigner app (`public/index.html`), a small sync server (`src/index.js`) and its shared database (Cloudflare D1). The offline HTML file, this website and phones all share one board, history, remarks and stations. Every copy keeps working without internet.

© All rights reserved · Created by Ahmet Saygin VAROL

## Setup (phone friendly, about 10 minutes)

Tip: if the Cloudflare dashboard feels cramped on the phone, switch the browser to **Desktop site**.

1. **Create the database.** In the Cloudflare dashboard, go to **Storage & Databases → D1 → Create database**. Name it `crew-assigner-db` and copy its **Database ID**.
2. **Put the ID in `wrangler.toml`.** Replace `PASTE-DATABASE-ID-HERE` with the ID (or ask Claude to do it).
3. **Create the tables.** In the database, open **Console**, paste the SQL below and run it once.
4. **Deploy from this repository.** Go to **Workers & Pages → Create application → Import a repository** and pick `ReCrew`. Keep the default deploy command (`npx wrangler deploy`) and deploy.
5. **Set the admin key.** In the new Worker, go to **Settings → Variables and Secrets → Add**. Choose type **Secret**, name `ADMIN_KEY`, and enter your private password as the value. Never put this key in the repository.
6. **Connect.** Open the `…workers.dev` address, tap the **cloud** button, enter the admin key and tap **Connect**. Create a key for each manager in the same window.

```sql
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT, r TEXT NOT NULL DEFAULT '', t INTEGER NOT NULL, d TEXT NOT NULL DEFAULT '', who TEXT NOT NULL DEFAULT '', seq INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS kv_seq ON kv(seq);
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, n INTEGER NOT NULL);
INSERT OR IGNORE INTO meta (k, n) VALUES ('seq', 0);
CREATE TABLE IF NOT EXISTS keys (token TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER NOT NULL, revoked INTEGER);
```

**Offline file on a PC:** open `CrewAssigner.html`, tap the cloud button, and enter the site address plus your key.

## Updating

Replace `public/index.html` with the new `CrewAssigner.html` and push. Cloudflare redeploys by itself. If a version ever changes the database tables, its notes say which SQL to run in the D1 console. Deploys do not change the tables.
