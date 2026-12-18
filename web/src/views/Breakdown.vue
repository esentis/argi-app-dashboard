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
        <div class="card tile">
          <div class="label">Total</div>
          <div class="value">{{ fmt(sumStores(t.current[metricKey])) }}</div>
          <div class="foot"><Delta :cur="sumStores(t.current[metricKey])" :prev="sumStores(t.previous[metricKey])" /> <span>vs {{ fmt(sumStores(t.previous[metricKey])) }} before</span></div>
        </div>
        <div v-for="s in stores" :key="s" class="card tile">
          <div class="label row"><StoreIcon :store="s" decorative />{{ STORES[s].label }}</div>
          <div class="value">{{ fmt(t.current[metricKey][s]) }}</div>
          <div class="foot"><Delta :cur="t.current[metricKey][s]" :prev="t.previous[metricKey][s]" /> <span>vs {{ fmt(t.previous[metricKey][s]) }} before</span></div>
        </div>
        <div class="card tile">
          <div v-for="x in extras" :key="x.label" class="extra">
            <span class="label">{{ x.label }}<span v-if="x.note" class="muted"> · {{ x.note }}</span></span>
            <strong>{{ x.value }}</strong>
          </div>
        </div>
      </div>

      <div class="card" style="margin-bottom: 16px">
        <StoreBars :title="meta.title" sub="All apps, split by store" :dates="data.dates" :series="data.series[metricKey]" :stores="stores" :format="fmt" :loading="loading" />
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
