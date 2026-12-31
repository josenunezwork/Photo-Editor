/**
 * A program that was put together from two tries often names the same thing twice. That is no program at all, nothing of it ran, and to
 * hear of it and write it again took a model forty seconds. `var` may stand twice for one name, so the later one simply is its new value.
 */
const TWICE = /Identifier '([^']+)' has already been declared|redeclaration of \w+ ([\w$]+)|Cannot declare an? \w+(?: variable)? twice: '([^']+)'/u;
const BEFORE_PATTERN = /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|of|in|await))\s*$/u, NAME = /^\s*([\p{L}_$][\p{L}\p{N}_$]*)\s*(?=[=,;\n]|$)/u, NAMES = /^(const|let|var)\s/u;

interface Declared { readonly at: number; readonly word: string; readonly names: string[] }
/** Where text, a remark or a pattern that begins here ends; the same place when none does. */
function behind(program: string, at: number): number {
  const sign = program[at]!, next = program[at + 1];
  if (sign === '/' && next === '/') { const end = program.indexOf('\n', at); return end < 0 ? program.length : end; }
  if (sign === '/' && next === '*') { const end = program.indexOf('*/', at + 2); return end < 0 ? program.length : end + 2; }
  const isPattern = sign === '/' && BEFORE_PATTERN.test(program.slice(Math.max(0, at - 40), at));
  if (!isPattern && sign !== "'" && sign !== '"' && sign !== '`') return at;
  let isClass = false;
  for (let to = at + 1; to < program.length; to += 1) {
    const one = program[to]!;
    if (one === '\\') to += 1;
    else if (sign === '`' && one === '$' && program[to + 1] === '{') to = blockEnd(program, to + 1);
    else if (isPattern && one === '[') isClass = true;
    else if (isPattern && one === ']') isClass = false;
    else if (one === sign && !isClass) return to + 1;
    else if (one === '\n' && sign !== '`') return to;
  }
  return program.length;
}
/** The closing brace of the one that opens here. */
function blockEnd(program: string, from: number): number {
  for (let at = from, depth = 0; at < program.length; at += 1) {
    const to = behind(program, at);
    if (to > at) { at = to - 1; continue; }
    if (program[at] === '{') depth += 1; else if (program[at] === '}' && (depth -= 1) === 0) return at;
  }
  return program.length;
}
/** What stands on its own, inside of no block. A name that is taken out of something, `const {width} = one`, is not read. */
function declaredIn(program: string): Declared[] {
  const all: Declared[] = [];
  let open: Declared | null = null;
  for (let at = 0, depth = 0; at < program.length; at += 1) {
    const to = behind(program, at), sign = program[at]!;
    if (to > at) { at = to - 1; continue; }
    if ('([{'.includes(sign)) depth += 1; else if (')]}'.includes(sign)) depth -= 1;
    if (depth) continue;
    if (sign === ';') open = null;
    const word = /[\w$.]/u.test(program[at - 1] ?? '') ? undefined : NAMES.exec(program.slice(at, at + 6))?.[1];
    if (word) { open = { at, word, names: [] }; all.push(open); }
    if (!open || (!word && sign !== ',')) continue;
    const name = NAME.exec(program.slice(at + (word?.length ?? 1), at + 120))?.[1];
    if (name) open.names.push(name);
  }
  return all;
}
/** `trouble`: how the box said why it did not run. The same program where that was something else. Every line and column stays where it was. */
export function withoutTwice(program: string, trouble: string): { readonly program: string; readonly names: readonly string[] } {
  const told = TWICE.exec(trouble)?.slice(1).find(Boolean);
  if (told === undefined) return { program, names: [] };
  const all = declaredIn(program), names = all.flatMap((one) => one.names), twice = new Set([told, ...names.filter((name, n) => names.indexOf(name) !== n)]), mine = all.filter((one) => one.word !== 'var' && one.names.some((name) => twice.has(name)));
  if (!mine.length) return { program, names: [] };
  let mended = program;
  for (const { at, word } of mine) mended = `${mended.slice(0, at)}${'var'.padEnd(word.length)}${mended.slice(at + word.length)}`;
  return { program: mended, names: [...twice].filter((name) => mine.some((one) => one.names.includes(name))) };
}
