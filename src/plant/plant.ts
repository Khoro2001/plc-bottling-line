import { Bearing } from './bearing.ts';

/** Positions along the belt, in metres from the infeed. */
export const AT = { infeed: 0.1, buffer: 1.05, filler: 1.8, jam: 1.9, capper: 3.0, camera: 4.0, pusher: 4.5, exit: 5.6, end: 6.0 };
export const FULL_ML = 500;
const PITCH = 0.1; // Bottles ride in round holders 10 cm wide, so they can queue but never overlap.
const EYE = 0.02;
const SPEED = 0.25;
const FILL_RATE = 330;
const TANK_ML = 60_000;

export interface Bottle { id: number; x: number; ml: number; cap: boolean; pressed: number; pushed: number }
export type FaultName = 'jam' | 'sensorDead' | 'sensorStuck' | 'noCaps' | 'bearing';

/** What the wires carry. Keys match plc/io.st. */
export type Inputs = Record<string, boolean | number>;
export type Outputs = Record<string, unknown>;

/**
 * The machine, and only the machine. It knows nothing about the program:
 * it moves when an output tells it to and reports what its sensors see.
 */
export class Plant {
  bottles: Bottle[] = [];
  buttons = { start: false, stop: false, reset: false, estopPulled: false };
  faults = new Set<FaultName>();
  tank = TANK_ML;
  beltSpeed = 0;
  beltTravel = 0;
  capHead = 0; // 0 is up, 1 is down
  fillGate = 1; // 1 holds bottles, 0 lets them pass
  capGate = 1;
  pusher = 0;
  pouring = false;
  spilled = 0;
  readonly bearing: Bearing;
  private nextId = 1;
  private torque = false;
  private feeding = false;

  constructor(seed = 1) { this.bearing = new Bearing(seed); }

  get tankLevel() { return this.tank / TANK_ML; }
  refill() { this.tank = TANK_ML; }
  setFault(name: FaultName, on: boolean) {
    if (on) this.faults.add(name); else this.faults.delete(name);
    if (name === 'bearing') { if (on) this.bearing.startWear(); else this.bearing.replace(); }
  }

  private at(x: number, reach = EYE) { return this.bottles.find((b) => !b.pushed && Math.abs(b.x - x) <= reach); }

  /** Moves the machine on by `dt` seconds. */
  step(dt: number, out: Outputs) {
    const on = (name: string) => out[name] === true;
    this.bearing.step(dt, on('Q_BeltMotor'));
    const wanted = on('Q_BeltMotor') && !this.bearing.seized ? SPEED : 0;
    this.beltSpeed += Math.sign(wanted - this.beltSpeed) * Math.min(Math.abs(wanted - this.beltSpeed), dt * 0.8);
    this.beltTravel += this.beltSpeed * dt;

    const glide = (now: number, to: number, seconds: number) => now + Math.sign(to - now) * Math.min(Math.abs(to - now), dt / seconds);
    this.fillGate = glide(this.fillGate, on('Q_FillGate') ? 1 : 0, 0.12);
    this.capGate = glide(this.capGate, on('Q_CapGate') ? 1 : 0, 0.12);
    this.capHead = glide(this.capHead, on('Q_CapHeadDown') ? 1 : 0, 0.25);
    this.pusher = glide(this.pusher, on('Q_RejectPusher') ? 1 : 0, 0.12);

    if (on('Q_FeedBottle') && !this.feeding && !this.bottles.some((b) => b.x < AT.infeed + PITCH)) {
      this.bottles.push({ id: this.nextId++, x: AT.infeed, ml: 0, cap: false, pressed: 0, pushed: 0 });
    }
    this.feeding = on('Q_FeedBottle');

    // Front to back, so that each bottle knows where the one ahead has gone.
    let ahead = Infinity;
    for (const b of [...this.bottles].sort((p, q) => q.x - p.x)) {
      if (b.pushed) { b.pushed += dt; continue; }
      let x = b.x + this.beltSpeed * dt;
      const wall = (place: number, shut: boolean) => { if (shut && b.x <= place && x > place) x = place; };
      wall(AT.filler, this.fillGate > 0.5);
      wall(AT.capper, this.capGate > 0.5);
      wall(AT.jam, this.faults.has('jam'));
      b.x = Math.max(b.x, Math.min(x, ahead - PITCH));
      ahead = b.x;
    }

    const filling = this.at(AT.filler);
    this.pouring = on('Q_FillValve') && this.tank > 0;
    if (this.pouring) {
      const ml = Math.min(FILL_RATE * dt, this.tank);
      this.tank -= ml;
      const room = filling ? Math.max(0, FULL_ML * 1.08 - filling.ml) : 0;
      if (filling) filling.ml += Math.min(ml, room);
      this.spilled += Math.max(0, ml - room);
    }

    const capping = this.at(AT.capper);
    if (capping && this.capHead === 1) {
      capping.pressed += dt;
      if (capping.pressed > 0.5 && !this.faults.has('noCaps')) capping.cap = true;
    }
    this.torque = Boolean(capping?.cap) && this.capHead === 1;

    if (this.pusher > 0.5) { const b = this.at(AT.pusher, 0.05); if (b) b.pushed = dt; }
    this.bottles = this.bottles.filter((b) => b.x < AT.end && b.pushed < 1);
  }

  /** What the sensors report right now. */
  inputs(wearWarning: boolean): Inputs {
    const filling = this.at(AT.filler);
    const seen = this.at(AT.camera);
    const level = this.faults.has('sensorStuck') || (!this.faults.has('sensorDead') && (filling?.ml ?? 0) >= FULL_ML);
    return {
      I_Start: this.buttons.start, I_Stop: this.buttons.stop, I_Reset: this.buttons.reset, I_EStopOK: !this.buttons.estopPulled,
      I_BufferFull: Boolean(this.at(AT.buffer)) && this.beltSpeed > 0 && this.queuedAt(AT.buffer),
      I_BottleAtFill: Boolean(filling), I_BottleAtCap: Boolean(this.at(AT.capper)), I_BottleAtCamera: Boolean(seen),
      I_BottleAtReject: Boolean(this.at(AT.pusher)), I_BottleAtExit: Boolean(this.at(AT.exit)),
      I_LevelReached: level, I_CapTorqueOK: this.torque,
      I_CameraLevelOK: seen !== undefined && Math.abs(seen.ml - FULL_ML) < 25, I_CameraCapOK: seen?.cap ?? false,
      I_TankLow: this.tank < TANK_ML * 0.05, I_WearWarning: wearWarning,
      I_MotorAmps: this.bearing.amps, I_BeltSpeed: this.beltSpeed,
    };
  }

  /** The queue reaches this far back when the bottle here is touching the next one. */
  private queuedAt(x: number) {
    const b = this.at(x);
    return b !== undefined && this.bottles.some((o) => o !== b && o.x > b.x && o.x - b.x < PITCH + 0.005);
  }
}
