// Small presentational pieces written as render functions.
import { h } from 'vue';
import { delta, fmtPct, STORES, VITALS_LIMITS } from '../lib.js';

/** Signed change vs the previous period, coloured by whether up is good. */
export const Delta = (props) => {
  const d = delta(props.cur, props.prev);
  if (!d) return h('span', { class: 'delta flat' }, 'no change');
  if (d.pct === null) return h('span', { class: 'delta good' }, 'new');
  const good = (d.dir === 'up') === (props.upIsGood !== false);
  const cls = d.dir === 'flat' ? 'flat' : good ? 'good' : 'bad';
  const arrow = d.dir === 'up' ? '▲' : d.dir === 'down' ? '▼' : '';
  return h('span', { class: `delta ${cls}`, title: 'Change vs the previous period of the same length' },
    `${arrow} ${Math.abs(d.pct * 100).toFixed(Math.abs(d.pct) < 0.1 ? 1 : 0)}%`);
};
Delta.props = ['cur', 'prev', 'upIsGood'];

export const Stars = (props) => {
  const n = Math.min(5, Math.max(0, Math.round(props.n || 0))); // a rating outside 0-5 must not break the page
  return h('span', { class: 'stars', 'aria-label': `${n} out of 5 stars` }, [
    '★'.repeat(n), h('span', { class: 'off' }, '★'.repeat(5 - n)),
  ]);
};
Stars.props = ['n'];

export const AppIcon = (props) => (props.app.iconUrl
  ? h('img', { class: ['icon', props.size], src: props.app.iconUrl, alt: '' })
  : h('span', { class: ['icon', props.size], 'aria-hidden': 'true' }, props.app.name.slice(0, 1)));
AppIcon.props = ['app', 'size'];

/** Status = icon + label, never colour alone. */
export const VitalsStatus = (props) => {
  if (props.value == null) return h('span', { class: 'muted' }, '–');
  const bad = props.value >= VITALS_LIMITS[props.metric || 'crash_rate'];
  const icon = bad
    ? h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', 'aria-hidden': 'true' }, [
      h('path', { d: 'M8 1.5 15 14H1z', fill: 'var(--critical)' }),
      h('path', { d: 'M8 6v3.5M8 11.5v.5', stroke: '#fff', 'stroke-width': 1.6, 'stroke-linecap': 'round' })])
    : h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', 'aria-hidden': 'true' }, [
      h('circle', { cx: 8, cy: 8, r: 7, fill: 'var(--good)' }),
      h('path', { d: 'm4.8 8.2 2.2 2.2 4.2-4.4', stroke: '#fff', 'stroke-width': 1.8, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })]);
  return h('span', { class: 'status' }, [icon, `${fmtPct(props.value)} ${bad ? 'high' : 'ok'}`]);
};
VitalsStatus.props = ['value', 'metric'];

/** Tiny trend line in the de-emphasis colour; the latest point in the accent. */
export const Sparkline = (props) => {
  const v = props.values || [];
  const w = 96;
  const hgt = 28;
  if (!v.length || !v.some((x) => x)) return h('svg', { width: w, height: hgt, 'aria-hidden': 'true' }, [
    h('line', { x1: 0, x2: w, y1: hgt - 2, y2: hgt - 2, stroke: 'var(--grid)', 'stroke-width': 1 })]);
  const max = Math.max(...v, 1);
  const pts = v.map((x, i) => [(i / Math.max(v.length - 1, 1)) * (w - 6) + 3, hgt - 3 - (x / max) * (hgt - 6)]);
  const last = pts.at(-1);
  return h('svg', { width: w, height: hgt, 'aria-hidden': 'true' }, [
    h('polyline', { points: pts.map((p) => p.join(',')).join(' '), fill: 'none', stroke: 'var(--ink-2)', 'stroke-width': 1.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', opacity: 0.7 }),
    h('circle', { cx: last[0], cy: last[1], r: 3, fill: 'var(--accent)', stroke: 'var(--surface)', 'stroke-width': 1.5 }),
  ]);
};
Sparkline.props = ['values'];

// Store marks in the store's series colour (style.css), so they also key the charts.
const STORE_PATHS = {
  apple: [h('path', { d: 'M16.37 12.62c-.02-2.33 1.9-3.45 1.99-3.5-1.08-1.59-2.77-1.8-3.37-1.83-1.43-.15-2.8.85-3.53.85-.73 0-1.85-.83-3.04-.8-1.56.02-3 .91-3.81 2.31-1.62 2.82-.41 7 1.17 9.29.77 1.12 1.69 2.38 2.9 2.33 1.16-.05 1.6-.75 3.01-.75 1.4 0 1.8.75 3.03.73 1.25-.02 2.04-1.14 2.81-2.26.88-1.3 1.25-2.55 1.27-2.62-.03-.01-2.43-.93-2.43-3.75zM14.07 5.78c.64-.78 1.07-1.85.95-2.93-.92.04-2.03.61-2.69 1.38-.59.68-1.11 1.78-.97 2.83 1.03.08 2.07-.52 2.71-1.28z' })],
  google: [
    h('path', { d: 'M1.5 19.5a10.5 10.5 0 0 1 21 0zM7.6 13.4a1.35 1.35 0 1 0 0 2.7 1.35 1.35 0 0 0 0-2.7zm8.8 0a1.35 1.35 0 1 0 0 2.7 1.35 1.35 0 0 0 0-2.7z', 'fill-rule': 'evenodd' }),
    h('path', { d: 'M6.3 10.9 4.2 7.3M17.7 10.9l2.1-3.6', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round' }),
  ],
};
/** App Store / Google Play mark. Pass decorative when the store's name is written next to it. */
export const StoreIcon = (props) => h('svg', {
  class: ['store-icon', props.store],
  viewBox: '0 0 24 24',
  fill: 'currentColor',
  ...(props.decorative ? { 'aria-hidden': 'true' } : { role: 'img', 'aria-label': STORES[props.store]?.label }),
}, [...(props.decorative ? [] : [h('title', STORES[props.store]?.label)]), ...(STORE_PATHS[props.store] || [])]);
StoreIcon.props = { store: String, decorative: Boolean };
