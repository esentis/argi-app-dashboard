// Read-side queries the dashboard API serves.
import { daysAgo } from './util.js';

const STORES = ['apple', 'google'];
const SUM_METRICS = ['downloads', 'revenue', 'iap_units', 'uninstalls', 'updates', 'redownloads'];

const storesOf = (a) => STORES.filter((s) => (s === 'apple' ? a.appleId : a.androidPackage));

/**
 * "appId/store" for every store link in the settings. Rows stored under anything else belong to a
 * link or an app that was removed: they are kept (saving settings never deletes numbers) and not shown.
 * shortcut: an app pointed at a different store id still shows the old id's rows from before the
 * re-read window; store rows by store id if that ever matters.
 */
const links = (cfg) => new Set(cfg.apps.flatMap((a) => storesOf(a).map((s) => `${a.id}/${s}`)));

function dateRange(from, to) {
  const out = [];
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d <= end) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

function metricRows(db, from, to, appId) {
  const sql = `SELECT app_id, store, date, metric, value FROM daily_metrics WHERE date BETWEEN ? AND ?${appId ? ' AND app_id = ?' : ''}`;
  return db.raw.prepare(sql).all(...[from, to, appId].filter(Boolean));
}

function appMeta(db, cfg) {
  const info = new Map(db.raw.prepare('SELECT app_id, icon_url FROM app_info').all().map((r) => [r.app_id, r]));
  const ratings = db.raw.prepare('SELECT * FROM ratings').all();
  const rank = { live: 0, production: 0, next: 1, beta: 2, alpha: 3, internal: 4 };
  const releases = db.raw.prepare('SELECT * FROM releases').all()
    .sort((x, y) => x.store.localeCompare(y.store) || (rank[x.track] ?? 9) - (rank[y.track] ?? 9));
  return cfg.apps.map((a) => {
    const stores = storesOf(a);
    const mine = (r) => r.app_id === a.id && stores.includes(r.store);
    return {
      id: a.id,
      name: a.name,
      stores,
      appleId: a.appleId,
      androidPackage: a.androidPackage,
      iconUrl: info.get(a.id)?.icon_url || null,
      ratings: Object.fromEntries(ratings.filter(mine).map((r) => [r.store, { average: r.average, count: r.count }])),
      releases: releases.filter(mine).map(({ store, track, version, state }) => ({ store, track, version, state })),
    };
  });
}

/** The latest day any store has data for, capped at yesterday. */
function latestDay(db) {
  const row = db.raw.prepare("SELECT MAX(date) AS d FROM daily_metrics WHERE metric = 'downloads'").get();
  const yesterday = daysAgo(1);
  return row?.d && row.d < yesterday ? row.d : yesterday;
}

export function overview(db, cfg, days) {
  const end = latestDay(db);
  const endDate = new Date(`${end}T00:00:00Z`);
  const start = daysAgo(days - 1, endDate);
  const prevStart = daysAgo(days * 2 - 1, endDate);
  const prevEnd = daysAgo(days, endDate);
  const rows = metricRows(db, prevStart, end);
  const dates = dateRange(start, end);

  const blank = () => Object.fromEntries(SUM_METRICS.map((m) => [m, { apple: 0, google: 0 }]));
  const totals = { current: blank(), previous: blank() };
  const perApp = new Map(cfg.apps.map((a) => [a.id, { current: blank(), previous: blank(), series: {}, crash: null }]));
  const series = Object.fromEntries(['downloads', 'revenue'].map((m) => [m, Object.fromEntries(STORES.map((s) => [s, dates.map(() => 0)]))]));
  const idx = new Map(dates.map((d, i) => [d, i]));

  const on = links(cfg);
  for (const r of rows) {
    const app = perApp.get(r.app_id);
    if (!app || !on.has(`${r.app_id}/${r.store}`)) continue;
    const period = r.date >= start ? 'current' : r.date <= prevEnd ? 'previous' : null;
    if (SUM_METRICS.includes(r.metric) && period) {
      app[period][r.metric][r.store] += r.value;
      totals[period][r.metric][r.store] += r.value;
    }
    if (period === 'current' && series[r.metric]) {
      series[r.metric][r.store][idx.get(r.date)] += r.value;
      app.series[r.metric] ||= dates.map(() => 0);
      app.series[r.metric][idx.get(r.date)] += r.value;
    }
    if (r.metric === 'crash_rate' && (!app.crash || r.date > app.crash.date)) app.crash = { date: r.date, value: r.value };
  }

  const since = `${start}T00:00:00Z`;
  const newReviews = db.raw.prepare('SELECT app_id, store, COUNT(*) AS n FROM reviews WHERE created_at >= ? GROUP BY app_id, store').all(since)
    .filter((r) => on.has(`${r.app_id}/${r.store}`));

  return {
    range: { start, end, days, previous: { start: prevStart, end: prevEnd } },
    dates,
    totals,
    series,
    reviews: { count: newReviews.reduce((s, r) => s + r.n, 0) },
    apps: appMeta(db, cfg).map((a) => ({
      ...a,
      ...perApp.get(a.id),
      newReviews: newReviews.filter((r) => r.app_id === a.id).reduce((s, r) => s + r.n, 0),
    })),
  };
}

export function appDetail(db, cfg, appId, days) {
  const app = appMeta(db, cfg).find((a) => a.id === appId);
  if (!app) return null;
  const end = latestDay(db);
  const start = daysAgo(days - 1, new Date(`${end}T00:00:00Z`));
  const dates = dateRange(start, end);
  const idx = new Map(dates.map((d, i) => [d, i]));
  const metrics = {};
  for (const r of metricRows(db, start, end, appId)) {
    if (!app.stores.includes(r.store)) continue;
    metrics[r.metric] ||= {};
    metrics[r.metric][r.store] ||= dates.map(() => null);
    metrics[r.metric][r.store][idx.get(r.date)] = r.value;
  }
  const reviews = db.raw.prepare(`SELECT * FROM reviews WHERE app_id = ? AND store IN (${app.stores.map(() => '?').join()}) ORDER BY created_at DESC LIMIT 100`)
    .all(appId, ...app.stores);
  return { app, range: { start, end, days }, dates, metrics, reviews };
}

export function recentReviews(db, cfg, limit = 50, since = null) {
  const on = [...links(cfg)];
  const sql = `SELECT * FROM reviews WHERE app_id || '/' || store IN (${on.map(() => '?').join()}) AND created_at >= ? ORDER BY created_at DESC LIMIT ?`;
  return db.raw.prepare(sql).all(...on, since ? `${since}T00:00:00Z` : '', limit);
}

export function syncRuns(db, limit = 10) {
  return db.raw.prepare('SELECT * FROM sync_runs ORDER BY id DESC LIMIT ?').all(limit)
    .map((r) => ({ ...r, log: r.log ? JSON.parse(r.log) : [] }));
}
