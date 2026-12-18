// Small presentational pieces written as render functions.
import { h } from 'vue';
import { delta, fmtPct, VITALS_LIMITS } from '../lib.js';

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
  const n = Math.round(props.n || 0);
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
