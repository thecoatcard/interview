// Charts for chat answers, drawn as SVG strings. Every text value is escaped, and no data leaves the page.
// Same logic as AiMagic-Flow/chat-rich.mjs.

type ChartType = 'bar' | 'line' | 'scatter' | 'pie' | 'donut';
export interface ChartSpec {
  type: ChartType;
  title: string;
  subtitle: string;
  unit: string;
  xLabel: string;
  labels: string[];
  /** Category charts use data. Scatter uses points. */
  series: { name: string; data: number[]; points: [number, number][] }[];
}
interface Scale { min: number; max: number; ticks: number[] }
interface Body { svg: string; names: string[]; showLegend: boolean }

const PALETTE = ['#3b82f6', '#22c55e', '#f97316', '#eab308', '#a855f7', '#14b8a6', '#ec4899', '#94a3b8'];
const CHART_TYPES = new Set<string>(['bar', 'line', 'scatter', 'pie', 'donut']);
const MAX_SERIES = 8;
const MAX_POINTS = 200;
const W = 640;
const H = 320;
const PAD = { left: 56, right: 18, top: 14, bottom: 34 };

const escapeHtml = (value: unknown) => String(value).replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char] as string));

const isNum = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const text = (value: unknown, max = 120) => (typeof value === 'string' ? value.slice(0, max) : '');

/** Reads a chart block. Returns a clean spec, or null when it is not usable (the block then shows as code). */
export function parseChartSpec(source: string): ChartSpec | null {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let raw: any;
  try {
    raw = JSON.parse(source);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || !CHART_TYPES.has(raw.type)) return null;
  const list = Array.isArray(raw.series) ? raw.series : [];
  if (!list.length || list.length > MAX_SERIES) return null;
  const scatter = raw.type === 'scatter';
  const series: ChartSpec['series'] = [];
  for (const item of list) {
    if (!item || !Array.isArray(item.data) || !item.data.length || item.data.length > MAX_POINTS) return null;
    const data: number[] = [];
    const points: [number, number][] = [];
    for (const entry of item.data as unknown[]) {
      if (scatter) {
        if (!Array.isArray(entry) || !isNum(entry[0]) || !isNum(entry[1])) return null;
        points.push([entry[0], entry[1]]);
      } else {
        if (!isNum(entry)) return null;
        data.push(entry);
      }
    }
    series.push({ name: text(item.name, 60), data, points });
  }
  let labels: string[] = [];
  if (!scatter) {
    labels = (Array.isArray(raw.labels) ? raw.labels : []).slice(0, MAX_POINTS).map((label: unknown) => text(String(label ?? ''), 40));
    const longest = Math.max(...series.map((s) => s.data.length));
    while (labels.length < longest) labels.push(String(labels.length + 1));
  }
  if ((raw.type === 'pie' || raw.type === 'donut') && series[0].data.some((value) => value < 0)) return null;
  return { type: raw.type, title: text(raw.title), subtitle: text(raw.subtitle, 200), unit: text(raw.unit, 12), xLabel: text(raw.xLabel, 40), labels, series };
}

function niceStep(range: number, target: number) {
  const rough = range / target;
  const power = 10 ** Math.floor(Math.log10(rough));
  const fraction = rough / power;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
  return nice * power;
}

function niceScale(min: number, max: number): Scale {
  if (min === max) { max = min + 1; }
  const step = niceStep(max - min, 4);
  const low = Math.floor(min / step) * step;
  const high = Math.ceil(max / step) * step;
  const ticks = [];
  for (let value = low; value <= high + step / 2; value += step) ticks.push(Number(value.toPrecision(12)));
  return { min: low, max: high, ticks };
}

function compact(value: number) {
  const abs = Math.abs(value);
  if (abs >= 1e9) return `${+(value / 1e9).toFixed(1)}B`;
  if (abs >= 1e6) return `${+(value / 1e6).toFixed(1)}M`;
  if (abs >= 1e4) return `${+(value / 1e3).toFixed(1)}K`;
  return String(+value.toFixed(2));
}

const color = (index: number) => PALETTE[index % PALETTE.length];
const attr = (value: unknown) => escapeHtml(value);

function legend(items: string[]) {
  return `<div class="rich-chart-legend">${items.map((item, index) => `<span><i style="background:${color(index)}"></i>${escapeHtml(item)}</span>`).join('')}</div>`;
}

function axisBox(scaleY: Scale, fmt: (tick: number) => string) {
  const sy = (value: number) => PAD.top + (1 - (value - scaleY.min) / (scaleY.max - scaleY.min)) * (H - PAD.top - PAD.bottom);
  const grid = scaleY.ticks.map((tick) => `<line class="rich-chart-grid" x1="${PAD.left}" x2="${W - PAD.right}" y1="${sy(tick).toFixed(1)}" y2="${sy(tick).toFixed(1)}"/><text class="rich-chart-axis" x="${PAD.left - 8}" y="${(sy(tick) + 4).toFixed(1)}" text-anchor="end">${escapeHtml(fmt(tick))}</text>`).join('');
  return { sy, grid };
}

function categoryChart(spec: ChartSpec): Body {
  const values = spec.series.flatMap((s) => s.data);
  const scaleY = niceScale(Math.min(0, ...values), Math.max(0, ...values));
  const unit = spec.unit ? ` ${spec.unit}` : '';
  const { sy, grid } = axisBox(scaleY, (tick) => `${compact(tick)}${unit}`);
  const count = Math.max(...spec.series.map((s) => s.data.length));
  const band = (W - PAD.left - PAD.right) / count;
  const baseline = sy(Math.max(0, scaleY.min));
  const labels = spec.labels.slice(0, count).map((label, i) => `<text class="rich-chart-axis" x="${(PAD.left + band * (i + 0.5)).toFixed(1)}" y="${H - 10}" text-anchor="middle">${escapeHtml(label)}</text>`).join('');
  let marks = '';
  if (spec.type === 'bar') {
    const inner = band * 0.72;
    const barWidth = inner / spec.series.length;
    spec.series.forEach((series, si) => {
      series.data.forEach((value, i) => {
        const x = PAD.left + band * i + (band - inner) / 2 + barWidth * si + 1;
        const y = Math.min(sy(value), baseline);
        const height = Math.max(1, Math.abs(sy(value) - baseline));
        const tip = `${spec.labels[i]}\n${series.name || 'Value'}: ${compact(value)}${unit}`;
        marks += `<rect class="rich-chart-mark" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(2, barWidth - 2).toFixed(1)}" height="${height.toFixed(1)}" rx="4" fill="${color(si)}" data-tip="${attr(tip)}"/>`;
      });
    });
  } else {
    spec.series.forEach((series, si) => {
      const points = series.data.map((value, i) => [PAD.left + band * (i + 0.5), sy(value)]);
      marks += `<polyline class="rich-chart-line" fill="none" stroke="${color(si)}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" points="${points.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')}"/>`;
      points.forEach((p) => { marks += `<circle class="rich-chart-dot" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3.6" fill="${color(si)}"/>`; });
    });
    // One invisible column per label, so the tooltip lists every series at that point.
    for (let i = 0; i < count; i += 1) {
      const lines = [spec.labels[i], ...spec.series.filter((s) => i < s.data.length).map((s) => `${s.name || 'Value'}: ${compact(s.data[i])}${unit}`)];
      marks += `<rect class="rich-chart-hit" x="${(PAD.left + band * i).toFixed(1)}" y="${PAD.top}" width="${band.toFixed(1)}" height="${H - PAD.top - PAD.bottom}" fill="transparent" data-tip="${attr(lines.join('\n'))}"/>`;
    }
  }
  return { svg: `${grid}${labels}${marks}`, names: spec.series.map((s, i) => s.name || `Series ${i + 1}`), showLegend: spec.series.length > 1 };
}

function scatterChart(spec: ChartSpec): Body {
  const xs = spec.series.flatMap((s) => s.points.map((p) => p[0]));
  const ys = spec.series.flatMap((s) => s.points.map((p) => p[1]));
  const scaleX = niceScale(Math.min(...xs), Math.max(...xs));
  const scaleY = niceScale(Math.min(0, ...ys), Math.max(...ys));
  const unit = spec.unit ? ` ${spec.unit}` : '';
  const { sy, grid } = axisBox(scaleY, (tick) => `${compact(tick)}${unit}`);
  const sx = (value: number) => PAD.left + ((value - scaleX.min) / (scaleX.max - scaleX.min)) * (W - PAD.left - PAD.right);
  const ticks = scaleX.ticks.map((tick) => `<text class="rich-chart-axis" x="${sx(tick).toFixed(1)}" y="${H - 10}" text-anchor="middle">${escapeHtml(compact(tick))}</text>`).join('');
  let marks = '';
  spec.series.forEach((series, si) => {
    series.points.forEach(([x, y]) => {
      const tip = `${series.name || 'Point'}\n(${compact(x)}, ${compact(y)}${unit})`;
      marks += `<circle class="rich-chart-mark" cx="${sx(x).toFixed(1)}" cy="${sy(y).toFixed(1)}" r="5" fill="${color(si)}" data-tip="${attr(tip)}"/>`;
    });
  });
  return { svg: `${grid}${ticks}${marks}`, names: spec.series.map((s, i) => s.name || `Series ${i + 1}`), showLegend: spec.series.length > 1 };
}

function pieChart(spec: ChartSpec): Body | null {
  const values = spec.series[0].data;
  const total = values.reduce((sum, value) => sum + value, 0);
  const cx = W / 2;
  const cy = H / 2;
  const radius = 128;
  const inner = spec.type === 'donut' ? radius * 0.55 : 0;
  const unit = spec.unit ? ` ${spec.unit}` : '';
  if (total <= 0) return null;
  let angle = -Math.PI / 2;
  let marks = '';
  values.forEach((value, i) => {
    if (value <= 0) return;
    const sweep = (value / total) * Math.PI * 2;
    const full = sweep >= Math.PI * 2 - 1e-6;
    const end = angle + (full ? Math.PI * 2 - 0.0001 : sweep);
    const pt = (r: number, a: number) => `${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`;
    const large = sweep > Math.PI ? 1 : 0;
    const d = inner
      ? `M${pt(radius, angle)} A${radius},${radius} 0 ${large} 1 ${pt(radius, end)} L${pt(inner, end)} A${inner},${inner} 0 ${large} 0 ${pt(inner, angle)} Z`
      : `M${cx},${cy} L${pt(radius, angle)} A${radius},${radius} 0 ${large} 1 ${pt(radius, end)} Z`;
    const tip = `${spec.labels[i]}\n${compact(value)}${unit} (${((value / total) * 100).toFixed(1)}%)`;
    marks += `<path class="rich-chart-mark rich-chart-slice" d="${d}" fill="${color(i)}" data-tip="${attr(tip)}"/>`;
    angle += sweep;
  });
  return { svg: marks, names: spec.labels.slice(0, values.length), showLegend: true };
}

/** The chart as an HTML figure (title, SVG, legend), or null when the data cannot be drawn. */
export function renderChartHtml(spec: ChartSpec | null): string | null {
  if (!spec) return null;
  const body = spec.type === 'scatter' ? scatterChart(spec) : (spec.type === 'pie' || spec.type === 'donut') ? pieChart(spec) : categoryChart(spec);
  if (!body) return null;
  const head = `${spec.title ? `<div class="rich-chart-title">${escapeHtml(spec.title)}</div>` : ''}${spec.subtitle ? `<div class="rich-chart-sub">${escapeHtml(spec.subtitle)}</div>` : ''}`;
  const label = spec.title || `${spec.type} chart`;
  return `<figure class="rich-chart">${head}<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${attr(label)}" preserveAspectRatio="xMidYMid meet">${body.svg}</svg>${body.showLegend ? legend(body.names) : ''}<div class="rich-chart-tip" role="tooltip" hidden></div></figure>`;
}

/** One tooltip per chart, driven by the data-tip attributes. Returns the cleanup. */
export function attachChartTooltip(figure: HTMLElement): () => void {
  const tip = figure.querySelector<HTMLElement>('.rich-chart-tip');
  if (!tip) return () => {};
  const move = (event: PointerEvent) => {
    const target = (event.target as Element | null)?.closest?.('[data-tip]');
    if (!target) { tip.hidden = true; return; }
    tip.textContent = target.getAttribute('data-tip');
    tip.hidden = false;
    const box = figure.getBoundingClientRect();
    const x = Math.min(event.clientX - box.left + 12, Math.max(0, box.width - tip.offsetWidth - 4));
    tip.style.left = `${Math.max(0, x)}px`;
    tip.style.top = `${Math.max(0, event.clientY - box.top - tip.offsetHeight - 10)}px`;
  };
  const hide = () => { tip.hidden = true; };
  figure.addEventListener('pointermove', move);
  figure.addEventListener('pointerleave', hide);
  return () => {
    figure.removeEventListener('pointermove', move);
    figure.removeEventListener('pointerleave', hide);
  };
}
