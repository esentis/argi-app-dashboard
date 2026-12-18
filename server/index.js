// HTTP server: JSON API, Google sign-in, built dashboard files and the daily sync timer.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { ROOT } from './config.js';
import { createContext } from './context.js';
import { oauthExchangeCode, oauthStartUrl } from './google.js';
import { appDetail, overview, recentReviews, syncRuns } from './queries.js';
import { canEdit, handleSetup, LOOPBACK } from './setup.js';
import { runSync, syncInProgress } from './sync.js';

function startServer(ctx) {
  const { db } = ctx;
  const dist = path.join(ROOT, 'web', 'dist');
  const redirectUri = () => `${ctx.cfg.server.publicUrl || `http://127.0.0.1:${ctx.cfg.server.port}`}/oauth/google/callback`;

  const json = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  const authorized = (req) => {
    const { password } = ctx.cfg.server;
    if (!password) return true;
    const [, b64] = (req.headers.authorization || '').split(' ');
    const pass = Buffer.from(b64 || '', 'base64').toString().split(':').slice(1).join(':');
    const sha = (s) => crypto.createHash('sha256').update(s).digest(); // same length, so the compare leaks nothing
    return crypto.timingSafeEqual(sha(pass), sha(password));
  };

  // Wrong-password counter per client address: 10 tries, then a 15-minute wait.
  const fails = new Map();
  const MAX_FAILS = 10;
  const LOCK_MS = 15 * 60_000;
  // Proxies whose X-Forwarded-For is believed: this machine, plus TRUSTED_PROXY (comma-separated addresses,
  // e.g. the Docker gateway). Anyone else could fake the header to dodge the counter.
  const trustedProxies = new Set([...LOOPBACK, ...(process.env.TRUSTED_PROXY || '').split(',').map((s) => s.trim()).filter(Boolean)]);

  // Without a password, answer only to localhost, a bare IP or the configured public address.
  // Otherwise any website could point its own domain at this machine (DNS rebinding) and read the dashboard.
  const knownHost = (req) => {
    const h = (req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
    const pub = ctx.cfg.server.publicUrl;
    return h === 'localhost' || net.isIP(h) !== 0 || Boolean(pub && new URL(pub).hostname === h);
  };

  // Browsers say where a request comes from. Requests that change something must come from
  // the dashboard's own page, so another website can't send them with the visitor's access.
  const sameOrigin = (req) => {
    const site = req.headers['sec-fetch-site'];
    // 'none' is the user's own address bar or a bookmark: fine for opening a page, never for a change.
    if (site) return site === 'same-origin' || (site === 'none' && ['GET', 'HEAD'].includes(req.method));
    const { origin, host, referer } = req.headers;
    const mine = [`http://${host}`, `https://${host}`, ctx.cfg.server.publicUrl];
    if (origin) return mine.includes(origin);
    // No Origin (a link click on a plain-HTTP address, or a very old browser posting a form):
    // the page it came from must be one of ours.
    if (referer) return mine.some((o) => o && referer.startsWith(`${o}/`));
    // Neither header: not a current browser's page. A script (curl) may change things, but it must
    // say it sends JSON: a page on another site cannot say that without the browser first asking
    // this server, which refuses. A GET that changes something is refused outright.
    return !['GET', 'HEAD'].includes(req.method) && /^application\/json\b/i.test(req.headers['content-type'] || '');
  };

  const CSP = "default-src 'self'; img-src 'self' data: https: http:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

  const server = http.createServer(async (req, res) => {
    try {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Referrer-Policy', 'same-origin');
      res.setHeader('Content-Security-Policy', CSP);
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin'); // a page that opened us cannot steer our window
      if (ctx.cfg.server.publicUrl?.startsWith('https:')) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
      // Another site's images, scripts and fetches are refused before the password is even looked at, so they
      // can neither act nor run up the wrong-password count. Plain links to the dashboard still work.
      const foreignSite = ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site']);
      if (foreignSite && req.headers['sec-fetch-mode'] !== 'navigate') {
        return json(res, 403, { error: 'This request came from another website and was blocked.' });
      }
      if (ctx.cfg.server.password) {
        // Behind a proxy on this machine every visitor shares its address; use the one the proxy reports.
        const peer = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
        // Some proxies write "1.2.3.4:5678" or "[v6]:5678"; without the port every connection would count separately.
        const fwd = trustedProxies.has(peer)
          ? (req.headers['x-forwarded-for'] || '').split(',').pop().trim().replace(/^\[(.+)\](:\d+)?$/, '$1').replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, '$1')
          : '';
        const addr = net.isIP(fwd) ? fwd : peer;
        // shortcut: an IPv6 home network (/64) is cut by text, so "::"-shortened addresses may not group; parse the address if that matters
        const who = net.isIPv6(addr) ? addr.split(':').slice(0, 4).join(':') : addr;
        const now = Date.now();
        const f = fails.get(who);
        if (f && f.n >= MAX_FAILS && now < f.until) {
          res.writeHead(429, { 'Retry-After': Math.ceil((f.until - now) / 1000), 'Cache-Control': 'no-store' });
          return res.end('Too many wrong passwords. Try again in a few minutes.');
        }
        if (!authorized(req)) {
          if (req.headers.authorization) {
            if (fails.size > 10_000) fails.clear();
            const n = (f && now < f.until ? f.n : 0) + 1;
            fails.set(who, { n, until: now + LOCK_MS });
            if (n === MAX_FAILS) console.warn(`[auth] ${who} is locked out for 15 minutes after ${n} wrong passwords. If that is your proxy, set TRUSTED_PROXY=${peer}.`);
          }
          res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="dashboard"', 'Cache-Control': 'no-store' });
          return res.end('Password required');
        }
        // The count is not reset here: a guesser sharing an address with a signed-in visitor would get endless tries.
      } else if (!knownHost(req)) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        return res.end('Set a password (or server.publicUrl) to open the dashboard under this address. See the README.');
      }
      const url = new URL(req.url.replace(/^\/+/, '/'), 'http://local'); // "//x/api/…" must not read as a host
      const days = Math.min(Math.max(Number(url.searchParams.get('days')) || 30, 7), 365);
      const p = url.pathname;
      const { cfg } = ctx;
      // Discover calls the stores with the saved keys, so it counts as an action even though it is a GET.
      const acts = !['GET', 'HEAD'].includes(req.method) || p === '/auth/google' || p === '/api/setup/discover';
      const foreign = p.startsWith('/api/') && foreignSite;
      if (foreign || (acts && !sameOrigin(req))) {
        return json(res, 403, { error: 'This request came from another website and was blocked.' });
      }
      if (await handleSetup(ctx, req, res, p, json)) return;

      if (p === '/api/config') {
        return json(res, 200, {
          brand: cfg.brand,
          currency: cfg.currency,
          apple: Boolean(cfg.apple),
          apps: cfg.apps.length,
          google: cfg.google ? { configured: true, connected: Boolean(ctx.getGoogle()), mode: cfg.google.serviceAccountKeyFile ? 'serviceAccount' : 'oauth' } : null,
          googleFeeRate: cfg.google?.feeRate ?? null,
          syncing: syncInProgress(),
        });
      }
      if (p === '/api/overview') return json(res, 200, overview(db, cfg, days));
      if (p.startsWith('/api/apps/')) {
        const detail = appDetail(db, cfg, decodeURIComponent(p.slice('/api/apps/'.length)), days);
        return detail ? json(res, 200, detail) : json(res, 404, { error: 'unknown app' });
      }
      if (p === '/api/reviews') {
        const since = url.searchParams.get('since');
        return json(res, 200, /^\d{4}-\d{2}-\d{2}$/.test(since || '') ? recentReviews(db, cfg, 1000, since) : recentReviews(db, cfg, 100));
      }
      if (p === '/api/sync' && req.method === 'POST') {
        if (!canEdit(ctx, req)) return json(res, 403, { error: 'not allowed' });
        runSync(ctx, { full: url.searchParams.get('full') === '1' }).catch((e) => console.error(e));
        return json(res, 202, { started: true });
      }
      if (p === '/api/sync') {
        // The log quotes store error replies, which can name the account; read-only visitors get the outcome only.
        const runs = syncRuns(db);
        return json(res, 200, { running: syncInProgress(), runs: canEdit(ctx, req) ? runs : runs.map((r) => ({ ...r, log: [] })) });
      }

      // Google sign-in (OAuth mode).
      if (p === '/auth/google') {
        if (!ctx.oauthClient) return json(res, 400, { error: 'Upload the Google OAuth client file in Settings first' });
        if (!canEdit(ctx, req)) return json(res, 403, { error: 'Connect Google from the machine running the dashboard, or set a password first' });
        const state = crypto.randomBytes(16).toString('hex');
        const back = url.searchParams.get('return') || '/';
        db.set('google.oauthState', { state, at: Date.now() });
        db.set('google.oauthReturn', /^\/(#[\w/-]*)?$/.test(back) ? back : '/'); // only pages of this dashboard
        res.writeHead(302, { Location: oauthStartUrl(ctx.oauthClient, redirectUri(), state) });
        return res.end();
      }
      if (p === '/oauth/google/callback') {
        if (!ctx.oauthClient || !canEdit(ctx, req)) return json(res, 403, { error: 'not allowed' });
        // Only finish a sign-in this dashboard started in the last 10 minutes.
        const pending = db.get('google.oauthState');
        if (!pending?.state || Date.now() - pending.at > 600_000 || url.searchParams.get('state') !== pending.state) {
          return json(res, 400, { error: 'sign-in state mismatch, try again' });
        }
        if (url.searchParams.get('error') || !url.searchParams.get('code')) return json(res, 400, { error: 'Google sign-in was cancelled, try again' });
        const token = await oauthExchangeCode(ctx.oauthClient, url.searchParams.get('code'), redirectUri());
        db.set('google.refreshToken', token);
        db.set('google.oauthState', null);
        ctx.resetGoogle();
        runSync(ctx).catch((e) => console.error(e));
        const back = db.get('google.oauthReturn') || '/';
        res.writeHead(302, { Location: back.includes('#') ? back.replace('#', '?connected=google#') : `${back}?connected=google` });
        return res.end();
      }
      if (p === '/api/google/disconnect' && req.method === 'POST') {
        if (!canEdit(ctx, req)) return json(res, 403, { error: 'not allowed' });
        db.set('google.refreshToken', null);
        ctx.resetGoogle();
        return json(res, 200, { ok: true });
      }
      if (p.startsWith('/api/')) return json(res, 404, { error: 'not found' });

      // Built frontend (npm run build), with single-page-app fallback.
      if (!fs.existsSync(dist)) {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        return res.end('The web page is not built yet. Run "npm run build" (npm install does this for you), or "npm run dev" while developing.');
      }
      let file = path.join(dist, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
      if (!file.startsWith(dist + path.sep) || path.basename(file).startsWith('._') || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
      const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2' }[path.extname(file)] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': file.includes('/assets/') ? 'private, max-age=31536000, immutable' : 'no-cache' });
      pipeline(fs.createReadStream(file), res, () => {}); // closes the file on errors and hang-ups
    } catch (e) {
      console.error(e);
      if (res.headersSent) res.destroy();
      else json(res, 500, { error: 'Something went wrong. The server log has the details.' });
    }
  });

  const { port, host } = ctx.cfg.server;
  server.listen(port, host, () => {
    const shown = host === '0.0.0.0' ? '127.0.0.1' : host; // the address Google sign-in returns to
    console.log(`\n  Dashboard running at http://${shown}:${port}\n`);
    if (!ctx.cfg.apps.length) console.log('  Open it in your browser to connect your stores.\n');
    const { password } = ctx.cfg.server;
    if (!password && process.env.SETUP_OPEN === '1') {
      console.warn('  WARNING: SETUP_OPEN is on and no password is set, so anyone who can reach this port can change settings.\n  That is only safe while the port is published on 127.0.0.1. Otherwise set DASHBOARD_PASSWORD.\n');
    } else if (!password && !['127.0.0.1', '::1', 'localhost'].includes(host)) {
      console.warn('  WARNING: other machines can open this dashboard and no password is set.\n  Set server.password in config.json or DASHBOARD_PASSWORD.\n');
    }
    if (password && password.length < 12) console.warn('  WARNING: the password is short. Use 12 or more characters; it is the only lock on the dashboard.\n');
  });
}

function startScheduler(ctx) {
  const { db } = ctx;
  const tick = () => {
    try {
      check();
    } catch (e) {
      console.error(e); // e.g. the database is busy with `npm run sync`; try again next minute
    }
  };
  const check = () => {
    const [hh, mm] = ctx.cfg.sync.dailyAt.split(':').map(Number);
    if (!ctx.cfg.apps.length) return;
    const now = new Date();
    const today = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
    const due = now.getHours() * 60 + now.getMinutes() >= hh * 60 + mm;
    if (due && db.get('sync.lastScheduledDay') !== today) {
      db.set('sync.lastScheduledDay', today);
      const last = syncRuns(db, 1)[0];
      if (last && Date.now() - Date.parse(last.started_at) < 6 * 3600_000) return; // just synced
      runSync(ctx).catch((e) => console.error(e));
    }
  };
  setInterval(tick, 60_000);
  const last = syncRuns(db, 1)[0];
  const stale = !last || Date.now() - Date.parse(last.started_at) > 6 * 3600_000;
  if (ctx.cfg.sync.onStart && ctx.cfg.apps.length && stale) runSync(ctx).catch((e) => console.error(e));
}

const ctx = createContext();
startServer(ctx);
startScheduler(ctx);
