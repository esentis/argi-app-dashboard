<script setup>
import { StoreIcon } from './Bits.js';
// Side-by-side columns per store (daily, or weekly/monthly on long ranges), with a hover tooltip and a daily table view.
import { BarController, BarElement, CategoryScale, Chart, LinearScale, Tooltip } from 'chart.js';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { cssVar, fmtDate, state, STORES } from '../lib.js';

Chart.register(BarController, BarElement, CategoryScale, LinearScale, Tooltip);

const props = defineProps({
  dates: { type: Array, required: true },
  series: { type: Object, required: true }, // { apple: number[], google: number[] }
  stores: { type: Array, default: () => ['apple', 'google'] },
  format: { type: Function, required: true },
  title: { type: String, required: true }, // e.g. "Downloads" → "Downloads per week"
  sub: String,
  cumulative: Boolean, // one neutral series: running total of all stores
  loading: Boolean,
});

const canvas = ref(null);
const showTable = ref(false);
let chart = null;

const active = computed(() => props.stores.filter((s) => props.series[s]));
const hasData = computed(() => active.value.some((s) => props.series[s].some((v) => v)));

// Few, wide bars like the concept: days up to a month, weeks up to ~4 months, then calendar months.
const unit = computed(() => (props.dates.length <= 31 ? 'day' : props.dates.length <= 120 ? 'week' : 'month'));
const buckets = computed(() => {
  const d = props.dates;
  if (unit.value === 'day') return d.map((x, i) => ({ start: x, end: x, idx: [i] }));
  const out = [];
  if (unit.value === 'week') {
    // 7-day chunks counted back from the last day, so the newest bar is a full week.
    for (let end = d.length - 1; end >= 0; end -= 7) {
      const start = Math.max(0, end - 6);
      out.unshift({ start: d[start], end: d[end], idx: Array.from({ length: end - start + 1 }, (_, k) => start + k) });
    }
  } else {
    d.forEach((x, i) => {
      const last = out.at(-1);
      if (last && last.start.slice(0, 7) === x.slice(0, 7)) { last.end = x; last.idx.push(i); }
      else out.push({ start: x, end: x, idx: [i] });
    });
  }
  return out;
});
const total = (s, b) => b.idx.reduce((sum, i) => sum + (props.series[s]?.[i] || 0), 0);
const heading = computed(() => (props.cumulative ? 'Running total' : `${props.title} per ${unit.value}`));

// Numbers on top of the bars, as long as there are few enough to read (like a printed report).
const valueLabels = {
  id: 'valueLabels',
  afterDatasetsDraw(c) {
    if (c.data.labels.length > 16) return;
    const { ctx } = c;
    ctx.save();
    ctx.font = `600 ${c.data.datasets.length > 1 ? 12 : 13}px system-ui, -apple-system, sans-serif`;
    ctx.fillStyle = cssVar('--ink');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    c.data.datasets.forEach((d, di) => c.getDatasetMeta(di).data.forEach((bar, i) => {
      if (d.data[i]) ctx.fillText(props.format(d.data[i]), bar.x, bar.y - 4);
    }));
    ctx.restore();
  },
};
const bucketLabel = (b, long) => (unit.value === 'month'
  ? fmtDate(b.start, { month: long ? 'long' : 'short', ...(long ? { year: 'numeric' } : {}) })
  : unit.value === 'week' && long ? `${fmtDate(b.start)} – ${fmtDate(b.end)}`
  : fmtDate(b.start, long ? { weekday: 'short', day: 'numeric', month: 'short' } : undefined));

function build() {
  chart?.destroy();
  if (!canvas.value) return;
  const stores = active.value;
  const bs = buckets.value;

  const labelled = bs.length <= 16; // numbers sit on the bars, so the y-axis can go
  chart = new Chart(canvas.value, {
    type: 'bar',
    data: {
      labels: bs.map((b) => b.start),
      datasets: props.cumulative
        ? [{
          label: 'Running total',
          data: bs.map((_, bi) => bs.slice(0, bi + 1).reduce((sum, b) => sum + stores.reduce((x, s) => x + total(s, b), 0), 0)),
          backgroundColor: cssVar('--ink-2'),
          hoverBackgroundColor: cssVar('--ink'),
          maxBarThickness: 56,
          barPercentage: 0.9,
          categoryPercentage: 0.8,
          borderRadius: { topLeft: 4, topRight: 4, bottomLeft: 0, bottomRight: 0 },
          borderSkipped: 'start',
        }]
        : stores.map((s) => ({
          label: STORES[s].label,
          data: bs.map((b) => total(s, b)),
          backgroundColor: cssVar(`--series-${s}`),
          hoverBackgroundColor: cssVar(`--series-${s}`),
          maxBarThickness: 28,
          barPercentage: 0.82, // small gap between the two stores' bars
          categoryPercentage: 0.72, // wider gap between days/weeks
          borderRadius: { topLeft: 4, topRight: 4, bottomLeft: 0, bottomRight: 0 },
          borderSkipped: 'start',
        })),
    },
    plugins: [valueLabels],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: {
          grid: { display: false },
          border: { color: cssVar(labelled ? '--ink' : '--axis'), width: labelled ? 1.5 : 1 },
          ticks: { color: cssVar(labelled ? '--ink' : '--ink-2'), font: { weight: labelled ? '600' : '400' }, maxRotation: 0, autoSkipPadding: 16, callback: (_, i) => bucketLabel(bs[i]).toUpperCase() },
        },
        y: {
          display: !labelled,
          grace: labelled ? '14%' : 0, // headroom for the numbers on the tallest bar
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
            title: (items) => bucketLabel(bs[items[0].dataIndex], true),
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
    <div class="card-head">
      <div><h2>{{ heading }}</h2><p v-if="sub" class="sub">{{ sub }}</p></div>
      <div class="legend" v-if="active.length > 1 && !cumulative">
        <span v-for="s in active" :key="s"><StoreIcon :store="s" decorative />{{ STORES[s].label }}</span>
      </div>
    </div>
    <div class="chart-box" :class="{ loading }">
      <canvas ref="canvas" role="img" :aria-label="`${heading} by store, ${dates[0]} to ${dates.at(-1)}`"></canvas>
      <div v-if="!hasData" class="empty" style="position:absolute;inset:0;display:grid;place-items:center">No data in this period yet</div>
    </div>
    <div v-if="!cumulative" style="margin-top: 8px">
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
