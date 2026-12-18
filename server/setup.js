// Setup API used by the browser's welcome and settings screens. Every connection is
// tested before it is saved, and errors come back as plain sentences.
import fs from 'node:fs';
import { AppleClient } from './apple.js';
import { readRawConfig, saveConfig, saveCredential, slug } from './config.js';
import { GoogleClient } from './google.js';
import { runSync } from './sync.js';
import { daysAgo } from './util.js';

class UserError extends Error {}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** Only the local machine may change settings, unless a password protects the dashboard. */
export function canEdit(ctx, req) {
  return Boolean(ctx.cfg.server.password) || LOOPBACK.has(req.socket.remoteAddress) || process.env.SETUP_OPEN === '1';
}

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > 1_000_000) throw new UserError('Request too large');
    chunks.push(c);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

export function setupState(ctx, req) {
  const { cfg, db } = ctx;
  const raw = readRawConfig();
  return {
    canEdit: canEdit(ctx, req),
    firstRun: !raw.apple && !raw.google && !(raw.apps || []).length,
    brand: cfg.brand,
    currency: cfg.currency,
    apple: raw.apple ? { issuerId: raw.apple.issuerId, keyId: raw.apple.keyId, vendorNumber: raw.apple.vendorNumber } : null,
    google: raw.google
      ? {
        mode: raw.google.serviceAccountKeyFile ? 'serviceAccount' : 'oauth',
        reportsBucket: raw.google.reportsBucket || '',
        feeRate: raw.google.feeRate ?? 0.15,
        connected: Boolean(ctx.getGoogle()),
        account: raw.google.serviceAccountKeyFile ? readJson(cfg.google?.serviceAccountKeyFile)?.client_email : null,
      }
      : null,
    apps: cfg.apps,
    problems: ctx.problems,
    hasData: Boolean(db.raw.prepare('SELECT 1 FROM daily_metrics LIMIT 1').get()),
  };
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function friendlyApple(e) {
  if (e.status === 401) return 'Apple rejected the key. Check the Issuer ID and Key ID, and that the .p8 file belongs to this key.';
  if (e.status === 403) return 'The key works but lacks access. Create it with the "Sales and Reports" (or Admin) role.';
  return e.message;
}

async function saveApple(ctx, body) {
  const issuerId = String(body.issuerId || '').trim();
  const keyId = String(body.keyId || '').trim().toUpperCase();
  const vendorNumber = String(body.vendorNumber || '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(issuerId)) throw new UserError('The Issuer ID looks like 69a6de70-…-…: 36 characters with dashes.');
  if (!/^[A-Z0-9]{10}$/.test(keyId)) throw new UserError('The Key ID is 10 letters and numbers, like 2X9R4HXF34.');
  if (!/^\d{6,}$/.test(vendorNumber)) throw new UserError('The vendor number is all digits, like 85912345.');

  let privateKey = body.privateKey?.trim();
  const old = readRawConfig().apple;
  if (!privateKey && old?.keyId === keyId && ctx.cfg.apple?.privateKeyFile) privateKey = fs.readFileSync(ctx.cfg.apple.privateKeyFile, 'utf8');
  if (!privateKey) throw new UserError('Choose the AuthKey_….p8 file you downloaded from App Store Connect.');

  let client;
  try {
    client = new AppleClient({ issuerId, keyId, privateKey, vendorNumber });
  } catch {
    throw new UserError("That file isn't an App Store Connect key. It should be the AuthKey_….p8 file.");
  }
  let apps;
  try {
    apps = await client.listApps();
  } catch (e) {
    throw new UserError(friendlyApple(e));
  }
  try {
    await client.dailySales(daysAgo(3));
  } catch (e) {
    // Apple answers a wrong vendor number with a 400, 403 or even a 500 "unexpected error".
    throw new UserError(e.status === 401
      ? friendlyApple(e)
      : 'The key works, but Apple had no sales reports for that vendor number. Copy it from Payments and Financial Reports (top left, "Vendor #").');
  }
  const privateKeyFile = saveCredential(`AuthKey_${keyId}.p8`, `${privateKey}\n`);
  saveConfig({ apple: { ...(old || {}), issuerId, keyId, vendorNumber, privateKeyFile } });
  ctx.reload();
  return { apps: apps.length };
}

async function saveGoogle(ctx, body) {
  const mode = body.mode === 'serviceAccount' ? 'serviceAccount' : 'oauth';
  const old = readRawConfig().google || {};
  const reportsBucket = String(body.reportsBucket || '').trim().replace(/^gs:\/\//, '').split('/')[0];
  if (reportsBucket && !/^pubsite_prod_/.test(reportsBucket)) {
    throw new UserError('The reports bucket starts with pubsite_prod_. Copy it from Play Console > Download reports.');
  }
  const feeRate = body.feeRate === undefined ? old.feeRate ?? 0.15 : Number(body.feeRate);
  if (!(feeRate >= 0 && feeRate < 1)) throw new UserError('The Google fee is a fraction, like 0.15 for 15%.');

  const next = { feeRate, ...(reportsBucket ? { reportsBucket } : {}) };
  let json = null;
  if (body.credentials) {
    try {
      json = JSON.parse(body.credentials);
    } catch {
      throw new UserError("That file isn't valid JSON.");
    }
  }

  if (mode === 'oauth') {
    if (json) {
      const c = json.installed || json.web;
      if (!c?.client_id || !c.client_secret) {
        throw new UserError(json.type === 'service_account'
          ? 'That is a service account key. Choose "Service account" instead, or upload the OAuth client file.'
          : "That isn't an OAuth client file. Download it from Google Auth Platform > Clients.");
      }
      next.oauthClientFile = saveCredential('google-oauth-client.json', JSON.stringify(json, null, 2));
      const prevId = readJson(ctx.cfg.google?.oauthClientFile || '')?.installed?.client_id;
      if (prevId !== c.client_id) ctx.db.set('google.refreshToken', null);
    } else if (old.oauthClientFile && !old.serviceAccountKeyFile) {
      next.oauthClientFile = old.oauthClientFile;
    } else {
      throw new UserError('Choose the OAuth client file (client_secret_….json).');
    }
  } else {
    if (json) {
      if (json.type !== 'service_account' || !json.private_key) {
        throw new UserError("That isn't a service account key. It should be the JSON key from IAM > Service accounts > Keys.");
      }
      const test = new GoogleClient({ type: 'serviceAccount', key: json }, {});
      try {
        await test.listApps();
      } catch (e) {
        throw new UserError(`Google rejected the service account: ${e.message}`);
      }
      next.serviceAccountKeyFile = saveCredential('google-service-account.json', JSON.stringify(json, null, 2));
    } else if (old.serviceAccountKeyFile) {
      next.serviceAccountKeyFile = old.serviceAccountKeyFile;
    } else {
      throw new UserError('Choose the service account JSON key.');
    }
    ctx.db.set('google.refreshToken', null);
  }
  saveConfig({ google: next });
  ctx.reload();
  return { ok: true };
}

/** Apps the connected stores can see, with iOS and Android versions paired up. */
async function discover(ctx) {
  const errors = [];
  let apple = [];
  let google = [];
  if (ctx.apple) {
    try {
      apple = await ctx.apple.listApps();
    } catch (e) {
      errors.push(`App Store: ${friendlyApple(e)}`);
    }
  }
  const g = ctx.getGoogle();
  if (g) {
    try {
      google = await g.listApps();
    } catch (e) {
      errors.push(`Google Play: ${e.message}`);
    }
  }
  const norm = (s) => s.toLowerCase().split(/[:–-]/)[0].replace(/[^a-z0-9]/g, '');
  const used = new Set();
  const rows = apple.map((a) => {
    const match = google.find((p) => !used.has(p.packageName) && p.packageName === a.bundleId)
      || google.find((p) => !used.has(p.packageName) && norm(p.displayName) === norm(a.name));
    if (match) used.add(match.packageName);
    return { name: a.name.split(':')[0].trim(), appleId: a.id, appleName: a.name, androidPackage: match?.packageName || null };
  });
  for (const p of google) {
    if (!used.has(p.packageName)) rows.push({ name: p.displayName.split(':')[0].trim(), appleId: null, androidPackage: p.packageName });
  }
  const current = new Map(ctx.cfg.apps.map((a) => [a.appleId || a.androidPackage, a]));
  return {
    errors,
    google: google.map((p) => ({ packageName: p.packageName, displayName: p.displayName })),
    apps: rows.map((r) => {
      const cur = current.get(r.appleId) || current.get(r.androidPackage);
      return { ...r, name: cur?.name || r.name, selected: ctx.cfg.apps.length ? Boolean(cur) : true };
    }),
  };
}

function saveApps(ctx, body) {
  const ids = new Set();
  const apps = (body.apps || []).filter((a) => a.appleId || a.androidPackage).map((a) => {
    const name = String(a.name || a.androidPackage || a.appleId).trim().slice(0, 60);
    let id = slug(name) || 'app';
    for (let n = 2; ids.has(id); n++) id = `${slug(name)}-${n}`;
    ids.add(id);
    return {
      id, name,
      ...(a.appleId ? { appleId: String(a.appleId) } : {}),
      ...(a.androidPackage ? { androidPackage: String(a.androidPackage).trim() } : {}),
    };
  });
  saveConfig({ apps });
  ctx.reload();
  runSync(ctx, { full: true }).catch((e) => console.error(e));
  return { apps: apps.length };
}

function saveGeneral(ctx, body) {
  const name = String(body.name || '').trim().slice(0, 60) || 'App Dashboard';
  const accentColor = /^#[0-9a-f]{6}$/i.test(body.accentColor || '') ? body.accentColor : '#2a6fdb';
  const logoUrl = /^https?:\/\//.test(body.logoUrl || '') ? body.logoUrl : '';
  const currency = String(body.currency || 'EUR').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new UserError('Currency is a 3-letter code like EUR or USD.');
  const old = readRawConfig();
  saveConfig({ brand: { ...(old.brand || {}), name, accentColor, logoUrl }, currency });
  ctx.reload();
  return { ok: true };
}

/** Returns true if it handled the request. */
export async function handleSetup(ctx, req, res, p, json) {
  if (!p.startsWith('/api/setup')) return false;
  try {
    if (p === '/api/setup' && req.method === 'GET') return json(res, 200, setupState(ctx, req)), true;
    if (!canEdit(ctx, req)) {
      return json(res, 403, { error: 'Settings can only be changed on the machine running the dashboard, or after setting a password.' }), true;
    }
    if (p === '/api/setup/discover') return json(res, 200, await discover(ctx)), true;
    if (req.method === 'DELETE') {
      if (p === '/api/setup/apple') saveConfig({ apple: null });
      else if (p === '/api/setup/google') {
        saveConfig({ google: null });
        ctx.db.set('google.refreshToken', null);
      } else return json(res, 404, { error: 'not found' }), true;
      ctx.reload();
      return json(res, 200, { ok: true }), true;
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' }), true;
    const body = await readBody(req);
    const handlers = { '/api/setup/general': saveGeneral, '/api/setup/apple': saveApple, '/api/setup/google': saveGoogle, '/api/setup/apps': saveApps };
    const fn = handlers[p];
    if (!fn) return json(res, 404, { error: 'not found' }), true;
    return json(res, 200, await fn(ctx, body)), true;
  } catch (e) {
    if (!(e instanceof UserError)) console.error(e);
    return json(res, e instanceof UserError ? 400 : 500, { error: e.message }), true;
  }
}
