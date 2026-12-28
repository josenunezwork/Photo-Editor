import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import type { FindObject } from '@/lib/automation/generalImage/shownOutline';
import { encodeOutput } from '../../marketplaceBatch/exportImage';
import { packageCatalogueRelease } from '../cataloguePackage';
import { hash } from '../identity';
import { createMethodFile } from '../methodCreate';
import { RELEASE_WORK } from '../releaseReuse';
import { openReviewRun } from '../reviewPack/runs';
import { namedAnswers } from '../reviewPack/report';
import { doubtOf, readGesture } from './command';
import { leavePhoto, openShow, photosToShow, undoKept } from './session';

const made: string[] = [];
afterAll(async () => { for (const dir of made) await rm(dir, { recursive: true, force: true }); });

/** A run that holds one photo: a dark block on a brown table. */
async function heldRun() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'method-show-'))); made.push(root);
  const input = join(root, 'in'), out = join(root, 'out'), side = 240, rgba = new Uint8Array(side * side * 4);
  for (let i = 0; i < side * side; i += 1) { const x = i % side, y = (i - x) / side, block = x >= 70 && x < 170 && y >= 60 && y < 180; rgba.set(block ? [30, 60, 90 + (x + y) % 9, 255] : [176, 140 + (x * 7 + y * 3) % 11, 100, 255], i * 4); }
  const bytes = encodeOutput(rgba, side, side, 'png', 100).bytes;
  await mkdir(input); await mkdir(join(out, 'run-v1', 'request'), { recursive: true }); await writeFile(join(input, 'a.png'), bytes);
  const { methodDigest } = await createMethodFile({ file: join(out, 'run-v1', 'request', 'white.look.json'), name: 'White', size: '240x240', whenTooSmall: 'keep-size', keepSizeMinFill: '0.1', shadow: 'remove' } as Parameters<typeof createMethodFile>[0]);
  const rows = [{ source: 'a.png', sourceSha256: hash(bytes), originalUnchanged: true, status: 'needs-check', failures: ['not-separated'], outputs: [] }];
  await writeFile(join(out, 'run-v1', 'request.json'), JSON.stringify({ files: [{ option: '--method', copy: 'request/white.look.json' }] }));
  await writeFile(join(out, 'run-v1', 'run.json'), JSON.stringify({ state: 'finished' }));
  await writeFile(join(out, 'run.json'), JSON.stringify({ schema: 'local-method-journal-v1', methodDigest, input, parameters: { margin: 0.075 } }));
  await writeFile(join(out, 'receipt.json'), JSON.stringify({ schema: 'local-method-files-v1', methodDigest, brandMarks: 'off', rows }));
  return { root, out };
}
/** Finds what is dark. */
const find: FindObject = async ({ width, height, rgba }) => ({ width, height, alpha: Uint8Array.from({ length: width * height }, (_, i) => rgba[i * 4]! < 90 ? 255 : 0) });
const agent = { name: 'Robin', kind: 'agent' as const };

it('writes nothing into the run before the keep, keeps under a name and never as Ready, and takes it back', async () => {
  const { root, out } = await heldRun(), receipt = await readFile(join(out, 'receipt.json'), 'utf8');
  const session = await openShow({ out, source: 'a.png', pictures: join(root, 'look'), find, seesPerson: async () => false });
  await session.show({ kind: 'number', number: 1 });
  await expect(session.keep(agent, 'yes')).rejects.toThrow('--finish');
  expect(await session.finish()).toMatchObject({ held: [] });
  expect((await openReviewRun(out)).photos[0]!.candidates).toEqual([]);
  const { effect, picture } = await session.keep(agent, 'yes');
  // Another act after the finished picture: what was looked at is no longer what would be kept.
  await session.show({ kind: 'number', number: 1 });
  await expect(session.keep(agent, 'yes')).rejects.toThrow('--finish');
  await session.close();
  expect(effect).toBe('suggested');
  expect((await openReviewRun(out)).photos[0]).toMatchObject({ state: 'stuck', candidates: [{ picture: { sha256: hash(await readFile(picture)) } }] });
  expect((await namedAnswers(out)).get('a.png')).toMatchObject({ state: 'suggested', by: agent });
  expect(await readFile(join(out, 'receipt.json'), 'utf8')).toBe(receipt);
  await expect(leavePhoto(out, 'a.png', 'unsure', agent)).rejects.toThrow('--undo');
  expect((await undoKept(out, 'a.png', agent)).picture).toBeNull();
  await expect(readFile(picture)).rejects.toThrow();
  expect((await namedAnswers(out)).size).toBe(0);
}, 20_000);

it('refuses a photo with a person in it', async () => {
  const { root, out } = await heldRun();
  await expect(openShow({ out, source: 'a.png', pictures: join(root, 'look'), find, seesPerson: async () => true })).rejects.toThrow('sees a person');
  await expect(openShow({ out, source: 'a.png', pictures: join(root, 'look'), find, seesPerson: async () => null })).rejects.toThrow('could not check');
});

it('leaves the photo to a person unless both answers are "nothing"', () => {
  expect(doubtOf('Nothing.', 'none')).toBeNull();
  expect(doubtOf('nothing', 'nothing except a bit of table')).toContain('table');
  expect(doubtOf('the lid', 'nothing')).toContain('the lid');
  expect(() => readGesture('--box', '60,10,20,90')).toThrow('LEFT,TOP,RIGHT,BOTTOM');
  expect(readGesture('--add', '50,20')).toEqual({ kind: 'add', at: { x: 0.5, y: 0.2 } });
  expect(readGesture('--box', '0.08,0.02,0.94,0.9')).toEqual({ kind: 'box', box: { left: 0.08, top: 0.02, right: 0.94, bottom: 0.9 } });
});

it('supports keep, package, undo, and leave against a catalogue:release folder (including method-updates)', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'method-show-release-'))); made.push(root);
  const input = join(root, 'in'), release = join(root, 'release'), updateDir = join(release, 'method-updates', '1');
  const side = 240, rgba = new Uint8Array(side * side * 4);
  for (let i = 0; i < side * side; i += 1) { const x = i % side, y = (i - x) / side, block = x >= 70 && x < 170 && y >= 60 && y < 180; rgba.set(block ? [30, 60, 90 + (x + y) % 9, 255] : [176, 140 + (x * 7 + y * 3) % 11, 100, 255], i * 4); }
  const bytes = encodeOutput(rgba, side, side, 'png', 100).bytes;
  await mkdir(input); await mkdir(updateDir, { recursive: true }); await writeFile(join(input, 'a.png'), bytes);
  const { methodDigest } = await createMethodFile({ file: join(release, 'remove-logo.look.json'), name: 'White', size: '240x240', whenTooSmall: 'keep-size', keepSizeMinFill: '0.1', shadow: 'remove' } as Parameters<typeof createMethodFile>[0]);
  await writeFile(join(release, 'release-run.json'), JSON.stringify({ input }));
  await writeFile(join(release, RELEASE_WORK), JSON.stringify({ schema: 'catalogue-release-work-v1', engine: 'test', method: [{ folder: 'method-updates/1', inputs: 'x', sources: ['a.png'], done: true }], people: {} }));
  await writeFile(join(release, 'report.json'), JSON.stringify({
    schema: 'catalogue-release-v1', complete: true, count: 1, released: 0, held: 1, skippedPhotos: 0, skipped: [],
    rows: [{ source: 'a.png', sourceSha256: hash(bytes), status: 'held', route: null, outputs: [], reasons: ['qualification:framing(fill=0.8)', 'not-separated'], prepareReasons: ['qualification:framing(fill=0.8)'], methodReasons: ['not-separated'] }],
  }));
  const rows = [{ source: 'a.png', sourceSha256: hash(bytes), originalUnchanged: true, status: 'needs-check', failures: ['not-separated'], outputs: [] }];
  await writeFile(join(updateDir, 'run.json'), JSON.stringify({ schema: 'local-method-journal-v1', methodDigest, input, parameters: { margin: 0.075 } }));
  await writeFile(join(updateDir, 'receipt.json'), JSON.stringify({ schema: 'local-method-files-v1', methodDigest, brandMarks: 'off', rows }));

  await expect(photosToShow(updateDir)).rejects.toThrow('Pass --out');
  expect((await photosToShow(release)).photos.map(p => p.source)).toEqual(['a.png']);

  const person = { name: 'Sam', kind: 'person' as const };
  const session = await openShow({ out: release, source: 'a.png', pictures: join(root, 'look'), find, seesPerson: async () => false });
  await session.show({ kind: 'number', number: 1 });
  expect(await session.finish()).toMatchObject({ held: [] });
  const { effect, picture } = await session.keep(person);
  await session.close();
  expect(effect).toBe('accepted');
  expect(picture).toContain(join(release, 'shown-products'));
  expect(JSON.parse(await readFile(join(release, 'report.json'), 'utf8')).rows[0]).toMatchObject({ status: 'held', acceptedBy: { name: 'Sam', kind: 'person' } });

  const packed = await packageCatalogueRelease({ release, dir: join(root, 'pkg') });
  expect(packed).toMatchObject({ packagedPhotos: 1, acceptedBy: { Sam: 1 }, exitCode: 0 });
  expect(await readdir(join(root, 'pkg', 'accepted-by-sam'))).toEqual(['a.png']);

  expect((await undoKept(release, 'a.png', person)).picture).toBeNull();
  expect(JSON.parse(await readFile(join(release, 'report.json'), 'utf8')).rows[0]).not.toHaveProperty('acceptedBy');
  await expect(leavePhoto(release, 'a.png', 'edge unclear', person)).resolves.toBeUndefined();
  expect((await photosToShow(release)).left['a.png']?.left?.why).toBe('edge unclear');
}, 20_000);
