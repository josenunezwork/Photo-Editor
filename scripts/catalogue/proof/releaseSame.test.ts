import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { compareTrees } from './releaseSameCompare';
import { outcomeOf, withRecording } from './releaseSameRecorder';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
const row = { source: 'a.jpg', status: 'held', reasons: ['source-too-small'] };
async function release(change: (files: Record<string, string>, root: string) => void = () => {}) {
  const root = await mkdtemp(join(tmpdir(), 'release-same-'));
  roots.push(root);
  const files: Record<string, string> = { 'report.json': JSON.stringify({ rows: [row] }), 'method/a.png': 'PIXELS', 'method/log.txt': `${root}/report.json took 1.5 s` };
  change(files, root);
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), text);
  }
  return root;
}
async function compared(change?: Parameters<typeof release>[0]) {
  const [before, after] = [await release(), await release(change)];
  return compareTrees(before, after, { before: [[before, '<out>']], after: [[after, '<out>']] });
}

it('calls two releases the same when only the folder and the time differ', async () => {
  expect(await compared((files, root) => { files['method/log.txt'] = `${root}/report.json took 9 s`; })).toEqual({ files: 3, pictures: 1, differences: [] });
});

it('names a changed reason, moved fields, one other picture byte, and a missing or a new file', async () => {
  const found = async (change: Parameters<typeof release>[0]) => (await compared(change)).differences;
  expect(await found(files => { files['report.json'] = files['report.json']!.replace('too-small', 'small'); })).toEqual([expect.stringMatching(/^report\.json: .*source-too-small.*source-small/u)]);
  expect(await found(files => { files['report.json'] = JSON.stringify({ rows: [{ status: 'held', source: 'a.jpg', reasons: row.reasons }] }); })).toHaveLength(1);
  expect(await found(files => { files['method/a.png'] = 'PIXELs'; })).toEqual(['method/a.png: other bytes']);
  expect(await found(files => { delete files['method/a.png']; files['method/b.png'] = 'PIXELS'; })).toEqual(['method/a.png: missing', 'method/b.png: new']);
});

it('wraps the functions that build a report where they are defined, and nothing else', () => {
  const code = 'export function combineReleaseReport(rows: Row[]) { return rows; }\nexport function other() { return combineReleaseReport([]); }';
  const wrapped = withRecording(code, 'scripts/catalogue/release.ts', '/recorder.ts')!;
  expect(wrapped).toContain('function recordedReal_combineReleaseReport(rows');
  expect(wrapped).toContain('export const combineReleaseReport = recordedCall(');
  expect(wrapped).toContain('export function other() { return combineReleaseReport([]); }');
  expect(withRecording("export { combineReleaseReport } from './report';", 'scripts/catalogue/release.ts', '/recorder.ts')).toBeNull();
});

it('keeps a refusal and the order of the fields in what a call gave', () => {
  expect(outcomeOf(() => { throw new Error('no'); })).toBe('refused: no');
  expect(outcomeOf(() => ({ a: 1, b: 2 }))).not.toBe(outcomeOf(() => ({ b: 2, a: 1 })));
  expect(outcomeOf(() => new Map([['a', 1]]))).toBe('{"map":[["a",1]]}');
});
