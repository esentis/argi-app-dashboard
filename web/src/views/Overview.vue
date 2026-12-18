<script setup>
import { computed, ref, watch } from 'vue';
import { AppIcon, Delta, Sparkline, Stars, StoreIcon, VitalsStatus } from '../components/Bits.js';
import StoreBars from '../components/StoreBars.vue';
import { api, reviewMeta, fmtDate, fmtMoney, fmtNum, fmtRating, friendlyState, state, STORES, sumStores } from '../lib.js';

const data = ref(null);
const reviews = ref([]);
const loading = ref(false);
const error = ref('');

async function load() {
  loading.value = true;
  try {
    [data.value, reviews.value] = await Promise.all([api(`/api/overview?days=${state.days}`), api('/api/reviews')]);
    error.value = '';
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
watch(() => state.days, load, { immediate: true });
defineExpose({ load });

const stores = computed(() => ['apple', 'google'].filter((s) => (s === 'apple' ? state.config?.apple : state.config?.google)));
const t = computed(() => data.value?.totals);

const rating = computed(() => {
  const vals = [];
  for (const a of data.value?.apps || []) for (const s of stores.value) if (a.ratings[s]?.average) vals.push(a.ratings[s].average);
  return vals.length ? vals.reduce((x, y) => x + y, 0) / vals.length : null;
});
const appsSorted = computed(() => [...(data.value?.apps || [])]
  .sort((a, b) => sumStores(b.current.downloads) - sumStores(a.current.downloads) || a.name.localeCompare(b.name)));
const appName = (id) => data.value?.apps.find((a) => a.id === id)?.name || id;
const liveVersion = (a, store) => a.releases.find((r) => r.store === store && (r.track === 'live' || r.track === 'production'));
const nextVersion = (a, store) => a.releases.find((r) => r.store === store && r.track === 'next');
const open = (id) => { location.hash = `#/app/${id}`; };
</script>

<template>
  <div v-if="error" class="banner error"><p>Couldn't load data: {{ error }}</p></div>
  <div v-if="data && !data.apps.length" class="card welcome" style="text-align: center; padding: 40px">
    <h2>No apps yet</h2>
    <p class="lead">Connect the App Store or Google Play and pick the apps you want to follow.</p>
    <a class="btn primary" href="#/welcome">Set up the dashboard</a>
  </div>
  <template v-else-if="data">
    <div class="grid tiles">
      <a class="card tile tile-link hero" href="#/breakdown/downloads">
        <div class="label">Downloads<span class="chev" aria-hidden="true">›</span></div>
        <div class="value">{{ fmtNum(sumStores(t.current.downloads)) }}</div>
        <div class="foot">
          <Delta :cur="sumStores(t.current.downloads)" :prev="sumStores(t.previous.downloads)" />
          <span v-for="s in stores" :key="s" class="split"><StoreIcon :store="s" />{{ fmtNum(t.current.downloads[s]) }}</span>
        </div>
      </a>
      <a class="card tile tile-link" href="#/breakdown/revenue">
        <div class="label">Revenue<span class="chev" aria-hidden="true">›</span></div>
        <div class="value">{{ fmtMoney(sumStores(t.current.revenue)) }}</div>
        <div class="foot">
          <Delta :cur="sumStores(t.current.revenue)" :prev="sumStores(t.previous.revenue)" />
          <span v-for="s in stores" :key="s" class="split"><StoreIcon :store="s" />{{ fmtMoney(t.current.revenue[s]) }}</span>
        </div>
      </a>
      <a class="card tile tile-link" href="#/breakdown/rating">
        <div class="label">Avg rating<span class="chev" aria-hidden="true">›</span></div>
        <div class="value">{{ fmtRating(rating) }}</div>
        <div class="foot">across {{ data.apps.filter((a) => Object.values(a.ratings).some((r) => r.average)).length }} rated apps</div>
      </a>
      <a class="card tile tile-link" href="#/breakdown/reviews">
        <div class="label">New reviews<span class="chev" aria-hidden="true">›</span></div>
        <div class="value">{{ fmtNum(data.reviews.count) }}</div>
        <div class="foot">in the last {{ data.range.days }} days</div>
      </a>
    </div>

    <div class="grid two">
      <div class="card">
        <StoreBars title="Downloads" sub="First-time installs, all apps" :dates="data.dates" :series="data.series.downloads" :stores="stores" :format="fmtNum" :loading="loading" />
      </div>
      <div class="card">
        <StoreBars title="Revenue" :sub="`After store fees, in ${state.config.currency}`" :dates="data.dates" :series="data.series.revenue" :stores="stores" :format="(v) => fmtMoney(v)" :loading="loading" />
      </div>
    </div>

    <div class="card" style="margin-bottom: 16px">
      <div class="card-head"><div><h2>Apps</h2><p class="sub">{{ fmtDate(data.range.start) }} – {{ fmtDate(data.range.end) }}, compared with the {{ data.range.days }} days before. Click an app for details.</p></div></div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>App</th>
              <th class="num">Downloads</th>
              <th>Trend</th>
              <th class="num">Revenue</th>
              <th>Rating</th>
              <th>Crash rate</th>
              <th>Versions</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="a in appsSorted" :key="a.id" class="link" tabindex="0" @click="open(a.id)" @keydown.enter="open(a.id)">
              <td>
                <div class="app-cell">
                  <AppIcon :app="a" />
                  <div class="stack">
                    <span class="app-name">{{ a.name }}</span>
                    <span class="row small muted"><span v-for="s in a.stores" :key="s" class="row"><StoreIcon :store="s" /></span></span>
                  </div>
                </div>
              </td>
              <td class="num">
                <div class="stack">
                  <strong>{{ fmtNum(sumStores(a.current.downloads)) }}</strong>
                  <Delta class="small" :cur="sumStores(a.current.downloads)" :prev="sumStores(a.previous.downloads)" />
                </div>
              </td>
              <td><Sparkline :values="a.series.downloads" /></td>
              <td class="num">{{ fmtMoney(sumStores(a.current.revenue)) }}</td>
              <td>
                <div class="stack small">
                  <span v-for="s in a.stores" :key="s" class="row">
                    <StoreIcon :store="s" />
                    <template v-if="a.ratings[s]?.average">{{ fmtRating(a.ratings[s].average) }}</template>
                    <span v-else class="muted">no ratings</span>
                  </span>
                </div>
              </td>
              <td><VitalsStatus v-if="a.androidPackage" :value="a.crash?.value" /><span v-else class="muted">–</span></td>
              <td>
                <div class="stack small">
                  <span v-for="s in a.stores" :key="s" class="row">
                    <StoreIcon :store="s" />
                    <span>{{ liveVersion(a, s)?.version || 'not live' }}</span>
                    <span v-if="nextVersion(a, s)" class="pill">{{ nextVersion(a, s).version }} {{ friendlyState(nextVersion(a, s).state) }}</span>
                  </span>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><div><h2>Latest reviews</h2></div><a class="btn" href="#/reviews">All reviews</a></div>
      <div v-if="!reviews.length" class="empty">No reviews yet</div>
      <div class="reviews">
        <div v-for="r in reviews.slice(0, 5)" :key="r.store + r.id" class="review">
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
  <div v-else-if="!error" class="empty">Loading…</div>
</template>
