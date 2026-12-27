import { DEFECT_HZ } from '../plant/bearing.ts';
import { DANGER_RMS, type Forecaster } from '../maintenance/forecast.ts';

const path = (points: [number, number][]) => points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
const W = 640; const H = 260; const LEFT = 46; const BOTTOM = 40;

/** Overall vibration so far, the danger line, and where the forecast says it is heading. */
export function trend(f: Forecaster): string {
  const { readings, forecast } = f;
  if (readings.length < 2) return '';
  const now = readings.at(-1)!.hour;
  const ahead = forecast.likely !== undefined && forecast.likely < 400 ? forecast.likely : 0;
  const first = Math.max(1, now - 200);
  const last = Math.max(first + 48, now + ahead * 1.12);
  const top = 10;
  const x = (h: number) => LEFT + ((h - first) / (last - first)) * (W - LEFT - 8);
  const y = (v: number) => 8 + (1 - Math.min(v, top) / top) * (H - BOTTOM - 8);
  const shown = readings.filter((r) => r.hour >= first);
  const tick = [50, 100, 200].find((t) => (last - first) / t < 4.5) ?? 500;
  const ticks = Array.from({ length: 8 }, (_, i) => Math.ceil(first / tick) * tick + i * tick).filter((h) => h <= last && x(h) < W - 20);
  let ghost = '';
  if (ahead > 1) {
    const start = shown.at(-1)!.rms;
    const base = readings.slice(0, 24).reduce((s, r) => s + r.rms, 0) / 24;
    const from = Math.max(0.05, start ** 2 - base ** 2);
    const rate = Math.log((DANGER_RMS ** 2 - base ** 2) / from) / ahead;
    ghost = `<path class="ghost" d="${path(Array.from({ length: 30 }, (_, i) => { const h = (ahead * i) / 29; return [x(now + h), y(Math.sqrt(base ** 2 + from * Math.exp(rate * h)))]; }))}"/><circle class="end" cx="${x(now + ahead)}" cy="${y(DANGER_RMS)}" r="5"/>`;
  }
  return `<g class="axis">${[0, 5, 10].map((v) => `<line x1="${LEFT}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text x="${LEFT - 8}" y="${y(v) + 5}" text-anchor="end">${v}</text>`).join('')}${ticks.map((h) => `<text x="${x(h)}" y="${H - 9}" text-anchor="middle">${h} h</text>`).join('')}</g>
    <line class="danger" x1="${LEFT}" x2="${W}" y1="${y(DANGER_RMS)}" y2="${y(DANGER_RMS)}"/><text class="danger-label" x="${LEFT + 6}" y="${y(DANGER_RMS) - 7}">Danger</text>
    <path class="series" d="${path(shown.map((r) => [x(r.hour), y(r.rms)]))}"/>${ghost}`;
}

/** The latest recording split into frequencies. A damaged bearing stands out at its own three. */
export function frequencies(f: Forecaster): string {
  const spec = f.latest?.spectrum;
  if (!spec) return '';
  const max = 320; const top = Math.max(2, ...spec.subarray(5, max));
  const x = (hz: number) => LEFT + (hz / max) * (W - LEFT - 8);
  const y = (v: number) => 40 + (1 - v / top) * (H - BOTTOM - 40);
  const marks = [1, 2, 3].map((k) => `<line class="mark" x1="${x(DEFECT_HZ * k)}" x2="${x(DEFECT_HZ * k)}" y1="38" y2="${H - BOTTOM}"/>`).join('');
  return `<g class="axis"><line x1="${LEFT}" x2="${W}" y1="${y(0)}" y2="${y(0)}"/>${[0, 100, 200, 300].map((h) => `<text x="${x(h)}" y="${H - 9}" text-anchor="middle">${h} Hz</text>`).join('')}</g>
    ${marks}<text class="mark-label" x="${x(DEFECT_HZ) + 6}" y="28">Bearing damage shows here</text><path class="series" d="${path(Array.from({ length: max - 4 }, (_, i) => [x(i + 5), y(spec[i + 5])]))}"/>`;
}
