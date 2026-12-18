// Interactive setup: `npm run setup`. Asks for store credentials, checks them,
// finds your apps and writes config.json. Safe to run again; it keeps current answers as defaults.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { AppleClient } from '../server/apple.js';
import { CONFIG_FILE, ROOT, saveCredential, slug, writePrivate } from '../server/config.js';
import { readOAuthClient } from '../server/google.js';
import { buildApps } from '../server/setup.js';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const old = fs.existsSync(CONFIG_FILE) ? JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) : {};

const lines = rl[Symbol.asyncIterator](); // also works when answers are piped in

async function ask(q, def = '') {
  process.stdout.write(`${q}${def ? ` [${def}]` : ''}: `);
  const { value, done } = await lines.next();
  if (!process.stdin.isTTY) process.stdout.write(`${done ? '' : value}\n`);
  return (done ? '' : value.trim()) || def;
}
async function yes(q, def = true) {
  const a = (await ask(`${q} (y/n)`, def ? 'y' : 'n')).toLowerCase();
  return a.startsWith('y');
}
/** Copies a file into credentials/ and returns its path relative to the project. */
function keepCredential(file) {
  const src = path.resolve(file.replace(/^~/, process.env.HOME));
  if (!fs.existsSync(src)) throw new Error(`File not found: ${src}`);
  return saveCredential(path.basename(src), fs.readFileSync(src));
}

console.log('\nApp Dashboard setup. Press Enter to keep the value in [brackets].\n');
console.log('Step-by-step help for every value: docs/SETUP.md\n');

const cfg = { ...old };
cfg.brand = {
  ...old.brand,
  name: await ask('Dashboard title', old.brand?.name || 'App Dashboard'),
  accentColor: await ask('Accent colour (hex)', old.brand?.accentColor || '#2a6fdb'),
  logoUrl: await ask('Logo URL (optional)', old.brand?.logoUrl || ''),
};
cfg.currency = (await ask('Currency for revenue (ISO code)', old.currency || 'EUR')).toUpperCase();

// ---- Apple ----------------------------------------------------------------------
let appleApps = [];
if (await yes('\nConnect the App Store?', Boolean(old.apple) || !old.google)) {
  const a = old.apple || {};
  const apple = {
    ...a,
    issuerId: await ask('  Issuer ID', a.issuerId),
    keyId: await ask('  Key ID', a.keyId),
    privateKeyFile: keepCredential(await ask('  Path to the AuthKey_XXXX.p8 file', a.privateKeyFile)),
    vendorNumber: await ask('  Vendor number', a.vendorNumber),
  };
  try {
    const client = new AppleClient({ ...apple, privateKeyFile: path.resolve(ROOT, apple.privateKeyFile) });
    appleApps = await client.listApps();
    console.log(`  ✓ Connected. Found ${appleApps.length} apps.`);
  } catch (e) {
    console.log(`  ✗ Could not connect: ${e.message}\n    Saving anyway; fix the values and run setup again.`);
  }
  cfg.apple = apple;
} else delete cfg.apple;

// ---- Google ---------------------------------------------------------------------
if (await yes('\nConnect Google Play?', Boolean(old.google) || !old.apple)) {
  const g = old.google || {};
  const mode = (await ask('  Sign in with your Google account (oauth) or a service account key (key)?', g.serviceAccountKeyFile ? 'key' : 'oauth')).toLowerCase();
  const google = { feeRate: g.feeRate ?? 0.15 };
  if (mode.startsWith('k')) {
    google.serviceAccountKeyFile = keepCredential(await ask('  Path to the service account JSON key', g.serviceAccountKeyFile));
  } else {
    google.oauthClientFile = keepCredential(await ask('  Path to the OAuth client JSON (client_secret_….json)', g.oauthClientFile));
    try {
      readOAuthClient(path.resolve(ROOT, google.oauthClientFile));
      console.log('  ✓ OAuth client file looks right. You will click "Connect Google" in the dashboard.');
    } catch (e) {
      console.log(`  ✗ ${e.message}`);
    }
  }
  google.reportsBucket = (await ask('  Reports bucket (Play Console > Download reports > Copy Cloud Storage URI)', g.reportsBucket))
    .replace(/^gs:\/\//, '').split('/')[0];
  google.feeRate = Number(await ask('  Google service fee to subtract from sales (0.15 = 15%)', String(google.feeRate)));
  cfg.google = google;
} else delete cfg.google;

// ---- Apps -----------------------------------------------------------------------
console.log('\nApps. Each app can be on the App Store, Google Play or both.');
const apps = [];
const known = new Map((old.apps || []).map((a) => [String(a.appleId || a.androidPackage), a]));
for (const r of appleApps) {
  const prev = known.get(String(r.id)) || {};
  if (!(await yes(`  Include "${r.name}"?`, true))) continue;
  const answer = cfg.google
    ? await ask('    Android package name (type - if not on Google Play)', prev.androidPackage ?? (prev.appleId ? '-' : r.bundleId))
    : '-';
  const androidPackage = answer === '-' ? '' : answer;
  apps.push({ id: prev.id || slug(r.name), name: prev.name || r.name.split(':')[0], appleId: r.id, ...(androidPackage ? { androidPackage } : {}) });
}
// Keep saved apps this run did not ask about: Android-only ones, and App Store ones when Apple's list was unavailable.
for (const a of old.apps || []) {
  const asked = a.appleId && appleApps.some((r) => String(r.id) === String(a.appleId));
  const kept = apps.some((x) => (a.appleId && String(x.appleId) === String(a.appleId)) || (a.androidPackage && x.androidPackage === a.androidPackage));
  if (!asked && !kept) apps.push(a);
}
if (cfg.google) {
  while (await yes('  Add an app that is only on Google Play?', false)) {
    const name = await ask('    App name');
    const androidPackage = await ask('    Package name');
    if (name && androidPackage) apps.push({ id: slug(name), name, androidPackage });
  }
}
try {
  // The settings page's own rules: valid store ids, no store app twice, and ids that are unique and kept.
  cfg.apps = apps.length ? buildApps(apps, old.apps || []) : old.apps || [];
} catch (e) {
  console.error(`\nThe app list was not saved: ${e.message}`);
  process.exit(1);
}

writePrivate(CONFIG_FILE, `${JSON.stringify(cfg, null, 2)}\n`);
const shown = CONFIG_FILE.startsWith(ROOT) ? path.relative(ROOT, CONFIG_FILE) : CONFIG_FILE;
console.log(`\n✓ Saved ${shown} with ${cfg.apps.length} apps.`);
console.log('\nNext:');
console.log('  npm run build   # once, builds the web page');
console.log('  npm start       # then open http://127.0.0.1:' + (cfg.server?.port || 4310));
if (cfg.google?.oauthClientFile) console.log('  and click "Connect Google" in the dashboard.');
console.log('');
rl.close();
