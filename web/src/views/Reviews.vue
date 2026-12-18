<script setup>
import { computed, onMounted, ref } from 'vue';
import { Stars, StoreIcon } from '../components/Bits.js';
import { api, reviewMeta, fmtDate, STORES } from '../lib.js';

const reviews = ref([]);
const apps = ref([]);
const appFilter = ref('');
const storeFilter = ref('');
const starFilter = ref('');

async function load() {
  const [r, o] = await Promise.all([api('/api/reviews'), api('/api/overview?days=7')]);
  reviews.value = r;
  apps.value = o.apps;
}
onMounted(load);
defineExpose({ load });

const name = (id) => apps.value.find((a) => a.id === id)?.name || id;
const shown = computed(() => reviews.value.filter((r) => (!appFilter.value || r.app_id === appFilter.value)
  && (!storeFilter.value || r.store === storeFilter.value)
  && (!starFilter.value || (starFilter.value === 'low' ? r.rating <= 3 : r.rating >= 4))));
</script>

<template>
  <div class="filters">
    <select class="btn" v-model="appFilter" aria-label="App">
      <option value="">All apps</option>
      <option v-for="a in apps" :key="a.id" :value="a.id">{{ a.name }}</option>
    </select>
    <select class="btn" v-model="storeFilter" aria-label="Store">
      <option value="">Both stores</option>
      <option v-for="(s, k) in STORES" :key="k" :value="k">{{ s.label }}</option>
    </select>
    <select class="btn" v-model="starFilter" aria-label="Rating">
      <option value="">Any rating</option>
      <option value="low">1–3 stars</option>
      <option value="high">4–5 stars</option>
    </select>
    <span class="range-note">{{ shown.length }} reviews</span>
  </div>
  <div class="card">
    <div v-if="!shown.length" class="empty">No reviews match</div>
    <div class="reviews">
      <div v-for="r in shown" :key="r.store + r.id" class="review">
        <div class="review-head">
          <Stars :n="r.rating" />
          <span class="row"><StoreIcon :store="r.store" /><strong>{{ name(r.app_id) }}</strong></span>
          <span class="muted">{{ reviewMeta(r) }}</span>
        </div>
        <div v-if="r.title" class="title">{{ r.title }}</div>
        <p>{{ r.body }}</p>
      </div>
    </div>
  </div>
</template>
