// Shared state, API calls and formatting helpers.
import { reactive } from 'vue';

export const state = reactive({
  config: null,
  days: Number(localStorage.getItem('days')) || 30,
  theme: localStorage.getItem('theme') || 'system', // 'system' | 'light' | 'dark'
  dark: false,
});

const systemDark = matchMedia('(prefers-color-scheme: dark)');

/** Picks the theme, remembers it in this browser and recolours the page (charts redraw on state.dark). */
export function setTheme(theme = state.theme) {
  state.theme = theme;
  if (theme === 'system') localStorage.removeItem('theme');
  else localStorage.setItem('theme', theme);
  const dark = theme === 'dark' || (theme === 'system' && systemDark.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  state.dark = dark;
}
setTheme();
systemDark.addEventListener('change', () => setTheme());

export async function api(path, opts) {
  // Every change says it is JSON: that is how the server tells this page from a form on another site.
  const res = await fetch(path, opts?.method ? { ...opts, headers: { 'Content-Type': 'application/json', ...opts.headers } } : opts);
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `${res.status} ${res.statusText}`);
  return res.json();
}

export const STORES = {
  apple: { label: 'App Store' },
  google: { label: 'Google Play' },
};

/** Reads a CSS custom property so charts follow the light/dark tokens. */
export const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat();

export function fmtNum(n) {
  if (n == null || Number.isNaN(n)) return '–';
  return Math.abs(n) >= 10000 ? compact.format(n) : whole.format(Math.round(n));
}

export function fmtMoney(n, currency = state.config?.currency || 'EUR') {
  if (n == null || Number.isNaN(n)) return '–';
  return new Intl.NumberFormat(undefined, {
    style: 'currency', currency, notation: Math.abs(n) >= 10000 ? 'compact' : 'standard',
    maximumFractionDigits: Math.abs(n) >= 100 ? 0 : 2,
  }).format(n);
}

export const fmtRating = (n) => (n == null ? '–' : n.toFixed(2));
export const fmtPct = (n, digits = 2) => (n == null ? '–' : `${(n * 100).toFixed(digits)}%`);

export function fmtDate(iso, opts = { day: 'numeric', month: 'short' }) {
  if (!iso) return '–';
  return new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString(undefined, opts);
}

/** Change vs the previous period: { pct, dir } or null when there is no baseline. */
export function delta(cur, prev) {
  if (!prev) return cur ? { pct: null, dir: 'up' } : null;
  const pct = (cur - prev) / prev;
  return { pct, dir: pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat' };
}

/** "author · language/country · date · version", skipping empty parts. */
export function reviewMeta(r) {
  return [r.author, r.territory, fmtDate(r.created_at, { day: 'numeric', month: 'short', year: 'numeric' }), r.version && `v${r.version}`]
    .filter(Boolean).join(' · ');
}

export const sumStores = (m) => (m ? (m.apple || 0) + (m.google || 0) : 0);

// Google Play's "bad behaviour" thresholds for user-perceived crash and ANR rates.
export const VITALS_LIMITS = { crash_rate: 0.0109, anr_rate: 0.0047 };

export function friendlyState(s = '') {
  const map = {
    READY_FOR_DISTRIBUTION: 'Live', READY_FOR_SALE: 'Live', PREPARE_FOR_SUBMISSION: 'Draft',
    WAITING_FOR_REVIEW: 'Waiting for review', IN_REVIEW: 'In review', PENDING_DEVELOPER_RELEASE: 'Ready to release',
    REJECTED: 'Rejected', DEVELOPER_REJECTED: 'Withdrawn', PROCESSING_FOR_DISTRIBUTION: 'Processing',
    completed: 'Live', inProgress: 'Rolling out', halted: 'Halted', draft: 'Draft', none: 'Empty',
  };
  return map[s] || s.replace(/_/g, ' ').toLowerCase();
}
