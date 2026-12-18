<script setup>
import { StoreIcon } from '../components/Bits.js';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { api } from '../lib.js';
import AppleForm from '../setup/AppleForm.vue';
import AppsForm from '../setup/AppsForm.vue';
import { loadSetup, setup } from '../setup/forms.js';
import GeneralForm from '../setup/GeneralForm.vue';
import GoogleForm from '../setup/GoogleForm.vue';

const props = defineProps({ section: { type: String, default: '' } });
const emit = defineEmits(['changed']);
const sync = ref(null);
const appsKey = ref(0);
const savedNote = ref('');
let timer = null;

const sections = computed(() => {
  const d = setup.data;
  if (!d) return [];
  const g = d.google;
  return [
    { key: 'apps', title: 'Apps', status: `${d.apps.length} tracked`, sub: 'Which apps the dashboard follows, and their names. iPhone and Android versions of a game share one row.' },
    { key: 'apple', title: 'App Store', dot: 'apple', status: d.apple ? 'Connected' : 'Not connected', ok: Boolean(d.apple), sub: 'An App Store Connect API key with the Sales and Reports role. It can read stats but can’t change anything.' },
    { key: 'google', title: 'Google Play', dot: 'google', status: g ? (g.connected ? 'Connected' : 'Not signed in') : 'Not connected', ok: Boolean(g?.connected), sub: 'Reads installs, revenue, ratings, reviews, crashes and releases from Play Console.' },
    { key: 'general', title: 'Name and currency', status: `${d.brand.name} · ${d.currency}`, sub: 'How the dashboard looks, and the currency all revenue is converted to.' },
    { key: 'sync', title: 'Data sync', status: sync.value?.running ? 'Syncing now…' : (sync.value?.runs[0] ? `${sync.value.runs[0].status === 'ok' ? 'Last synced' : 'Last sync failed'} ${new Date(sync.value.runs[0].started_at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}` : 'Never run'), sub: 'Runs once a day by itself. The stores publish their data 1–3 days late.' },
  ];
});
const current = computed(() => sections.value.find((s) => s.key === props.section) || sections.value[0]);

async function load() {
  sync.value = await api('/api/sync');
  clearTimeout(timer);
  if (sync.value.running) timer = setTimeout(load, 3000);
  else emit('changed');
}
async function syncNow(full = false) {
  await api(`/api/sync${full ? '?full=1' : ''}`, { method: 'POST' });
  setTimeout(load, 500);
}
async function saved() {
  await loadSetup();
  appsKey.value++;
  savedNote.value = 'Saved';
  setTimeout(() => { savedNote.value = ''; }, 2500);
  emit('changed');
  setTimeout(load, 800);
}
// On narrow screens the section list scrolls sideways; keep the chosen one visible.
const showActive = () => nextTick(() => document.querySelector('.settings-nav a.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
watch(() => props.section, () => { savedNote.value = ''; showActive(); });
onMounted(async () => {
  await loadSetup();
  showActive();
  load();
});
onBeforeUnmount(() => clearTimeout(timer));
defineExpose({ load });

const when = (iso) => (iso ? new Date(iso).toLocaleString() : '–');
</script>

<template>
  <template v-if="setup.data">
    <div v-for="p in setup.data.problems" :key="p" class="banner error"><p>{{ p }}</p></div>

    <div class="settings">
      <nav class="settings-nav" aria-label="Settings sections">
        <a v-for="s in sections" :key="s.key" :href="`#/status/${s.key}`" :class="{ active: current.key === s.key }" :aria-current="current.key === s.key ? 'page' : null">
          <span class="row"><StoreIcon v-if="s.dot" :store="s.dot" decorative />{{ s.title }}</span>
          <small :class="{ warn: s.ok === false }">{{ s.ok === true ? '✓ ' : s.ok === false ? '○ ' : '' }}{{ s.status }}</small>
        </a>
      </nav>

      <section class="card settings-panel">
        <div class="card-head">
          <div><h2 class="row"><StoreIcon v-if="current.dot" :store="current.dot" decorative />{{ current.title }}</h2><p class="sub">{{ current.sub }}</p></div>
          <span v-if="savedNote" class="ok-text">✓ {{ savedNote }}</span>
        </div>

        <div v-if="!setup.data.canEdit && current.key !== 'sync'" class="empty">
          Settings can only be changed on the computer running the dashboard, or from anywhere once a password is set (see README).
        </div>

        <AppsForm v-else-if="current.key === 'apps'" :key="appsKey" @saved="saved" />
        <AppleForm v-else-if="current.key === 'apple'" submit-label="Save and test" @saved="saved" />
        <GoogleForm v-else-if="current.key === 'google'" return-to="/#/status/google" @saved="saved" />
        <GeneralForm v-else-if="current.key === 'general'" @saved="saved" />

        <template v-else>
          <div class="actions" style="margin: 0 0 14px">
            <button class="btn primary" :disabled="sync?.running || !setup.data.canEdit" @click="syncNow()">{{ sync?.running ? 'Syncing…' : 'Sync now' }}</button>
            <button class="btn" :disabled="sync?.running || !setup.data.canEdit" @click="syncNow(true)">Re-read all history</button>
          </div>
          <details v-for="(r, i) in (sync?.runs || []).slice(0, 8)" :key="r.id" :open="i === 0" class="sync-run">
            <summary class="row"><strong>{{ when(r.started_at) }}</strong><span class="pill">{{ r.status === 'ok' ? '✓ ok' : r.status === 'error' ? '✗ error' : r.status }}</span></summary>
            <div class="log" style="margin-top: 8px">
              <div v-for="(l, j) in r.log" :key="j" :class="l.level">{{ l.level === 'error' ? '✗' : l.level === 'warn' ? '!' : '·' }} {{ l.source }}: {{ l.message }}</div>
            </div>
          </details>
          <div v-if="!sync?.runs.length" class="empty">No syncs yet</div>
        </template>
      </section>
    </div>
  </template>
</template>
