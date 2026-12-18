<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { api, state } from '../lib.js';

const emit = defineEmits(['changed']);
const sync = ref(null);
let timer = null;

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
async function disconnect() {
  await api('/api/google/disconnect', { method: 'POST' });
  emit('changed');
}
onMounted(load);
onBeforeUnmount(() => clearTimeout(timer));
defineExpose({ load });

const when = (iso) => (iso ? new Date(iso).toLocaleString() : '–');
</script>

<template>
  <div class="grid two">
    <div class="card">
      <div class="card-head"><div><h2>Connections</h2><p class="sub">Credentials live in config.json and the credentials folder. See docs/SETUP.md.</p></div></div>
      <dl class="facts">
        <dt class="row"><i class="key apple"></i>App Store</dt>
        <dd>{{ state.config.apple ? 'Connected with an API key' : 'Not configured' }}</dd>
        <dt class="row"><i class="key google"></i>Google Play</dt>
        <dd>
          <template v-if="!state.config.google">Not configured</template>
          <template v-else-if="state.config.google.mode === 'serviceAccount'">Connected with a service account</template>
          <template v-else-if="state.config.google.connected">
            Signed in with Google · <button class="toggle-table" @click="disconnect">Disconnect</button>
          </template>
          <a v-else class="btn primary" href="/auth/google">Connect Google</a>
        </dd>
        <dt>Currency</dt><dd>{{ state.config.currency }}</dd>
        <dt v-if="state.config.googleFeeRate != null">Google fee</dt>
        <dd v-if="state.config.googleFeeRate != null">{{ Math.round(state.config.googleFeeRate * 100) }}% taken off Google sales (Apple reports its own proceeds)</dd>
      </dl>
    </div>
    <div class="card">
      <div class="card-head">
        <div><h2>Data sync</h2><p class="sub">Runs once a day by itself. Stores publish data 1–3 days late.</p></div>
        <button class="btn primary" :disabled="sync?.running" @click="syncNow()">{{ sync?.running ? 'Syncing…' : 'Sync now' }}</button>
      </div>
      <button class="toggle-table" :disabled="sync?.running" @click="syncNow(true)">Re-read all history</button>
    </div>
  </div>
  <div class="card">
    <div class="card-head"><div><h2>Recent syncs</h2></div></div>
    <div v-if="!sync?.runs.length" class="empty">No syncs yet</div>
    <details v-for="(r, i) in sync?.runs || []" :key="r.id" :open="i === 0" style="padding: 8px 0; border-bottom: 1px solid var(--grid)">
      <summary class="row" style="cursor: pointer">
        <strong>{{ when(r.started_at) }}</strong>
        <span class="pill">{{ r.status }}</span>
      </summary>
      <div class="log" style="margin-top: 8px">
        <div v-for="(l, j) in r.log" :key="j" :class="l.level">{{ l.level === 'error' ? '✗' : l.level === 'warn' ? '!' : '·' }} {{ l.source }}: {{ l.message }}</div>
      </div>
    </details>
  </div>
</template>
