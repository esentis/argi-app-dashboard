<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { api, state } from './lib.js';
import AppDetail from './views/AppDetail.vue';
import Overview from './views/Overview.vue';
import Reviews from './views/Reviews.vue';
import Status from './views/Status.vue';

const route = ref(location.hash.slice(1) || '/');
window.addEventListener('hashchange', () => { route.value = location.hash.slice(1) || '/'; window.scrollTo(0, 0); });
const view = ref(null);
const lastSync = ref(null);
const loadError = ref('');

const page = computed(() => {
  if (route.value.startsWith('/app/')) return { name: 'app', id: decodeURIComponent(route.value.slice(5)) };
  if (route.value === '/reviews') return { name: 'reviews' };
  if (route.value === '/status') return { name: 'status' };
  return { name: 'overview' };
});

async function loadConfig() {
  try {
    state.config = await api('/api/config');
    loadError.value = '';
    const { brand } = state.config;
    document.title = brand.name;
    document.documentElement.style.setProperty('--accent', brand.accentColor);
    const sync = await api('/api/sync');
    lastSync.value = sync.runs[0] || null;
    if (sync.running) setTimeout(refreshAfterSync, 4000);
  } catch (e) {
    loadError.value = e.message;
  }
}

async function refreshAfterSync() {
  const sync = await api('/api/sync');
  lastSync.value = sync.runs[0] || null;
  if (sync.running) return setTimeout(refreshAfterSync, 4000);
  state.config = await api('/api/config');
  view.value?.load?.();
}

onMounted(async () => {
  await loadConfig();
  if (new URLSearchParams(location.search).has('connected')) {
    history.replaceState(null, '', `/${location.hash}`);
    setTimeout(refreshAfterSync, 2000);
  }
});
watch(() => state.days, (d) => localStorage.setItem('days', d));

const ranges = [7, 30, 90, 365];
const syncErrors = computed(() => (lastSync.value?.log || []).filter((l) => l.level === 'error'));
const ago = (iso) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
</script>

<template>
  <div class="shell">
    <div v-if="loadError" class="banner error"><p>Can't reach the dashboard server: {{ loadError }}</p></div>
    <template v-if="state.config">
      <header class="topbar">
        <a class="brand" href="#/">
          <img v-if="state.config.brand.logoUrl" :src="state.config.brand.logoUrl" alt="" />
          <span v-else class="brand-mark" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 18 18"><rect x="2" y="9" width="3.5" height="7" rx="1.2" fill="#fff"/><rect x="7.25" y="5" width="3.5" height="11" rx="1.2" fill="#fff"/><rect x="12.5" y="2" width="3.5" height="14" rx="1.2" fill="#fff"/></svg>
          </span>
          <h1>{{ state.config.brand.name }}</h1>
        </a>
        <nav class="nav">
          <a href="#/" :class="{ active: page.name === 'overview' || page.name === 'app' }">Overview</a>
          <a href="#/reviews" :class="{ active: page.name === 'reviews' }">Reviews</a>
          <a href="#/status" :class="{ active: page.name === 'status' }">Settings</a>
        </nav>
      </header>

      <div v-if="state.config.google && !state.config.google.connected" class="banner">
        <span class="key google" aria-hidden="true"></span>
        <p><strong>Google Play isn't connected yet.</strong> Sign in once with an account that can see your apps in Play Console.</p>
        <a class="btn primary" href="/auth/google">Connect Google</a>
      </div>
      <div v-if="syncErrors.length && page.name !== 'status'" class="banner error">
        <p><strong>The last sync had {{ syncErrors.length }} problem{{ syncErrors.length > 1 ? 's' : '' }}.</strong> {{ syncErrors[0].message }}</p>
        <a class="btn" href="#/status">Details</a>
      </div>

      <div v-if="page.name === 'overview' || page.name === 'app'" class="filters">
        <div class="segmented" role="group" aria-label="Date range">
          <button v-for="d in ranges" :key="d" :aria-pressed="state.days === d" @click="state.days = d">{{ d === 365 ? '1 year' : `${d} days` }}</button>
        </div>
        <span class="spacer"></span>
        <span class="range-note" v-if="lastSync">
          {{ state.config.syncing || lastSync.status === 'running' ? 'Syncing now…' : `Synced ${ago(lastSync.started_at)}` }}
        </span>
      </div>

      <Overview v-if="page.name === 'overview'" ref="view" />
      <AppDetail v-else-if="page.name === 'app'" :id="page.id" ref="view" />
      <Reviews v-else-if="page.name === 'reviews'" ref="view" />
      <Status v-else ref="view" @changed="loadConfig" />
    </template>
  </div>
</template>
