import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

export interface Knob {
  readonly name: string;
  readonly file: string;
  readonly at: string;
  readonly from: number;
  readonly to: number;
  readonly tens?: boolean;
}
export type Part = 'search' | 'choose' | 'closed';
export interface Outcome {
  readonly score: number;
  readonly why: string | null;
  readonly kind: string;
}
export interface Area<Ready = unknown> {
  readonly name: string;
  readonly knobs: readonly Knob[];
  readonly counts: Readonly<Record<Part, number>>;
  prepare(part: Part, index: number): Ready;
  score(ready: Ready): Outcome;
}

export const ROOT = join(import.meta.dirname, '../..');
const pattern = (at: string) => new RegExp(at.split('#').map(piece => piece.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).join('(-?\\d[\\d_]*(?:\\.\\d+)?)'), 'gu');
function find(source: string, { name, at, file }: Knob): { value: number; start: number; end: number } {
  const found = [...source.matchAll(pattern(at))];
  if (found.length !== 1 || at.split('#').length !== 2) throw new Error(`${name}: “${at}” is ${String(found.length)} times in ${file}, not once.`);
  const start = found[0]!.index + at.indexOf('#'), text = found[0]![1]!;
  return { value: Number(text.replaceAll('_', '')), start, end: start + text.length };
}
export const numbersNow = (knobs: readonly Knob[]): number[] => knobs.map(knob => find(readFileSync(join(ROOT, knob.file), 'utf8'), knob).value);
export function writeNumbers(knobs: readonly Knob[], numbers: Readonly<Record<string, number>>): void {
  for (const knob of knobs) {
    const value = numbers[knob.name], path = join(ROOT, knob.file), source = readFileSync(path, 'utf8'), { value: now, start, end } = find(source, knob);
    if (value !== undefined && value !== now) { writeFileSync(path, source.slice(0, start) + String(value) + source.slice(end)); console.log(`${knob.name}: ${String(now)} → ${String(value)}`); }
  }
}

export async function bundleArea(file: string, knobs: readonly Knob[]): Promise<string> {
  const { outputFiles } = await build({
    entryPoints: [file], bundle: true, write: false, format: 'iife', globalName: 'AREA', platform: 'node', target: 'node22', logLevel: 'error',
    tsconfig: join(ROOT, 'tsconfig.json'), alias: { '@': join(ROOT, 'src') }, define: { 'import.meta.env': '{}' }, external: ['esbuild'],
    plugins: [{ name: 'knobs', setup({ onLoad }) {
      // eslint-disable-next-line require-unicode-regexp -- esbuild hands the filter to Go, which does not know the flag
      onLoad({ filter: /\.tsx?$/ }, ({ path }) => {
        let source = readFileSync(path, 'utf8');
        const here = knobs.filter(knob => join(ROOT, knob.file) === path).map(knob => ({ knob, ...find(source, knob) })).sort((a, b) => b.start - a.start);
        for (const { knob, start, end } of here) source = `${source.slice(0, start)}(TURNED[${JSON.stringify(knob.name)}])${source.slice(end)}`;
        source = source.replaceAll('import.meta.url', JSON.stringify(pathToFileURL(path).href)).replaceAll('import.meta.dirname', JSON.stringify(join(path, '..')));
        return { contents: source, loader: path.endsWith('x') ? 'tsx' : 'ts' };
      });
    } }],
  });
  return `${outputFiles[0]!.text}\nreturn AREA.default;`;
}
