export const isoDay = (d) => d.toISOString().slice(0, 10);

export function daysAgo(n, from = new Date()) {
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - n);
  return isoDay(d);
}

/** 'YYYYMM' strings from the month of `fromDay` up to the current month. */
export function monthsSince(fromDay) {
  const out = [];
  const d = new Date(`${fromDay.slice(0, 7)}-01T00:00:00Z`);
  const now = new Date();
  while (d <= now) {
    out.push(`${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return out;
}

/** Runs fn over items with at most `limit` in flight. */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

/** Finds a column by trying several header names, ignoring case. */
export function pick(row, ...names) {
  const keys = Object.keys(row);
  for (const n of names) {
    const k = keys.find((key) => key.toLowerCase() === n.toLowerCase());
    if (k !== undefined && row[k] !== '' && row[k] !== 'NA') return row[k];
  }
  return undefined;
}

export const num = (v) => (v === undefined || v === null || v === '' ? null : Number(String(v).replace(/,/g, '')));
