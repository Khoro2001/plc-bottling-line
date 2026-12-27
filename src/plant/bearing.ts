/** Small repeatable random generator, so that every test and every trial can be run again exactly. */
export function random(seed: number) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, normal: () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next()) };
}

// The motor turns at 1480 rpm on a 6205 bearing: 9 balls of 7.94 mm on a 39.04 mm circle.
export const SHAFT_HZ = 1480 / 60;
/** How often a ball rolls over a damaged spot on the outer ring. Damage shows up at exactly this rhythm. */
export const DEFECT_HZ = (9 / 2) * SHAFT_HZ * (1 - 7.94 / 39.04);
export const SAMPLE_HZ = 2048;
/** One second in the simulation stands for one hour of motor life. */
export const HOURS_PER_SECOND = 1;

export class Bearing {
  hours = 0;
  damage = 0; // 0 is new, 1 has seized
  growth = 0;
  running = false;
  private readonly rng: ReturnType<typeof random>;
  constructor(seed: number) { this.rng = random(seed); }

  get seized() { return this.damage >= 1; }
  get amps() {
    if (!this.running) return 0;
    return this.seized ? 14 : 4.2 + this.damage ** 2 * 1.6 + this.rng.normal() * 0.05;
  }
  /** Damage feeds on itself, so it grows by a percentage each hour. Every bearing has its own rate. */
  startWear() { if (!this.damage) { this.damage = 0.02; this.growth = 0.018 + this.rng.next() * 0.02; } }
  replace() { this.damage = 0; this.growth = 0; this.hours = 0; }

  step(dt: number, running: boolean) {
    this.running = running;
    if (!running || this.seized) return;
    const h = dt * HOURS_PER_SECOND;
    this.hours += h;
    if (this.damage) this.damage = Math.min(1, this.damage * Math.exp(this.growth * h + this.rng.normal() * 0.03 * Math.sqrt(h)));
  }

  /** One second of vibration, in mm/s, the way a sensor on the motor would record it. */
  record(): Float64Array {
    const wave = new Float64Array(SAMPLE_HZ);
    const hit = this.damage * 12 * (1 + this.rng.normal() * 0.05);
    const [p1, p2] = [this.rng.next() * 6.28, this.rng.next() * 6.28];
    for (let i = 0; i < wave.length; i++) {
      const t = i / SAMPLE_HZ;
      let v = 1.3 * Math.sin(2 * Math.PI * SHAFT_HZ * t + p1) + 0.35 * Math.sin(4 * Math.PI * SHAFT_HZ * t) + this.rng.normal() * 0.55;
      for (let k = 1; k <= 3; k++) v += (hit / k) * Math.sin(2 * Math.PI * DEFECT_HZ * k * t + p2 * k);
      wave[i] = v;
    }
    return wave;
  }
}
