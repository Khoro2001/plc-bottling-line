import type { Frame } from './runtime.ts';

export interface StandardBlock { inputs: Record<string, string>; outputs: Record<string, string>; hidden: string[]; run(frame: Frame, now: number): void }

const TIMER = { inputs: { IN: 'BOOL', PT: 'TIME' }, outputs: { Q: 'BOOL', ET: 'TIME' }, hidden: ['start', 'was'] };
const EDGE = { inputs: { CLK: 'BOOL' }, outputs: { Q: 'BOOL' }, hidden: ['was'] };

/** The function blocks that IEC 61131-3 itself defines. Every PLC brand ships these. */
export const STANDARD: Record<string, StandardBlock> = {
  /** On-delay: Q comes on once IN has been on for PT. */
  TON: { ...TIMER, run(f, now) {
    if (!f.IN) { f.ET = 0; f.Q = false; f.was = false; return; }
    if (!f.was) { f.start = now; f.was = true; }
    f.ET = Math.min(now - (f.start as number), f.PT as number);
    f.Q = (f.ET as number) >= (f.PT as number);
  } },
  /** Off-delay: Q stays on for PT after IN goes off. */
  TOF: { ...TIMER, run(f, now) {
    if (f.IN) { f.Q = true; f.ET = 0; f.was = true; return; }
    if (f.was) { f.start = now; f.was = false; }
    if (!f.Q) return;
    f.ET = Math.min(now - (f.start as number), f.PT as number);
    f.Q = (f.ET as number) < (f.PT as number);
  } },
  /** Pulse: one rising edge gives one pulse of exactly PT. */
  TP: { ...TIMER, run(f, now) {
    if (f.IN && !f.was && !f.Q) { f.start = now; f.Q = true; }
    f.was = f.IN;
    if (f.Q) { f.ET = Math.min(now - (f.start as number), f.PT as number); f.Q = (f.ET as number) < (f.PT as number); } else if (!f.IN) f.ET = 0;
  } },
  R_TRIG: { ...EDGE, run(f) { f.Q = Boolean(f.CLK) && !f.was; f.was = f.CLK; } },
  F_TRIG: { ...EDGE, run(f) { f.Q = !f.CLK && Boolean(f.was); f.was = f.CLK; } },
  CTU: { inputs: { CU: 'BOOL', RESET: 'BOOL', PV: 'INT' }, outputs: { Q: 'BOOL', CV: 'INT' }, hidden: ['was'], run(f) {
    if (f.RESET) f.CV = 0;
    else if (f.CU && !f.was && (f.CV as number) < 32767) f.CV = (f.CV as number) + 1;
    f.was = f.CU;
    f.Q = (f.CV as number) >= (f.PV as number);
  } },
};
