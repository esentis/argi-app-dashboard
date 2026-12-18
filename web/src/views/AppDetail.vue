<script setup>
import { computed, ref, watch } from 'vue';
import { AppIcon, Stars, VitalsStatus } from '../components/Bits.js';
import RateLine from '../components/RateLine.vue';
import StoreBars from '../components/StoreBars.vue';
import { api, reviewMeta, fmtDate, fmtMoney, fmtNum, fmtRating, friendlyState, state, STORES, VITALS_LIMITS } from '../lib.js';

const props = defineProps({ id: String });
const data = ref(null);
const error = ref('');
const loading = ref(false);

async function load() {
  loading.value = true;
  try {
    data.value = await api(`/api/apps/${encodeURIComponent(props.id)}?days=${state.days}`);
    error.value = '';
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
watch(() => [props.id, state.days], load, { immediate: true });
defineExpose({ load });

const app = computed(() => data.value?.app);
const series = (metric) => {
  const m = data.value?.metrics[metric] || {};
  return Object.fromEntries((app.value?.stores || []).map((s) => [s, (m[s] || data.value.dates.map(() => 0)).map((v) => v || 0)]));
};
const total = (metric, store) => (data.value?.metrics[metric]?.[store] || []).reduce((a, v) => a + (v || 0), 0);
const latest = (metric) => {
  const v = data.value?.metrics[metric]?.google || [];
  for (let i = v.length - 1; i >= 0; i--) if (v[i] != null) return v[i];
  return null;
};
const storeUrl = (s) => (s === 'apple'
  ? `https://apps.apple.com/app/id${app.value.appleId}`
  : `https://play.google.com/store/apps/details?id=${app.value.androidPackage}`);
const trackLabel = (t) => ({ live: 'Live', next: 'Next version', production: 'Production', beta: 'Open testing', alpha: 'Closed testing', internal: 'Internal testing' }[t] || t);
</script>

<template>
  <a class="back" href="#/">← All apps</a>
  <div v-if="error" class="banner error"><p>{{ error }}</p></div>
  <template v-if="data">
    <div class="detail-head">
      <AppIcon :app="app" size="lg" />
      <div class="stack">
        <h2>{{ app.name }}</h2>
        <span class="row small muted">
          <a v-for="s in app.stores" :key="s" :href="storeUrl(s)" target="_blank" rel="noopener" class="row" style="margin-right: 10px"><i class="key" :class="s"></i>{{ STORES[s].label }} ↗</a>
        </span>
      </div>
    </div>

    <div class="grid tiles">
      <div class="card tile" v-for="s in app.stores" :key="'dl' + s">
        <div class="label row"><i class="key" :class="s"></i>{{ STORES[s].label }} downloads</div>
        <div class="value">{{ fmtNum(total('downloads', s)) }}</div>
        <div class="foot">{{ fmtMoney(total('revenue', s)) }} revenue</div>
      </div>
      <div class="card tile" v-for="s in app.stores" :key="'r' + s">
        <div class="label row"><i class="key" :class="s"></i>{{ STORES[s].label }} rating</div>
        <div class="value">{{ fmtRating(app.ratings[s]?.average) }}</div>
        <div class="foot">{{ app.ratings[s]?.count ? `${fmtNum(app.ratings[s].count)} ratings` : s === 'apple' ? 'in the countries set in config' : 'all-time average' }}</div>
      </div>
    </div>

    <div class="grid two">
      <div class="card">
        <div class="card-head"><div><h2>Downloads per day</h2><p class="sub">First-time installs</p></div></div>
        <StoreBars :dates="data.dates" :series="series('downloads')" :stores="app.stores" :format="fmtNum" :loading="loading" />
      </div>
      <div class="card">
        <div class="card-head"><div><h2>Revenue per day</h2><p class="sub">After store fees, in {{ state.config.currency }}</p></div></div>
        <StoreBars :dates="data.dates" :series="series('revenue')" :stores="app.stores" :format="(v) => fmtMoney(v)" :loading="loading" />
      </div>
    </div>

    <div class="grid two">
      <div class="card" v-if="app.androidPackage">
        <div class="card-head">
          <div><h2>Android crash rate</h2><p class="sub">User-perceived crashes per daily user (Android vitals)</p></div>
          <VitalsStatus :value="latest('crash_rate')" />
        </div>
        <RateLine :dates="data.dates" :values="data.metrics.crash_rate?.google || []" :limit="VITALS_LIMITS.crash_rate" name="Crash rate" />
        <div class="card-head" style="margin-top: 18px">
          <div><h2>Android ANR rate</h2><p class="sub">App-not-responding events per daily user</p></div>
          <VitalsStatus :value="latest('anr_rate')" metric="anr_rate" />
        </div>
        <RateLine :dates="data.dates" :values="data.metrics.anr_rate?.google || []" :limit="VITALS_LIMITS.anr_rate" name="ANR rate" />
      </div>
      <div class="card">
        <div class="card-head"><div><h2>Releases</h2><p class="sub">Current state on each store</p></div></div>
        <div v-if="!app.releases.length" class="empty">No release information yet</div>
        <dl class="facts">
          <template v-for="r in app.releases" :key="r.store + r.track">
            <dt class="row"><i class="key" :class="r.store"></i>{{ trackLabel(r.track) }}</dt>
            <dd>{{ r.version || '–' }} <span class="pill">{{ friendlyState(r.state) }}</span></dd>
          </template>
        </dl>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><div><h2>Reviews</h2><p class="sub">Newest first. Android reviews come from Google's API (last 7 days) and monthly review exports.</p></div></div>
      <div v-if="!data.reviews.length" class="empty">No reviews yet</div>
      <div class="reviews">
        <div v-for="r in data.reviews" :key="r.store + r.id" class="review">
          <div class="review-head">
            <Stars :n="r.rating" />
            <span class="row"><i class="key" :class="r.store"></i>{{ STORES[r.store].short }}</span>
            <span class="muted">{{ reviewMeta(r) }}</span>
          </div>
          <div v-if="r.title" class="title">{{ r.title }}</div>
          <p>{{ r.body }}</p>
        </div>
      </div>
    </div>
  </template>
</template>
