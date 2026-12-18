// Pulls data from both stores into SQLite. Each source fails on its own, so one
// broken credential never blocks the rest of the dashboard.
import { AppleClient } from './apple.js';
import { Currency } from './currency.js';
import { daysAgo, mapLimit, monthsSince, num, pick } from './util.js';

let running = null;
let queued = null;
let queuedFull = false;

export function syncInProgress() {
  return Boolean(running);
}

/** One sync at a time; a request made during a sync runs once more right after it. */
export function runSync(ctx, opts = {}) {
  if (running) {
    queuedFull ||= Boolean(opts.full); // any caller asking for a full re-read gets one
    queued ||= running.catch(() => {}).then(() => {
      const full = queuedFull;
      queued = null;
      queuedFull = false;
      return runSync(ctx, { ...opts, full });
    });
    return queued;
  }
  running = doSync(ctx, opts).finally(() => { running = null; });
  return running;
}

async function doSync(ctx, { full = false } = {}) {
  const { cfg, db } = ctx;
  const log = [];
  const say = (level, source, message) => {
    log.push({ level, source, message, at: new Date().toISOString() });
    console.log(`[sync] ${level.padEnd(5)} ${source}: ${message}`);
  };
  const started = new Date().toISOString();
  const runId = db.raw.prepare('INSERT INTO sync_runs (started_at, status) VALUES (?, ?)').run(started, 'running').lastInsertRowid;
  const fx = new Currency(db, cfg.currency);
  const from = daysAgo(cfg.sync.backfillDays);
  await fx.prefetch(from, daysAgo(0)).catch(() => {});

  const steps = [];
  if (ctx.apple) steps.push(['apple', () => syncApple(ctx, fx, from, full, say)]);
  else say('info', 'apple', 'not configured, skipped');
  const google = ctx.getGoogle?.();
  if (google) steps.push(['google', () => syncGoogle({ ...ctx, google }, fx, from, full, say)]);
  else say('info', 'google', cfg.google ? 'not connected yet, skipped' : 'not configured, skipped');

  for (const [source, step] of steps) {
    try {
      await step();
    } catch (e) {
      say('error', source, e.message);
    }
  }
  if (fx.missing.size) say('warn', 'currency', `no exchange rate for ${[...fx.missing].join(', ')}; those amounts are left out`);

  const errors = log.filter((l) => l.level === 'error').length;
  const status = errors === 0 ? 'ok' : errors < log.length ? 'partial' : 'failed';
  db.raw.prepare('UPDATE sync_runs SET finished_at = ?, status = ?, log = ? WHERE id = ?')
    .run(new Date().toISOString(), status, JSON.stringify(log), runId);
  return { status, log };
}

// ---------------------------------------------------------------------------------
// Apple

async function syncApple({ cfg, db, apple }, fx, from, full, say) {
  const apps = cfg.apps.filter((a) => a.appleId);
  if (!apps.length) return say('info', 'apple', 'no apps with an appleId in config');

  // SKUs link in-app purchase rows to their parent app.
  const remote = await apple.listApps();
  const skuById = new Map(remote.map((r) => [r.id, r.sku]));
  const appRefs = apps.map((a) => ({ ...a, sku: skuById.get(a.appleId) }));
  for (const a of appRefs) {
    db.raw.prepare('INSERT INTO app_info (app_id, sku) VALUES (?, ?) ON CONFLICT(app_id) DO UPDATE SET sku = excluded.sku')
      .run(a.id, a.sku || null);
  }

  // Daily sales reports: one file per day for the whole account.
  const done = new Set(full ? [] : db.get('apple.salesDays', []));
  const days = [];
  for (let i = 1; ; i++) {
    const d = daysAgo(i);
    if (d < from) break;
    if (i <= 4 || !done.has(d)) days.push(d); // the latest days are re-read in case they changed
  }
  let fetched = 0;
  await mapLimit(days, 4, async (day) => {
    const rows = await apple.dailySales(day);
    if (rows === null) return; // not published yet
    const agg = AppleClient.aggregateSales(rows, appRefs);
    const values = [];
    for (const a of appRefs) {
      const m = agg.get(a.appleId) || { downloads: 0, redownloads: 0, updates: 0, iapUnits: 0, proceeds: {} };
      values.push([a.id, m, await fx.toBase(m.proceeds, day)]);
    }
    db.tx(() => {
      for (const [id, m, revenue] of values) {
        db.setMetric(id, 'apple', day, 'downloads', m.downloads);
        db.setMetric(id, 'apple', day, 'redownloads', m.redownloads);
        db.setMetric(id, 'apple', day, 'updates', m.updates);
        db.setMetric(id, 'apple', day, 'iap_units', m.iapUnits);
        db.setMetric(id, 'apple', day, 'revenue', revenue);
      }
    });
    done.add(day);
    fetched++;
  });
  db.set('apple.salesDays', [...done].filter((d) => d >= from).sort());
  say('info', 'apple', `sales: ${fetched} day reports read`);

  // Per-app details.
  for (const a of appRefs) {
    try {
      const reviews = await apple.reviews(a.appleId);
      saveReviews(db, 'apple', a.id, reviews);
      const versions = (await apple.versions(a.appleId)).sort((x, y) => y.createdAt.localeCompare(x.createdAt));
      const live = versions.find((v) => v.state === 'READY_FOR_DISTRIBUTION' || v.state === 'READY_FOR_SALE');
      const pending = versions.find((v) => v !== live && (!live || v.createdAt > live.createdAt));
      saveRelease(db, a.id, 'apple', 'live', live);
      saveRelease(db, a.id, 'apple', 'next', pending);
      const rating = await AppleClient.ratings(a.appleId, cfg.apple.ratingCountries);
      saveRating(db, a.id, 'apple', rating.average, rating.count);
      if (rating.icon) db.raw.prepare('UPDATE app_info SET icon_url = ? WHERE app_id = ?').run(rating.icon, a.id);
      say('info', 'apple', `${a.name}: ${reviews.length} reviews, live ${live?.version || '-'}`);
    } catch (e) {
      say('error', 'apple', `${a.name}: ${e.message}`);
    }
  }
}

// ---------------------------------------------------------------------------------
// Google

async function syncGoogle({ cfg, db, google }, fx, from, full, say) {
  const apps = cfg.apps.filter((a) => a.androidPackage);
  if (!apps.length) return say('info', 'google', 'no apps with an androidPackage in config');
  const months = monthsSince(from);
  const doneMonths = new Set(full ? [] : db.get('google.doneMonths', []));
  const recent = new Set(months.slice(-2)); // current and previous month keep changing
  const todo = months.filter((m) => recent.has(m) || !doneMonths.has(m));

  if (google.bucket) {
    let allRead = true;
    for (const a of apps) {
      try {
        let days = 0;
        for (const month of todo) {
          const installs = await google.statsOverview('installs', a.androidPackage, month);
          const ratings = await google.statsOverview('ratings', a.androidPackage, month);
          db.tx(() => {
            for (const r of installs || []) {
              const day = pick(r, 'Date');
              if (!day || day < from) continue;
              days++;
              db.setMetric(a.id, 'google', day, 'downloads', num(pick(r, 'Daily User Installs', 'Install events', 'Daily Device Installs')) ?? 0);
              db.setMetric(a.id, 'google', day, 'uninstalls', num(pick(r, 'Daily User Uninstalls', 'Uninstall events', 'Daily Device Uninstalls')));
              db.setMetric(a.id, 'google', day, 'updates', num(pick(r, 'Update events', 'Daily Device Upgrades')));
              db.setMetric(a.id, 'google', day, 'active_devices', num(pick(r, 'Active Device Installs', 'Total User Installs')));
            }
            let lastTotal = null;
            for (const r of ratings || []) {
              const day = pick(r, 'Date');
              if (!day) continue;
              const daily = num(pick(r, 'Daily Average Rating'));
              if (daily) db.setMetric(a.id, 'google', day, 'rating_daily', daily); // 0.0 means "no ratings that day"
              lastTotal = num(pick(r, 'Total Average Rating')) ?? lastTotal;
            }
            if (lastTotal) saveRating(db, a.id, 'google', lastTotal, null);
          });
          saveReviews(db, 'google', a.id, await google.reviewExport(a.androidPackage, month));
        }
        say('info', 'google', `${a.name}: ${days} days of installs`);
      } catch (e) {
        allRead = false;
        say('error', 'google', `${a.name} reports: ${e.message}`);
      }
    }

    // Sales report: one zip per month for the whole account.
    try {
      const byPkg = new Map(apps.map((a) => [a.androidPackage, a]));
      let orders = 0;
      for (const month of todo) {
        const rows = await google.salesReport(month);
        if (!rows) continue;
        const sums = new Map(); // `${appId}|${day}` -> { units, amounts: {CUR: n} }
        for (const r of rows) {
          const app = byPkg.get(pick(r, 'Product ID', 'Package ID'));
          const day = pick(r, 'Order Charged Date', 'Transaction Date');
          if (!app || !day) continue;
          const status = pick(r, 'Financial Status') || '';
          const sign = /refund/i.test(status) ? -1 : 1;
          const price = Math.abs(num(pick(r, 'Item Price', 'Charged Amount')) || 0) * sign;
          const cur = pick(r, 'Currency of Sale', 'Buyer Currency');
          const key = `${app.id}|${day}`;
          const s = sums.get(key) || { units: 0, amounts: {} };
          s.units += sign;
          s.amounts[cur] = (s.amounts[cur] || 0) + price * (1 - cfg.google.feeRate);
          sums.set(key, s);
          orders++;
        }
        // Zero-fill the month so days without sales show as 0, not as gaps.
        const monthDays = [];
        const d = new Date(`${month.slice(0, 4)}-${month.slice(4)}-01T00:00:00Z`);
        while (d.getUTCMonth() + 1 === Number(month.slice(4)) && d <= new Date()) {
          monthDays.push(d.toISOString().slice(0, 10));
          d.setUTCDate(d.getUTCDate() + 1);
        }
        const values = [];
        for (const a of apps) {
          for (const day of monthDays) {
            if (day < from) continue;
            const s = sums.get(`${a.id}|${day}`) || { units: 0, amounts: {} };
            values.push([a.id, day, s.units, await fx.toBase(s.amounts, day)]);
          }
        }
        db.tx(() => {
          for (const [id, day, units, revenue] of values) {
            db.setMetric(id, 'google', day, 'iap_units', units);
            db.setMetric(id, 'google', day, 'revenue', revenue);
          }
        });
      }
      say('info', 'google', `sales: ${orders} orders read`);
    } catch (e) {
      allRead = false;
      say('error', 'google', `sales report: ${e.message}`);
    }
    // After any failure nothing is marked as read, so the next sync tries the older months again
    // (a new service account can be refused for its first 24 hours).
    if (allRead) db.set('google.doneMonths', [...new Set([...doneMonths, ...todo.filter((m) => !recent.has(m))])]);
  } else {
    say('warn', 'google', 'reportsBucket not set: installs, ratings and revenue skipped');
  }

  for (const a of apps) {
    const pkg = a.androidPackage;
    const parts = [];
    try {
      const reviews = await google.reviews(pkg);
      saveReviews(db, 'google', a.id, reviews);
      parts.push(`${reviews.length} reviews`);
    } catch (e) {
      say('error', 'google', `${a.name} reviews: ${e.message}`);
    }
    try {
      const { tracks, icon } = await google.tracks(pkg);
      // The App Store icon wins; the Play icon covers apps not (yet) live on the App Store.
      if (icon) {
        db.raw.prepare('INSERT INTO app_info (app_id, icon_url) VALUES (?, ?) ON CONFLICT(app_id) DO UPDATE SET icon_url = COALESCE(app_info.icon_url, excluded.icon_url)').run(a.id, icon);
      }
      db.raw.prepare("DELETE FROM releases WHERE app_id = ? AND store = 'google'").run(a.id);
      for (const t of tracks) saveRelease(db, a.id, 'google', t.track, t);
      parts.push(`${tracks.length} tracks`);
    } catch (e) {
      say('error', 'google', `${a.name} releases: ${e.message}`);
    }
    try {
      for (const [set, metrics, name] of [
        ['crashRateMetricSet', ['crashRate', 'userPerceivedCrashRate'], 'crash_rate'],
        ['anrRateMetricSet', ['anrRate', 'userPerceivedAnrRate'], 'anr_rate'],
      ]) {
        const end = await google.vitalsFreshness(pkg, set);
        if (!end) continue;
        const start = [daysAgo(30), from].sort().at(-1);
        const rows = await google.vitals(pkg, set, metrics, start, end);
        db.tx(() => {
          for (const r of rows) db.setMetric(a.id, 'google', r.date, name, r[metrics[0]]);
        });
      }
      parts.push('vitals');
    } catch (e) {
      say('warn', 'google', `${a.name} vitals: ${e.message}`);
    }
    if (parts.length) say('info', 'google', `${a.name}: ${parts.join(', ')}`);
  }
}

// ---------------------------------------------------------------------------------

export function saveReviews(db, store, appId, reviews) {
  const stmt = db.raw.prepare(`INSERT INTO reviews (store, id, app_id, rating, title, body, author, territory, version, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(store, id) DO UPDATE SET app_id = excluded.app_id, rating = excluded.rating, title = excluded.title, body = excluded.body, created_at = excluded.created_at`);
  db.tx(() => {
    for (const r of reviews) {
      // A rating outside 1-5 would break the star display; a huge one cannot even be read back.
      const rating = Number.isInteger(r.rating) && r.rating >= 1 && r.rating <= 5 ? r.rating : null;
      stmt.run(store, r.id, appId, rating, r.title, r.body, r.author, r.territory, r.version || '', r.createdAt);
    }
  });
}

function saveRelease(db, appId, store, track, v) {
  if (!v) {
    db.raw.prepare('DELETE FROM releases WHERE app_id = ? AND store = ? AND track = ?').run(appId, store, track);
    return;
  }
  db.raw.prepare(`INSERT INTO releases (app_id, store, track, version, state, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(app_id, store, track) DO UPDATE SET version = excluded.version, state = excluded.state, updated_at = excluded.updated_at`)
    .run(appId, store, track, v.version || '', v.state || '', new Date().toISOString());
}

export function saveRating(db, appId, store, average, count) {
  if (!(average >= 0 && average <= 5)) average = null;
  if (!Number.isSafeInteger(count) || count < 0) count = null;
  db.raw.prepare(`INSERT INTO ratings (app_id, store, average, count, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(app_id, store) DO UPDATE SET average = excluded.average, count = excluded.count, updated_at = excluded.updated_at`)
    .run(appId, store, average, count, new Date().toISOString());
}
