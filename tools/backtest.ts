import { Bearing } from '../src/plant/bearing.ts';
import { DANGER_RMS, Forecaster, SIMPLE_ALARM_RMS } from '../src/maintenance/forecast.ts';

/** Runs many simulated motors to failure, and many healthy ones, and scores the forecast. */
export function backtest(motors: number, firstSeed = 5000) {
  const warned: number[] = []; const simple: number[] = []; const misses: number[] = [];
  const lateMisses: number[] = [];
  let inside = 0; let asked = 0; let missed = 0; let falseAlarms = 0; let healthyHours = 0;
  for (let seed = firstSeed; seed < firstSeed + motors; seed++) {
    const bearing = new Bearing(seed);
    const f = new Forecaster();
    const onset = 60 + (seed % 90);
    const log: { hour: number; early?: number; likely?: number; late?: number }[] = [];
    let warnAt = 0; let simpleAt = 0; let dangerAt = 0;
    for (let hour = 1; hour < 1000 && !dangerAt; hour++) {
      if (hour === onset) bearing.startWear();
      bearing.step(1, true);
      f.add(hour, bearing.record());
      if (f.forecast.status === 'wearing') { warnAt ||= hour; log.push({ hour, ...f.forecast }); }
      if (!simpleAt && f.latest!.rms > SIMPLE_ALARM_RMS) simpleAt = hour;
      if (f.latest!.rms > DANGER_RMS) dangerAt = hour;
    }
    if (warnAt && warnAt < onset) falseAlarms++;
    if (!warnAt) { missed++; continue; }
    warned.push(dangerAt - warnAt);
    simple.push(dangerAt - simpleAt);
    const twoDays = log.find((l) => l.hour === dangerAt - 48);
    if (twoDays?.likely !== undefined) lateMisses.push(Math.abs(twoDays.likely - 48));
    // Judged once per motor, ten readings after the first warning, so long runs do not count more.
    const said = log[10];
    if (said?.likely !== undefined) {
      const truth = dangerAt - said.hour;
      asked++;
      misses.push(Math.abs(said.likely - truth) / truth);
      if (truth >= said.early! && truth <= said.late!) inside++;
    }
  }
  for (let seed = 1; seed <= motors; seed++) {
    const bearing = new Bearing(100_000 + seed);
    const f = new Forecaster();
    for (let hour = 1; hour <= 500; hour++) { bearing.step(1, true); f.add(hour, bearing.record()); healthyHours++; if (f.forecast.status === 'wearing') { falseAlarms++; break; } }
  }
  const middle = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
  return { motors, missed, falseAlarms, healthyHours, medianWarningHours: middle(warned), shortestWarningHours: Math.min(...warned), medianSimpleAlarmHours: middle(simple), medianErrorHoursTwoDaysBefore: Math.round(middle(lateMisses)), medianErrorPercent: Math.round(middle(misses) * 100), insideRangePercent: Math.round((inside / asked) * 100) };
}
if (process.argv[1] === import.meta.filename) console.log(backtest(Number(process.argv[2]) || 200));
