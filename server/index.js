// HTTP server: JSON API, Google sign-in, built dashboard files and the daily sync timer.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ROOT } from './config.js';
import { createContext } from './context.js';
import { oauthExchangeCode, oauthStartUrl } from './google.js';
import { appDetail, overview, recentReviews, syncRuns } from './queries.js';
import { canEdit, handleSetup } from './setup.js';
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
    const a = Buffer.from(pass);
    const b = Buffer.from(password);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };

  const server = http.createServer(async (req, res) => {
    try {
      if (!authorized(req)) {
        res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="dashboard"' });
        return res.end('Password required');
      }
      const url = new URL(req.url, 'http://local');
      const days = Math.min(Math.max(Number(url.searchParams.get('days')) || 30, 7), 365);
      const p = url.pathname;
      const { cfg } = ctx;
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
        return json(res, 200, /^\d{4}-\d{2}-\d{2}$/.test(since || '') ? recentReviews(db, 1000, since) : recentReviews(db, 100));
      }
      if (p === '/api/sync' && req.method === 'POST') {
        runSync(ctx, { full: url.searchParams.get('full') === '1' }).catch((e) => console.error(e));
        return json(res, 202, { started: true });
      }
      if (p === '/api/sync') return json(res, 200, { running: syncInProgress(), runs: syncRuns(db) });

      // Google sign-in (OAuth mode).
      if (p === '/auth/google') {
        if (!ctx.oauthClient) return json(res, 400, { error: 'Upload the Google OAuth client file in Settings first' });
        if (!canEdit(ctx, req)) return json(res, 403, { error: 'Connect Google from the machine running the dashboard, or set a password first' });
        const state = crypto.randomBytes(16).toString('hex');
        const back = url.searchParams.get('return') || '/';
        db.set('google.oauthState', state);
        db.set('google.oauthReturn', back.startsWith('/') && !back.startsWith('//') ? back : '/');
        res.writeHead(302, { Location: oauthStartUrl(ctx.oauthClient, redirectUri(), state) });
        return res.end();
      }
      if (p === '/oauth/google/callback') {
        if (url.searchParams.get('state') !== db.get('google.oauthState')) return json(res, 400, { error: 'sign-in state mismatch, try again' });
        if (url.searchParams.get('error')) return json(res, 400, { error: url.searchParams.get('error') });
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
      if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
      const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2' }[path.extname(file)] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': file.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' });
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      console.error(e);
      json(res, 500, { error: e.message });
    }
  });

  const { port, host } = ctx.cfg.server;
  server.listen(port, host, () => {
    const shown = host === '0.0.0.0' ? 'localhost' : host;
    console.log(`\n  Dashboard running at http://${shown}:${port}\n`);
    if (!ctx.cfg.apps.length) console.log('  Open it in your browser to connect your stores.\n');
  });
}

function startScheduler(ctx) {
  const { db } = ctx;
  const tick = () => {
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
