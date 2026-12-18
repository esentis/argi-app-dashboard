// Small helpers shared by the setup forms.
import { reactive } from 'vue';
import { api } from '../lib.js';

export const setup = reactive({ data: null });

export async function loadSetup() {
  setup.data = await api('/api/setup');
  return setup.data;
}

export async function post(path, body) {
  return api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

export const readFile = (input) => input?.files?.[0]?.text();

export const CURRENCIES = ['EUR', 'USD', 'GBP', 'CAD', 'AUD', 'JPY', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'RON', 'TRY', 'BRL', 'MXN', 'INR', 'KRW', 'CNY', 'SGD', 'NZD', 'ZAR'];
