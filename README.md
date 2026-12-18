<p align="center">
  <img src="web/public/argi-wordmark.svg" width="160" alt="argi" />
</p>

<h1 align="center">Argi</h1>

<p align="center">
  <b>Your App Store and Google Play numbers, side by side, on your own machine.</b>
</p>

<p align="center">
  <a href="https://nodejs.org"><img src="https://img.shields.io/badge/node-%E2%89%A5%2022.13-1d222b?logo=nodedotjs&logoColor=white" alt="Node 22.13 or newer" /></a>
  <img src="https://img.shields.io/badge/self--hosted-SQLite-1d222b?logo=sqlite&logoColor=white" alt="Self-hosted, SQLite" />
  <a href="docker-compose.yml"><img src="https://img.shields.io/badge/docker-ready-1d222b?logo=docker&logoColor=white" alt="Docker ready" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-21aad1" alt="MIT license" /></a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/SETUP.md">Setup guide</a> ·
  <a href="#opening-it-from-your-other-computers">Other computers</a> ·
  <a href="#running-it-on-a-server">Hosting</a> ·
  <a href="#security">Security</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/overview-dark.png" />
    <img src="docs/screenshots/overview-light.png" alt="The Overview page: downloads, revenue, rating and review totals, daily charts per store, and a table of apps (demo data)" width="900" />
  </picture>
  <br />
  <sub>The Overview page, with demo data.</sub>
</p>

A self-hosted dashboard for your mobile apps. Every app, both stores, one page:

| Feature | What you see |
|---|---|
| **Downloads** | Per day and per store (first-time installs) |
| **Revenue** | After store fees, converted to one currency |
| **Ratings and reviews** | From both stores, in one list |
| **Android vitals** | Crash and ANR rates against Google Play's bad-behaviour thresholds |
| **Releases** | What's live, what's in review, what's in testing |

It runs on your own machine (or server), keeps its data in a local SQLite file and syncs from the stores once a day. **There's no account to create and no third-party service holds your data.**

Anyone can run their own copy: the name, logo, accent colour and currency are set in the dashboard itself.

## What you need

- **Node.js 22.13 or newer** (`node -v` to check). Download it from [nodejs.org](https://nodejs.org).
- For the **App Store**: an App Store Connect API key (Admin or Account Holder access is needed to create one).
- For **Google Play**: access to Play Console, plus a Google Cloud project (free) for the API access.

You can connect only one of the stores if you like.

## Quick start

```bash
git clone https://github.com/esentis/argi-app-dashboard.git
cd argi-app-dashboard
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
| `npm test` | Checks the security protections. Uses temporary folders, no store account needed |

**Settings** in the dashboard changes connections, apps, name and currency, and has a **Sync now** button and the log of recent syncs. Only the computer running the dashboard can change settings, unless a password is set.

## Configuration

The setup screens write `config.json`; you can also edit it by hand (restart afterwards). Look at `config.example.json` for every option. `CONFIG_FILE`, `CREDENTIALS_DIR` and `DATA_DIR` move the config file, key folder and database elsewhere.

<details>
<summary><b>All <code>config.json</code> keys</b></summary>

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
| `apps[]` | `{ id, name, appleId, androidPackage }`. An app can have one or both store IDs, and a store app belongs to one entry only. Up to 500 apps |

</details>

<details>
<summary><b>Environment variables</b>, which win over <code>config.json</code></summary>

| Variable | Meaning |
|---|---|
| `PORT`, `HOST` | Same as `server.port` and `server.host` |
| `DASHBOARD_PASSWORD` | Same as `server.password` |
| `PUBLIC_URL` | Same as `server.publicUrl` |
| `TRUSTED_PROXY` | Address of your reverse proxy as the dashboard sees it (several: comma-separated). Only needed when the proxy is not on the same machine; see [Security](#security) |
| `SETUP_OPEN` | `1` lets every visitor change settings while no password is set. Only for Docker with the port published on `127.0.0.1`, which is how `docker-compose.yml` ships |

</details>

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

## Opening it from your other computers

The simplest way, with nothing to buy and nothing open to the internet, is [Tailscale](https://tailscale.com) (free for personal use). It links your own devices in a private network, so only they can reach the dashboard.

1. Do the setup on the computer that runs the dashboard first, including **Sign in with Google**: Google sends you back to `127.0.0.1`, so that step only works there.
2. Install Tailscale on that computer and on every computer you want to open the dashboard from, and sign in with the same account on all of them.
3. Find the dashboard computer's Tailscale address: it starts with `100.` and is shown in the Tailscale app, or run `tailscale ip -4`.
4. Restart the dashboard with a password of 12 or more characters, listening on all addresses:
   ```bash
   DASHBOARD_PASSWORD='a long password' HOST=0.0.0.0 npm start
   ```
   Or set `server.password` and `server.host` in `config.json`. **With Docker**: in `docker-compose.yml` change `"127.0.0.1:4310:4310"` to `"4310:4310"`, delete the `SETUP_OPEN=1` line, then run `DASHBOARD_PASSWORD='a long password' docker compose up -d`.
5. On your other computer open `http://100.x.y.z:4310` (the address from step 3) and enter the password. Any username works.

Notes:

- The dashboard computer has to stay on and awake for you to reach it, and to keep syncing.
- Use the `100.` address, not the Tailscale device name, until the password is set: without one the dashboard refuses names it doesn't know.
- Plain `http://` is fine here because Tailscale encrypts the traffic between your devices. With `0.0.0.0` the dashboard also answers on your home network, where it isn't encrypted. To answer on Tailscale only, put the `100.` address in place of `0.0.0.0` (in Docker: `"100.x.y.z:4310:4310"`), and make sure Tailscale is running before the dashboard starts.
- Don't use `tailscale serve` or `tailscale funnel` in front of it: they forward requests from the same computer, which hasn't been tested with the dashboard's protections.

To share it with people who won't install anything, host it behind HTTPS instead, as below.

## Running it on a server

1. Set a password of 12 or more characters: `server.password` in config or `DASHBOARD_PASSWORD` in the environment. It is the only lock: everyone who has it can read everything and change every setting.
2. Set `server.host` to `0.0.0.0` and put it behind HTTPS (Caddy, nginx, Cloudflare Tunnel…). Never open it to the internet over plain HTTP.
3. Set `server.publicUrl` to the address people open, e.g. `https://stats.example.com`.
4. Make the proxy pass the visitor's address and the host name on. Caddy and Cloudflare Tunnel do. For nginx add `proxy_set_header X-Forwarded-For $remote_addr; proxy_set_header Host $host;`.
5. If the proxy runs on another machine, or the dashboard runs in Docker, set `TRUSTED_PROXY` to the proxy's address.
6. For Google, either use a **service account** (simplest when hosted), or create a **Web application** OAuth client with the redirect URI `https://YOUR-HOST/oauth/google/callback`.

[Security](#security) explains what steps 4 and 5 protect against.

### Docker

```bash
docker compose up -d --build  # then open http://127.0.0.1:4310 and follow the setup
```

Settings, keys and the database are kept in the `data/` folder next to `docker-compose.yml`. As shipped it only answers on this computer; to open it to others, follow the comment in `docker-compose.yml` and set `DASHBOARD_PASSWORD`.

## Security

- Key files sit in `credentials/`. They, `config.json` and `data/` are git-ignored. Never commit them.
- Use a **read-only** Apple key. The "Sales and Reports" role is enough for everything this dashboard shows.
- The Google refresh token is stored in `data/dashboard.sqlite`. **Settings → Disconnect** removes it. You can also revoke access at [myaccount.google.com/permissions](https://myaccount.google.com/permissions).
- Without a password the dashboard answers only on `localhost`, a bare IP address or `server.publicUrl`, and only this computer can change settings. Anyone else who can reach it can still **read** it, so set a password before opening it to a network.
- With a password, ten wrong tries from one address lock that address out for 15 minutes. The password travels with every request, so always put HTTPS in front when hosting. It is kept as plain text in `config.json` (or the environment); keep that file private.
- If the proxy is not on the same machine as the dashboard (or the dashboard runs in Docker), also set `TRUSTED_PROXY` to the proxy's address as the dashboard sees it. Otherwise all visitors share one wrong-password counter, and one guesser locks everyone out. The lockout line in the log names the address to use.
- A reverse proxy must pass the visitor's address on (`X-Forwarded-For`; Caddy and Cloudflare Tunnel do, for nginx add `proxy_set_header X-Forwarded-For $remote_addr; proxy_set_header Host $host;`). Without those lines nginx passes on whatever the visitor claims: with no claim every visitor looks like this computer, and a guesser can invent a new address for every try and never be locked out.
- Other websites can't send requests to the dashboard on your behalf, and it can't be embedded in another page. `npm test` checks these protections.
- A script of your own that changes something (for example `curl -X POST …/api/sync` from a cron job) must send the header `Content-Type: application/json`, or it is refused.
- Saving settings never deletes collected numbers. An app you remove, or a store you unlink from an app, is hidden; link it again and its history is back.
- Known limits: there is one shared password, no user accounts and no log-out button (close the browser to end a session). The password, the store keys and the Google token are stored unencrypted on the machine, so protect the machine and its backups. In Docker the dashboard runs as root inside its container.
- The dashboard only reads. It never changes anything in either store. To list Android releases it opens a Play Console draft and deletes it without saving, which is how Google's API works.

## Troubleshooting

<details>
<summary><b>Common errors and fixes</b></summary>

| Problem | Fix |
|---|---|
| `Apple API 401` | Check the issuer ID and key ID. The key must not be revoked |
| `Apple API 403` on sales | The key needs the Sales and Reports, Finance or Admin role |
| `Google API 403` on storage | The Google account (or service account) needs "View app information and download bulk reports" in Play Console. A newly added service account can take up to 24 h to work |
| `Google API 403` on reviews or releases | Turn on the **Google Play Android Developer API** in the Cloud project |
| Vitals warning | Turn on the **Google Play Developer Reporting API**. Small apps may have no vitals data |
| Google sign-in stops working after 7 days | Your OAuth consent screen is "External" in "Testing" mode. Publish it, or use "Internal" with a Workspace account |
| `node:sqlite` not found | Update Node to 22.13 or newer |
| "This request came from another website and was blocked" when saving, on your own dashboard | The proxy is not passing the host name on, or you opened the dashboard under an address other than `server.publicUrl`. See step 3 and 4 of [Running it on a server](#running-it-on-a-server). From a script, send `Content-Type: application/json` |
| "Set a password (or server.publicUrl) to open the dashboard under this address" | Without a password the dashboard only answers on `localhost`, an IP address or `server.publicUrl`. Set one of the two |
| "Too many wrong passwords" | Ten wrong tries lock an address out for 15 minutes. Wait, or restart the dashboard. If it happens to everyone at once, set `TRUSTED_PROXY` |
| Settings and the Sync buttons are greyed out or refused | Without a password only the computer running the dashboard can change things. Set a password to manage it from elsewhere |
| "… are both linked to …" when saving apps | One store app is on two rows. Untick one of the rows, or clear the Google Play field on one of them |

</details>

## License

[MIT](LICENSE). Use it, change it, run it for your team.
