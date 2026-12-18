<script setup>
import { computed, ref, watch } from 'vue';
import { AppIcon, Delta, Stars, StoreIcon } from '../components/Bits.js';
import StoreBars from '../components/StoreBars.vue';
import { api, fmtDate, fmtMoney, fmtNum, fmtRating, reviewMeta, state, STORES, sumStores } from '../lib.js';

const props = defineProps({ metric: { type: String, required: true } });
const data = ref(null);
const reviews = ref([]);
const loading = ref(false);
const error = ref('');

const META = {
  downloads: { title: 'Downloads', sub: 'First-time installs per app and store.' },
  revenue: { title: 'Revenue', sub: () => `After store fees, in ${state.config.currency}.` },
  rating: { title: 'Average rating', sub: 'Each app’s current rating in each store, over all time. The headline number is the plain average of these.' },
  reviews: { title: 'New reviews', sub: 'Reviews written in this period, per app and store.' },
};
const meta = computed(() => META[props.metric] || META.downloads);
const metricKey = computed(() => (META[props.metric] ? props.metric : 'downloads'));

async function load() {
  loading.value = true;
  try {
    data.value = await api(`/api/overview?days=${state.days}`);
    if (metricKey.value === 'reviews') reviews.value = await api(`/api/reviews?since=${data.value.range.start}`);
    error.value = '';
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
watch(() => [state.days, props.metric], load, { immediate: true });
defineExpose({ load });

const stores = computed(() => ['apple', 'google'].filter((s) => (s === 'apple' ? state.config?.apple : state.config?.google)));
const fmt = computed(() => (metricKey.value === 'revenue' ? (v) => fmtMoney(v) : fmtNum));
const t = computed(() => data.value?.totals);
const open = (id) => { location.hash = `#/app/${id}`; };

// Downloads and revenue: one row per app, biggest first.
const sumRows = computed(() => {
  if (!data.value) return [];
  const m = metricKey.value;
  const total = sumStores(t.value.current[m]) || 1;
  return data.value.apps
    .map((a) => ({ app: a, cur: a.current[m], prev: sumStores(a.previous[m]), total: sumStores(a.current[m]) }))
    .map((r) => ({ ...r, share: r.total / total }))
    .sort((x, y) => y.total - x.total || x.app.name.localeCompare(y.app.name));
});
// Headline numbers in the order of a printed report: total, latest day, per day, App Store share.
const head = computed(() => {
  if (!data.value) return null;
  const m = metricKey.value;
  const series = data.value.series[m];
  const total = sumStores(t.value.current[m]);
  const dayTotal = (i) => stores.value.reduce((x, s) => x + (series[s]?.[i] || 0), 0);
  // Store reports arrive a day or two late, so "latest" is the newest day that has any data.
  let last = data.value.dates.length - 1;
  while (last > 0 && !dayTotal(last)) last--;
  const perDay = total / data.value.range.days;
  const share = (s) => (total ? t.value.current[m][s] / total : 0);
  return {
    total,
    latest: { date: data.value.dates[last], value: dayTotal(last), by: stores.value.map((s) => [s, series[s]?.[last] || 0]), any: dayTotal(last) > 0 },
    perDay: m === 'downloads' ? (perDay < 10 ? perDay.toFixed(1) : fmtNum(Math.round(perDay))) : fmtMoney(perDay),
    split: stores.value.map((s) => ({ s, value: t.value.current[m][s] || 0, pct: Math.round(share(s) * 100) })),
  };
});
const range = computed(() => data.value && `${fmtDate(data.value.range.start)} – ${fmtDate(data.value.range.end)}`);

const extras = computed(() => {
  if (!t.value) return [];
  const c = t.value.current;
  return metricKey.value === 'downloads'
    ? [
      { label: 'Re-downloads', note: 'App Store only', value: fmtNum(sumStores(c.redownloads)) },
      { label: 'Updates', value: fmtNum(sumStores(c.updates)) },
      { label: 'Uninstalls', note: 'Google Play only', value: fmtNum(sumStores(c.uninstalls)) },
    ]
    : [{ label: 'In-app purchases', note: 'units sold', value: fmtNum(sumStores(c.iap_units)) }];
});

// Ratings: per app and store, all time.
const ratingRows = computed(() => (data.value?.apps || [])
  .map((a) => ({ app: a, r: a.ratings }))
  .sort((x, y) => x.app.name.localeCompare(y.app.name)));

// New reviews: counted from the reviews themselves so the store split is exact.
const reviewRows = computed(() => (data.value?.apps || []).map((a) => {
  const mine = reviews.value.filter((r) => r.app_id === a.id);
  const by = Object.fromEntries(stores.value.map((s) => [s, mine.filter((r) => r.store === s).length]));
  const avg = mine.length ? mine.reduce((x, r) => x + r.rating, 0) / mine.length : null;
  return { app: a, by, total: mine.length, avg };
}).sort((x, y) => y.total - x.total || x.app.name.localeCompare(y.app.name)));
const appName = (id) => data.value?.apps.find((a) => a.id === id)?.name || id;
</script>

<template>
  <div v-if="error" class="banner error"><p>Couldn't load data: {{ error }}</p></div>
  <template v-if="data">
    <div class="crumbs"><a href="#/">Overview</a> <span aria-hidden="true">›</span> {{ meta.title }}</div>
    <div class="card-head page-head">
      <div>
        <h2 class="page-title">{{ meta.title }}</h2>
        <p class="sub">{{ typeof meta.sub === 'function' ? meta.sub() : meta.sub }}
          <template v-if="metricKey !== 'rating'">{{ fmtDate(data.range.start) }} – {{ fmtDate(data.range.end) }}<template v-if="metricKey !== 'reviews'">, compared with the {{ data.range.days }} days before</template>.</template>
        </p>
      </div>
    </div>

    <!-- Downloads / revenue -->
    <template v-if="metricKey === 'downloads' || metricKey === 'revenue'">
      <div class="grid tiles">
        <div class="card tile hero">
          <div class="label">{{ meta.title }}</div>
          <div class="value">{{ fmt(head.total) }}</div>
          <div class="foot"><Delta :cur="head.total" :prev="sumStores(t.previous[metricKey])" /><span>{{ range }}</span></div>
        </div>
        <div class="card tile">
          <div class="label">{{ head.latest.any ? `On ${fmtDate(head.latest.date)}` : 'Latest day' }}</div>
          <div class="value">{{ head.latest.any ? fmt(head.latest.value) : '–' }}</div>
          <div class="foot">
            <template v-if="head.latest.any">
              <span v-for="[s, v] in head.latest.by" :key="s" class="split"><StoreIcon :store="s" />{{ fmt(v) }}</span>
              <span>latest day with data</span>
            </template>
            <span v-else>No data in this period yet</span>
          </div>
        </div>
        <div class="card tile">
          <div class="label">Per day</div>
          <div class="value">{{ head.perDay }}</div>
          <div class="foot">Average of the last {{ data.range.days }} days</div>
        </div>
        <div v-if="head.split.length > 1" class="card tile">
          <div class="label row"><StoreIcon :store="head.split[0].s" decorative />On {{ STORES[head.split[0].s].label }}</div>
          <div class="value">{{ head.total ? `${head.split[0].pct}%` : '–' }}</div>
          <div class="foot"><span v-for="x in head.split" :key="x.s" class="split"><StoreIcon :store="x.s" />{{ fmt(x.value) }}</span></div>
        </div>
        <div v-else class="card tile">
          <div class="label">Before</div>
          <div class="value">{{ fmt(sumStores(t.previous[metricKey])) }}</div>
          <div class="foot">The {{ data.range.days }} days before this period</div>
        </div>
      </div>

      <div v-if="head.split.length > 1 && head.total" class="card" style="margin-bottom: 16px">
        <div class="card-head"><div><h2>Platform split</h2></div></div>
        <div class="split-bar" role="img" :aria-label="head.split.map((x) => `${STORES[x.s].label} ${fmt(x.value)}, ${x.pct}%`).join('; ')">
          <div v-for="x in head.split.filter((x) => x.value)" :key="x.s" :style="{ flex: `${x.value} 1 0`, background: `var(--series-${x.s})` }">
            {{ STORES[x.s].label }} {{ fmt(x.value) }} · {{ x.pct }}%
          </div>
        </div>
      </div>

      <div class="card" style="margin-bottom: 16px">
        <StoreBars :title="meta.title" sub="All apps, split by store" :dates="data.dates" :series="data.series[metricKey]" :stores="stores" :format="fmt" :loading="loading" />
      </div>
      <div class="card" style="margin-bottom: 16px">
        <StoreBars cumulative :title="meta.title" sub="All stores added up, from the first day of the period" :dates="data.dates" :series="data.series[metricKey]" :stores="stores" :format="fmt" :loading="loading" />
      </div>

      <div class="card extras-row" style="margin-bottom: 16px">
        <div v-for="x in extras" :key="x.label" class="extra">
          <span class="label">{{ x.label }}<span v-if="x.note" class="muted"> · {{ x.note }}</span></span>
          <strong>{{ x.value }}</strong>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><div><h2>By app</h2><p class="sub">Click an app for its own page.</p></div></div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>App</th>
                <th v-for="s in stores" :key="s" class="num"><span class="row" style="justify-content: flex-end"><StoreIcon :store="s" decorative />{{ STORES[s].label }}</span></th>
                <th class="num">Total</th>
                <th class="num">Change</th>
                <th class="num">Share</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in sumRows" :key="r.app.id" class="link" tabindex="0" @click="open(r.app.id)" @keydown.enter="open(r.app.id)">
                <td><div class="app-cell"><AppIcon :app="r.app" /><span class="app-name">{{ r.app.name }}</span></div></td>
                <td v-for="s in stores" :key="s" class="num">{{ r.app.stores.includes(s) ? fmt(r.cur[s]) : '–' }}</td>
                <td class="num"><strong>{{ fmt(r.total) }}</strong></td>
                <td class="num"><Delta :cur="r.total" :prev="r.prev" /></td>
                <td class="num muted">{{ sumStores(t.current[metricKey]) ? `${Math.round(r.share * 100)}%` : '–' }}</td>
              </tr>
            </tbody>
            <tfoot>
              <tr>
                <td><strong>All apps</strong></td>
                <td v-for="s in stores" :key="s" class="num"><strong>{{ fmt(t.current[metricKey][s]) }}</strong></td>
                <td class="num"><strong>{{ fmt(sumStores(t.current[metricKey])) }}</strong></td>
                <td class="num"><Delta :cur="sumStores(t.current[metricKey])" :prev="sumStores(t.previous[metricKey])" /></td>
                <td class="num muted">100%</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p v-if="metricKey === 'revenue'" class="small muted" style="margin: 12px 0 0">
          App Store: Apple’s own net proceeds. Google Play: sale price minus a {{ Math.round((state.config.googleFeeRate ?? 0.15) * 100) }}% fee (an estimate; taxes not included).
        </p>
      </div>
    </template>

    <!-- Ratings -->
    <div v-else-if="metricKey === 'rating'" class="card">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>App</th>
              <th v-for="s in stores" :key="s"><span class="row"><StoreIcon :store="s" decorative />{{ STORES[s].label }}</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in ratingRows" :key="r.app.id" class="link" tabindex="0" @click="open(r.app.id)" @keydown.enter="open(r.app.id)">
              <td><div class="app-cell"><AppIcon :app="r.app" /><span class="app-name">{{ r.app.name }}</span></div></td>
              <td v-for="s in stores" :key="s">
                <span v-if="!r.app.stores.includes(s)" class="muted">Not in this store</span>
                <span v-else-if="!r.r[s]?.average" class="muted">No ratings yet</span>
                <span v-else class="row"><Stars :n="Math.round(r.r[s].average)" /><strong>{{ fmtRating(r.r[s].average) }}</strong></span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="small muted" style="margin: 12px 0 0">App Store ratings are added up across the storefronts set in <code>apple.ratingCountries</code>.</p>
    </div>

    <!-- Reviews -->
    <template v-else>
      <div class="card" style="margin-bottom: 16px">
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>App</th>
                <th v-for="s in stores" :key="s" class="num"><span class="row" style="justify-content: flex-end"><StoreIcon :store="s" decorative />{{ STORES[s].label }}</span></th>
                <th class="num">Total</th>
                <th>Average stars</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in reviewRows" :key="r.app.id" class="link" tabindex="0" @click="open(r.app.id)" @keydown.enter="open(r.app.id)">
                <td><div class="app-cell"><AppIcon :app="r.app" /><span class="app-name">{{ r.app.name }}</span></div></td>
                <td v-for="s in stores" :key="s" class="num">{{ r.app.stores.includes(s) ? fmtNum(r.by[s]) : '–' }}</td>
                <td class="num"><strong>{{ fmtNum(r.total) }}</strong></td>
                <td><span v-if="r.avg" class="row"><Stars :n="Math.round(r.avg)" />{{ fmtRating(r.avg) }}</span><span v-else class="muted">–</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <div class="card">
        <div class="card-head"><div><h2>The reviews</h2></div><a class="btn" href="#/reviews">All reviews</a></div>
        <div v-if="!reviews.length" class="empty">No reviews in this period. Try a longer range above.</div>
        <div class="reviews">
          <div v-for="r in reviews" :key="r.store + r.id" class="review">
            <div class="review-head">
              <Stars :n="r.rating" />
              <span class="row"><StoreIcon :store="r.store" /><strong>{{ appName(r.app_id) }}</strong></span>
              <span class="muted">{{ reviewMeta(r) }}</span>
            </div>
            <div v-if="r.title" class="title">{{ r.title }}</div>
            <p>{{ r.body }}</p>
          </div>
        </div>
      </div>
    </template>
  </template>
  <div v-else-if="!error" class="empty">Loading…</div>
</template>
