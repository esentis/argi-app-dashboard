<script setup>
import { computed, onMounted, ref } from 'vue';
import { StoreIcon } from '../components/Bits.js';
import { api } from '../lib.js';
import { loadSetup, post, setup } from './forms.js';

const emit = defineEmits(['saved']);
defineProps({ submitLabel: { type: String, default: 'Save apps' } });
const rows = ref([]);
const googleApps = ref([]);
const errors = ref([]);
const loading = ref(true);
const busy = ref(false);
const error = ref('');
const newPkg = ref('');
const newName = ref('');

onMounted(async () => {
  try {
    const d = await api('/api/setup/discover');
    rows.value = d.apps;
    googleApps.value = d.google;
    errors.value = d.errors;
    // Keep apps already in config that discovery didn't return (e.g. Google not signed in yet).
    for (const a of setup.data.apps) {
      if (!rows.value.some((r) => (a.appleId && r.appleId === a.appleId) || (a.androidPackage && r.androidPackage === a.androidPackage))) {
        rows.value.push({ ...a, selected: true });
      }
    }
  } catch (e) {
    errors.value = [e.message];
  } finally {
    loading.value = false;
  }
});

const canPickAndroid = computed(() => googleApps.value.length > 0);
const chosen = computed(() => rows.value.filter((r) => r.selected));

function addAndroid() {
  const pkg = newPkg.value.trim();
  if (!/^[a-zA-Z][\w]*(\.[\w]+)+$/.test(pkg)) {
    error.value = 'A package name looks like com.example.mygame.';
    return;
  }
  error.value = '';
  rows.value.push({ name: newName.value.trim() || pkg, appleId: null, androidPackage: pkg, selected: true });
  newPkg.value = '';
  newName.value = '';
}

async function save() {
  busy.value = true;
  error.value = '';
  try {
    await post('/api/setup/apps', { apps: chosen.value.map(({ name, appleId, androidPackage }) => ({ name, appleId, androidPackage })) });
    await loadSetup();
    emit('saved');
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="form" style="max-width: none">
    <div v-if="loading" class="empty">Looking up your apps…</div>
    <template v-else>
      <p v-for="e in errors" :key="e" class="error-text">{{ e }}</p>
      <div v-if="!rows.length" class="empty">No apps found yet. Connect a store first, or add an Android package below.</div>
      <div v-else class="table-wrap">
        <table class="app-pick">
          <thead><tr><th></th><th>Name in the dashboard</th><th><span class="row"><StoreIcon store="apple" decorative />App Store</span></th><th><span class="row"><StoreIcon store="google" decorative />Google Play</span></th></tr></thead>
          <tbody>
            <tr v-for="(r, i) in rows" :key="i">
              <td><input type="checkbox" v-model="r.selected" :aria-label="`Include ${r.name}`" /></td>
              <td><input class="input" type="text" v-model="r.name" :disabled="!r.selected" style="min-width: 160px" /></td>
              <td class="small">{{ r.appleId ? (r.appleName || `ID ${r.appleId}`) : '–' }}</td>
              <td>
                <select v-if="canPickAndroid" class="input" v-model="r.androidPackage" :disabled="!r.selected">
                  <option :value="null">Not on Google Play</option>
                  <option v-for="g in googleApps" :key="g.packageName" :value="g.packageName" :title="g.packageName">{{ g.displayName }}</option>
                </select>
                <input v-else class="input" type="text" v-model.trim="r.androidPackage" :disabled="!r.selected" placeholder="com.example.app (optional)" />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="small muted" v-if="!canPickAndroid && setup.data.google">Sign in to Google Play to pick Android apps from a list; until then, type package names.</p>
      <details class="help">
        <summary>Add an Android app by package name</summary>
        <div class="row" style="margin-top: 10px; flex-wrap: wrap">
          <input class="input" style="max-width: 200px" v-model="newName" placeholder="Name" />
          <input class="input" style="max-width: 260px" v-model="newPkg" placeholder="com.example.mygame" />
          <button type="button" class="btn" @click="addAndroid">Add</button>
        </div>
      </details>
      <p v-if="error" class="error-text">{{ error }}</p>
      <div class="actions">
        <button class="btn primary" :disabled="busy || !chosen.length" @click="save">{{ busy ? 'Saving…' : `${submitLabel} (${chosen.length})` }}</button>
        <slot />
      </div>
    </template>
  </div>
</template>
