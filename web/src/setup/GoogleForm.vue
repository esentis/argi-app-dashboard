<script setup>
import { computed, ref } from 'vue';
import { api } from '../lib.js';
import { loadSetup, post, readFile, setup } from './forms.js';

const emit = defineEmits(['saved']);
const props = defineProps({ returnTo: { type: String, default: '/#/status' } });
const cur = computed(() => setup.data.google);
const mode = ref(cur.value?.mode || 'oauth');
const reportsBucket = ref(cur.value?.reportsBucket || '');
const feePct = ref(Math.round((cur.value?.feeRate ?? 0.15) * 100));
const fileInput = ref(null);
const fileName = ref('');
const error = ref('');
const busy = ref(false);
const saved = ref(false);
const signInUrl = computed(() => `/auth/google?return=${encodeURIComponent(props.returnTo)}`);
const needsSignIn = computed(() => cur.value?.mode === 'oauth' && !cur.value.connected);

async function save() {
  busy.value = true;
  error.value = '';
  try {
    await post('/api/setup/google', {
      mode: mode.value, credentials: await readFile(fileInput.value), reportsBucket: reportsBucket.value, feeRate: feePct.value / 100,
    });
    await loadSetup();
    saved.value = true;
    if (!needsSignIn.value) emit('saved');
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}

async function remove() {
  // Sign-in mode only signs out: the client file and bucket stay, so one "Sign in with Google" brings it back.
  if (cur.value.mode === 'oauth') {
    if (!confirm('Sign out of Google Play? Your client file and reports bucket are kept.')) return;
    await post('/api/google/disconnect', {});
  } else {
    if (!confirm('Disconnect Google Play? The stored key file is deleted.')) return;
    await api('/api/setup/google', { method: 'DELETE' });
  }
  await loadSetup();
  emit('saved');
}
</script>

<template>
  <form class="form" @submit.prevent="save">
    <div class="field">
      <span>How should the dashboard read your Play data?</span>
      <div class="choice">
        <label><input type="radio" value="oauth" v-model="mode" /><span><b>Sign in with Google</b><br /><span class="small muted">Recommended. Reads data as you; nothing to invite in Play Console.</span></span></label>
        <label><input type="radio" value="serviceAccount" v-model="mode" /><span><b>Service account</b><br /><span class="small muted">For servers. Needs a key file and an invite in Play Console.</span></span></label>
      </div>
    </div>

    <details class="help" :open="!cur">
      <summary>Where do I get these? (about 10 minutes)</summary>
      <ol>
        <li>Create a project at <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noopener">console.cloud.google.com</a> (free), then click <b>Enable</b> on the <a href="https://console.cloud.google.com/apis/library/androidpublisher.googleapis.com" target="_blank" rel="noopener">Play Android Developer API</a> and the <a href="https://console.cloud.google.com/apis/library/playdeveloperreporting.googleapis.com" target="_blank" rel="noopener">Play Developer Reporting API</a>.</li>
        <template v-if="mode === 'oauth'">
          <li>Open <a href="https://console.cloud.google.com/auth/overview" target="_blank" rel="noopener">Google Auth Platform</a> → <b>Get started</b>. Choose <b>Internal</b> if you have Google Workspace; otherwise <b>External</b>, then under <b>Audience</b> click <b>Publish app</b> (in "Testing" Google signs you out every 7 days).</li>
          <li>Go to <b>Clients → Create client</b>, type <b>Desktop app</b>, and click <b>Download JSON</b> in the dialog. That's the file to choose below.</li>
        </template>
        <template v-else>
          <li>In <a href="https://console.cloud.google.com/iam-admin/serviceaccounts" target="_blank" rel="noopener">IAM → Service accounts</a>, create one, then <b>Keys → Add key → JSON</b>.</li>
          <li>In <a href="https://play.google.com/console/users-and-permissions" target="_blank" rel="noopener">Play Console → Users and permissions</a>, invite the service account's email with <b>View app information and download bulk reports</b> and <b>View financial data</b>. Reports can take up to 24 hours to open up.</li>
        </template>
        <li>For the reports bucket: Play Console → <b>Download reports → Statistics</b> → <b>Copy Cloud Storage URI</b>, and paste it below.</li>
      </ol>
    </details>

    <div class="field">
      <span>{{ mode === 'oauth' ? 'OAuth client file' : 'Service account key' }}</span>
      <div class="file">
        <label class="btn">
          <input ref="fileInput" type="file" accept=".json,application/json" @change="fileName = fileInput.files[0]?.name || ''" />
          Choose {{ mode === 'oauth' ? 'client_secret_….json' : 'key .json' }}
        </label>
        <span class="small muted">{{ fileName || (cur && cur.mode === mode ? 'Using the saved file' : 'No file chosen') }}</span>
      </div>
    </div>
    <label class="field">
      <span>Reports bucket</span>
      <input type="text" v-model.trim="reportsBucket" placeholder="gs://pubsite_prod_1234567890123456789/stats/installs/" autocomplete="off" />
      <small>Needed for installs, ratings and revenue. Reviews, crashes and releases work without it.</small>
    </label>
    <label class="field">
      <span>Google's fee on your sales</span>
      <div class="row"><input type="number" v-model.number="feePct" min="0" max="99" style="width: 90px" /> %</div>
      <small>15% for most developers (30% above $1M a year). Apple reports its own net amount.</small>
    </label>

    <p v-if="error" class="error-text">{{ error }}</p>
    <div v-if="saved && needsSignIn" class="banner" style="margin: 0">
      <p>✓ Saved. Now sign in with a Google account that can see your apps in Play Console.</p>
      <a class="btn primary" :href="signInUrl">Sign in with Google</a>
    </div>
    <div class="actions">
      <button class="btn primary" :disabled="busy">{{ busy ? 'Checking…' : 'Save Google Play settings' }}</button>
      <a v-if="!saved && needsSignIn" class="btn" :href="signInUrl">Sign in with Google</a>
      <span v-if="cur?.connected" class="ok-text connected">✓ {{ cur.mode === 'oauth' ? 'Signed in' : `Connected as ${cur.account}` }}</span>
      <slot />
      <button v-if="cur && (cur.mode !== 'oauth' || cur.connected)" type="button" class="toggle-table" @click="remove">{{ cur.mode === 'oauth' ? 'Sign out of Google' : 'Disconnect Google Play' }}</button>
    </div>
  </form>
</template>
