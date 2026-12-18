<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { api, setTheme, state } from './lib.js';
import AppDetail from './views/AppDetail.vue';
import Breakdown from './views/Breakdown.vue';
import { StoreIcon } from './components/Bits.js';
import Overview from './views/Overview.vue';
import Reviews from './views/Reviews.vue';
import Status from './views/Status.vue';
import { loadSetup, setup } from './setup/forms.js';
import Welcome from './setup/Welcome.vue';

const route = ref(location.hash.slice(1) || '/');
window.addEventListener('hashchange', () => { route.value = location.hash.slice(1) || '/'; window.scrollTo(0, 0); });
const view = ref(null);
const lastSync = ref(null);
const loadError = ref('');

const page = computed(() => {
  if (route.value.startsWith('/app/')) return { name: 'app', id: decodeURIComponent(route.value.slice(5)) };
  if (route.value.startsWith('/breakdown/')) return { name: 'breakdown', metric: route.value.slice(11) };
  if (route.value === '/reviews') return { name: 'reviews' };
  if (route.value === '/status' || route.value.startsWith('/status/')) return { name: 'status', section: route.value.slice(8) };
  if (route.value === '/welcome') return { name: 'welcome' };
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
  await loadSetup().catch(() => {});
  if (new URLSearchParams(location.search).has('connected')) {
    history.replaceState(null, '', `/${location.hash}`);
    setTimeout(refreshAfterSync, 2000);
  }
  // A fresh install has no apps yet: start with the welcome screens.
  if (state.config && !state.config.apps && page.value.name !== 'status') location.hash = '#/welcome';
});

async function setupDone() {
  await loadConfig();
  location.hash = '#/';
  setTimeout(refreshAfterSync, 3000);
}
watch(() => state.days, (d) => localStorage.setItem('days', d));

const ranges = [7, 30, 90, 365];
const themes = [
  { key: 'system', label: 'Theme: match this computer', icon: '<rect x="1.75" y="2.5" width="12.5" height="8.5" rx="1.5"/><path d="M5.5 13.5h5M8 11v2.5"/>' },
  { key: 'light', label: 'Theme: light', icon: '<circle cx="8" cy="8" r="2.75"/><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.06 1.06M11.54 11.54l1.06 1.06M3.4 12.6l1.06-1.06M11.54 4.46l1.06-1.06"/>' },
  { key: 'dark', label: 'Theme: dark', icon: '<path d="M13.5 9.6A5.75 5.75 0 0 1 6.4 2.5a5.75 5.75 0 1 0 7.1 7.1z"/>' },
];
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
        <nav class="nav" v-if="page.name !== 'welcome'">
          <a href="#/" :class="{ active: page.name === 'overview' || page.name === 'app' || page.name === 'breakdown' }">Overview</a>
          <a href="#/reviews" :class="{ active: page.name === 'reviews' }">Reviews</a>
          <a href="#/status" :class="{ active: page.name === 'status' }">Settings</a>
        </nav>
        <div class="segmented theme-switch" role="group" aria-label="Theme">
          <button v-for="t in themes" :key="t.key" type="button" :aria-pressed="state.theme === t.key" :aria-label="t.label" :title="t.label" @click="setTheme(t.key)">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" v-html="t.icon"></svg>
          </button>
        </div>
      </header>

      <div v-if="state.config.syncing && page.name === 'overview'" class="banner">
        <p><strong>Loading your store data…</strong> The first sync reads several months of history and takes about a minute. The page refreshes when it's done.</p>
      </div>
      <div v-if="state.config.apps && state.config.google && !state.config.google.connected && page.name !== 'welcome' && page.name !== 'status'" class="banner">
        <StoreIcon store="google" decorative />
        <p><strong>Google Play isn't connected yet.</strong> Sign in once with an account that can see your apps in Play Console.</p>
        <a class="btn primary" href="/auth/google?return=/">Connect Google</a>
      </div>
      <div v-if="syncErrors.length && page.name !== 'status' && page.name !== 'welcome'" class="banner error">
        <p><strong>The last sync had {{ syncErrors.length }} problem{{ syncErrors.length > 1 ? 's' : '' }}.</strong> {{ syncErrors[0].message }}</p>
        <a class="btn" href="#/status/sync">Details</a>
      </div>

      <div v-if="page.name === 'overview' || page.name === 'app' || page.name === 'breakdown'" class="filters">
        <div class="segmented" role="group" aria-label="Date range">
          <button v-for="d in ranges" :key="d" :aria-pressed="state.days === d" @click="state.days = d">{{ d === 365 ? '1 year' : `${d} days` }}</button>
        </div>
        <span class="spacer"></span>
        <span class="range-note" v-if="lastSync">
          {{ state.config.syncing || lastSync.status === 'running' ? 'Syncing now…' : `Synced ${ago(lastSync.started_at)}` }}
        </span>
      </div>

      <Welcome v-if="page.name === 'welcome' && setup.data" @done="setupDone" />
      <Overview v-else-if="page.name === 'overview'" ref="view" />
      <AppDetail v-else-if="page.name === 'app'" :id="page.id" ref="view" />
      <Breakdown v-else-if="page.name === 'breakdown'" :metric="page.metric" ref="view" />
      <Reviews v-else-if="page.name === 'reviews'" ref="view" />
      <Status v-else ref="view" :section="page.section" @changed="loadConfig" />
    </template>
  </div>
</template>
