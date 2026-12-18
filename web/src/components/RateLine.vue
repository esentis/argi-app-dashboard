<script setup>
// One rate over time (crash or ANR rate) with Google's bad-behaviour threshold as a dashed reference line.
import { CategoryScale, Chart, LinearScale, LineController, LineElement, PointElement, Tooltip } from 'chart.js';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { cssVar, fmtDate, fmtPct, state } from '../lib.js';

Chart.register(LineController, LineElement, PointElement, CategoryScale, LinearScale, Tooltip);

const props = defineProps({
  dates: Array,
  values: Array,
  limit: Number,
  name: String,
});
const canvas = ref(null);
const showTable = ref(false);
let chart = null;
const points = computed(() => props.values.map((v, i) => [props.dates[i], v]).filter(([, v]) => v != null));

function build() {
  chart?.destroy();
  if (!canvas.value || !points.value.length) return;
  const dates = points.value.map(([d]) => d);
  chart = new Chart(canvas.value, {
    type: 'line',
    data: {
      labels: dates,
      datasets: [
        {
          label: props.name,
          data: points.value.map(([, v]) => v),
          borderColor: cssVar('--series-google'),
          borderWidth: 2,
          borderCapStyle: 'round',
          borderJoinStyle: 'round',
          pointRadius: (c) => (c.dataIndex === dates.length - 1 ? 4 : 0),
          pointBackgroundColor: cssVar('--series-google'),
          pointBorderColor: cssVar('--surface'),
          pointBorderWidth: 2,
          pointHoverRadius: 5,
          tension: 0,
        },
        {
          label: `Bad behaviour threshold ${fmtPct(props.limit)}`,
          data: dates.map(() => props.limit),
          borderColor: cssVar('--ink-2'),
          borderWidth: 1.5,
          borderDash: [6, 4],
          pointRadius: 0,
          pointHoverRadius: 0,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: { grid: { display: false }, border: { color: cssVar('--axis') }, ticks: { color: cssVar('--ink-2'), maxRotation: 0, autoSkipPadding: 16, callback: (_, i) => fmtDate(dates[i]) } },
        y: { beginAtZero: true, grid: { color: cssVar('--grid') }, border: { display: false }, ticks: { color: cssVar('--ink-2'), maxTicksLimit: 5, callback: (v) => fmtPct(v, 1) } },
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: cssVar('--surface'), borderColor: cssVar('--axis'), borderWidth: 1,
          titleColor: cssVar('--ink-2'), bodyColor: cssVar('--ink'), padding: 10, boxWidth: 10, boxHeight: 2,
          callbacks: {
            title: (items) => fmtDate(dates[items[0].dataIndex], { weekday: 'short', day: 'numeric', month: 'short' }),
            label: (item) => ` ${fmtPct(item.raw)}  ${item.datasetIndex ? 'Threshold' : props.name}`,
          },
        },
      },
    },
  });
}

onMounted(build);
watch(() => [props.values, state.dark], build);
onBeforeUnmount(() => chart?.destroy());
</script>

<template>
  <div>
    <div v-if="!points.length" class="empty">Google hasn't published vitals for this app yet. Small apps often have too few sessions.</div>
    <template v-else>
      <div class="chart-box" style="height: 180px"><canvas ref="canvas" role="img" :aria-label="`${name} by day`"></canvas></div>
      <div class="small muted" style="margin-top: 6px">Dashed line: Google Play's bad-behaviour threshold ({{ fmtPct(limit) }}). Staying above it can hurt store visibility.</div>
      <button class="toggle-table" style="margin-top: 6px" @click="showTable = !showTable">{{ showTable ? 'Hide table' : 'Show as table' }}</button>
      <table v-if="showTable" style="margin-top: 6px">
        <thead><tr><th>Date</th><th class="num">{{ name }}</th></tr></thead>
        <tbody><tr v-for="[d, v] in [...points].reverse()" :key="d"><td>{{ fmtDate(d) }}</td><td class="num">{{ fmtPct(v) }}</td></tr></tbody>
      </table>
    </template>
  </div>
</template>
