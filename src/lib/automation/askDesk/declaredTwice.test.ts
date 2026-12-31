import { expect, it } from 'vitest';

import { withoutTwice } from './declaredTwice';

const Program = (async () => undefined).constructor as new (text: string) => () => Promise<unknown>;
const troubleOf = (program: string): string => { try { new Program(program); return ''; } catch (error) { return String(error); } };
const mended = (program: string): string => withoutTwice(program, `It stopped in line 2: ${troubleOf(program)}`).program;

it('runs a program that names a thing twice, with the later one as its new value', async () => {
  const program = "const one = [1, 2].map((n) => { const out = n * 2; return out; }), out = one[0]; // const out = 'no'\nlet text = `const out = ${(() => { const out = '}'; return out; })()}`;\nconst out = one[1] + 1, more = /[/'\"]const out/u.test(text);\nreturn [out, text, more];";
  expect(troubleOf(program)).toContain("'out' has already been declared");
  const now = mended(program);
  expect(await new Program(now)()).toEqual([5, 'const out = }', false]);
  // A mistake keeps its line and its place in it.
  expect(now.split('\n').map((line) => line.length)).toEqual(program.split('\n').map((line) => line.length));
  expect(withoutTwice(program, troubleOf(program)).names).toEqual(['out']);
});

it('mends all of them at once, also what stands behind a return and what is only made', async () => {
  const now = mended('const a = 1;\nlet b;\nreturn a;\nconst a = 2;\nlet b = 3;\nreturn b;');
  expect([troubleOf(now), await new Program(now)()]).toEqual(['', 1]);
});

it('touches no program that stopped for something else, or whose names are taken out of something', () => {
  const fine = 'const out = 1;\nif (out) { const out = 2; console.log(out); }';
  expect(withoutTwice(fine, 'TypeError: out is not a function').program).toBe(fine);
  const taken = 'const {width} = {width: 1};\nconst {width} = {width: 2};';
  expect(mended(taken)).toBe(taken);
});
