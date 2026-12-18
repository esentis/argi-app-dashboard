// App Store Connect API client: auth, apps, daily sales, reviews, versions, ratings.
import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { parseTsv } from './csv.js';

const API = 'https://api.appstoreconnect.apple.com';

// Product type identifiers from Apple's sales report docs.
const DOWNLOAD_TYPES = new Set(['1', '1F', '1T', 'F1', '1E', '1EP', '1EU', '1-B', 'F1-B']);
const REDOWNLOAD_TYPES = new Set(['3', '3F', '3T', 'F3']);
const UPDATE_TYPES = new Set(['7', '7F', '7T', 'F7']);
const isIap = (t) => t.startsWith('IA') || t.startsWith('FI');

export class AppleClient {
  /** Pass privateKey (the .p8 text) or privateKeyFile (its path). */
  constructor({ issuerId, keyId, privateKeyFile, privateKey, vendorNumber }) {
    this.issuerId = issuerId;
    this.keyId = keyId;
    this.vendorNumber = vendorNumber;
    this.key = crypto.createPrivateKey(privateKey || fs.readFileSync(privateKeyFile, 'utf8'));
    this.token = null;
    this.tokenExp = 0;
  }

  jwt() {
    const now = Math.floor(Date.now() / 1000);
    if (this.token && now < this.tokenExp - 60) return this.token;
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const head = b64({ alg: 'ES256', kid: this.keyId, typ: 'JWT' });
    const body = b64({ iss: this.issuerId, iat: now, exp: now + 1200, aud: 'appstoreconnect-v1' });
    const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key: this.key, dsaEncoding: 'ieee-p1363' });
    this.token = `${head}.${body}.${sig.toString('base64url')}`;
    this.tokenExp = now + 1200;
    return this.token;
  }

  async request(path, { accept = 'application/json', allow404 = false } = {}) {
    const url = new URL(path, API);
    if (url.origin !== API) throw new Error('Apple sent a link to another site; not followed'); // the key is only ever sent to Apple
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, { headers: { Authorization: `Bearer ${this.jwt()}`, Accept: accept } });
      if (res.status === 429 && attempt < 3) {
        await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
        continue;
      }
      if (res.status === 404 && allow404) return null;
      if (!res.ok) {
        const text = await res.text();
        const err = new Error(`Apple API ${res.status} on ${path.split('?')[0]}: ${text.slice(0, 300)}`);
        err.status = res.status;
        throw err;
      }
      return accept === 'application/json' ? res.json() : Buffer.from(await res.arrayBuffer());
    }
  }

  async *paginate(path) {
    let next = path;
    while (next) {
      const page = await this.request(next);
      for (const item of page.data) yield item;
      next = page.links?.next || null;
    }
  }

  async listApps() {
    const apps = [];
    for await (const a of this.paginate('/v1/apps?limit=200&fields[apps]=name,bundleId,sku')) {
      apps.push({ id: a.id, name: a.attributes.name, bundleId: a.attributes.bundleId, sku: a.attributes.sku });
    }
    return apps;
  }

  /**
   * Daily summary sales report for one day (YYYY-MM-DD).
   * Returns null when the report is not out yet, [] when there were no sales.
   */
  async dailySales(date) {
    const q = new URLSearchParams({
      'filter[frequency]': 'DAILY',
      'filter[reportType]': 'SALES',
      'filter[reportSubType]': 'SUMMARY',
      'filter[vendorNumber]': this.vendorNumber,
      'filter[reportDate]': date,
      'filter[version]': '1_1',
    });
    try {
      const gz = await this.request(`/v1/salesReports?${q}`, { accept: 'application/a-gzip' });
      return parseTsv(zlib.gunzipSync(gz).toString('utf8'));
    } catch (e) {
      // 404 means either "no sales that day" or "not available yet".
      if (e.status === 404) return /no sales/i.test(e.message) ? [] : null;
      throw e;
    }
  }

  /** Aggregate sales rows into per-app metrics; apps = [{appleId, sku}] */
  static aggregateSales(rows, apps) {
    const byAppleId = new Map(apps.map((a) => [String(a.appleId), a]));
    const bySku = new Map(apps.filter((a) => a.sku).map((a) => [a.sku, a]));
    const out = new Map(); // appleId -> {downloads, redownloads, updates, iapUnits, proceeds: {CUR: amount}}
    for (const r of rows) {
      const app = byAppleId.get(r['Apple Identifier']) || bySku.get(r['Parent Identifier']) || bySku.get(r['SKU']);
      if (!app) continue;
      const m = out.get(app.appleId) || { downloads: 0, redownloads: 0, updates: 0, iapUnits: 0, proceeds: {} };
      const type = r['Product Type Identifier'] || '';
      const units = Number(r['Units']) || 0;
      if (DOWNLOAD_TYPES.has(type)) m.downloads += units;
      else if (REDOWNLOAD_TYPES.has(type)) m.redownloads += units;
      else if (UPDATE_TYPES.has(type)) m.updates += units;
      else if (isIap(type)) m.iapUnits += units;
      const proceeds = units * (Number(r['Developer Proceeds']) || 0);
      if (proceeds) {
        const cur = r['Currency of Proceeds'];
        m.proceeds[cur] = (m.proceeds[cur] || 0) + proceeds;
      }
      out.set(app.appleId, m);
    }
    return out;
  }

  async reviews(appId, limit = 200) {
    const page = await this.request(
      `/v1/apps/${appId}/customerReviews?sort=-createdDate&limit=${limit}`,
    );
    return page.data.map((r) => ({
      id: r.id,
      rating: r.attributes.rating,
      title: r.attributes.title || '',
      body: r.attributes.body || '',
      author: r.attributes.reviewerNickname || '',
      territory: r.attributes.territory || '',
      createdAt: r.attributes.createdDate,
    }));
  }

  async versions(appId) {
    const page = await this.request(
      `/v1/apps/${appId}/appStoreVersions?limit=10&fields[appStoreVersions]=versionString,appStoreState,appVersionState,platform,createdDate`,
    );
    return page.data.map((v) => ({
      version: v.attributes.versionString,
      state: v.attributes.appVersionState || v.attributes.appStoreState,
      platform: v.attributes.platform,
      createdAt: v.attributes.createdDate,
    }));
  }

  /** Public rating summary via the iTunes lookup API, across a list of storefronts. */
  static async ratings(appId, countries) {
    let count = 0;
    let weighted = 0;
    let icon = null;
    for (const c of countries) {
      const res = await fetch(`https://itunes.apple.com/lookup?id=${appId}&country=${c}`);
      if (!res.ok) continue;
      const json = await res.json();
      const r = json.results?.[0];
      if (!r) continue;
      icon ||= r.artworkUrl512 || r.artworkUrl100;
      const n = r.userRatingCountForCurrentVersion != null ? r.userRatingCount : r.userRatingCount;
      if (n) {
        count += n;
        weighted += n * r.averageUserRating;
      }
    }
    return { count, average: count ? weighted / count : null, icon };
  }
}
