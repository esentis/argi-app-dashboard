// Converts store proceeds into one currency using daily ECB rates from frankfurter.dev (free, no key).
export class Currency {
  constructor(db, base) {
    this.db = db;
    this.base = base.toUpperCase();
    this.cache = db.get('fx', {}); // { 'YYYY-MM-DD': { USD: 1.05, ... } } rates per 1 base unit
    this.missing = new Set();
  }

  /** Loads a whole date range in one request (weekends fall back to the Friday rate). */
  async prefetch(from, to) {
    const res = await fetch(`https://api.frankfurter.dev/v1/${from}..${to}?base=${this.base}`);
    if (!res.ok) return;
    const json = await res.json();
    for (const [d, rates] of Object.entries(json.rates || {})) this.cache[d] = { ...rates, [this.base]: 1 };
    this.db.set('fx', this.cache);
  }

  async rates(date) {
    if (this.cache[date]) return this.cache[date];
    for (let i = 1; i <= 5; i++) {
      const d = new Date(`${date}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - i);
      const prev = this.cache[d.toISOString().slice(0, 10)];
      if (prev) return prev;
    }
    const res = await fetch(`https://api.frankfurter.dev/v1/${date}?base=${this.base}`);
    if (!res.ok) throw new Error(`Exchange rates unavailable for ${date} (${res.status})`);
    const json = await res.json();
    const rates = { ...json.rates, [this.base]: 1 };
    this.cache[date] = rates;
    this.db.set('fx', this.cache);
    return rates;
  }

  /** Today's rates from open.er-api.com for currencies the ECB doesn't publish (COP, SAR, …). */
  async fallback() {
    this.fallbackRates ||= fetch(`https://open.er-api.com/v6/latest/${this.base}`)
      .then((r) => (r.ok ? r.json() : {}))
      .then((j) => j.rates || {})
      .catch(() => ({}));
    return this.fallbackRates;
  }

  /** amounts ={ USD: 1.2, EUR: 3 } -> total in base currency */
  async toBase(amounts, date) {
    const entries = Object.entries(amounts).filter(([, v]) => v);
    if (!entries.length) return 0;
    const rates = await this.rates(date);
    let total = 0;
    for (const [cur, v] of entries) {
      const code = cur?.toUpperCase();
      const r = rates[code] || (await this.fallback())[code];
      if (r) total += v / r;
      else this.missing.add(cur);
    }
    return Math.round(total * 100) / 100;
  }
}
