import { StError, tokenize, type Kind, type Token } from './lexer.ts';

export type TypeRef = { name: string; line: number } | { array: [number, number]; of: TypeRef; line: number };
export interface VarDecl { name: string; type: TypeRef; initial?: Expr; address?: string; section: Section; constant: boolean; line: number }
export type Section = 'input' | 'output' | 'local' | 'global';

export type Expr = { line: number } & (
  | { kind: 'literal'; type: 'BOOL' | 'INT' | 'REAL' | 'TIME'; value: number | boolean }
  | { kind: 'name'; name: string }
  | { kind: 'member'; of: Expr; name: string }
  | { kind: 'index'; of: Expr; index: Expr }
  | { kind: 'unary'; op: '-' | 'NOT'; value: Expr }
  | { kind: 'binary'; op: string; left: Expr; right: Expr }
  | { kind: 'call'; name: string; args: Expr[] });

export interface Argument { name: string; value: Expr; output: boolean; line: number }
export type Statement = { line: number } & (
  | { kind: 'assign'; target: Expr; value: Expr }
  | { kind: 'fbCall'; target: Expr; args: Argument[] }
  | { kind: 'if'; branches: { test: Expr; body: Statement[] }[]; otherwise: Statement[] }
  | { kind: 'case'; value: Expr; branches: { labels: (Expr | [Expr, Expr])[]; body: Statement[] }[]; otherwise: Statement[] }
  | { kind: 'for'; variable: Expr; from: Expr; to: Expr; by?: Expr; body: Statement[] }
  | { kind: 'return' });

export interface Unit { kind: 'PROGRAM' | 'FUNCTION_BLOCK'; name: string; vars: VarDecl[]; body: Statement[]; line: number }
export interface SourceFile { globals: VarDecl[]; units: Unit[] }

const LEVELS = [['OR'], ['XOR'], ['AND', '&'], ['=', '<>'], ['<', '>', '<=', '>='], ['+', '-'], ['*', '/', 'MOD']];

export function parse(source: string): SourceFile {
  const tokens = tokenize(source);
  let at = 0;
  const peek = (ahead = 0): Token => tokens[Math.min(at + ahead, tokens.length - 1)];
  const is = (text: string, ahead = 0) => peek(ahead).text.toUpperCase() === text;
  const take = (): Token => tokens[at++];
  const accept = (text: string) => is(text) && Boolean(take());
  function expect(text: string): Token {
    if (!is(text)) throw new StError(`Expected ${text} but found ${peek().text}`, peek().line);
    return take();
  }
  function takeKind(kind: Kind, what: string): Token {
    if (peek().kind !== kind) throw new StError(`Expected ${what} but found ${peek().text}`, peek().line);
    return take();
  }

  function type(): TypeRef {
    const { line } = peek();
    if (!accept('ARRAY')) return { name: takeKind('word', 'a type').text.toUpperCase(), line };
    expect('[');
    const from = takeKind('int', 'a number').value;
    expect('..');
    const to = takeKind('int', 'a number').value;
    expect(']');
    expect('OF');
    return { array: [from, to], of: type(), line };
  }

  function varBlock(section: Section): VarDecl[] {
    const vars: VarDecl[] = [];
    const constant = accept('CONSTANT');
    while (!accept('END_VAR')) {
      const { text: name, line } = takeKind('word', 'a variable name');
      const address = accept('AT') ? takeKind('address', 'an address').text.toUpperCase() : undefined;
      expect(':');
      const varType = type();
      const initial = accept(':=') ? expression() : undefined;
      expect(';');
      vars.push({ name, type: varType, initial, address, section, constant, line });
    }
    return vars;
  }

  function expression(level = 0): Expr {
    if (level === LEVELS.length) return unary();
    let left = expression(level + 1);
    while (LEVELS[level].includes(peek().text.toUpperCase())) {
      const { text, line } = take();
      left = { kind: 'binary', op: text === '&' ? 'AND' : text.toUpperCase(), left, right: expression(level + 1), line };
    }
    return left;
  }

  function unary(): Expr {
    const { line } = peek();
    if (accept('-')) return { kind: 'unary', op: '-', value: unary(), line };
    if (accept('NOT')) return { kind: 'unary', op: 'NOT', value: unary(), line };
    if (accept('(')) { const inner = expression(); expect(')'); return inner; }
    const token = peek();
    if (token.kind === 'int' || token.kind === 'real' || token.kind === 'time') {
      take();
      return { kind: 'literal', type: token.kind.toUpperCase() as 'INT' | 'REAL' | 'TIME', value: token.value, line };
    }
    if (is('TRUE') || is('FALSE')) return { kind: 'literal', type: 'BOOL', value: take().text.toUpperCase() === 'TRUE', line };
    if (token.kind === 'word' && is('(', 1)) {
      take(); take();
      const args: Expr[] = [];
      if (!accept(')')) { do args.push(expression()); while (accept(',')); expect(')'); }
      return { kind: 'call', name: token.text.toUpperCase(), args, line };
    }
    return path();
  }

  function path(): Expr {
    const first = takeKind('word', 'a value');
    let expr: Expr = { kind: 'name', name: first.text, line: first.line };
    for (;;) {
      if (accept('.')) expr = { kind: 'member', of: expr, name: takeKind('word', 'a name').text, line: first.line };
      else if (accept('[')) { expr = { kind: 'index', of: expr, index: expression(), line: first.line }; expect(']'); } else return expr;
    }
  }

  const STOPS = ['END_IF', 'ELSIF', 'ELSE', 'END_CASE', 'END_FOR', 'END_PROGRAM', 'END_FUNCTION_BLOCK'];
  /** A new CASE label looks like the start of a statement, so it is recognised by the colon that follows it. */
  function atLabel(): boolean {
    for (let i = 0; ; i++) {
      const { text, kind } = peek(i);
      if (text === ':') return i > 0;
      if (!(kind === 'word' || kind === 'int' || text === ',' || text === '..' || text === '-')) return false;
    }
  }
  function statements(inCase = false): Statement[] {
    const list: Statement[] = [];
    while (!STOPS.includes(peek().text.toUpperCase()) && !(inCase && atLabel())) {
      if (peek().kind === 'end') throw new StError('The program ends in the middle of a block', peek().line);
      if (!accept(';')) list.push(statement());
    }
    return list;
  }

  function statement(): Statement {
    const { line } = peek();
    if (accept('IF')) {
      const branches: { test: Expr; body: Statement[] }[] = [];
      do { const test = expression(); expect('THEN'); branches.push({ test, body: statements() }); } while (accept('ELSIF'));
      const otherwise = accept('ELSE') ? statements() : [];
      expect('END_IF'); expect(';');
      return { kind: 'if', branches, otherwise, line };
    }
    if (accept('CASE')) {
      const value = expression();
      expect('OF');
      const branches: { labels: (Expr | [Expr, Expr])[]; body: Statement[] }[] = [];
      while (!is('ELSE') && !is('END_CASE')) {
        const labels: (Expr | [Expr, Expr])[] = [];
        do { const from = unary(); labels.push(accept('..') ? [from, unary()] : from); } while (accept(','));
        expect(':');
        branches.push({ labels, body: statements(true) });
      }
      const otherwise = accept('ELSE') ? statements() : [];
      expect('END_CASE'); expect(';');
      return { kind: 'case', value, branches, otherwise, line };
    }
    if (accept('FOR')) {
      const variable = path();
      expect(':=');
      const from = expression();
      expect('TO');
      const to = expression();
      const by = accept('BY') ? expression() : undefined;
      expect('DO');
      const body = statements();
      expect('END_FOR'); expect(';');
      return { kind: 'for', variable, from, to, by, body, line };
    }
    if (accept('RETURN')) { expect(';'); return { kind: 'return', line }; }
    const target = path();
    if (accept('(')) {
      const args: Argument[] = [];
      if (!accept(')')) {
        do {
          const name = takeKind('word', 'an input name');
          const output = is('=>');
          if (!accept(':=')) expect('=>');
          args.push({ name: name.text, value: expression(), output, line: name.line });
        } while (accept(','));
        expect(')');
      }
      expect(';');
      return { kind: 'fbCall', target, args, line };
    }
    expect(':=');
    const value = expression();
    expect(';');
    return { kind: 'assign', target, value, line };
  }

  const file: SourceFile = { globals: [], units: [] };
  while (peek().kind !== 'end') {
    const { line } = peek();
    if (accept('VAR_GLOBAL')) { file.globals.push(...varBlock('global')); continue; }
    const kind = accept('PROGRAM') ? 'PROGRAM' : (expect('FUNCTION_BLOCK'), 'FUNCTION_BLOCK');
    const name = takeKind('word', 'a name').text;
    const vars: VarDecl[] = [];
    for (;;) {
      if (accept('VAR_INPUT')) vars.push(...varBlock('input'));
      else if (accept('VAR_OUTPUT')) vars.push(...varBlock('output'));
      else if (accept('VAR')) vars.push(...varBlock('local'));
      else break;
    }
    const body = statements();
    expect(`END_${kind}`);
    file.units.push({ kind, name, vars, body, line });
  }
  return file;
}
