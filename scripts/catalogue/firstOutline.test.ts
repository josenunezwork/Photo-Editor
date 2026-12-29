import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { FindObject } from '@/lib/automation/generalImage/shownOutline';
import { packageCatalogueRelease } from './cataloguePackage';
import { releaseReviewRows } from './catalogueReleaseReview';
import { runFirstOutlines } from './firstOutline';
import { hash } from './identity';
import type { MethodRunOptions, MethodRunRow } from './methodRun';
import { runCatalogueRelease } from './release';
import { recordReleaseDecisions } from './releaseDecisions';
import { placesToName } from './showProduct/places';

const roots: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

const SIDE = 64, NAMES = ['ready.png', 'mug.png', 'hand.png', 'words.png'];
const square = (x: number, y: number) => x >= 20 && x < 44 && y >= 20 && y < 44;
/** Sees one square thing in the middle of the whole photo, wherever the piece it is asked about begins. */
const finder = () => vi.fn<FindObject>(async piece => ({ width: piece.width, height: piece.height,
  alpha: Uint8Array.from({ length: piece.width * piece.height }, (_, i) => piece.rgba[i * 4]! < 128 ? 255 : 0) }));

/** Prepare releases `ready`; the others are held, `words` for its text and not its outline. A person stands in `hand`. `cutOff`: the photo's left side cuts through the mug. */
async function shop(cutOff = false) {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/first-outline-test-')); roots.push(root);
  const input = join(root, 'input'), out = join(root, 'out'), sha = new Map<string, string>();
  await mkdir(input);
  for (const [n, name] of NAMES.entries()) {
    const bytes = encodeRgba8Png({ width: SIDE, height: SIDE, data: Uint8Array.from({ length: SIDE * SIDE * 4 }, (_, i) => i % 4 === 3 ? 255 : square((i >> 2) % SIDE + (cutOff && name === 'mug.png' ? 20 : 0), Math.floor((i >> 2) / SIDE)) ? 40 + n : 240) });
    await writeFile(join(input, name), bytes); sha.set(name, hash(bytes));
  }
  const picture = async (folder: string, name: string, text: string) => { await mkdir(folder, { recursive: true }); await writeFile(join(folder, name), text); return { path: name, sha256: hash(text) }; };
  const prepare = vi.fn(async () => Promise.all(NAMES.map(async name => ({ sourceImage: name, listingId: name, imageId: name, status: name === 'ready.png' ? 'prepared' as const : 'held' as const, complete: true,
    approvedForRelease: name === 'ready.png', sourceSha256: sha.get(name)!, outputs: [await picture(join(out, 'prepared'), name, 'prepared ' + name)],
    exceptions: name === 'ready.png' ? [] : [{ reason: 'segmentation:fail', blocking: true }] }))));
  let made = 'first';
  const method = vi.fn(async (options: MethodRunOptions): Promise<MethodRunRow[]> => {
    const rows = await Promise.all(options.sources!.map(async (source): Promise<MethodRunRow> => ({ source, status: 'needs-check', sourceSha256: sha.get(source)!, originalUnchanged: true,
      failures: options.draftsOnly ? [options.draftsOnly] : source === 'words.png' ? ['overlay-text'] : ['not-separated'], ...(source !== 'words.png' && !options.draftsOnly ? { holdReason: 'room-scene:ground-not-plain' as const } : {}),
      outputs: options.draftsOnly ? [{ ...await picture(options.out, source, `${made} ${source}`), verified: true }] : [] })));
    await mkdir(options.out, { recursive: true });
    await writeFile(join(options.out, 'run.json'), '{"recurringCaptions":{"digest":null}}');
    await writeFile(join(options.out, 'receipt.json'), JSON.stringify({ brandMarks: { mode: 'auto', templates: 0 }, rows }));
    return rows;
  });
  const set = { personInPiece: false };
  const personCheck = vi.fn(async ({ sources }: { sources: readonly string[] }) => new Map(sources.map(source => [source, { verdict: source.endsWith('hand.png') || set.personInPiece && source.includes('/pieces/') ? 'person' as const : 'set-aside' as const }])));
  const find = finder(), run = (engine = 'one') => runCatalogueRelease({ input, out }, { prepare, method, personCheck, engine: async () => engine, firstOutlines: options => runFirstOutlines({ ...options, find }) });
  return { root, out, method, set, run, remake: (text: string) => { made = text; } };
}
const rowOf = (report: Awaited<ReturnType<Awaited<ReturnType<typeof shop>>['run']>>, source: string) => report.rows.find(row => row.source === source)!;

it('gives a photo held for its outline a picture to look at, keeps it held, and never tries one with a person or another hold', async () => {
  const { root, out, method, run } = await shop(), report = await run();
  expect(report).toMatchObject({ released: 1, held: 3, firstOutline: { asked: 1, shown: 1 } });
  expect(rowOf(report, 'mug.png')).toMatchObject({ status: 'held', route: null, outputs: [], draft: { stage: 'first-outline' } });
  for (const source of ['hand.png', 'words.png']) expect(rowOf(report, source).draft?.stage).toBe('prepare');
  // The person seen on the way is what holds the photo, not its ground.
  expect(rowOf(report, 'hand.png').reasons).toContain('room-scene:lifestyle-source');
  expect(rowOf(report, 'mug.png').reasons).toContain('room-scene:ground-not-plain');
  // As Show the Product finishes it: nothing learned where the run had found nothing.
  expect(method.mock.lastCall![0]).toMatchObject({ sources: ['mug.png'], brandMarks: 'off' });
  expect(await packageCatalogueRelease({ release: out, dir: join(root, 'package') })).toMatchObject({ packagedPhotos: 1 });
  expect((await releaseReviewRows(out)).rows.find(({ photo }) => photo === 'mug.png')).toMatchObject({ status: 'review', otherwise: { command: expect.stringContaining('--photo mug.png') as string } });
});

it('gives no picture of a thing that the photo cuts off, as of lockers along a wall', async () => {
  const { run } = await shop(true);
  const report = await run();
  expect(report).toMatchObject({ released: 1, held: 3, firstOutline: { asked: 1, shown: 0 } });
  expect(rowOf(report, 'mug.png').draft?.stage).toBe('prepare');
});

it('gives no picture of somebody found only in the piece that would be cut out', async () => {
  const { run, set } = await shop();
  set.personInPiece = true;
  const report = await run();
  expect(report).toMatchObject({ released: 1, firstOutline: { asked: 0, shown: 0 } });
  expect(rowOf(report, 'mug.png').draft?.stage).toBe('prepare');
});

it('packages the picture a person accepted, and keeps it when another version of the tool would draw another one', async () => {
  const { root, out, run, remake, method } = await shop(), before = rowOf(await run(), 'mug.png');
  await recordReleaseDecisions(out, [{ source: 'mug.png', decision: 'accept', sourceSha256: before.sourceSha256, pictures: before.draft!.outputs.map(({ sha256 }) => sha256), decidedAt: '2026-01-01T00:00:00.000Z' }], 'named');
  remake('later');
  const after = rowOf(await run('two'), 'mug.png');
  expect(after).toMatchObject({ status: 'held', draft: before.draft });
  expect(await readFile(join(out, after.draft!.outputs[0]!.path), 'utf8')).toBe('first mug.png');
  expect(await packageCatalogueRelease({ release: out, dir: join(root, 'package') })).toMatchObject({ packagedPhotos: 2, byRoute: { prepare: 1, 'first-outline': 1 } });
  expect(method.mock.calls.filter(([{ draftsOnly }]) => draftsOnly)).toHaveLength(1);
});

it('names the likeliest place after one look, the same one as with every look', async () => {
  const photo = { width: SIDE, height: SIDE, rgba: Uint8Array.from({ length: SIDE * SIDE * 4 }, (_, i) => i % 4 === 3 ? 255 : square((i >> 2) % SIDE, Math.floor((i >> 2) / SIDE)) ? 40 : 240) };
  const one = finder(), first = await placesToName(photo, one, 1);
  expect(one).toHaveBeenCalledTimes(1);
  expect(first).toEqual((await placesToName({ ...photo }, finder())).slice(0, 1));
});
