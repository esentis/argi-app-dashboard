// SQLite storage using Node's built-in driver (Node 22.13+), so there is nothing to compile.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS daily_metrics (
  app_id TEXT NOT NULL, store TEXT NOT NULL, date TEXT NOT NULL, metric TEXT NOT NULL, value REAL NOT NULL,
  PRIMARY KEY (app_id, store, date, metric)
);
CREATE TABLE IF NOT EXISTS reviews (
  store TEXT NOT NULL, id TEXT NOT NULL, app_id TEXT NOT NULL, rating INTEGER, title TEXT, body TEXT,
  author TEXT, territory TEXT, version TEXT, created_at TEXT,
  PRIMARY KEY (store, id)
);
CREATE TABLE IF NOT EXISTS ratings (
  app_id TEXT NOT NULL, store TEXT NOT NULL, average REAL, count INTEGER, updated_at TEXT,
  PRIMARY KEY (app_id, store)
);
CREATE TABLE IF NOT EXISTS releases (
  app_id TEXT NOT NULL, store TEXT NOT NULL, track TEXT NOT NULL, version TEXT, state TEXT, updated_at TEXT,
  PRIMARY KEY (app_id, store, track)
);
CREATE TABLE IF NOT EXISTS app_info (
  app_id TEXT PRIMARY KEY, icon_url TEXT, sku TEXT
);
CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, started_at TEXT, finished_at TEXT, status TEXT, log TEXT
);
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT);
`;

export function openDb(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  try {
    fs.chmodSync(dataDir, 0o700); // the database holds the Google sign-in token
  } catch {
    // drives without permissions refuse
  }
  const db = new DatabaseSync(path.join(dataDir, 'dashboard.sqlite'));
  db.exec(SCHEMA);

  const kvGet = db.prepare('SELECT value FROM kv WHERE key = ?');
  const kvSet = db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  const metricSet = db.prepare(`INSERT INTO daily_metrics (app_id, store, date, metric, value) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(app_id, store, date, metric) DO UPDATE SET value = excluded.value`);

  return {
    raw: db,
    get(key, fallback = null) {
      const row = kvGet.get(key);
      return row ? JSON.parse(row.value) : fallback;
    },
    set(key, value) {
      kvSet.run(key, JSON.stringify(value));
    },
    setMetric(appId, store, date, metric, value) {
      if (value == null || !Number.isFinite(value)) return;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return; // garbled report row
      metricSet.run(appId, store, date, metric, value);
    },
    tx(fn) {
      db.exec('BEGIN');
      try {
        const r = fn();
        db.exec('COMMIT');
        return r;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
