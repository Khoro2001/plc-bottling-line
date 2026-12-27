/** Splits a recording into its frequencies (radix-2 FFT). Returns the height of each 1 Hz step, for a one second recording. */
export function spectrum(wave: Float64Array): Float64Array {
  const n = wave.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const bits = Math.log2(n);
  // The Hann window fades both ends out, so that the cut itself does not look like a vibration.
  for (let i = 0; i < n; i++) {
    let j = 0;
    for (let b = 0; b < bits; b++) j |= ((i >> b) & 1) << (bits - 1 - b);
    re[j] = wave[i] * (1 - Math.cos((2 * Math.PI * i) / n));
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    for (let k = 0; k < half; k++) {
      const [c, s] = [Math.cos((-2 * Math.PI * k) / size), Math.sin((-2 * Math.PI * k) / size)];
      for (let i = k; i < n; i += size) {
        const j = i + half;
        const [tr, ti] = [re[j] * c - im[j] * s, re[j] * s + im[j] * c];
        re[j] = re[i] - tr; im[j] = im[i] - ti; re[i] += tr; im[i] += ti;
      }
    }
  }
  return Float64Array.from({ length: n / 2 }, (_, i) => (2 * Math.hypot(re[i], im[i])) / n);
}
/** Overall vibration strength. */
export const rms = (wave: Float64Array) => Math.sqrt(wave.reduce((sum, v) => sum + v * v, 0) / wave.length);
/** The highest point within 2 Hz of a frequency. */
export const peakNear = (spec: Float64Array, hz: number) => Math.max(...spec.subarray(Math.round(hz) - 2, Math.round(hz) + 3));
