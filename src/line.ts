import { Forecaster } from './maintenance/forecast.ts';
import { Plant } from './plant/plant.ts';
import { Plc } from './plc/runtime.ts';

export const SCAN_MS = 10;
export const STATES = ['Stopped', 'Starting', 'Running', 'Fault', 'Emergency stop'] as const;
export const ALARMS: Record<number, { title: string; help: string }> = {
  1: { title: 'Emergency stop pressed', help: 'Release the emergency stop, then press Reset.' },
  2: { title: 'Belt motor overloaded', help: 'The motor is pulling too much current. Replace the bearing, then press Reset.' },
  3: { title: 'Belt is not moving', help: 'The motor is on but the belt stands still. Check the motor, then press Reset.' },
  10: { title: 'Tank is empty', help: 'Refill the tank, then press Reset.' },
  11: { title: 'Bottle did not fill in time', help: 'The level sensor never saw the liquid. Fix the sensor, then press Reset.' },
  12: { title: 'Level sensor is stuck on', help: 'It reported a full bottle before filling could finish. Fix the sensor, then press Reset.' },
  13: { title: 'Bottle jammed after the filler', help: 'Clear the jam, then press Reset.' },
  20: { title: 'No caps going on', help: 'Three bottles in a row got no cap. Load more caps, then press Reset.' },
  21: { title: 'Bottle jammed after the capper', help: 'Clear the jam, then press Reset.' },
  30: { title: 'Five bad bottles in a row', help: 'Something upstream is wrong. Find the cause, then press Reset.' },
};
export interface Event { at: number; code: number; clearedAt?: number }

/** Joins the machine, the PLC and the forecast. They only meet through the wires in plc/io.st. */
export class Line {
  readonly plant: Plant;
  readonly plc: Plc;
  readonly forecaster = new Forecaster();
  now = 0;
  events: Event[] = [];
  runMs = 0;
  plannedMs = 0;
  private lastHour = 0;

  constructor(sources: string[], seed = 1) { this.plc = new Plc(sources); this.plant = new Plant(seed); }

  get state() { return this.plc.main.State as number; }
  get alarm() { return this.plc.main.AlarmCode as number; }
  get good() { return this.plc.main.GoodCount as number; }
  get rejects() { return this.plc.main.RejectCount as number; }

  /** One PLC cycle: read inputs, run the program, write outputs, let the machine move. */
  tick() {
    this.now += SCAN_MS;
    Object.assign(this.plc.globals, this.plant.inputs(this.forecaster.forecast.status === 'wearing'));
    const before = this.alarm;
    this.plc.scan(this.now);
    this.plant.step(SCAN_MS / 1000, this.plc.globals);
    if (this.alarm !== before) {
      if (before) { const open = this.events.find((e) => !e.clearedAt); if (open) open.clearedAt = this.now; }
      if (this.alarm) this.events.unshift({ at: this.now, code: this.alarm });
    }
    if (this.good + this.rejects > 0 || this.state === 2) this.plannedMs += SCAN_MS;
    if (this.state === 2) this.runMs += SCAN_MS;
    const { bearing } = this.plant;
    if (bearing.hours < this.lastHour) { this.lastHour = 0; this.forecaster.reset(); }
    if (Math.floor(bearing.hours) > this.lastHour && bearing.running) {
      this.lastHour = Math.floor(bearing.hours);
      this.forecaster.add(this.lastHour, bearing.record());
    }
  }
  run(seconds: number) { for (let i = 0; i < seconds * 100; i++) this.tick(); }
  /** A push button: down for a moment, then up. */
  press(button: 'start' | 'stop' | 'reset') { this.plant.buttons[button] = true; this.run(0.1); this.plant.buttons[button] = false; this.run(0.02); }
}
