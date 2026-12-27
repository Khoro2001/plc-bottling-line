import capper from '../../plc/capper.st';
import filler from '../../plc/filler.st';
import io from '../../plc/io.st';
import main from '../../plc/main.st';
import { ALARMS, Line, SCAN_MS, STATES } from '../line.ts';
import type { FaultName } from '../plant/plant.ts';
import type { Frame } from '../plc/runtime.ts';
import { frequencies, trend } from './charts.ts';
import { CodeView } from './code.ts';
import { $, el, setText } from './dom.ts';
import { Scene, type View } from './scene.ts';

const line = new Line([io, filler, capper, main], 7);
const { plant, plc } = line;
let speed = 1;

let scene: Scene | null = null;
try { scene = new Scene($<HTMLCanvasElement>('#view')); } catch { $('#no-3d').hidden = false; $('#views').hidden = true; }

// ---- Push buttons. A press lasts 150 ms of machine time, like a finger on a real button. ----
const releases: { at: number; button: 'start' | 'stop' | 'reset' }[] = [];
for (const button of ['start', 'stop', 'reset'] as const) $(`#${button}`).addEventListener('click', () => { plant.buttons[button] = true; releases.push({ at: line.now + 150, button }); });
$('#estop').addEventListener('click', () => { plant.buttons.estopPulled = !plant.buttons.estopPulled; });

function choose(group: string, onPick: (value: string) => void) {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>(`${group} button`)];
  for (const b of buttons) b.addEventListener('click', () => { for (const o of buttons) o.setAttribute('aria-pressed', String(o === b)); onPick(b.value); });
}
choose('#views', (v) => scene?.show(v as View));
choose('#speeds', (v) => { speed = Number(v); });

// ---- Faults the visitor can cause and fix ----
const FAULTS: { name: FaultName | 'tank'; cause: string; fix: string; codes: number[]; view: View }[] = [
  { name: 'jam', cause: 'Jam a bottle', fix: 'Clear the jam', codes: [13, 21], view: 'filler' },
  { name: 'sensorDead', cause: 'Kill the level sensor', fix: 'Fix the level sensor', codes: [11], view: 'filler' },
  { name: 'sensorStuck', cause: 'Stick the level sensor on', fix: 'Unstick the level sensor', codes: [12], view: 'filler' },
  { name: 'noCaps', cause: 'Run out of caps', fix: 'Load more caps', codes: [20], view: 'capper' },
  { name: 'tank', cause: 'Empty the tank', fix: 'Refill the tank', codes: [10], view: 'filler' },
  { name: 'bearing', cause: 'Wear out the motor bearing', fix: 'Replace the bearing', codes: [2, 3], view: 'motor' },
];
const isOn = (name: FaultName | 'tank') => (name === 'tank' ? plant.tankLevel < 0.05 : plant.faults.has(name));
function toggle(name: FaultName | 'tank') {
  if (name === 'tank') { if (isOn('tank')) plant.refill(); else plant.tank = 700; } else plant.setFault(name, !plant.faults.has(name));
}
const faultButtons = FAULTS.map((f) => {
  const b = el('button', 'fault') as HTMLButtonElement;
  b.addEventListener('click', () => {
    const causing = !isOn(f.name);
    toggle(f.name);
    if (!causing) return;
    // Show the part that is about to go wrong. For the bearing, the forecast is what matters.
    $(`#views [value=${f.view}]`).click();
    if (innerWidth < 900) (f.name === 'bearing' ? $('#motor') : $('header')).scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });
  $('#faults').append(b);
  return b;
});
$('#fix').addEventListener('click', () => {
  if (line.alarm === 1) plant.buttons.estopPulled = false;
  const f = FAULTS.find((x) => x.codes.includes(line.alarm));
  if (f && isOn(f.name)) toggle(f.name);
});
$('#replace').addEventListener('click', () => plant.setFault('bearing', false));

// ---- Program viewer ----
const code = new CodeView($('#code'));
const UNITS: Record<string, [string, string, () => Frame]> = {
  main: [main, 'Main', () => plc.main], filler: [filler, 'FB_Filler', () => plc.main.Filler as Frame], capper: [capper, 'FB_Capper', () => plc.main.Capper as Frame],
};
const openUnit = (name: string) => code.open(plc, ...UNITS[name]);
choose('#units', openUnit);
openUnit('main');

const days = (h: number) => (h < 48 ? `${Math.max(1, Math.round(h))} hours` : `${Math.round(h / 24)} days`);
const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
const showPercent = (v: number) => `${Math.round(Math.min(1, Math.max(0, v)) * 100)}%`;
/** The best this machine can do: one bottle every two and a half seconds. */
const BEST_CYCLE_MS = 2500;

function status(): string {
  const step = (plc.main.Filler as Frame).Step;
  if (line.state === 0) return line.good + line.rejects ? 'The line is stopped. Press Start to carry on.' : 'Press Start to run the line.';
  if (line.state === 1) return 'The horn sounds for two seconds before anything moves.';
  if (step === 20) return 'Filling a bottle.';
  if ((plc.main.Capper as Frame).Step === 10) return 'Pressing a cap on.';
  return 'Moving bottles along.';
}

function refresh() {
  const { state, alarm, good, rejects } = line;
  document.body.dataset.state = String(state);
  setText($('#state'), STATES[state]);
  const total = good + rejects;
  setText($('#good'), String(good)); setText($('#rejects'), String(rejects));
  setText($('#rate'), line.runMs > 15000 ? String(Math.round(total / (line.runMs / 60000))) : '–');
  const [a, p, q] = [line.runMs / (line.plannedMs || 1), (total * BEST_CYCLE_MS) / (line.runMs || 1), good / (total || 1)];
  setText($('#oee'), total > 3 ? showPercent(a * Math.min(1, p) * q) : '–');
  setText($('#oee-parts'), total > 3 ? `Running ${showPercent(a)}, speed ${showPercent(p)}, quality ${showPercent(q)}` : 'Shown once a few bottles are done');

  const info = ALARMS[alarm];
  $('#alarm').hidden = !info; $('#status').hidden = Boolean(info);
  setText($('#status'), status());
  const cause = alarm === 1 ? plant.buttons.estopPulled : FAULTS.some((f) => f.codes.includes(alarm) && isOn(f.name));
  if (info) {
    setText($('#alarm-title'), info.title); setText($('#alarm-help'), cause || alarm === 30 ? info.help : 'Fixed. Now press Reset, then Start.');
    $('#fix').hidden = !cause;
    setText($('#fix'), alarm === 1 ? 'Release the emergency stop' : FAULTS.find((f) => f.codes.includes(alarm))?.fix ?? '');
  }
  const next = state === 0 ? 'start' : state >= 3 && !cause ? 'reset' : state === 2 ? 'stop' : '';
  for (const b of ['start', 'stop', 'reset']) $(`#${b}`).toggleAttribute('data-next', b === next);
  $<HTMLButtonElement>('#start').disabled = state !== 0;
  $<HTMLButtonElement>('#stop').disabled = state !== 1 && state !== 2;
  $<HTMLButtonElement>('#reset').disabled = state < 3 || plant.buttons.estopPulled;
  $('#estop').setAttribute('aria-pressed', String(plant.buttons.estopPulled));
  setText($('#estop span'), plant.buttons.estopPulled ? 'Release' : 'Emergency stop');
  FAULTS.forEach((f, i) => { const on = isOn(f.name); setText(faultButtons[i], on ? f.fix : f.cause); faultButtons[i].toggleAttribute('data-on', on); faultButtons[i].toggleAttribute('disabled', f.name === 'bearing' && on && state === 2); });

  // Motor
  const { forecast, latest } = line.forecaster;
  const stopped = !plant.bearing.running;
  const sure = forecast.late !== undefined && forecast.early !== undefined && forecast.late < forecast.early * 3 + 48;
  const [title, text] = plant.bearing.seized ? ['The motor has seized', 'The bearing failed and the belt cannot move. Replace the bearing to carry on.']
    : forecast.status === 'learning' ? ['Learning what normal sounds like', `${line.forecaster.readings.length} of 24 readings. Run the line to collect more.`]
      : forecast.status === 'healthy' ? ['The motor is healthy', 'No sign of bearing damage.']
        : (forecast.likely ?? 99) < 2 ? ['Replace the bearing now', 'Vibration has reached the danger level.']
          : [sure ? `About ${days(forecast.likely!)} left` : 'The bearing is starting to wear', sure ? `Likely between ${days(forecast.early!)} and ${days(forecast.late!)}. Plan the repair before then.` : 'Found early. The time left will show once the trend is clear.'];
  setText($('#health'), title); setText($('#health-text'), text);
  $('#motor').dataset.level = plant.bearing.seized || (forecast.likely ?? 99) < 2 ? 'bad' : forecast.status === 'wearing' ? 'warn' : 'ok';
  setText($('#vibration'), latest ? `${latest.rms.toFixed(1)} mm/s` : '–'); setText($('#amps'), `${plant.bearing.amps.toFixed(1)} A`); setText($('#hours'), `${Math.floor(plant.bearing.hours)} h`);
  $<HTMLButtonElement>('#replace').disabled = !stopped || state === 2;
  setText($('#replace'), stopped ? 'Replace the bearing' : 'Stop the line to replace the bearing');
  $('#trend').innerHTML = trend(line.forecaster); $('#spectrum').innerHTML = frequencies(line.forecaster);
  $('#charts').hidden = line.forecaster.readings.length < 2;

  code.update();
  setText($('#plc-state'), plc.fault ? `PLC stopped: ${plc.fault}` : `Cycle ${plc.scans.toLocaleString('en')}, every ${SCAN_MS} ms`);
}

let shownEvents = '';
function events() {
  const key = line.events.map((e) => `${e.at}${e.clearedAt}`).join();
  if (key === shownEvents) return;
  shownEvents = key;
  $('#no-events').hidden = line.events.length > 0;
  $('#events').replaceChildren(...line.events.slice(0, 12).map((e) => {
    const li = el('li', e.clearedAt ? '' : 'open');
    li.append(el('time', '', clock(e.at)), el('b', '', ALARMS[e.code].title), el('span', '', e.clearedAt ? `Reset after ${Math.max(1, Math.round((e.clearedAt - e.at) / 1000))} s` : 'Active'));
    return li;
  }));
}

let last = performance.now(); let owed = 0; let sinceRefresh = 1;
function frame(now: number) {
  const seconds = Math.min(0.1, (now - last) / 1000);
  last = now;
  owed += seconds * 1000 * speed;
  while (owed >= SCAN_MS) {
    line.tick(); owed -= SCAN_MS;
    while (releases[0] && line.now >= releases[0].at) plant.buttons[releases.shift()!.button] = false;
  }
  scene?.draw(line, seconds);
  sinceRefresh += seconds;
  if (sinceRefresh > 0.15) { sinceRefresh = 0; refresh(); events(); }
  requestAnimationFrame(frame);
}
refresh();
requestAnimationFrame(frame);
