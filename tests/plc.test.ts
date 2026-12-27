import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Plc, type Frame } from '../src/plc/runtime.ts';

const make = (vars: string, body: string, extra = '') => new Plc([`${extra} PROGRAM P VAR ${vars} END_VAR ${body} END_PROGRAM`]);
const run = (vars: string, body: string, extra = '') => { const p = make(vars, body, extra); p.scan(0); return p.main; };

test('arithmetic follows the order and sizes of the standard', () => {
  assert.equal(run('a : INT;', 'a := 2 + 3 * 4;').a, 14);
  assert.equal(run('a : INT;', 'a := -7 / 2;').a, -3);
  assert.equal(run('a : INT;', 'a := -7 MOD 3;').a, -1);
  assert.equal(run('a : INT := 32767;', 'a := a + 1;').a, -32768);
  assert.equal(run('a : REAL;', 'a := 1.0 / 4.0;').a, 0.25);
  assert.equal(run('a : BOOL;', 'a := NOT FALSE AND 3 > 2 OR FALSE;').a, true);
  assert.equal(run('a : TIME;', 'a := T#1m30s + T#500ms;').a, 90_500);
  assert.equal(run('a : INT;', 'a := LIMIT(0, 12, 10) + 16#0F;').a, 25);
});

test('a REAL compares equal to the constant it was given', () => {
  assert.equal(run('a : REAL := 0.05; b : BOOL;', 'b := a = 0.05 AND NOT (a < 0.05);').b, true);
});

test('IF, CASE and FOR', () => {
  assert.equal(run('n : INT := 7; r : INT;', 'CASE n OF 0: r := 1; 1..5: r := 2; 6, 7: r := 3; ELSE r := 4; END_CASE;').r, 3);
  assert.equal(run('i : INT; s : INT;', 'FOR i := 10 TO 1 BY -3 DO s := s + i; END_FOR;').s, 22);
  assert.equal(run('a : ARRAY[2..4] OF INT; i : INT;', 'FOR i := 2 TO 4 DO a[i] := i * i; END_FOR; i := a[4];').i, 16);
});

test('mistakes are caught before the program starts', () => {
  const bad = (vars: string, body: string, message: RegExp, extra = '') => assert.throws(() => make(vars, body, extra), message);
  bad('a : INT;', 'a := TRUE;', /Cannot put BOOL into INT/);
  bad('a : INT; b : REAL;', 'a := b;', /Cannot put REAL into INT/);
  bad('a : INT;', 'IF a THEN a := 1; END_IF;', /must be BOOL/);
  bad('', 'x := 1;', /x is not declared/);
  bad('a : INT; A : INT;', 'a := 1;', /declared twice/);
  bad('t : TON;', 't.Q := TRUE;', /is an output/);
  bad('a : INT;', 'a := 1', /Expected ;/);
  bad('', 'I_Eye := TRUE;', /machine input/, 'VAR_GLOBAL I_Eye AT %IX0.0 : BOOL; END_VAR');
  assert.throws(() => new Plc(['VAR_GLOBAL a AT %IX0.0 : BOOL; b AT %IX0.0 : BOOL; END_VAR PROGRAM P END_PROGRAM']), /used by both/);
});

test('a division by zero or a bad index stops the PLC and drops its outputs', () => {
  const p = make('a : INT; z : INT;', 'Q_Valve := TRUE; IF z = 0 THEN a := 1 / z; END_IF;', 'VAR_GLOBAL Q_Valve AT %QX0.0 : BOOL; END_VAR');
  p.scan(0);
  assert.match(p.fault!, /division by zero/);
  assert.equal(p.globals.Q_Valve, false);
  const q = make('a : ARRAY[0..2] OF INT; i : INT := 3;', 'a[i] := 1;');
  q.scan(0);
  assert.match(q.fault!, /outside the array/);
});

test('timers and edges behave as the standard says', () => {
  const p = make('go : BOOL; on : TON; off : TOF; pulse : TP; edge : R_TRIG; n : INT;', 'on(IN := go, PT := T#100ms); off(IN := go, PT := T#100ms); pulse(IN := go, PT := T#50ms); edge(CLK := go); IF edge.Q THEN n := n + 1; END_IF;');
  const q = (name: string) => (p.main[name] as Frame).Q;
  p.scan(0);
  p.main.go = true;
  p.scan(10); assert.deepEqual([q('on'), q('off'), q('pulse')], [false, true, true]);
  p.scan(100); assert.deepEqual([q('on'), q('pulse')], [false, false]);
  p.scan(110); assert.equal(q('on'), true);
  p.main.go = false;
  p.scan(120); assert.deepEqual([q('on'), q('off')], [false, true]);
  p.scan(219); assert.equal(q('off'), true);
  p.scan(220); assert.equal(q('off'), false);
  assert.equal(p.main.n, 1);
});

test('each copy of a function block keeps its own memory', () => {
  const m = run('a : FB_Count; b : FB_Count; x : INT;', 'a(); a(); b(); x := a.n * 10 + b.n;', 'FUNCTION_BLOCK FB_Count VAR_OUTPUT n : INT; END_VAR n := n + 1; END_FUNCTION_BLOCK');
  assert.equal(m.x, 21);
});
