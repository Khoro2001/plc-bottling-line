import { DEFECT_HZ } from '../plant/bearing.ts';
import { peakNear, rms, spectrum } from './spectrum.ts';

/** Above this a motor of this size is in the danger zone and should not keep running. */
export const DANGER_RMS = 7.1;
/** The simple method this one is compared with: wait until the overall vibration is clearly high. */
export const SIMPLE_ALARM_RMS = 4.5;
const LEARN_HOURS = 24;
const TREND_HOURS = 40;

export interface Reading { hour: number; rms: number; defect: number }
export interface Forecast { status: 'learning' | 'healthy' | 'wearing'; early?: number; likely?: number; late?: number }

/**
 * Watches the one frequency that only a damaged bearing makes. It first learns what is normal for this motor,
 * then warns when that frequency stays well above normal, and fits a growth curve to say how long is left.
 */
export class Forecaster {
  readings: Reading[] = [];
  latest: { spectrum: Float64Array; rms: number; defect: number } | null = null;
  forecast: Forecast = { status: 'learning' };
  private mean = 0;
  private spread = 0;
  private strikes = 0;

  reset() { this.readings = []; this.latest = null; this.forecast = { status: 'learning' }; this.strikes = 0; }

  add(hour: number, wave: Float64Array) {
    const spec = spectrum(wave);
    // The three rhythms of the same damage, added together.
    const defect = [1, 2, 3].reduce((sum, k) => sum + peakNear(spec, DEFECT_HZ * k), 0);
    this.latest = { spectrum: spec, rms: rms(wave), defect };
    this.readings.push({ hour, rms: this.latest.rms, defect });
    if (this.readings.length < LEARN_HOURS) return;
    if (this.readings.length === LEARN_HOURS) {
      const values = this.readings.map((r) => r.defect);
      this.mean = values.reduce((a, b) => a + b) / values.length;
      this.spread = Math.sqrt(values.reduce((s, v) => s + (v - this.mean) ** 2, 0) / (values.length - 1));
      this.forecast = { status: 'healthy' };
      return;
    }
    // One odd reading is noise. Five in a row, far above normal, is damage.
    this.strikes = defect > this.mean + 5 * this.spread ? this.strikes + 1 : 0;
    if (this.strikes >= 5 || this.forecast.status === 'wearing') this.forecast = { status: 'wearing', ...this.hoursLeft(hour) };
  }

  /** Damage grows by a percentage, so its logarithm is a straight line. The line is followed to the danger level. */
  private hoursLeft(now: number) {
    const points = this.readings.filter((r) => r.hour > now - TREND_HOURS && r.defect > this.mean + 3 * this.spread).map((r) => [r.hour - now, Math.log(r.defect - this.mean)]);
    const n = points.length;
    if (n < 5) return {};
    const mx = points.reduce((s, p) => s + p[0], 0) / n;
    const my = points.reduce((s, p) => s + p[1], 0) / n;
    const sxx = points.reduce((s, p) => s + (p[0] - mx) ** 2, 0);
    const slope = points.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0) / sxx;
    const level = my - slope * mx;
    const residual = Math.sqrt(points.reduce((s, p) => s + (p[1] - level - slope * p[0]) ** 2, 0) / (n - 2));
    const error = residual / Math.sqrt(sxx);
    const target = Math.log(this.defectAtDanger());
    // The range is wider than the fit alone suggests, because real damage does not grow perfectly smoothly.
    const until = (rate: number) => (rate > 0.001 ? Math.max(0, (target - level) / rate) : Infinity);
    return { likely: until(slope), early: until(slope + 3.5 * error + 0.005), late: until(slope - 3.5 * error - 0.005) };
  }

  /** How strong the damage rhythm will be when the overall vibration reaches the danger level. */
  private defectAtDanger() {
    const normal = this.readings.slice(0, LEARN_HOURS).reduce((s, r) => s + r.rms ** 2, 0) / LEARN_HOURS;
    // Heights of 1, 1/2 and 1/3 add to 11/6. Their joint strength is the root of half the sum of their squares.
    return (Math.sqrt(2 * (DANGER_RMS ** 2 - normal)) / Math.sqrt(1 + 1 / 4 + 1 / 9)) * (11 / 6);
  }
}
