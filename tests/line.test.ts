import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Line } from '../src/line.ts';
import type { FaultName } from '../src/plant/plant.ts';
import { DEFECT_HZ } from '../src/plant/bearing.ts';
import { spectrum } from '../src/maintenance/spectrum.ts';
import { backtest } from '../tools/backtest.ts';

const program = ['io', 'filler', 'capper', 'main'].map((f) => readFileSync(`plc/${f}.st`, 'utf8'));
const started = (seconds = 40) => { const l = new Line(program); l.press('start'); l.run(seconds); return l; };
const untilAlarm = (l: Line, seconds: number) => { for (let i = 0; i < seconds * 10 && !l.alarm; i++) l.run(0.1); return l.alarm; };
const moving = (l: Line) => ['Q_BeltMotor', 'Q_FillValve', 'Q_CapHeadDown', 'Q_RejectPusher'].some((q) => l.plc.globals[q]);

test('an hour of running gives only good bottles and spills nothing', () => {
  // The tank holds 120 bottles, so it is refilled along the way.
  const r = new Line(program); r.press('start');
  for (let i = 0; i < 60; i++) { r.run(60); r.plant.refill(); }
  assert.equal(r.alarm, 0);
  assert.equal(r.rejects, 0);
  assert.equal(r.plant.spilled, 0);
  assert.ok(r.good > 1100, `only ${r.good} bottles`);
});

test('nothing moves until the horn has sounded for two seconds', () => {
  const l = new Line(program); l.press('start'); l.run(1.8);
  assert.equal(l.state, 1); assert.equal(l.plc.globals.Q_Horn, true); assert.equal(moving(l), false);
  l.run(0.3); assert.equal(l.state, 2); assert.equal(l.plc.globals.Q_BeltMotor, true);
});

test('the emergency stop acts within one scan, wins over Start, and needs a reset', () => {
  const l = started(45);
  l.plant.buttons.estopPulled = true; l.tick();
  assert.equal(l.state, 4); assert.equal(moving(l), false);
  l.press('reset'); l.press('start'); assert.equal(l.state, 4);
  l.plant.buttons.estopPulled = false; l.run(5); assert.equal(l.state, 4, 'releasing it must not restart the line');
  l.press('reset'); assert.equal(l.state, 0);
});

test('holding Stop keeps the line from starting', () => {
  const l = new Line(program); l.plant.buttons.stop = true; l.press('start'); l.run(3);
  assert.equal(l.state, 0);
});

for (const [name, code, limit] of [['jam', 13, 15], ['sensorDead', 11, 10], ['sensorStuck', 12, 10], ['noCaps', 20, 20]] as [FaultName, number, number][]) {
  test(`${name}: found, stopped, comes back if not fixed, and recovers once it is`, () => {
    const l = started();
    l.plant.setFault(name, true);
    assert.equal(untilAlarm(l, limit), code);
    assert.equal(moving(l), false);
    l.press('reset'); assert.equal(l.alarm, 0);
    l.press('start'); assert.equal(untilAlarm(l, 25), code);
    l.plant.setFault(name, false);
    l.press('reset'); l.press('start');
    const before = l.good;
    l.run(90);
    assert.equal(l.alarm, 0); assert.ok(l.good > before + 15);
  });
}

test('an empty tank is told apart from a broken sensor', () => {
  const l = started(); l.plant.tank = 700;
  assert.equal(untilAlarm(l, 20), 10);
});

test('no bad bottle ever leaves with the good ones', () => {
  const l = started();
  let bad = 0; const seen = new Set<number>();
  const watch = (seconds: number) => { for (let i = 0; i < seconds * 100; i++) { l.tick(); for (const b of l.plant.bottles) if (b.x > 5.5 && !b.pushed && !seen.has(b.id)) { seen.add(b.id); if (!b.cap || Math.abs(b.ml - 500) >= 25) bad++; } } };
  for (const f of ['sensorStuck', 'noCaps', 'sensorDead', 'jam'] as FaultName[]) {
    l.plant.setFault(f, true); watch(15); l.plant.setFault(f, false);
    l.press('reset'); l.press('start'); watch(50);
  }
  assert.ok(l.rejects > 0); assert.equal(bad, 0);
});

test('stopping and starting at any moment ruins nothing', () => {
  const l = started();
  for (let i = 0; i < 40; i++) { l.run(1.37 + (i % 7) * 0.31); l.press('stop'); l.run(1); l.press('start'); l.run(2); }
  l.run(60);
  assert.equal(l.alarm, 0); assert.equal(l.rejects, 0);
});

test('a seized motor trips on current, and a new bearing brings the line back', () => {
  const l = started(); l.plant.setFault('bearing', true);
  for (let i = 0; i < 40 && !l.alarm; i++) { l.plant.refill(); l.run(20); }
  assert.equal(l.alarm, 2);
  l.plant.setFault('bearing', false); l.press('reset'); l.press('start'); l.run(10);
  assert.equal(l.state, 2);
});

test('the frequency split finds a known tone', () => {
  const wave = Float64Array.from({ length: 2048 }, (_, i) => 3 * Math.sin((2 * Math.PI * 88 * i) / 2048));
  const s = spectrum(wave);
  assert.equal(s.indexOf(Math.max(...s)), 88); assert.ok(Math.abs(s[88] - 3) < 0.01);
  assert.ok(Math.abs(DEFECT_HZ - 88.4) < 0.2);
});

test('the forecast warns long before the simple alarm, with no misses or false alarms', () => {
  const r = backtest(40, 9000);
  assert.equal(r.missed, 0); assert.equal(r.falseAlarms, 0);
  assert.ok(r.medianWarningHours > 3 * r.medianSimpleAlarmHours);
});
