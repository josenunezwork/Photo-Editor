// Started by releaseSame.ts inside the checkout under proof: makes every recorded call again there and lists what came out differently.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deserialize } from 'node:v8';
import { firstDifference, outcomeOf, type RecordedCall } from './releaseSameRecorder';

const [calls, out, old] = process.argv.slice(2);
if (!calls || !out || !old) throw new Error('Supply the recorded calls, a file for the differences, and the checkout they were recorded in.');
type Module = Record<string, unknown>;
const load = async (file: string) => existsSync(join(process.cwd(), file)) ? await import(/* @vite-ignore */ join(process.cwd(), file)) as Module : {};
// A relative path in an argument is read from the checkout, so its place is in the answer.
const roots = [old, process.cwd()].sort((a, b) => b.length - a.length);
const placed = (text: string) => roots.reduce((all, root) => all.replaceAll(root, '<checkout>'), text);
const release = await load('scripts/catalogue/release.ts'), differences: string[] = [], counts: Record<string, number> = {};
for (const line of readFileSync(calls, 'utf8').split('\n').filter(Boolean)) {
  const { name, file, args, result } = JSON.parse(line) as RecordedCall, then = placed(result);
  const real = release[name] ?? (await load(file))[name];
  counts[name] = (counts[name] ?? 0) + 1;
  if (typeof real !== 'function') { differences.push(`${name}: no longer exported by release.ts or ${file}`); continue; }
  const now = placed(outcomeOf(() => (real as (...args: unknown[]) => unknown)(...deserialize(Buffer.from(args, 'base64')) as unknown[])));
  if (now !== then) differences.push(`${name}: ${firstDifference(then, now)}`);
}
writeFileSync(out, JSON.stringify({ counts, differences }));
