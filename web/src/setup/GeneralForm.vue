<script setup>
import { ref } from 'vue';
import { state } from '../lib.js';
import { CURRENCIES, loadSetup, post, setup } from './forms.js';

const emit = defineEmits(['saved']);
defineProps({ submitLabel: { type: String, default: 'Save' } });
const d = setup.data;
const name = ref(d.brand.name === 'App Dashboard' && d.firstRun ? '' : d.brand.name);
const accentColor = ref(d.brand.accentColor);
const logoUrl = ref(d.brand.logoUrl);
const currency = ref(d.currency);
const error = ref('');
const busy = ref(false);

async function save() {
  busy.value = true;
  error.value = '';
  try {
    await post('/api/setup/general', { name: name.value, accentColor: accentColor.value, logoUrl: logoUrl.value, currency: currency.value });
    document.documentElement.style.setProperty('--accent', accentColor.value);
    state.config = { ...state.config, brand: { name: name.value || 'App Dashboard', accentColor: accentColor.value, logoUrl: logoUrl.value }, currency: currency.value };
    document.title = state.config.brand.name;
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
  <form class="form" @submit.prevent="save">
    <label class="field">
      <span>Dashboard name</span>
      <input type="text" v-model="name" placeholder="e.g. Acme Games" maxlength="60" />
      <small>Shown in the header and the browser tab.</small>
    </label>
    <label class="field">
      <span>Currency</span>
      <select v-model="currency">
        <option v-for="c in CURRENCIES" :key="c" :value="c">{{ c }}</option>
      </select>
      <small>Revenue from both stores is converted to this, using daily exchange rates.</small>
    </label>
    <div class="field">
      <span>Accent colour</span>
      <div class="row"><input type="color" v-model="accentColor" aria-label="Accent colour" /><span class="muted small">Buttons and highlights. Chart colours stay fixed so they're readable for everyone.</span></div>
    </div>
    <label class="field">
      <span>Logo URL <span class="muted">(optional)</span></span>
      <input type="url" v-model="logoUrl" placeholder="https://…/logo.png" />
    </label>
    <p v-if="error" class="error-text">{{ error }}</p>
    <div class="actions"><button class="btn primary" :disabled="busy">{{ busy ? 'Saving…' : submitLabel }}</button><slot /></div>
  </form>
</template>
