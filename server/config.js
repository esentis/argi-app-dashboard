// Reads and writes config.json (or the file in $CONFIG_FILE). A missing file is fine:
// the dashboard then starts empty and the setup screens in the browser create it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONFIG_FILE = path.resolve(ROOT, process.env.CONFIG_FILE || 'config.json');
export const CREDENTIALS_DIR = path.resolve(ROOT, process.env.CREDENTIALS_DIR || 'credentials');

const DEFAULTS = {
  brand: { name: 'App Dashboard', logoUrl: '', accentColor: '#2a6fdb' },
  currency: 'EUR',
  server: { host: '127.0.0.1', port: 4310, password: '' },
  sync: { dailyAt: '09:00', backfillDays: 120, onStart: true },
  apple: null,
  google: null,
  apps: [],
};

const resolvePath = (p) => (p ? path.resolve(ROOT, p) : p);

/** Writes a file only this user can read, also when it already existed with wider access. */
export function writePrivate(file, contents) {
  fs.writeFileSync(file, contents, { mode: 0o600 });
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // drives without permissions (exFAT, some network shares) refuse; nothing more to do there
  }
}

/** The file as written, without defaults. {} when there is none yet. */
export function readRawConfig() {
  return fs.existsSync(CONFIG_FILE) ? JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) : {};
}

/** Merges `changes` into config.json (null removes a key) and writes it. */
export function saveConfig(changes) {
  const raw = readRawConfig();
  for (const [k, v] of Object.entries(changes)) {
    if (v === null) delete raw[k];
    else raw[k] = v;
  }
  fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
  writePrivate(CONFIG_FILE, `${JSON.stringify(raw, null, 2)}\n`); // may hold the password
  return raw;
}

/** Stores a key file in the credentials folder; returns the path config.json keeps. */
export function saveCredential(name, contents) {
  fs.mkdirSync(CREDENTIALS_DIR, { recursive: true });
  const file = path.join(CREDENTIALS_DIR, path.basename(name));
  writePrivate(file, contents);
  const rel = path.relative(ROOT, file);
  return rel.startsWith('..') ? file : rel;
}

/** Deletes a key file, but only one this dashboard keeps in its credentials folder. */
export function removeCredential(file, keep) {
  if (!file) return;
  const full = path.resolve(ROOT, file);
  // `keep` is the file still in use; config.json may spell the same file differently (./x, other case).
  if (keep && full.toLowerCase() === path.resolve(ROOT, keep).toLowerCase()) return;
  if (path.dirname(full) === CREDENTIALS_DIR) fs.rmSync(full, { force: true });
}

export function loadConfig() {
  const raw = readRawConfig();
  const cfg = {
    ...DEFAULTS,
    ...raw,
    brand: { ...DEFAULTS.brand, ...raw.brand },
    server: { ...DEFAULTS.server, ...raw.server },
    sync: { ...DEFAULTS.sync, ...raw.sync },
  };
  // Environment overrides, handy for Docker and hosting.
  if (process.env.PORT) cfg.server.port = Number(process.env.PORT);
  if (process.env.HOST) cfg.server.host = process.env.HOST;
  if (process.env.DASHBOARD_PASSWORD) cfg.server.password = process.env.DASHBOARD_PASSWORD;
  if (process.env.PUBLIC_URL) cfg.server.publicUrl = process.env.PUBLIC_URL;
  if (cfg.server.publicUrl) cfg.server.publicUrl = String(cfg.server.publicUrl).replace(/\/+$/, ''); // "https://x/" would give "//oauth/…"

  if (cfg.apple?.issuerId) {
    cfg.apple = {
      ratingCountries: ['us', 'gb', 'de', 'fr', 'it', 'es', 'gr', 'nl', 'ca', 'au'],
      ...cfg.apple,
      privateKeyFile: resolvePath(cfg.apple.privateKeyFile),
    };
  } else cfg.apple = null;

  if (cfg.google?.oauthClientFile || cfg.google?.serviceAccountKeyFile) {
    cfg.google = {
      feeRate: 0.15,
      ...cfg.google,
      oauthClientFile: resolvePath(cfg.google.oauthClientFile),
      serviceAccountKeyFile: resolvePath(cfg.google.serviceAccountKeyFile),
    };
  } else cfg.google = null;

  cfg.apps = (cfg.apps || []).map((a, i) => ({
    id: a.id || slug(a.name) || `app-${i + 1}`,
    name: a.name,
    appleId: a.appleId ? String(a.appleId) : null,
    androidPackage: a.androidPackage || null,
  }));
  cfg.dataDir = path.resolve(ROOT, process.env.DATA_DIR || 'data');
  return cfg;
}

export function slug(s = '') {
  return s.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
}
