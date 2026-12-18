<script setup>
// Stacked daily columns, one colour per store, with hover tooltip and a table view.
import { BarController, BarElement, CategoryScale, Chart, LinearScale, Tooltip } from 'chart.js';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { cssVar, fmtDate, state, STORES } from '../lib.js';

Chart.register(BarController, BarElement, CategoryScale, LinearScale, Tooltip);

const props = defineProps({
  dates: { type: Array, required: true },
  series: { type: Object, required: true }, // { apple: number[], google: number[] }
  stores: { type: Array, default: () => ['apple', 'google'] },
  format: { type: Function, required: true },
  loading: Boolean,
});

const canvas = ref(null);
const showTable = ref(false);
let chart = null;

const active = computed(() => props.stores.filter((s) => props.series[s]));
const hasData = computed(() => active.value.some((s) => props.series[s].some((v) => v)));

function build() {
  chart?.destroy();
  if (!canvas.value) return;
  const surface = cssVar('--surface');
  const stores = active.value;
  const value = (s, i) => props.series[s]?.[i] || 0;
  const topStore = (i) => [...stores].reverse().find((s) => value(s, i) > 0);

  chart = new Chart(canvas.value, {
    type: 'bar',
    data: {
      labels: props.dates,
      datasets: stores.map((s, si) => ({
        label: STORES[s].label,
        data: props.series[s].map((v) => v || 0),
        backgroundColor: cssVar(`--series-${s}`),
        hoverBackgroundColor: cssVar(`--series-${s}`),
        maxBarThickness: 24,
        borderSkipped: false,
        // 4px rounded data-end on the top segment only; square at the baseline.
        borderRadius: (c) => (topStore(c.dataIndex) === s ? { topLeft: 4, topRight: 4, bottomLeft: 0, bottomRight: 0 } : 0),
        // 2px surface gap between stacked segments.
        borderColor: surface,
        borderWidth: (c) => (stores.slice(si + 1).some((o) => value(o, c.dataIndex) > 0) && value(s, c.dataIndex) > 0
          ? { top: 2, left: 0, right: 0, bottom: 0 } : 0),
      })),
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: {
          stacked: true,
          grid: { display: false },
          border: { color: cssVar('--axis') },
          ticks: { color: cssVar('--ink-2'), maxRotation: 0, autoSkipPadding: 16, callback: (_, i) => fmtDate(props.dates[i]) },
        },
        y: {
          stacked: true,
          beginAtZero: true,
          grid: { color: cssVar('--grid'), lineWidth: 1 },
          border: { display: false },
          ticks: { color: cssVar('--ink-2'), maxTicksLimit: 5, precision: 0, callback: (v) => props.format(v) },
        },
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: cssVar('--surface'),
          borderColor: cssVar('--axis'),
          borderWidth: 1,
          titleColor: cssVar('--ink-2'),
          bodyColor: cssVar('--ink'),
          bodyFont: { weight: '600' },
          padding: 10,
          boxWidth: 10,
          boxHeight: 2,
          usePointStyle: false,
          callbacks: {
            title: (items) => fmtDate(props.dates[items[0].dataIndex], { weekday: 'short', day: 'numeric', month: 'short' }),
            label: (item) => ` ${props.format(item.raw)}  ${item.dataset.label}`,
            footer: (items) => (items.length > 1 ? `Total ${props.format(items.reduce((s, i) => s + i.raw, 0))}` : ''),
          },
          footerColor: cssVar('--ink-2'),
          footerFont: { weight: '500' },
        },
      },
    },
  });
}

onMounted(build);
watch(() => [props.dates, props.series, state.dark], build, { deep: false });
onBeforeUnmount(() => chart?.destroy());
</script>

<template>
  <div>
    <div class="legend" v-if="active.length > 1" style="margin-bottom: 10px">
      <span v-for="s in active" :key="s"><i class="key" :class="s"></i>{{ STORES[s].label }}</span>
    </div>
    <div class="chart-box" :class="{ loading }">
      <canvas ref="canvas" role="img" :aria-label="`Daily values by store, ${dates[0]} to ${dates.at(-1)}`"></canvas>
      <div v-if="!hasData" class="empty" style="position:absolute;inset:0;display:grid;place-items:center">No data in this period yet</div>
    </div>
    <div style="margin-top: 8px">
      <button class="toggle-table" @click="showTable = !showTable">{{ showTable ? 'Hide table' : 'Show as table' }}</button>
    </div>
    <div v-if="showTable" class="table-wrap" style="max-height: 260px; overflow-y: auto; margin-top: 8px">
      <table>
        <thead><tr><th>Date</th><th v-for="s in active" :key="s" class="num">{{ STORES[s].label }}</th></tr></thead>
        <tbody>
          <tr v-for="(d, i) in [...dates].reverse()" :key="d">
            <td>{{ fmtDate(d, { weekday: 'short', day: 'numeric', month: 'short' }) }}</td>
            <td v-for="s in active" :key="s" class="num">{{ format(series[s][dates.length - 1 - i] || 0) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
