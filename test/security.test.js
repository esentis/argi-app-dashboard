// Starts the real server on an empty temp folder and attacks it: `npm test`.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { AppleClient } from '../server/apple.js';
import { openDb } from '../server/db.js';
import { appDetail, overview, recentReviews } from '../server/queries.js';
import { daysAgo } from '../server/util.js';
import { saveRating, saveReviews } from '../server/sync.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function start(port, env = {}, seed = () => {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-test-'));
  seed(dir);
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: { PATH: process.env.PATH, PORT: port, HOST: '127.0.0.1', DATA_DIR: dir, CONFIG_FILE: path.join(dir, 'config.json'), CREDENTIALS_DIR: path.join(dir, 'credentials'), ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const ready = new Promise((resolve) => child.stdout.on('data', (d) => String(d).includes('running') && resolve()));
  return { dir, ready, stop: () => { child.kill(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

// fetch() refuses to set Host and Origin, so use a plain request.
function call(port, urlPath, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: urlPath, method, headers }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

describe('no password, local only', () => {
  const port = 43917;
  const s = start(port);
  before(() => s.ready);
  after(() => s.stop());
  const json = { 'Content-Type': 'application/json' };

  test('answers on its own address, with security headers', async () => {
    const r = await call(port, '/api/config');
    assert.equal(r.status, 200);
    assert.equal(r.headers['x-frame-options'], 'DENY');
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.match(r.headers['content-security-policy'], /default-src 'self'/);
  });

  test('refuses a made-up domain pointed at this machine (DNS rebinding)', async () => {
    assert.equal((await call(port, '/api/config', { headers: { Host: `evil.example:${port}` } })).status, 403);
  });

  test('refuses changes sent by another website', async () => {
    const body = JSON.stringify({ apps: [] });
    assert.equal((await call(port, '/api/setup/apps', { method: 'POST', headers: { ...json, 'Sec-Fetch-Site': 'cross-site' }, body })).status, 403);
    assert.equal((await call(port, '/api/setup/apps', { method: 'POST', headers: { ...json, Origin: 'http://evil.example' }, body })).status, 403);
    assert.equal((await call(port, '/api/sync', { method: 'POST', headers: { Origin: 'http://evil.example' } })).status, 403);
    // a very old browser posting a form: no Origin, only where it came from
    assert.equal((await call(port, '/api/google/disconnect', { method: 'POST', headers: { Referer: 'http://evil.example/page' } })).status, 403);
    assert.equal((await call(port, '/api/google/disconnect', { method: 'POST', headers: { Referer: `http://127.0.0.1:${port}/` } })).status, 200);
    for (const type of ['application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'text/plain']) {
      assert.equal((await call(port, '/api/google/disconnect', { method: 'POST', headers: { 'Content-Type': type }, body: 'a=1' })).status, 403, type);
    }
    // no headers at all (an old browser can post an untyped body that way): only a script saying JSON gets through
    assert.equal((await call(port, '/api/google/disconnect', { method: 'POST' })).status, 403);
    assert.equal((await call(port, '/api/google/disconnect', { method: 'POST', body: 'x' })).status, 403);
    assert.equal((await call(port, '/api/google/disconnect', { method: 'POST', headers: json })).status, 200, 'a script still works');
    // 'none' = typed, bookmarked or a saved search: may open a page, may not change anything
    assert.equal((await call(port, '/api/google/disconnect', { method: 'POST', headers: { 'Sec-Fetch-Site': 'none', 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'a=1' })).status, 403);
    assert.equal((await call(port, '/api/sync', { method: 'POST', headers: { ...json, 'Sec-Fetch-Site': 'none' } })).status, 403);
    assert.notEqual((await call(port, '/auth/google', { headers: { 'Sec-Fetch-Site': 'none' } })).status, 403);
    assert.equal((await call(port, '/auth/google', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  });

  test('refuses a form-style body, accepts the dashboard page', async () => {
    assert.equal((await call(port, '/api/setup/general', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{"name":"x"}' })).status, 403);
    assert.equal((await call(port, '/api/setup/general', { method: 'POST', headers: { 'Content-Type': 'text/plain', 'Sec-Fetch-Site': 'same-origin' }, body: '{"name":"x"}' })).status, 415);
    const ok = await call(port, '/api/setup/general', { method: 'POST', headers: { ...json, 'Sec-Fetch-Site': 'same-origin' }, body: '{"name":"Mine","currency":"USD"}' });
    assert.equal(ok.status, 200);
    assert.equal(fs.statSync(path.join(s.dir, 'config.json')).mode & 0o077, 0, 'config.json is private');
    // a value that only looks right once turned into text is stored as that text, not as sent
    await call(port, '/api/setup/general', { method: 'POST', headers: { ...json, 'Sec-Fetch-Site': 'same-origin' }, body: '{"accentColor":[[["#aabbcc"]]],"logoUrl":["https://x.example/a.png"]}' });
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.dir, 'config.json'), 'utf8')).brand, { name: 'App Dashboard', accentColor: '#aabbcc', logoUrl: 'https://x.example/a.png' });
  });

  test('another website cannot make the dashboard call the stores, or call the API at all', async () => {
    assert.equal((await call(port, '/api/setup/discover', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    assert.equal((await call(port, '/api/setup/discover')).status, 403, 'no sign of coming from our own page');
    assert.equal((await call(port, '/api/setup/discover', { method: 'HEAD' })).status, 403);
    assert.equal((await call(port, '/api/setup/discover', { headers: { 'Sec-Fetch-Site': 'same-origin' } })).status, 200);
    assert.equal((await call(port, '/api/overview', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    assert.equal((await call(port, '//x/api/config')).status, 200, 'served as a page, not as the API');
    assert.match((await call(port, '//x/api/config')).headers['content-type'], /html/);
  });

  test('a visitor behind a proxy is not treated as local', async () => {
    const r = await call(port, '/api/setup/general', { method: 'POST', headers: { ...json, 'X-Forwarded-For': '203.0.113.9' }, body: '{"name":"x"}' });
    assert.equal(r.status, 403);
    assert.equal((await call(port, '/api/sync', { method: 'POST', headers: { 'X-Forwarded-For': '203.0.113.9' } })).status, 403);
  });

  test('Google sign-in cannot be finished unless this dashboard started it', async () => {
    const r = await call(port, '/oauth/google/callback?code=attacker');
    assert.ok([400, 403].includes(r.status));
  });

  test('rejects app ids that are not ids, and hides error details', async () => {
    const bad = await call(port, '/api/setup/apps', { method: 'POST', headers: json, body: JSON.stringify({ apps: [{ name: 'x', androidPackage: '../../edits' }] }) });
    assert.equal(bad.status, 400);
    const broken = await call(port, '/api/apps/%');
    assert.equal(broken.status, 500);
    assert.doesNotMatch(broken.text, /URI|malformed/i);
  });

  test('never leaves the built site folder', async () => {
    const r = await call(port, '/..%2f..%2fpackage.json');
    assert.doesNotMatch(r.text, /"argi-app-dashboard"/);
    assert.doesNotMatch((await call(port, '/._index.html')).text, /Mac OS X/, 'macOS sidecar files are not served');
  });
});

describe('with a password', () => {
  const port = 43918;
  const s = start(port, { DASHBOARD_PASSWORD: 'correct horse battery', HOST: '0.0.0.0', PUBLIC_URL: 'https://dash.example' });
  before(() => s.ready);
  after(() => s.stop());
  const auth = (pw) => ({ Authorization: `Basic ${Buffer.from(`u:${pw}`).toString('base64')}` });

  test('another website cannot run up the wrong-password count for a visitor', async () => {
    const img = { ...auth('wrong'), 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'image' };
    for (let i = 0; i < 12; i++) assert.equal((await call(port, '/favicon.svg', { headers: img })).status, 403);
    assert.equal((await call(port, '/api/config', { headers: auth('correct horse battery') })).status, 200);
    // and the same headers are no way to try passwords uncounted: the right one is refused too
    assert.equal((await call(port, '/api/config', { headers: { ...auth('correct horse battery'), 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'cors' } })).status, 403);
    // a plain link from another site still opens the dashboard
    assert.equal((await call(port, '/', { headers: { ...auth('correct horse battery'), 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate' } })).status, 200);
  });

  test('hosted: the password does not let another website act, and HTTPS is pinned', async () => {
    const ok = auth('correct horse battery');
    const page = await call(port, '/', { headers: { ...ok, Host: 'dash.example' } });
    assert.equal(page.status, 200);
    assert.match(page.headers['strict-transport-security'], /max-age/);
    const post = (h) => call(port, '/api/google/disconnect', { method: 'POST', headers: { ...ok, Host: 'dash.example', ...h } });
    assert.equal((await post({ Origin: 'https://evil.example' })).status, 403);
    assert.equal((await post({ 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.equal((await post({ Origin: 'https://dash.example' })).status, 200);
    assert.equal((await call(port, '/api/google/disconnect', { method: 'POST' })).status, 401);
  });

  test('asks for the password, then locks out a guesser', async () => {
    assert.equal((await call(port, '/api/config')).status, 401);
    assert.equal((await call(port, '/api/config', { headers: auth('correct horse battery') })).status, 200);
    for (let i = 0; i < 10; i++) assert.equal((await call(port, '/api/config', { headers: auth(`guess${i}`) })).status, 401);
    assert.equal((await call(port, '/api/config', { headers: auth('correct horse battery') })).status, 429);
  });
});

describe('Google sign-in', () => {
  const port = 43919;
  const s = start(port, { PUBLIC_URL: `http://127.0.0.1:${port}/` }, (dir) => {
    fs.writeFileSync(path.join(dir, 'client.json'), JSON.stringify({ installed: { client_id: 'id', client_secret: 'secret' } }));
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ google: { oauthClientFile: path.join(dir, 'client.json') } }));
  });
  before(() => s.ready);
  after(() => s.stop());

  test('a code is refused when no sign-in is pending or the state is wrong', async () => {
    assert.equal((await call(port, '/oauth/google/callback?code=attacker')).status, 400);
    const go = await call(port, '/auth/google?return=/%5Cevil.example', { headers: { 'Sec-Fetch-Site': 'same-origin' } });
    assert.equal((await call(port, '/auth/google')).status, 403, 'a bare link from elsewhere cannot start a sign-in');
    assert.equal((await call(port, '/auth/google', { headers: { Referer: `http://127.0.0.1:${port}/` } })).status, 302);
    assert.equal((await call(port, '/auth/google', { headers: { Referer: `http://127.0.0.1:${port}.evil.example/` } })).status, 403);
    assert.equal(go.status, 302);
    assert.match(go.headers.location, /^https:\/\/accounts\.google\.com\//);
    assert.equal(new URL(go.headers.location).searchParams.get('redirect_uri'), `http://127.0.0.1:${port}/oauth/google/callback`, 'a trailing slash in the public address is dropped');
    assert.equal((await call(port, '/oauth/google/callback?code=attacker')).status, 400);
    assert.equal((await call(port, '/oauth/google/callback?code=attacker&state=guess')).status, 400);
  });

  test('disconnecting deletes the key file we stored, and nothing outside our folder', async () => {
    const mine = path.join(s.dir, 'credentials', 'client.json');
    const elsewhere = path.join(s.dir, 'client.json');
    fs.mkdirSync(path.dirname(mine), { recursive: true });
    fs.copyFileSync(elsewhere, mine);
    assert.equal((await call(port, '/api/setup/google', { method: 'DELETE', headers: { 'Sec-Fetch-Site': 'same-origin' } })).status, 200);
    assert.ok(fs.existsSync(elsewhere), 'a file outside the credentials folder is left alone');
    fs.writeFileSync(path.join(s.dir, 'config.json'), JSON.stringify({ google: { oauthClientFile: mine } }));
    assert.equal((await call(port, '/api/setup/google', { method: 'DELETE', headers: { 'Sec-Fetch-Site': 'same-origin' } })).status, 200);
    assert.ok(!fs.existsSync(mine));
  });

  test('the page to return to can only be one of ours', async () => {
    fs.writeFileSync(path.join(s.dir, 'config.json'), JSON.stringify({ google: { oauthClientFile: path.join(s.dir, 'client.json') } }));
    const stored = async (back) => {
      // saving the general form makes the server re-read config.json, so sign-in is available again
      await call(port, '/api/setup/general', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const r = await call(port, `/auth/google?return=${encodeURIComponent(back)}`, { headers: { 'Sec-Fetch-Site': 'same-origin' } });
      assert.equal(r.status, 302, back);
      const db = new DatabaseSync(path.join(s.dir, 'dashboard.sqlite'), { readOnly: true });
      const v = JSON.parse(db.prepare("SELECT value FROM kv WHERE key = 'google.oauthReturn'").get().value);
      db.close();
      return v;
    };
    assert.equal(await stored('/#/status/google'), '/#/status/google');
    for (const bad of ['/\\evil.example', '//evil.example', 'https://evil.example/', '/#/x?y=<script>', '/other']) assert.equal(await stored(bad), '/', bad);
    assert.equal(await stored('/#/welcome'), '/#/welcome');
  });
});

// Runs last in the Google suite's server: by now Google is disconnected.
describe('replacing the Google client', () => {
  const port = 43921;
  const s = start(port);
  before(() => s.ready);
  after(() => s.stop());
  const save = (id) => call(port, '/api/setup/google', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'oauth', credentials: JSON.stringify({ web: { client_id: id, client_secret: 'x' } }) }) });
  const token = (set) => {
    const db = new DatabaseSync(path.join(s.dir, 'dashboard.sqlite'));
    if (set) db.prepare("INSERT OR REPLACE INTO kv (key, value) VALUES ('google.refreshToken', ?)").run(JSON.stringify(set));
    const v = db.prepare("SELECT value FROM kv WHERE key = 'google.refreshToken'").get()?.value;
    db.close();
    return v;
  };

  test('the old sign-in is dropped with the old client, kept with the same one', async () => {
    assert.equal((await save('client-a')).status, 200);
    token('tok');
    assert.equal((await save('client-a')).status, 200);
    assert.equal(token(), '"tok"');
    assert.equal((await save('client-b')).status, 200);
    assert.equal(token(), 'null');
  });
});

describe('data from the stores', () => {
  // config.js reads these when first loaded, which is here: the real config and credentials are never touched.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-test-'));
  let config;
  let setup;
  before(async () => {
    Object.assign(process.env, { CREDENTIALS_DIR: path.join(tmp, 'credentials'), CONFIG_FILE: path.join(tmp, 'config.json'), DATA_DIR: tmp });
    config = await import('../server/config.js');
    setup = await import('../server/setup.js');
    assert.equal(config.CREDENTIALS_DIR, path.join(tmp, 'credentials'));
  });
  after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  test('renaming an app keeps its id, so its reviews and history stay with it', () => {
    const current = [{ id: 'chess-play', name: 'Chess', appleId: '111', androidPackage: 'com.x.chess' }, { id: 'ios-only', name: 'iOS-only App', appleId: '222', androidPackage: null }];
    const next = setup.buildApps([
      { name: 'Chess Deluxe', appleId: '111', androidPackage: 'com.x.chess' },
      { name: 'Renamed', appleId: 222 },
      { name: 'Chess Play', androidPackage: 'com.x.new' },
      { name: 'Chess Play', appleId: '333' },
    ], current);
    assert.deepEqual(next.map((a) => a.id), ['chess-play', 'ios-only', 'chess-play-2', 'chess-play-3']);
    assert.throws(() => setup.buildApps([{ name: 'x', androidPackage: '../../edits' }]), /package name/);
    assert.throws(() => setup.buildApps({}), /No apps/);
    assert.throws(() => setup.buildApps(Array.from({ length: 501 }, (_, i) => ({ name: 's', appleId: String(i + 1) }))), /more apps/);
    // one store app in two rows (picked in one row's dropdown while its own row is still ticked)
    const two = [{ id: 'game-android', name: 'Game Android', androidPackage: 'com.x.game' }, { id: 'game', name: 'Game', appleId: '222' }];
    assert.throws(() => setup.buildApps([{ name: 'Game Android', androidPackage: 'com.x.game' }, { name: 'Game', appleId: '222', androidPackage: 'com.x.game' }], two), /both linked to com\.x\.game/);
    assert.throws(() => setup.buildApps([{ name: 'A', appleId: '5' }, { name: 'B', appleId: 5 }]), /both linked to 5/);
    assert.deepEqual(setup.buildApps([{ name: 'Game', appleId: '222', androidPackage: 'com.x.game' }], two).map((a) => a.id), ['game'], 'merged into the iOS app, which keeps its id');
  });

  test('the Apps form never drops a saved store link because a store list failed', () => {
    const saved = [
      { id: 'a', name: 'Paired by hand', appleId: '1', androidPackage: 'com.other.name' },
      { id: 'b', name: 'iOS only', appleId: '2', androidPackage: null },
      { id: 'c', name: 'Android only', appleId: null, androidPackage: 'com.x.c' },
    ];
    const apple = [{ id: '1', name: 'Alpha', bundleId: 'com.x.alpha' }, { id: '2', name: 'Beta: Subtitle', bundleId: 'com.x.beta' }, { id: '9', name: 'New', bundleId: 'com.x.new' }];
    const google = [{ packageName: 'com.x.alpha', displayName: 'Alpha' }, { packageName: 'com.x.beta', displayName: 'Beta' }, { packageName: 'com.x.new', displayName: 'New' }];
    const links = (rows) => rows.map((r) => `${r.appleId}|${r.androidPackage}|${r.selected}`);
    // both lists failed: exactly what was saved
    assert.deepEqual(links(setup.pairApps(saved, [], [])), ['1|com.other.name|true', '2|null|true', 'null|com.x.c|true']);
    // only Google failed, only Apple failed
    assert.deepEqual(links(setup.pairApps(saved, apple, [])).slice(0, 3), ['1|com.other.name|true', '2|null|true', 'null|com.x.c|true']);
    assert.deepEqual(links(setup.pairApps(saved, [], google)).slice(0, 3), ['1|com.other.name|true', '2|null|true', 'null|com.x.c|true']);
    // both answer: the hand-made link stays, a missing side is suggested, new apps are offered unticked
    assert.deepEqual(links(setup.pairApps(saved, apple, google)), ['1|com.other.name|true', '2|com.x.beta|true', 'null|com.x.c|true', '9|com.x.new|false', 'null|com.x.alpha|false']);
    // names in other alphabets pair by name too, and never with each other
    const greek = setup.pairApps([], [{ id: '5', name: 'Σκάκι', bundleId: 'x.a' }, { id: '6', name: 'Τάβλι', bundleId: 'x.b' }], [{ packageName: 'com.t', displayName: 'Τάβλι' }, { packageName: 'com.z', displayName: 'Ζάρια' }]);
    assert.deepEqual(links(greek), ['5|null|true', '6|com.t|true', 'null|com.z|true']);
    // first run: everything paired and ticked
    assert.deepEqual(links(setup.pairApps([], apple, google)), ['1|com.x.alpha|true', '2|com.x.beta|true', '9|com.x.new|true']);
    // and saving what the form shows keeps every app's id
    for (const lists of [[[], []], [apple, []], [[], google], [apple, google]]) {
      const next = setup.buildApps(setup.pairApps(saved, ...lists).filter((r) => r.selected), saved);
      assert.deepEqual(next.slice(0, 3).map((a) => a.id), ['a', 'b', 'c']);
    }
  });

  test('a new app never takes the id of an app that is already there', () => {
    const current = [{ id: 'app', name: 'Σκάκι', appleId: '1' }, { id: 'app-2', name: 'Τάβλι', appleId: '2' }, { id: 'chess', name: 'Chess', androidPackage: 'com.x.chess' }];
    const next = setup.buildApps([{ name: 'Νέο', appleId: '3' }, { name: 'Chess', appleId: '4' }, { name: 'Σκάκι', appleId: '1' }, { name: 'Τάβλι', appleId: '2' }, { name: 'Chess', androidPackage: 'com.x.chess' }], current);
    assert.deepEqual(next.map((a) => `${a.appleId || a.androidPackage}=${a.id}`), ['3=app-3', '4=chess-2', '1=app', '2=app-2', 'com.x.chess=chess']);
  });

  test('numbers of an unlinked store are hidden, never deleted, and come back when it is linked again', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-test-'));
    const db = openDb(dir);
    const day = daysAgo(1);
    for (const [app, store] of [['a', 'apple'], ['a', 'google'], ['gone', 'apple']]) {
      db.setMetric(app, store, day, 'downloads', 100);
      saveReviews(db, store, app, [{ id: `${app}-${store}`, rating: 5, title: '', body: '', author: '', territory: '', createdAt: `${day}T00:00:00Z` }]);
      saveRating(db, app, store, 4, 10);
    }
    const both = { apps: [{ id: 'a', name: 'A', appleId: '1', androidPackage: 'com.x.a' }] };
    const iosOnly = { apps: [{ id: 'a', name: 'A', appleId: '1' }] };
    const seen = (cfg) => {
      const o = overview(db, cfg, 7);
      const d = appDetail(db, cfg, 'a', 7);
      return {
        downloads: o.totals.current.downloads, newReviews: o.reviews.count, appReviews: o.apps[0].newReviews, ratings: Object.keys(o.apps[0].ratings),
        detail: Object.keys(d.metrics.downloads), detailReviews: d.reviews.map((r) => r.store).sort(), feed: recentReviews(db, cfg, 100).map((r) => `${r.app_id}/${r.store}`).sort(),
      };
    };
    const all = { downloads: { apple: 100, google: 100 }, newReviews: 2, appReviews: 2, ratings: ['apple', 'google'], detail: ['apple', 'google'], detailReviews: ['apple', 'google'], feed: ['a/apple', 'a/google'] };
    assert.deepEqual(seen(both), all);
    assert.deepEqual(seen(iosOnly), { downloads: { apple: 100, google: 0 }, newReviews: 1, appReviews: 1, ratings: ['apple'], detail: ['apple'], detailReviews: ['apple'], feed: ['a/apple'] });
    assert.deepEqual(seen(both), all, 'linked again: everything is back');
    assert.deepEqual(recentReviews(db, { apps: [] }, 100), []);
    assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM daily_metrics').get().n, 3, 'nothing was deleted');
    db.raw.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('the Apple key is never sent to another host', async () => {
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const apple = new AppleClient({ issuerId: 'i', keyId: 'k', vendorNumber: '1', privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
    for (const next of ['https://evil.example/v1/apps', 'https://api.appstoreconnect.apple.com.evil.example/x', 'https://api.appstoreconnect.apple.com@evil.example/x', '//evil.example/x']) {
      await assert.rejects(apple.request(next), /another site/, next);
    }
  });

  test('replacing a key never deletes the file still in use, however its path is spelled', async () => {
    const { CREDENTIALS_DIR, removeCredential, saveCredential } = config;
    const stored = saveCredential('AuthKey_TEST.p8', 'key');
    const file = path.join(CREDENTIALS_DIR, 'AuthKey_TEST.p8');
    const rel = path.relative(ROOT, file);
    for (const spelling of [stored, file, rel, `./${rel}`, `${path.dirname(rel)}/./AuthKey_TEST.p8`, file.toUpperCase()]) {
      removeCredential(spelling, stored);
      assert.ok(fs.existsSync(file), spelling);
    }
    removeCredential(stored); // no longer in use: now it goes
    assert.ok(!fs.existsSync(file));
  });

  test('a garbled date in a report never reaches the database', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-test-'));
    const db = openDb(dir);
    for (const day of ['2026-12-16x', '2026-13-45', '', 'tomorrow']) db.setMetric('a', 'google', day, 'downloads', 1);
    db.setMetric('a', 'google', '2026-12-16', 'downloads', 1);
    db.setMetric('a', 'google', '2026-12-17', 'downloads', Infinity);
    assert.deepEqual(db.raw.prepare('SELECT date FROM daily_metrics').all().map((r) => r.date), ['2026-12-16']);
    // numbers that would break reading the table back, or the star display
    saveReviews(db, 'google', 'a', [1e17, 6, -1, 4.5, '5', 3].map((rating, i) => ({ id: `r${i}`, rating, title: '', body: '', author: '', territory: '', createdAt: '2026-12-16T00:00:00Z' })));
    assert.deepEqual(db.raw.prepare('SELECT rating FROM reviews ORDER BY id').all().map((r) => r.rating), [null, null, null, null, null, 3]);
    // a review that moves to another app id (the app was re-added) moves with it
    saveReviews(db, 'google', 'b', [{ id: 'r5', rating: 3, title: '', body: '', author: '', territory: '', createdAt: '2026-12-16T00:00:00Z' }]);
    assert.equal(db.raw.prepare("SELECT app_id FROM reviews WHERE id = 'r5'").get().app_id, 'b');
    saveRating(db, 'a', 'google', 1e17, 1e17);
    assert.deepEqual({ ...db.raw.prepare('SELECT average, count FROM ratings').get() }, { average: null, count: null });
    db.raw.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('behind a proxy on another address', () => {
  const port = 43920;
  const s = start(port, { DASHBOARD_PASSWORD: 'correct horse battery', TRUSTED_PROXY: '127.0.0.1' });
  before(() => s.ready);
  after(() => s.stop());
  const as = (ip, pw) => ({ 'X-Forwarded-For': ip, Authorization: `Basic ${Buffer.from(`u:${pw}`).toString('base64')}` });

  test('one guesser is locked out, other visitors are not', async () => {
    for (let i = 0; i < 10; i++) await call(port, '/api/config', { headers: as('198.51.100.7', `guess${i}`) });
    assert.equal((await call(port, '/api/config', { headers: as('198.51.100.7', 'correct horse battery') })).status, 429);
    assert.equal((await call(port, '/api/config', { headers: as('203.0.113.9', 'correct horse battery') })).status, 200);
    // the guesser cannot escape by adding a made-up address in front of the real one
    assert.equal((await call(port, '/api/config', { headers: as('10.0.0.1, 198.51.100.7', 'correct horse battery') })).status, 429);
  });

  test('a port in the reported address, or a good login in between, does not reset the count', async () => {
    for (let i = 0; i < 5; i++) await call(port, '/api/config', { headers: as(`198.51.100.8:${5000 + i}`, `guess${i}`) });
    assert.equal((await call(port, '/api/config', { headers: as('198.51.100.8:6000', 'correct horse battery') })).status, 200);
    for (let i = 5; i < 10; i++) await call(port, '/api/config', { headers: as(`198.51.100.8:${5000 + i}`, `guess${i}`) });
    assert.equal((await call(port, '/api/config', { headers: as('198.51.100.8', 'correct horse battery') })).status, 429);
    for (let i = 0; i < 10; i++) await call(port, '/api/config', { headers: as(`[2001:db8:1:2::${i}]:443`, `guess${i}`) });
    assert.equal((await call(port, '/api/config', { headers: as('2001:db8:1:2::99', 'correct horse battery') })).status, 429);
  });
});
