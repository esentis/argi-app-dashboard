// Google Play client: OAuth or service-account auth, Cloud Storage report files,
// reviews, Android vitals and release tracks.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { unzipSync } from 'fflate';
import { parseCsv } from './csv.js';

export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/androidpublisher',
  'https://www.googleapis.com/auth/playdeveloperreporting',
  'https://www.googleapis.com/auth/devstorage.read_only',
];
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

/** Reads the OAuth client file Google lets you download ("installed" or "web" client). */
export function readOAuthClient(file) {
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  const c = json.installed || json.web;
  if (!c?.client_id) throw new Error(`${file} is not an OAuth client JSON file`);
  return { clientId: c.client_id, clientSecret: c.client_secret };
}

export function oauthStartUrl({ clientId }, redirectUri, state) {
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

export async function oauthExchangeCode({ clientId, clientSecret }, code, redirectUri) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code' }),
  });
  const json = await res.json();
  if (!res.ok || !json.refresh_token) throw new Error(`Google sign-in failed: ${json.error_description || json.error || 'Google sent no refresh token'}`);
  return json.refresh_token;
}

export class GoogleClient {
  /**
   * auth: { type: 'oauth', clientId, clientSecret, refreshToken }
   *    or { type: 'serviceAccount', keyFile } / { type: 'serviceAccount', key: parsedJson }
   */
  constructor(auth, { reportsBucket }) {
    this.auth = auth;
    this.bucket = reportsBucket?.replace(/^gs:\/\//, '').split('/')[0];
    this.accessToken = null;
    this.tokenExp = 0;
  }

  async token() {
    const now = Math.floor(Date.now() / 1000);
    if (this.accessToken && now < this.tokenExp - 60) return this.accessToken;
    let body;
    if (this.auth.type === 'serviceAccount') {
      const key = this.auth.key || JSON.parse(fs.readFileSync(this.auth.keyFile, 'utf8'));
      const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
      const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
        iss: key.client_email, scope: GOOGLE_SCOPES.join(' '), aud: TOKEN_URL, iat: now, exp: now + 3600,
      })}`;
      const sig = crypto.sign('sha256', Buffer.from(unsigned), key.private_key).toString('base64url');
      body = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` });
    } else {
      if (!this.auth.refreshToken) throw new Error('Google is not connected yet: click "Connect Google" in the dashboard');
      body = new URLSearchParams({
        grant_type: 'refresh_token', refresh_token: this.auth.refreshToken,
        client_id: this.auth.clientId, client_secret: this.auth.clientSecret,
      });
    }
    const res = await fetch(TOKEN_URL, { method: 'POST', body });
    const json = await res.json();
    if (!res.ok) throw new Error(`Google auth failed: ${json.error_description || json.error || res.status}`);
    this.accessToken = json.access_token;
    this.tokenExp = now + (json.expires_in || 3600);
    return this.accessToken;
  }

  async request(url, { method = 'GET', body, raw = false, allow404 = false } = {}) {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${await this.token()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
        continue;
      }
      if (res.status === 404 && allow404) return null;
      if (!res.ok) {
        const text = await res.text();
        const err = new Error(`Google API ${res.status} on ${new URL(url).pathname}: ${text.slice(0, 300)}`);
        err.status = res.status;
        throw err;
      }
      if (raw) return Buffer.from(await res.arrayBuffer());
      const text = await res.text();
      return text ? JSON.parse(text) : {};
    }
  }

  // ---- Cloud Storage report files -------------------------------------------------

  async listReportFiles(prefix) {
    const names = [];
    let pageToken;
    do {
      const q = new URLSearchParams({ prefix, fields: 'items(name,updated),nextPageToken' });
      if (pageToken) q.set('pageToken', pageToken);
      const json = await this.request(`https://storage.googleapis.com/storage/v1/b/${this.bucket}/o?${q}`);
      for (const it of json.items || []) names.push(it);
      pageToken = json.nextPageToken;
    } while (pageToken);
    return names;
  }

  async downloadReportFile(name) {
    return this.request(
      `https://storage.googleapis.com/storage/v1/b/${this.bucket}/o/${encodeURIComponent(name)}?alt=media`,
      { raw: true, allow404: true },
    );
  }

  /** Monthly overview CSV (installs, ratings, crashes) parsed into rows. month = 'YYYYMM'. */
  async statsOverview(kind, pkg, month) {
    const buf = await this.downloadReportFile(`stats/${kind}/${kind}_${pkg}_${month}_overview.csv`);
    return buf ? parseCsv(buf) : null;
  }

  /** Monthly sales report (zip with one CSV). month = 'YYYYMM'. */
  async salesReport(month) {
    const buf = await this.downloadReportFile(`sales/salesreport_${month}.zip`);
    if (!buf) return null;
    const files = unzipSync(new Uint8Array(buf));
    const csv = Object.entries(files).find(([n]) => n.endsWith('.csv'));
    return csv ? parseCsv(Buffer.from(csv[1])) : [];
  }

  /** Monthly review export from the bucket: keeps reviews older than the API's 7-day window. */
  async reviewExport(pkg, month) {
    const buf = await this.downloadReportFile(`reviews/reviews_${pkg}_${month}.csv`);
    if (!buf) return [];
    return parseCsv(buf).filter((r) => r['Review Text'] || r['Star Rating']).map((r) => {
      const link = r['Review Link'] || '';
      const id = link.match(/reviewId=([^&]+)/)?.[1]
        || crypto.createHash('sha1').update(`${r['Review Submit Millis Since Epoch']}|${r['Review Text']}`).digest('hex');
      return {
        id,
        rating: Number(r['Star Rating']) || null,
        title: r['Review Title'] || '',
        body: r['Review Text'] || '',
        author: '',
        territory: r['Reviewer Language'] || '',
        createdAt: r['Review Last Update Date and Time'] || r['Review Submit Date and Time'],
        version: r['App Version Name'] || '',
      };
    });
  }

  // ---- Android Publisher: reviews and release tracks ------------------------------

  async reviews(pkg) {
    const out = [];
    let token;
    do {
      const q = new URLSearchParams({ maxResults: '100' });
      if (token) q.set('token', token);
      const json = await this.request(`https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${pkg}/reviews?${q}`);
      for (const r of json.reviews || []) {
        const c = r.comments?.find((x) => x.userComment)?.userComment;
        if (!c) continue;
        out.push({
          id: r.reviewId,
          rating: c.starRating,
          title: '',
          body: c.text?.trim() || '',
          author: r.authorName || '',
          territory: c.reviewerLanguage || '',
          createdAt: new Date(Number(c.lastModified?.seconds || 0) * 1000).toISOString(),
          version: c.appVersionName || '',
        });
      }
      token = json.tokenPagination?.nextPageToken;
    } while (token);
    return out;
  }

  /** Release tracks and the store-listing icon, read from one throwaway edit: { tracks, icon }. */
  async tracks(pkg) {
    const base = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${pkg}/edits`;
    const edit = await this.request(base, { method: 'POST', body: {} });
    try {
      const json = await this.request(`${base}/${edit.id}/tracks`);
      const tracks = (json.tracks || []).flatMap((t) => {
        const rel = (t.releases || [])[0];
        if (!rel) return []; // empty testing tracks are noise
        // Play's default release name is "versionCode (versionName)"; keep only the version name, as the App Store shows it.
        const version = /^\d+ \((.+)\)$/.exec(rel.name || '')?.[1] || rel.name || (rel.versionCodes || []).join(',');
        return [{ track: t.track, version, state: rel.status || '' }];
      });
      let icon = null;
      try {
        const lang = (await this.request(`${base}/${edit.id}/listings`)).listings?.[0]?.language;
        const url = lang && (await this.request(`${base}/${edit.id}/listings/${lang}/icon`)).images?.[0]?.url;
        if (url) icon = `${url}=s256`; // Google image URLs take a size suffix
      } catch {
        // no listing yet: the dashboard shows the app's initial instead
      }
      return { tracks, icon };
    } finally {
      await this.request(`${base}/${edit.id}`, { method: 'DELETE' }).catch(() => {});
    }
  }

  // ---- Play Developer Reporting: app list, crash and ANR rates --------------------

  /** Every app this account can see in Play Console: [{ packageName, displayName }]. */
  async listApps() {
    const apps = [];
    let pageToken;
    do {
      const q = new URLSearchParams({ pageSize: '1000' });
      if (pageToken) q.set('pageToken', pageToken);
      const json = await this.request(`https://playdeveloperreporting.googleapis.com/v1beta1/apps:search?${q}`);
      for (const a of json.apps || []) apps.push({ packageName: a.packageName, displayName: a.displayName || a.packageName });
      pageToken = json.nextPageToken;
    } while (pageToken);
    return apps;
  }

  async vitals(pkg, metricSet, metrics, startDate, endDate) {
    const d = (s) => {
      const [year, month, day] = s.split('-').map(Number);
      return { year, month, day, timeZone: { id: 'America/Los_Angeles' } };
    };
    const json = await this.request(
      `https://playdeveloperreporting.googleapis.com/v1beta1/apps/${pkg}/${metricSet}:query`,
      {
        method: 'POST',
        body: { timelineSpec: { aggregationPeriod: 'DAILY', startTime: d(startDate), endTime: d(endDate) }, metrics, pageSize: 1000 },
      },
    );
    return (json.rows || []).map((r) => {
      const st = r.startTime;
      const date = `${st.year}-${String(st.month).padStart(2, '0')}-${String(st.day).padStart(2, '0')}`;
      const values = {};
      for (const m of r.metrics || []) values[m.metric] = Number(m.decimalValue?.value ?? NaN);
      return { date, ...values };
    });
  }

  /** Latest day the vitals metric set has data for (YYYY-MM-DD) or null. */
  async vitalsFreshness(pkg, metricSet) {
    const json = await this.request(`https://playdeveloperreporting.googleapis.com/v1beta1/apps/${pkg}/${metricSet}`);
    const daily = json.freshnessInfo?.freshnesses?.find((f) => f.aggregationPeriod === 'DAILY');
    const e = daily?.latestEndTime;
    if (!e) return null;
    const end = new Date(Date.UTC(e.year, e.month - 1, e.day));
    end.setUTCDate(end.getUTCDate() - 1); // end time is exclusive
    return end.toISOString().slice(0, 10);
  }
}
