<script setup>
import { ref } from 'vue';
import { api } from '../lib.js';
import { loadSetup, post, readFile, setup } from './forms.js';

const emit = defineEmits(['saved']);
defineProps({ submitLabel: { type: String, default: 'Connect App Store' } });
const cur = setup.data.apple;
const issuerId = ref(cur?.issuerId || '');
const keyId = ref(cur?.keyId || '');
const vendorNumber = ref(cur?.vendorNumber || '');
const fileInput = ref(null);
const fileName = ref('');
const error = ref('');
const result = ref('');
const busy = ref(false);

async function onFile() {
  const f = fileInput.value.files[0];
  fileName.value = f?.name || '';
  const m = f?.name.match(/AuthKey_([A-Z0-9]{10})\.p8/);
  if (m && !keyId.value) keyId.value = m[1]; // the file name carries the Key ID
}

async function save() {
  busy.value = true;
  error.value = '';
  result.value = '';
  try {
    const r = await post('/api/setup/apple', {
      issuerId: issuerId.value, keyId: keyId.value, vendorNumber: vendorNumber.value, privateKey: await readFile(fileInput.value),
    });
    result.value = `Connected. Found ${r.apps} app${r.apps === 1 ? '' : 's'}.`;
    await loadSetup();
    emit('saved');
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}

async function remove() {
  if (!confirm('Disconnect the App Store? The stored key file is deleted. To reconnect you need the .p8 file again, and Apple lets you download it only once.')) return;
  await api('/api/setup/apple', { method: 'DELETE' });
  await loadSetup();
  emit('saved');
}
</script>

<template>
  <form class="form" @submit.prevent="save">
    <details class="help" :open="!cur">
      <summary>Where do I get these? (about 3 minutes)</summary>
      <ol>
        <li>Open <a href="https://appstoreconnect.apple.com/access/integrations/api" target="_blank" rel="noopener">App Store Connect → Users and Access → Integrations</a>. If you see <b>Request Access</b>, the Account Holder clicks it once and accepts the terms.</li>
        <li>Click <b>Generate API Key</b>. Any name; for access choose <b>Sales and Reports</b>. It can read your stats but can't change anything.</li>
        <li>Copy the <b>Issuer ID</b> (above the table) and the new key's <b>Key ID</b>, then click <b>Download</b> to get the <code>AuthKey_….p8</code> file. Apple lets you download it only once, so keep a copy.</li>
        <li>Your <b>vendor number</b> is in the top-left corner of <a href="https://appstoreconnect.apple.com/itc/payments_and_financial_reports" target="_blank" rel="noopener">Payments and Financial Reports</a>.</li>
      </ol>
    </details>
    <div class="field">
      <span>Key file</span>
      <div class="file">
        <label class="btn">
          <input ref="fileInput" type="file" accept=".p8" @change="onFile" />
          Choose AuthKey_….p8
        </label>
        <span class="small muted">{{ fileName || (cur ? `Using the saved key ${cur.keyId}` : 'No file chosen') }}</span>
      </div>
    </div>
    <label class="field"><span>Issuer ID</span><input type="text" v-model.trim="issuerId" placeholder="69a6de70-03db-47e3-e053-5b8c7c11a4d1" autocomplete="off" /></label>
    <label class="field"><span>Key ID</span><input type="text" v-model.trim="keyId" placeholder="2X9R4HXF34" autocomplete="off" /><small>Filled in from the file name when you choose the key.</small></label>
    <label class="field"><span>Vendor number</span><input type="text" v-model.trim="vendorNumber" placeholder="85912345" inputmode="numeric" autocomplete="off" /></label>
    <p v-if="error" class="error-text">{{ error }}</p>
    <p v-if="result" class="ok-text">✓ {{ result }}</p>
    <div class="actions">
      <button class="btn primary" :disabled="busy">{{ busy ? 'Checking with Apple…' : submitLabel }}</button>
      <slot />
      <button v-if="cur" type="button" class="toggle-table" @click="remove">Disconnect App Store</button>
    </div>
  </form>
</template>
