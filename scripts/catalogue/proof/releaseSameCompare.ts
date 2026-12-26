import { readdir, readFile } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';
import { PROJECT_FILE_EXTENSIONS } from '@/lib/project/projectFileKinds';
import { firstDifference } from './releaseSameRecorder';

const PICTURES = new Set<string>(['.png', '.jpg', '.jpeg', '.webp', ...PROJECT_FILE_EXTENSIONS, '.gz']);
/** Lock files name the process that made them. */
const SKIPPED = new Set(['.batch-locks']);

/** Text that names a place on this machine, and what to call it on both sides. */
export type Places = readonly (readonly [path: string, name: string])[];

export function withoutPlaces(text: string, places: Places): string {
  return [...places].sort(([a], [b]) => b.length - a.length).reduce((all, [path, name]) => all.replaceAll(path, name), text)
    .replace(/\b\d+(?:\.\d+)? s\b/gu, '<time>')
    .replace(/\bavailable bytes \d+/gu, 'available bytes <free>').replace(/(?<=\| )\d+\.\d{3}(?= \|)/gu, '<time>')
    .replace(/\b(?:127\.0\.0\.1|localhost):\d+/gu, '<port>');
}

/** Values that time or weigh a run, or name the run or the version of the code. Nothing that says what a picture is may match here. */
const volatile = (name: string, key: string) => key === 'timingsMs' || key === 'stageTimes' || key === 'hostPeakRssMiB' || /[a-z\d]Ms$/u.test(key)
  || (key === 'mark' && name.endsWith('release-state.json')) || (key === 'engine' && name.endsWith('release-work.json'));

/** Keeps the order of the keys: a report whose fields moved is not the same report. */
function comparable(name: string, text: string): string {
  const plain = (value: string) => JSON.stringify(JSON.parse(value), (key, item: unknown) => volatile(name, key) ? '<volatile>' : item, 1);
  try {
    if (name.endsWith('.json')) return plain(text);
    // A journal gets its lines as photos finish, in another order with every run of two workers.
    if (name.endsWith('.ndjson') || name.endsWith('.jsonl')) return text.split('\n').filter(Boolean).map(plain).sort().join('\n');
  } catch { /* Not JSON after all: compared as text. */ }
  return text;
}

/** Every file under `root`, by relative path. */
async function filesOf(root: string, at = root): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(at, { withFileTypes: true })) {
    if (SKIPPED.has(entry.name)) continue;
    const path = join(at, entry.name);
    if (entry.isDirectory()) found.push(...await filesOf(root, path));
    else found.push(relative(root, path));
  }
  return found.sort();
}

/** The first line that differs, with the two versions of it; empty when none does. */
export function textDifference(name: string, before: string, after: string): string {
  const a = comparable(name, before), b = comparable(name, after);
  if (a === b) return '';
  const left = a.split('\n'), right = b.split('\n'), at = left.findIndex((line, i) => line !== right[i]), line = at < 0 ? left.length : at;
  return `line ${line + 1}: ${firstDifference(left[line] ?? '', right[line] ?? '')}`;
}

export interface TreeComparison { readonly files: number; readonly pictures: number; readonly differences: readonly string[] }

/** Compares two output folders: the same files, pictures byte for byte, everything else as text without places and times. */
export async function compareTrees(before: string, after: string, places: { readonly before: Places; readonly after: Places }): Promise<TreeComparison> {
  const [was, is] = await Promise.all([filesOf(before), filesOf(after)]);
  const now = new Set(is), then = new Set(was), both = was.filter(name => now.has(name)), differences: string[] = [];
  for (const name of was) if (!now.has(name)) differences.push(`${name}: missing`);
  for (const name of is) if (!then.has(name)) differences.push(`${name}: new`);
  let pictures = 0;
  for (const name of both) {
    const [a, b] = await Promise.all([readFile(join(before, name)), readFile(join(after, name))]);
    if (PICTURES.has(extname(name).toLowerCase())) {
      pictures++;
      if (!a.equals(b)) differences.push(`${name}: other bytes`);
      continue;
    }
    const difference = textDifference(name, withoutPlaces(a.toString('utf8'), places.before), withoutPlaces(b.toString('utf8'), places.after));
    if (difference) differences.push(`${name}: ${difference}`);
  }
  return { files: both.length, pictures, differences };
}
