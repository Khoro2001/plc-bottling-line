import { STANDARD } from './blocks.ts';
import { StError } from './lexer.ts';
import { parse, type Expr, type Statement, type TypeRef, type Unit, type VarDecl } from './parser.ts';

export type Value = boolean | number | Frame | Value[];
export interface Frame { [name: string]: Value }

/** A type is a base name, a function block name, or an array. */
type Type = { name: string } | { of: Type; from: number; to: number };
interface Slot { type: Type; constant: boolean; section: string }
interface Scope { slots: Map<string, Slot>; unit?: Unit }
interface Context { self: Frame; now: number }
type Read = (c: Context) => Value;
interface Compiled { type: Type; read: Read; literal?: boolean }

/** Stops the PLC, like a real one does on a division by zero or an index outside its array. */
export class PlcFault extends Error {}

const BASE = new Set(['BOOL', 'INT', 'DINT', 'REAL', 'TIME']);
const NUMERIC = new Set(['INT', 'DINT', 'REAL']);
const nameOf = (t: Type): string => ('name' in t ? t.name : `ARRAY OF ${nameOf(t.of)}`);
const RETURN = Symbol('return');
type Exec = (c: Context) => void | typeof RETURN;

/** Whole numbers wrap around at their size, as they do in a PLC. */
const fit: Record<string, (v: number) => number> = { INT: (v) => (v << 16) >> 16, DINT: (v) => v | 0, REAL: Math.fround, TIME: (v) => v };

/** One place in the source where a variable is used, so the screen can show its live value beside the line. */
export interface Watch { line: number; label: string; read: (self: Frame) => Value }

export class Plc {
  globals: Frame = {};
  main: Frame = {};
  scans = 0;
  fault: string | null = null;
  readonly watches = new Map<string, Watch[]>();
  private readonly scope: Scope = { slots: new Map() };
  private readonly units = new Map<string, { unit: Unit; scope: Scope; run: Exec }>();
  private readonly addresses = new Map<string, string>();
  private readonly program: Unit;
  private currentUnit = '';

  /** Compiles everything up front. A program with a mistake in it never starts. */
  constructor(sources: string[]) {
    const files = sources.map(parse);
    for (const decl of files.flatMap((f) => f.globals)) {
      if (decl.address) {
        if (this.addresses.has(decl.address)) throw new StError(`${decl.address} is used by both ${this.addresses.get(decl.address)} and ${decl.name}`, decl.line);
        this.addresses.set(decl.address, decl.name);
      }
      this.define(this.scope, decl);
    }
    const units = files.flatMap((f) => f.units);
    const names = new Set(units.map((u) => u.name.toUpperCase()));
    const programs = units.filter((u) => u.kind === 'PROGRAM');
    if (programs.length !== 1) throw new StError('There must be exactly one PROGRAM', 1);
    this.program = programs[0];
    for (const unit of units) {
      const scope: Scope = { slots: new Map(), unit };
      this.units.set(unit.name.toUpperCase(), { unit, scope, run: () => {} });
      for (const v of unit.vars) this.define(scope, v, names);
    }
    for (const entry of this.units.values()) {
      this.currentUnit = entry.unit.name;
      this.watches.set(entry.unit.name, []);
      entry.run = this.block(entry.unit.body, entry.scope);
    }
    this.restart();
  }

  /** Power off and on: every variable goes back to its starting value. */
  restart() {
    this.fault = null;
    this.scans = 0;
    this.globals = {};
    for (const [name, slot] of this.scope.slots) this.globals[name] = this.fresh(slot.type);
    this.main = this.instance(this.program.name.toUpperCase());
  }

  /** One pass through the program. `now` is in milliseconds. */
  scan(now: number) {
    if (this.fault) return;
    try {
      this.units.get(this.program.name.toUpperCase())!.run({ self: this.main, now });
      this.scans++;
    } catch (err) {
      if (!(err instanceof PlcFault)) throw err;
      this.fault = err.message;
      // A stopped PLC drops every output.
      for (const [name, slot] of this.scope.slots) if (name.startsWith('Q_')) this.globals[name] = this.fresh(slot.type);
    }
  }

  private define(scope: Scope, decl: VarDecl, blocks = new Set<string>()) {
    if ([...scope.slots.keys()].some((k) => k.toUpperCase() === decl.name.toUpperCase())) throw new StError(`${decl.name} is declared twice`, decl.line);
    scope.slots.set(decl.name, { type: this.resolve(decl.type, blocks), constant: decl.constant, section: decl.section });
  }

  private resolve(t: TypeRef, blocks: Set<string>): Type {
    if ('array' in t) {
      if (t.array[1] < t.array[0]) throw new StError('The array ends before it starts', t.line);
      return { of: this.resolve(t.of, blocks), from: t.array[0], to: t.array[1] };
    }
    if (!BASE.has(t.name) && !STANDARD[t.name] && !blocks.has(t.name)) throw new StError(`Unknown type ${t.name}`, t.line);
    return { name: t.name };
  }

  private fresh(t: Type): Value {
    if ('of' in t) return Array.from({ length: t.to - t.from + 1 }, () => this.fresh(t.of));
    if (t.name === 'BOOL') return false;
    if (BASE.has(t.name)) return 0;
    return this.instance(t.name);
  }

  private instance(name: string): Frame {
    const standard = STANDARD[name];
    if (standard) {
      const frame: Frame = {};
      for (const [k, t] of Object.entries({ ...standard.inputs, ...standard.outputs })) frame[k] = t === 'BOOL' ? false : 0;
      for (const k of standard.hidden) frame[k] = k === 'start' ? 0 : false;
      return frame;
    }
    const { unit, scope } = this.units.get(name)!;
    const frame: Frame = {};
    for (const [k, slot] of scope.slots) frame[k] = this.fresh(slot.type);
    for (const v of unit.vars) {
      if (!v.initial) continue;
      const value = this.expr(v.initial, scope, false);
      const slot = scope.slots.get(v.name)!;
      this.check(slot.type, value, v.line);
      frame[v.name] = this.convert(slot.type, value)({ self: frame, now: 0 });
    }
    return frame;
  }

  private find(name: string, scope: Scope, line: number): { key: string; slot: Slot; global: boolean } {
    for (const [s, global] of [[scope, false], [this.scope, true]] as const) {
      for (const [key, slot] of s.slots) if (key.toUpperCase() === name.toUpperCase()) return { key, slot, global };
    }
    throw new StError(`${name} is not declared`, line);
  }

  private member(type: Type, name: string, line: number): { key: string; type: Type; output: boolean } {
    const block = 'name' in type ? type.name : '';
    const standard = STANDARD[block];
    if (standard) {
      const key = name.toUpperCase();
      const found = standard.outputs[key] ?? standard.inputs[key];
      if (found) return { key, type: { name: found }, output: key in standard.outputs };
    }
    const unit = this.units.get(block);
    for (const [key, slot] of unit?.scope.slots ?? []) {
      if (key.toUpperCase() === name.toUpperCase()) {
        if (slot.section === 'local') throw new StError(`${name} is private to ${block}`, line);
        return { key, type: slot.type, output: slot.section === 'output' };
      }
    }
    throw new StError(`${nameOf(type)} has no ${name}`, line);
  }

  private same(a: Type, b: Type): boolean { return nameOf(a) === nameOf(b); }

  /** IEC 61131-3 is strict: only whole numbers written in the code may become larger types by themselves. */
  private check(target: Type, value: Compiled, line: number) {
    const [to, from] = [nameOf(target), nameOf(value.type)];
    const widening = (to === 'DINT' && from === 'INT') || (to === 'REAL' && from === 'INT');
    if (!this.same(target, value.type) && !widening) throw new StError(`Cannot put ${from} into ${to}`, line);
  }
  private convert(target: Type, value: Compiled): Read {
    const wrap = 'name' in target ? fit[target.name] : undefined;
    return wrap ? (c) => wrap(value.read(c) as number) : value.read;
  }

  private watch(line: number, label: string, read: Read) {
    const list = this.watches.get(this.currentUnit);
    if (list && !list.some((w) => w.line === line && w.label === label)) list.push({ line, label, read: (self) => read({ self, now: 0 }) });
  }

  private expr(e: Expr, scope: Scope, watching = true): Compiled {
    switch (e.kind) {
      case 'literal': return { type: { name: e.type }, read: () => e.value, literal: true };
      case 'name': {
        const { key, slot, global } = this.find(e.name, scope, e.line);
        const read: Read = global ? () => this.globals[key] : (c) => c.self[key];
        if (watching && !slot.constant && 'name' in slot.type && BASE.has(slot.type.name)) this.watch(e.line, e.name, read);
        return { type: slot.type, read };
      }
      case 'member': {
        const of = this.expr(e.of, scope, watching);
        const { key, type } = this.member(of.type, e.name, e.line);
        const read: Read = (c) => (of.read(c) as Frame)[key];
        if (watching && 'name' in type && BASE.has(type.name) && e.of.kind === 'name') this.watch(e.line, `${e.of.name}.${e.name}`, read);
        return { type, read };
      }
      case 'index': {
        const of = this.expr(e.of, scope, watching);
        const index = this.expr(e.index, scope, watching);
        const { type } = of;
        if (!('of' in type)) throw new StError('Only an array can have an index', e.line);
        if (!['INT', 'DINT'].includes(nameOf(index.type))) throw new StError('An index must be a whole number', e.line);
        return { type: type.of, read: (c) => (of.read(c) as Value[])[this.place(type, index.read(c) as number, e.line)] };
      }
      case 'unary': {
        const v = this.expr(e.value, scope, watching);
        const name = nameOf(v.type);
        if (e.op === 'NOT') {
          if (name !== 'BOOL') throw new StError(`NOT needs a BOOL, not ${name}`, e.line);
          return { type: v.type, read: (c) => !v.read(c) };
        }
        if (!NUMERIC.has(name)) throw new StError(`${name} cannot be negative`, e.line);
        return { type: v.type, read: (c) => -(v.read(c) as number), literal: v.literal };
      }
      case 'binary': return this.binary(e, scope, watching);
      case 'call': return this.call(e, scope, watching);
    }
  }

  private place(type: { from: number; to: number }, index: number, line: number): number {
    if (index < type.from || index > type.to) throw new PlcFault(`Line ${line}: index ${index} is outside the array`);
    return index - type.from;
  }

  private binary(e: Expr & { kind: 'binary' }, scope: Scope, watching: boolean): Compiled {
    const l = this.expr(e.left, scope, watching);
    const r = this.expr(e.right, scope, watching);
    const [a, b] = [nameOf(l.type), nameOf(r.type)];
    const L = l.read as (c: Context) => number;
    const R = r.read as (c: Context) => number;
    const bool = (read: Read): Compiled => ({ type: { name: 'BOOL' }, read });
    if (['AND', 'OR', 'XOR'].includes(e.op)) {
      if (a !== 'BOOL' || b !== 'BOOL') throw new StError(`${e.op} needs two BOOLs, not ${a} and ${b}`, e.line);
      if (e.op === 'AND') return bool((c) => { const x = l.read(c); const y = r.read(c); return Boolean(x && y); });
      if (e.op === 'OR') return bool((c) => { const x = l.read(c); const y = r.read(c); return Boolean(x || y); });
      return bool((c) => l.read(c) !== r.read(c));
    }
    const numbers = NUMERIC.has(a) && NUMERIC.has(b);
    if (!numbers && a !== b) throw new StError(`Cannot use ${e.op} between ${a} and ${b}`, e.line);
    // A REAL is stored in 32 bits, so the other side is rounded the same way before they are compared.
    const real = a === 'REAL' || b === 'REAL';
    const f = real ? Math.fround : (v: number) => v;
    switch (e.op) {
      case '=': return bool((c) => f(L(c)) === f(R(c)) || L(c) === R(c));
      case '<>': return bool((c) => f(L(c)) !== f(R(c)) && L(c) !== R(c));
      case '<': return bool((c) => f(L(c)) < f(R(c)));
      case '>': return bool((c) => f(L(c)) > f(R(c)));
      case '<=': return bool((c) => f(L(c)) <= f(R(c)));
      case '>=': return bool((c) => f(L(c)) >= f(R(c)));
    }
    if (!numbers && !(a === 'TIME' && (e.op === '+' || e.op === '-'))) throw new StError(`Cannot use ${e.op} on ${a}`, e.line);
    const type = a === 'TIME' ? 'TIME' : real ? 'REAL' : a === 'DINT' || b === 'DINT' ? 'DINT' : 'INT';
    const wrap = fit[type];
    const divide = (c: Context) => { const d = R(c); if (d === 0) throw new PlcFault(`Line ${e.line}: division by zero`); return d; };
    const ops: Record<string, Read> = {
      '+': (c) => wrap(L(c) + R(c)), '-': (c) => wrap(L(c) - R(c)), '*': (c) => wrap(L(c) * R(c)),
      '/': (c) => { const d = divide(c); return real ? wrap(L(c) / d) : wrap(Math.trunc(L(c) / d)); },
      MOD: (c) => { const d = divide(c); return wrap(L(c) % d); },
    };
    if (e.op === 'MOD' && real) throw new StError('MOD works on whole numbers only', e.line);
    return { type: { name: type }, read: ops[e.op] };
  }

  private call(e: Expr & { kind: 'call' }, scope: Scope, watching: boolean): Compiled {
    const args = e.args.map((x) => this.expr(x, scope, watching));
    const num = (i: number) => args[i].read as (c: Context) => number;
    const need = (n: number) => { if (args.length !== n) throw new StError(`${e.name} needs ${n} values`, e.line); };
    const allNumeric = () => args.forEach((x) => { if (!NUMERIC.has(nameOf(x.type)) && nameOf(x.type) !== 'TIME') throw new StError(`${e.name} needs numbers`, e.line); });
    const convert = /^(BOOL|INT|DINT|REAL|TIME)_TO_(BOOL|INT|DINT|REAL|TIME)$/.exec(e.name);
    if (convert) {
      need(1);
      if (nameOf(args[0].type) !== convert[1]) throw new StError(`${e.name} was given ${nameOf(args[0].type)}`, e.line);
      const to = convert[2];
      const whole = to !== 'REAL';
      return { type: { name: to }, read: (c) => { const v = Number(args[0].read(c)); return to === 'BOOL' ? v !== 0 : fit[to](whole ? Math.round(v) : v); } };
    }
    switch (e.name) {
      case 'ABS': need(1); allNumeric(); return { type: args[0].type, read: (c) => Math.abs(num(0)(c)) };
      case 'MIN': need(2); allNumeric(); return { type: args[0].type, read: (c) => Math.min(num(0)(c), num(1)(c)) };
      case 'MAX': need(2); allNumeric(); return { type: args[0].type, read: (c) => Math.max(num(0)(c), num(1)(c)) };
      case 'LIMIT': need(3); allNumeric(); return { type: args[1].type, read: (c) => Math.min(Math.max(num(1)(c), num(0)(c)), num(2)(c)) };
    }
    throw new StError(`Unknown function ${e.name}`, e.line);
  }

  private store(target: Expr, scope: Scope): { type: Type; write: (c: Context, v: Value) => void } {
    if (target.kind === 'name') {
      const { key, slot, global } = this.find(target.name, scope, target.line);
      if (slot.constant) throw new StError(`${target.name} is a constant`, target.line);
      if (slot.section === 'input') throw new StError(`${target.name} is an input and cannot be changed here`, target.line);
      if (global && key.startsWith('I_')) throw new StError(`${target.name} is a machine input and cannot be changed by the program`, target.line);
      return { type: slot.type, write: global ? (_c, v) => { this.globals[key] = v; } : (c, v) => { c.self[key] = v; } };
    }
    if (target.kind === 'index') {
      const of = this.expr(target.of, scope);
      const index = this.expr(target.index, scope);
      const { type } = of;
      if (!('of' in type)) throw new StError('Only an array can have an index', target.line);
      return { type: type.of, write: (c, v) => { (of.read(c) as Value[])[this.place(type, index.read(c) as number, target.line)] = v; } };
    }
    if (target.kind === 'member') {
      const of = this.expr(target.of, scope);
      const { key, type, output } = this.member(of.type, target.name, target.line);
      if (output) throw new StError(`${target.name} is an output of its block and cannot be changed from outside`, target.line);
      return { type, write: (c, v) => { (of.read(c) as Frame)[key] = v; } };
    }
    throw new StError('This cannot be given a value', target.line);
  }

  private block(list: Statement[], scope: Scope): Exec {
    const steps = list.map((s) => this.statement(s, scope));
    return (c) => { for (const step of steps) if (step(c) === RETURN) return RETURN; };
  }

  private test(e: Expr, scope: Scope): Read {
    const v = this.expr(e, scope);
    if (nameOf(v.type) !== 'BOOL') throw new StError(`A condition must be BOOL, not ${nameOf(v.type)}`, e.line);
    return v.read;
  }

  private statement(s: Statement, scope: Scope): Exec {
    switch (s.kind) {
      case 'return': return () => RETURN;
      case 'assign': {
        const target = this.store(s.target, scope);
        this.expr(s.target, scope); // also shows the target's live value beside the line
        const value = this.expr(s.value, scope);
        this.check(target.type, value, s.line);
        const read = this.convert(target.type, value);
        return (c) => { target.write(c, read(c)); };
      }
      case 'if': {
        const branches = s.branches.map((b) => ({ test: this.test(b.test, scope), body: this.block(b.body, scope) }));
        const otherwise = this.block(s.otherwise, scope);
        return (c) => { for (const b of branches) if (b.test(c)) return b.body(c); return otherwise(c); };
      }
      case 'case': {
        const value = this.expr(s.value, scope);
        const constant = (e: Expr): number => {
          if (e.kind === 'name') {
            const { key, slot } = this.find(e.name, scope, e.line);
            const initial = scope.unit?.vars.find((v) => v.name === key)?.initial;
            if (!slot.constant || !initial) throw new StError(`${e.name} is not a constant`, e.line);
            return constant(initial);
          }
          return this.expr(e, scope, false).read({ self: {}, now: 0 }) as number;
        };
        const seen = new Set<number>();
        const branches = s.branches.map((b) => ({ body: this.block(b.body, scope), ranges: b.labels.map((l) => {
          const [from, to] = Array.isArray(l) ? [constant(l[0]), constant(l[1])] : [constant(l), constant(l)];
          for (let i = from; i <= to; i++) { if (seen.has(i)) throw new StError(`${i} appears twice in this CASE`, s.line); seen.add(i); }
          return [from, to];
        }) }));
        const otherwise = this.block(s.otherwise, scope);
        return (c) => {
          const v = value.read(c) as number;
          for (const b of branches) if (b.ranges.some(([from, to]) => v >= from && v <= to)) return b.body(c);
          return otherwise(c);
        };
      }
      case 'for': {
        const variable = this.store(s.variable, scope);
        const [from, to, by] = [s.from, s.to, s.by ?? { kind: 'literal', type: 'INT', value: 1, line: s.line } as Expr].map((e) => {
          const v = this.expr(e, scope);
          this.check(variable.type, v, s.line);
          return v.read as (c: Context) => number;
        });
        const body = this.block(s.body, scope);
        return (c) => {
          const [end, step] = [to(c), by(c)];
          if (step === 0) throw new PlcFault(`Line ${s.line}: this loop would never end`);
          let rounds = 0;
          for (let i = from(c); step > 0 ? i <= end : i >= end; i += step) {
            if (++rounds > 100_000) throw new PlcFault(`Line ${s.line}: the scan took too long`);
            variable.write(c, i);
            if (body(c) === RETURN) return RETURN;
          }
        };
      }
      case 'fbCall': {
        const target = this.expr(s.target, scope);
        const name = nameOf(target.type);
        if (BASE.has(name) || 'of' in target.type) throw new StError(`${name} cannot be called`, s.line);
        const inputs: ((c: Context, f: Frame) => void)[] = [];
        const outputs: ((c: Context, f: Frame) => void)[] = [];
        for (const a of s.args) {
          const { key, type, output } = this.member(target.type, a.name, a.line);
          if (a.output) {
            if (!output) throw new StError(`${a.name} is not an output of ${name}`, a.line);
            const to = this.store(a.value, scope);
            this.check(to.type, { type, read: () => 0 }, a.line);
            outputs.push((c, f) => to.write(c, f[key]));
          } else {
            if (output) throw new StError(`${a.name} is an output of ${name}`, a.line);
            const value = this.expr(a.value, scope);
            this.check(type, value, a.line);
            const read = this.convert(type, value);
            inputs.push((c, f) => { f[key] = read(c); });
          }
        }
        return (c) => {
          const frame = target.read(c) as Frame;
          for (const set of inputs) set(c, frame);
          if (STANDARD[name]) STANDARD[name].run(frame, c.now);
          else this.units.get(name)!.run({ self: frame, now: c.now });
          for (const get of outputs) get(c, frame);
        };
      }
    }
  }
}
