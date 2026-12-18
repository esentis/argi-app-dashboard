<script setup>
import { computed, ref, watch } from 'vue';
import AppleForm from './AppleForm.vue';
import AppsForm from './AppsForm.vue';
import { setup } from './forms.js';
import GeneralForm from './GeneralForm.vue';
import GoogleForm from './GoogleForm.vue';

const emit = defineEmits(['done']);
const STEPS = ['Name', 'App Store', 'Google Play', 'Apps'];
// Survives the round trip to Google's sign-in page.
const step = ref(Number(sessionStorage.getItem('setupStep')) || 0);
watch(step, (s) => sessionStorage.setItem('setupStep', s));
const d = computed(() => setup.data);
const noStore = computed(() => !d.value.apple && !d.value.google);

function finish() {
  sessionStorage.removeItem('setupStep');
  emit('done');
}
</script>

<template>
  <div class="welcome">
    <h2>{{ step === 0 ? 'Welcome! Let’s set up your dashboard' : STEPS[step] }}</h2>
    <p class="lead" v-if="step === 0">Connect the App Store, Google Play or both. Your keys stay on this computer, and the dashboard only ever reads data.</p>
    <p class="lead" v-else-if="step === 1">Skip this if you have no iOS apps.</p>
    <p class="lead" v-else-if="step === 2">Skip this if you have no Android apps.</p>
    <p class="lead" v-else>Pick the apps to track. iPhone and Android versions of the same game are paired into one row.</p>

    <div class="steps" aria-label="Setup progress">
      <span v-for="(s, i) in STEPS" :key="s" :class="{ on: i === step, done: i < step }">{{ i < step ? '✓ ' : `${i + 1}. ` }}{{ s }}</span>
    </div>

    <div class="card">
      <GeneralForm v-if="step === 0" submit-label="Continue" @saved="step = 1" />

      <AppleForm v-else-if="step === 1" @saved="step = 2">
        <button type="button" class="btn" @click="step = 2">{{ d.apple ? 'Next' : 'Skip, no iOS apps' }}</button>
        <button type="button" class="toggle-table" @click="step = 0">Back</button>
      </AppleForm>

      <template v-else-if="step === 2">
        <GoogleForm return-to="/#/welcome" @saved="step = 3">
          <button type="button" class="btn" @click="step = 3">{{ d.google?.connected ? 'Next' : 'Skip, no Android apps' }}</button>
          <button type="button" class="toggle-table" @click="step = 1">Back</button>
        </GoogleForm>
      </template>

      <template v-else>
        <div v-if="noStore" class="empty">
          Connect at least one store first.
          <div style="margin-top: 12px"><button class="btn" @click="step = 1">Back to App Store</button></div>
        </div>
        <AppsForm v-else submit-label="Finish and load data" @saved="finish">
          <button type="button" class="toggle-table" @click="step = 2">Back</button>
        </AppsForm>
      </template>
    </div>
    <p class="small muted" style="margin-top: 14px">Everything here can be changed later under Settings.</p>
  </div>
</template>
