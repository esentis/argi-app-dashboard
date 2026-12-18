# App Dashboard

A self-hosted dashboard for your mobile apps. It shows the App Store and Google Play side by side, for every app, on one page:

- **Downloads** per day, per store (first-time installs)
- **Revenue** after store fees, converted to one currency
- **Ratings** and **reviews** from both stores
- **Android crash and ANR rates** compared with Google Play's bad-behaviour thresholds
- **Release status**: what's live, what's in review, what's in testing

It runs on your own machine (or server), keeps its data in a local SQLite file and syncs from the stores once a day. There's no account to create and no third-party service holds your data.

Anyone can run their own copy: the name, logo, accent colour and currency are set in the dashboard itself.

## What you need

- **Node.js 22.13 or newer** (`node -v` to check). Download it from [nodejs.org](https://nodejs.org).
- For the **App Store**: an App Store Connect API key (Admin or Account Holder access is needed to create one).
- For **Google Play**: access to Play Console, plus a Google Cloud project (free) for the API access.

You can connect only one of the stores if you like.

## Quick start

```bash
git clone <this repo> app-dashboard
cd app-dashboard
npm install       # also builds the web page
npm start         # then open http://127.0.0.1:4310
```

The first time, the dashboard opens on a short setup:

1. **Name**: your dashboard's name, currency and colour.
2. **App Store**: choose the `.p8` key file and paste three values. The dashboard checks them with Apple right away.
3. **Google Play**: choose the OAuth client file, paste the reports bucket and click **Sign in with Google**.
4. **Apps**: your apps from both stores, with the iPhone and Android versions of each game already paired. Untick any you don't want.

Each step has a "Where do I get these?" guide; **[docs/SETUP.md](docs/SETUP.md)** has the same steps with more detail (about 15 minutes in all). Skip a store you don't use.

The first sync then starts by itself and reads up to 120 days of history. It takes about a minute. Everything can be changed later under **Settings**.

On a machine with no browser, `npm run setup` asks the same questions in the terminal.

## Everyday use

| Command | What it does |
|---|---|
| `npm start` | Runs the dashboard and syncs once a day at `sync.dailyAt` |
| `npm run sync` | Syncs now from the command line |
| `npm run sync -- --full` | Re-reads all history (use after changing apps or currency) |
| `npm run setup` | The setup questions in the terminal, for machines without a browser |
| `npm run dev` | Development mode with hot reload (frontend on :5173) |

**Settings** in the dashboard changes connections, apps, name and currency, and has a **Sync now** button and the log of recent syncs. Only the computer running the dashboard can change settings, unless a password is set.

## Configuration

The setup screens write `config.json`; you can also edit it by hand (restart afterwards). Look at `config.example.json` for every option. `CONFIG_FILE`, `CREDENTIALS_DIR` and `DATA_DIR` move the config file, key folder and database elsewhere.

| Key | Meaning |
|---|---|
| `brand.name`, `brand.logoUrl`, `brand.accentColor` | Title, logo (any image URL) and button colour |
| `currency` | ISO code all revenue is converted to (daily ECB rates) |
| `server.port`, `server.host` | Where it listens. Keep `127.0.0.1` unless you add a password |
| `server.password` | Turns on a password prompt (any username). Also `DASHBOARD_PASSWORD` env var |
| `server.publicUrl` | Public address when hosted, used for the Google sign-in redirect |
| `sync.dailyAt` | Local time of the daily sync, e.g. `"09:00"` |
| `sync.backfillDays` | How far back the first sync reads (Apple keeps 365 days) |
| `apple.issuerId`, `apple.keyId`, `apple.privateKeyFile`, `apple.vendorNumber` | App Store Connect API key |
| `apple.ratingCountries` | Storefronts whose public ratings are added up for the Apple rating |
| `google.oauthClientFile` | OAuth client JSON, for **Sign in with Google** |
| `google.serviceAccountKeyFile` | Service account key, instead of OAuth |
| `google.reportsBucket` | Your Play Console reports bucket (`pubsite_prod_…`) |
| `google.feeRate` | Google's fee taken off sales (`0.15` = 15%, the small-business rate) |
| `apps[]` | `{ id, name, appleId, androidPackage }`. An app can have one or both store IDs |

## How the numbers are made

| Metric | App Store | Google Play |
|---|---|---|
| Downloads | Daily sales report, first-time downloads (product types 1, 1F, 1T…) | Monthly installs export, `Daily User Installs` |
| Revenue | Developer proceeds from the daily sales report (Apple's own net figure) | Monthly sales export, item price minus `google.feeRate` (an estimate; taxes excluded) |
| Rating | Public rating from the iTunes lookup API, weighted across `apple.ratingCountries` | `Total Average Rating` from the ratings export |
| Reviews | App Store Connect API | Reviews API (last 7 days) plus the monthly review exports |
| Crashes | Not available from Apple's API | Play Developer Reporting API (user-perceived crash and ANR rate) |
| Releases | App Store versions (live and next) | Release tracks (production, testing) |

Things to know:

- **Stores report late.** Apple publishes a day's sales the next day. Google's install files are 2–3 days behind and its sales file can lag more. Charts end on the latest day with data.
- **Small apps get no crash data.** Google only publishes Android vitals once an app has enough daily users.
- **Exchange rates** come from the ECB via [frankfurter.dev](https://frankfurter.dev). [open.er-api.com](https://open.er-api.com) covers currencies the ECB doesn't publish.

## Running it on a server

1. Set a password: `server.password` in config or `DASHBOARD_PASSWORD` in the environment.
2. Set `server.host` to `0.0.0.0` and put it behind HTTPS (Caddy, nginx, Cloudflare Tunnel…).
3. For Google, either use a **service account** (simplest when hosted), or create a **Web application** OAuth client with the redirect URI `https://YOUR-HOST/oauth/google/callback` and set `server.publicUrl` to `https://YOUR-HOST`.

### Docker

```bash
docker compose up -d --build  # then open http://localhost:4310 and follow the setup
```

Settings, keys and the database are kept in the `data/` folder next to `docker-compose.yml`. As shipped it only answers on this computer; to open it to others, follow the comment in `docker-compose.yml` and set `DASHBOARD_PASSWORD`.

## Security

- Key files sit in `credentials/`. They, `config.json` and `data/` are git-ignored. Never commit them.
- Use a **read-only** Apple key. The "Sales and Reports" role is enough for everything this dashboard shows.
- The Google refresh token is stored in `data/dashboard.sqlite`. **Settings → Disconnect** removes it. You can also revoke access at [myaccount.google.com/permissions](https://myaccount.google.com/permissions).
- The dashboard only reads. It never changes anything in either store. To list Android releases it opens a Play Console draft and deletes it without saving, which is how Google's API works.

## Troubleshooting

| Problem | Fix |
|---|---|
| `Apple API 401` | Check the issuer ID and key ID. The key must not be revoked |
| `Apple API 403` on sales | The key needs the Sales and Reports, Finance or Admin role |
| `Google API 403` on storage | The Google account (or service account) needs "View app information and download bulk reports" in Play Console. A newly added service account can take up to 24 h to work |
| `Google API 403` on reviews or releases | Turn on the **Google Play Android Developer API** in the Cloud project |
| Vitals warning | Turn on the **Google Play Developer Reporting API**. Small apps may have no vitals data |
| Google sign-in stops working after 7 days | Your OAuth consent screen is "External" in "Testing" mode. Publish it, or use "Internal" with a Workspace account |
| `node:sqlite` not found | Update Node to 22.13 or newer |
