export class StError extends Error {
  line: number;
  constructor(message: string, line: number) { super(`Line ${line}: ${message}`); this.line = line; }
}

export type Kind = 'word' | 'int' | 'real' | 'time' | 'address' | 'symbol' | 'end';
export interface Token { kind: Kind; text: string; value: number; line: number }

const PATTERNS: [Kind | 'skip', RegExp][] = [
  ['skip', /\s+|\(\*[\s\S]*?\*\)|\/\/[^\n]*/y],
  ['time', /(?:TIME|T)#[0-9a-z_.]+/iy],
  ['address', /%[IQM][XBWDL]?[0-9.]+/iy],
  ['real', /\d[\d_]*\.\d+(?:E[+-]?\d+)?/iy],
  ['int', /16#[0-9a-f_]+|2#[01_]+|\d[\d_]*(?!\.\d)/iy],
  ['word', /[a-z_]\w*/iy],
  ['symbol', /:=|=>|<>|<=|>=|\.\.|[-+*/=<>()[\],;:.&]/y],
];

const UNIT_MS: Record<string, number> = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000, ms: 1 };

/** T#1m30s500ms becomes milliseconds. */
function timeValue(text: string, line: number): number {
  const body = text.slice(text.indexOf('#') + 1).replaceAll('_', '').toLowerCase();
  const parts = [...body.matchAll(/(\d+(?:\.\d+)?)(ms|d|h|m|s)/g)];
  if (!parts.length || parts.map((p) => p[0]).join('') !== body) throw new StError(`"${text}" is not a time`, line);
  return parts.reduce((sum, p) => sum + Number(p[1]) * UNIT_MS[p[2]], 0);
}

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  let line = 1;
  scan: while (at < source.length) {
    for (const [kind, pattern] of PATTERNS) {
      pattern.lastIndex = at;
      const text = pattern.exec(source)?.[0];
      if (!text) continue;
      if (kind !== 'skip') {
        const clean = text.replaceAll('_', '');
        const value = kind === 'time' ? timeValue(text, line)
          : kind === 'real' ? Number(clean)
            : kind === 'int' ? (clean.includes('#') ? parseInt(clean.split('#')[1], Number(clean.split('#')[0])) : Number(clean)) : 0;
        tokens.push({ kind, text, value, line });
      }
      line += text.split('\n').length - 1;
      at += text.length;
      continue scan;
    }
    throw new StError(`Unexpected "${source[at]}"`, line);
  }
  tokens.push({ kind: 'end', text: 'end of file', value: 0, line });
  return tokens;
}
