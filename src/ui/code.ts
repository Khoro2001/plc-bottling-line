import type { Frame, Plc, Value, Watch } from '../plc/runtime.ts';
import { el, setText } from './dom.ts';

const KEYWORDS = /^(PROGRAM|END_PROGRAM|FUNCTION_BLOCK|END_FUNCTION_BLOCK|VAR|VAR_INPUT|VAR_OUTPUT|VAR_GLOBAL|END_VAR|CONSTANT|AT|IF|THEN|ELSIF|ELSE|END_IF|CASE|OF|END_CASE|FOR|TO|BY|DO|END_FOR|RETURN|AND|OR|XOR|NOT|MOD|ARRAY)$/;
const TYPES = /^(BOOL|INT|DINT|REAL|TIME|TON|TOF|TP|R_TRIG|F_TRIG|CTU|FB_\w+)$/;

/** Shows the program that is running, with the value of every variable beside the line that uses it. */
export class CodeView {
  private rows: { node: HTMLElement; watches: Watch[] }[] = [];
  private getSelf: () => Frame = () => ({});
  private readonly root: HTMLElement;
  constructor(root: HTMLElement) { this.root = root; }

  open(plc: Plc, source: string, unit: string, self: () => Frame) {
    this.getSelf = self;
    this.rows = [];
    const watches = plc.watches.get(unit) ?? [];
    let comment = false;
    this.root.replaceChildren(...source.trimEnd().split('\n').map((text, i) => {
      const row = el('div', 'row');
      row.append(el('span', 'num', String(i + 1)));
      const code = el('span', 'src');
      for (const part of text.split(/(\(\*|\*\)|\b)/)) {
        if (part === '(*') comment = true;
        const kind = comment ? 'c' : KEYWORDS.test(part) ? 'k' : TYPES.test(part) ? 't' : /^\d|^TRUE$|^FALSE$/.test(part) ? 'n' : '';
        code.append(kind ? el('span', kind, part) : part);
        if (part === '*)') comment = false;
      }
      row.append(code);
      const mine = watches.filter((w) => w.line === i + 1);
      if (mine.length) { const node = el('span', 'live'); node.append(...mine.map(() => el('span'))); row.append(node); this.rows.push({ node, watches: mine }); }
      return row;
    }));
    this.update();
    // Opens where the logic starts, not at the list of variables above it.
    const start = source.split('\n').reduce((at, text, i) => (text.trim() === 'END_VAR' ? i : at), 0);
    this.root.scrollTop = (this.root.children[Math.min(start + 1, this.root.children.length - 1)] as HTMLElement).offsetTop - this.root.offsetTop;
    this.root.scrollLeft = 0;
  }

  update() {
    const self = this.getSelf();
    for (const { node, watches } of this.rows) watches.forEach((w, i) => {
      const chip = node.children[i] as HTMLElement;
      const value = w.read(self);
      setText(chip, `${w.label} ${show(value)}`);
      if (typeof value === 'boolean') chip.className = value ? 'on' : 'off';
    });
  }
}
const show = (v: Value) => (typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(2)) : '');
