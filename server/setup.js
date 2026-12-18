// Setup API used by the browser's welcome and settings screens. Every connection is
// tested before it is saved, and errors come back as plain sentences.
import fs from 'node:fs';
import { AppleClient } from './apple.js';
import { readRawConfig, removeCredential, saveConfig, saveCredential, slug } from './config.js';
import { GoogleClient } from './google.js';
import { runSync } from './sync.js';
import { daysAgo } from './util.js';

class UserError extends Error {}

export const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// A proxy on this machine makes every visitor look local, so forwarded requests don't count.
const isLocal = (req) => LOOPBACK.has(req.socket.remoteAddress) && !req.headers['x-forwarded-for'] && !req.headers.forwarded;

/** Only the local machine may change settings, unless a password protects the dashboard. */
export function canEdit(ctx, req) {
  return Boolean(ctx.cfg.server.password) || isLocal(req) || process.env.SETUP_OPEN === '1';
}

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > 1_000_000) throw new UserError('Request too large');
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new UserError('The request was not valid JSON.');
  }
}

export function setupState(ctx, req) {
  const { cfg, db } = ctx;
  const raw = readRawConfig();
  const edit = canEdit(ctx, req);
  // Read-only visitors learn that a store is connected, not the account identifiers or file paths.
  if (!edit) {
    return {
      canEdit: false,
      firstRun: false,
      brand: cfg.brand,
      currency: cfg.currency,
      apple: raw.apple ? {} : null,
      google: raw.google ? { connected: Boolean(ctx.getGoogle()) } : null,
      apps: cfg.apps,
      problems: ctx.problems.map(() => 'A store connection needs fixing on the computer running the dashboard.'),
      hasData: true,
    };
  }
  return {
    canEdit: edit,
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
  removeCredential(old?.privateKeyFile, privateKeyFile); // a replaced key is not left lying around
  saveConfig({ apple: { ...(old || {}), issuerId, keyId, vendorNumber, privateKeyFile } });
  ctx.reload();
  return { apps: apps.length };
}

async function saveGoogle(ctx, body) {
  const mode = body.mode === 'serviceAccount' ? 'serviceAccount' : 'oauth';
  const old = readRawConfig().google || {};
  const reportsBucket = String(body.reportsBucket || '').trim().replace(/^gs:\/\//, '').split('/')[0];
  if (reportsBucket && !/^pubsite_prod_[\w.-]+$/.test(reportsBucket)) {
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
      const prev = readJson(ctx.cfg.google?.oauthClientFile || ''); // read before the file below replaces it
      next.oauthClientFile = saveCredential('google-oauth-client.json', JSON.stringify(json));
      if ((prev?.installed || prev?.web)?.client_id !== c.client_id) ctx.db.set('google.refreshToken', null);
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
      next.serviceAccountKeyFile = saveCredential('google-service-account.json', JSON.stringify(json));
    } else if (old.serviceAccountKeyFile) {
      next.serviceAccountKeyFile = old.serviceAccountKeyFile;
    } else {
      throw new UserError('Choose the service account JSON key.');
    }
    ctx.db.set('google.refreshToken', null);
  }
  removeCredential(mode === 'oauth' ? old.serviceAccountKeyFile : old.oauthClientFile, next.oauthClientFile || next.serviceAccountKeyFile); // the other way of signing in is no longer used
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
  return {
    errors,
    google: google.map((p) => ({ packageName: p.packageName, displayName: p.displayName })),
    apps: pairApps(ctx.cfg.apps, apple, google),
  };
}

/**
 * Rows for the Apps form. Saved apps come first and keep their saved store links whatever the
 * stores answer right now (a failed or empty list must never unlink anything); only a missing
 * side is suggested. Store apps not in config follow, iOS and Android versions paired up.
 */
export function pairApps(saved, apple, google) {
  const norm = (s) => s.toLowerCase().split(/[:–-]/)[0].replace(/[^\p{L}\p{N}]/gu, ''); // letters of any alphabet
  const usedApple = new Set(saved.map((a) => a.appleId).filter(Boolean));
  const usedPkg = new Set(saved.map((a) => a.androidPackage).filter(Boolean));
  const appleById = new Map(apple.map((a) => [a.id, a]));
  const matchFor = (a) => {
    const m = google.find((p) => !usedPkg.has(p.packageName) && p.packageName === a.bundleId)
      || google.find((p) => !usedPkg.has(p.packageName) && norm(a.name) && norm(p.displayName) === norm(a.name));
    if (m) usedPkg.add(m.packageName);
    return m?.packageName || null;
  };
  const rows = saved.map((s) => {
    const a = appleById.get(s.appleId);
    return { name: s.name, appleId: s.appleId || null, appleName: a?.name, androidPackage: s.androidPackage || (a ? matchFor(a) : null), selected: true };
  });
  for (const a of apple) {
    if (!usedApple.has(a.id)) rows.push({ name: a.name.split(':')[0].trim(), appleId: a.id, appleName: a.name, androidPackage: matchFor(a), selected: !saved.length });
  }
  for (const p of google) {
    if (!usedPkg.has(p.packageName)) rows.push({ name: p.displayName.split(':')[0].trim(), appleId: null, androidPackage: p.packageName, selected: !saved.length });
  }
  return rows;
}

/** Turns the Apps form into config entries. An app keeps the id it has: its stored reviews and numbers are filed under it. */
export function buildApps(list, current = []) {
  if (!Array.isArray(list)) throw new UserError('No apps were sent.');
  if (list.length > 500) throw new UserError('That is more apps than one dashboard handles (500).');
  const known = new Map(current.flatMap((a) => [[a.appleId, a.id], [a.androidPackage, a.id]]).filter(([k]) => k));
  const taken = new Set(current.map((a) => a.id)); // a new app must not take one of these: it would inherit that app's stored rows
  const ids = new Set();
  const seen = new Map();
  return list.filter((a) => a && (a.appleId || a.androidPackage)).map((a) => {
    const name = String(a.name || a.androidPackage || a.appleId).trim().slice(0, 60);
    // Both ids end up inside store API addresses, so they must look like ids.
    if (a.appleId && !/^\d+$/.test(String(a.appleId))) throw new UserError(`"${name}": the App Store ID is all digits.`);
    if (a.androidPackage && !/^[a-z]\w*(\.[a-z]\w*)+$/i.test(String(a.androidPackage).trim())) {
      throw new UserError(`"${name}": the package name looks like com.example.mygame.`);
    }
    const appleId = a.appleId ? String(a.appleId) : '';
    const androidPackage = a.androidPackage ? String(a.androidPackage).trim() : '';
    // One store app in two rows would make the rows fight over one id, and one app's history.
    for (const key of [appleId, androidPackage].filter(Boolean)) {
      if (seen.has(key)) throw new UserError(`"${seen.get(key)}" and "${name}" are both linked to ${key}. Keep it on one of them.`);
      seen.set(key, name);
    }
    const fresh = slug(name) || 'app';
    let id = known.get(appleId) || known.get(androidPackage);
    if (!id || ids.has(id)) {
      id = fresh;
      for (let n = 2; ids.has(id) || taken.has(id); n++) id = `${fresh}-${n}`;
    }
    ids.add(id);
    return { id, name, ...(appleId ? { appleId } : {}), ...(androidPackage ? { androidPackage } : {}) };
  });
}

/** Removes what was stored for a store an app is no longer linked to (or is linked to under another id). */
function saveApps(ctx, body) {
  // Nothing stored is deleted here, whatever is unlinked or removed: the read side (queries.js)
  // only shows rows of store links that are in the settings.
  const apps = buildApps(body.apps, ctx.cfg.apps);
  saveConfig({ apps });
  ctx.reload();
  runSync(ctx, { full: true }).catch((e) => console.error(e));
  return { apps: apps.length };
}

function saveGeneral(ctx, body) {
  const name = String(body.name || '').trim().slice(0, 60) || 'App Dashboard';
  const accent = String(body.accentColor || ''); // the text that was checked is the text that is stored
  const accentColor = /^#[0-9a-f]{6}$/i.test(accent) ? accent : '#2a6fdb';
  const logoUrl = /^https?:\/\/\S+$/.test(body.logoUrl || '') ? String(body.logoUrl).slice(0, 500) : '';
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
      const raw = readRawConfig();
      if (p === '/api/setup/apple') {
        removeCredential(raw.apple?.privateKeyFile);
        saveConfig({ apple: null });
      } else if (p === '/api/setup/google') {
        removeCredential(raw.google?.oauthClientFile);
        removeCredential(raw.google?.serviceAccountKeyFile);
        saveConfig({ google: null });
        ctx.db.set('google.refreshToken', null);
      } else return json(res, 404, { error: 'not found' }), true;
      ctx.reload();
      return json(res, 200, { ok: true }), true;
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' }), true;
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) return json(res, 415, { error: 'send JSON' }), true;
    const body = await readBody(req);
    const handlers = { '/api/setup/general': saveGeneral, '/api/setup/apple': saveApple, '/api/setup/google': saveGoogle, '/api/setup/apps': saveApps };
    const fn = handlers[p];
    if (!fn) return json(res, 404, { error: 'not found' }), true;
    return json(res, 200, await fn(ctx, body)), true;
  } catch (e) {
    if (!(e instanceof UserError)) console.error(e);
    return e instanceof UserError
      ? (json(res, 400, { error: e.message }), true)
      : (json(res, 500, { error: 'Something went wrong. The server log has the details.' }), true);
  }
}
