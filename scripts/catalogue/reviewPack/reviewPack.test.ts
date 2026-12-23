import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { packageCatalogueRelease } from '../cataloguePackage';
import { compareCatalogueReleases } from '../catalogueReleaseCompare';
import { releaseReviewRows } from '../catalogueReleaseReview';
import { main as reviewPage } from '../catalogueReleaseReviewCli';
import { holdClusters } from '../holdClusters';
import { recordReleaseDecisions } from '../releaseDecisions';
import { hash } from '../identity';
import { packageMethodCatalogue } from '../methodPackage';
import type { MethodRunRow } from '../methodRun';
import { runCatalogueRelease } from '../release';
import { ACCEPTED_BY, reviewerId, type ReviewerKind } from './accepted';
import { answersText, recordAnswers } from './answers';
import { confirmPerson, reviewStep, takeReviewFlags } from './command';
import { FAULTS, seeded, withFault } from './faults';
import { pictureReader, type Raster } from './picture';
import { personFinder } from './people';
import { namedAnswers, namedCounts, refreshNamed } from './report';
import { lockedRun, type ReviewPhoto, type ReviewRun } from './runs';
import { NOTICE } from './trust';
import { readTruths, type PackTruth } from './truth';
import { PACK_PHOTOS, packFolder, writeReviewPack } from './write';

const roots: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

/** A patterned bottle with a narrow neck, `shade` apart from every other one, on a plain backdrop. */
function drawn(shade: number, backdrop: number, edge = 150): Raster {
  const rgba = new Uint8Array(edge * edge * 4).fill(255);
  for (let y = 0; y < edge; y++) for (let x = 0; x < edge; x++) {
    const inside = Math.hypot((x - edge / 2) / (edge * 0.36), (y - edge * 0.56) / (edge * 0.36)) < 1 || Math.abs(x - edge / 2) < edge * 0.09 && y > edge * 0.08 && y < edge * 0.5;
    const value = inside ? 40 + shade + ((x >> 2) + (y >> 2)) % 2 * 90 : backdrop;
    rgba.set([value, inside ? 60 : backdrop, inside ? 90 : backdrop], (y * edge + x) * 4);
  }
  return { width: edge, height: edge, rgba };
}
const png = ({ width, height, rgba }: Raster) => encodeRgba8Png({ width, height, data: rgba });
const put = async (path: string, bytes: Uint8Array) => { await mkdir(dirname(path), { recursive: true }); await writeFile(path, bytes); return hash(bytes); };
const folder = async () => { await mkdir('.tmp', { recursive: true }); const root = resolve(await mkdtemp('.tmp/review-pack-')); roots.push(root); return root; };

/** A real release over drawn photos with stand-in stages: `ready` photos released by Method, three stuck with a draft, one with a person. */
async function release(ready = 9) {
  const root = await folder(), input = join(root, 'in'), out = join(root, 'out');
  const names = [...Array.from({ length: ready }, (_, n) => `ready-${n}.png`), 'stuck-a.png', 'stuck-b.png', 'stuck-c.png', 'someone.png'];
  for (const [index, name] of names.entries()) await put(join(input, name), png(drawn(index * 3, 215)));
  const run = (redo: { readonly [name: string]: number } = {}) => runCatalogueRelease({ input, out }, {
    engine: async () => 'v' + Object.keys(redo).length,
    prepare: async () => Promise.all(names.map(async name => ({ sourceImage: name, listingId: name, imageId: name, status: 'held' as const, complete: true, approvedForRelease: false,
      sourceSha256: hash(await readFile(join(input, name))), outputs: [], exceptions: [{ reason: 'segmentation:fail', blocking: true }] }))),
    method: async (options: { out: string }) => Promise.all(names.map(async (name, index): Promise<MethodRunRow> => {
      const held = !name.startsWith('ready'), path = held ? `needs-check/${name}` : name;
      return { source: name, status: held ? 'needs-check' : 'written', failures: held ? [name === 'stuck-b.png' ? 'detached-ink-islands' : 'overlay-text'] : [],
        ...(name === 'someone.png' ? { holdReason: 'room-scene:lifestyle-source' as const } : {}), sourceSha256: hash(await readFile(join(input, name))), originalUnchanged: true,
        outputs: [{ path, sha256: await put(join(options.out, path), png(drawn(index * 3 + (redo[name] ?? 0), 255))), verified: true },
          { path: path + '.gimpshop', sha256: await put(join(options.out, path + '.gimpshop'), Buffer.from('project of ' + name)), verified: true }] };
    })),
  });
  await run();
  let packs = 0;
  const pack = async (forAgent = false) => {
    const dir = join(root, `pack-${packs++}`);
    const result = await lockedRun(out, async review => writeReviewPack(review, await packFolder(dir, [input, out]), async () => false, () => undefined, forAgent));
    return { dir, result, truth: (await readTruths(out)).find(item => item.pack === result.pack)! };
  };
  return { root, input, out, run, pack, ...await answering(root, out),
    report: async () => JSON.parse(await readFile(join(out, 'report.json'), 'utf8')) as { released: number; held: number; exitCode: number; accepted?: unknown; rows: { source: string; status: string; outputs: unknown[]; acceptedBy?: { name: string }; suggestedBy?: { name: string } }[] } };
}

/** `right` answers every item as a careful reviewer would, and then `change` says something else about some. */
async function answering(root: string, out: string) {
  let files = 0;
  const right = (truth: PackTruth) => Object.fromEntries(truth.items.map(item => [item.item, item.check === 'faulty' ? 'none' : '1']));
  const answer = async (truth: PackTruth, change: Record<string, unknown> = {}, how: { name?: string; kind?: ReviewerKind; may?: boolean; unasked?: boolean } = {}) => {
    const file = join(root, `answers-${files++}.json`);
    await writeFile(file, JSON.stringify({ schema: 'review-answers-v1', pack: truth.pack, answers: { ...right(truth), ...change } }));
    const kind = how.kind ?? 'agent';
    const again = () => recordAnswers({ out, file, reviewer: { name: how.name ?? (kind === 'agent' ? 'claude' : 'Ana'), kind }, ...(kind === 'agent' && !how.unasked ? { ownerSaid: 'yes, you may' } : {}), ...(how.may === undefined ? {} : { agentsMayAccept: how.may }) });
    return { file, again, recorded: await again() };
  };
  return { answer };
}
const itemOf = (truth: PackTruth, source: string) => truth.items.find(item => item.source === source)!.item;
const faulty = (truth: PackTruth) => truth.items.filter(item => item.check === 'faulty').map(item => item.item);

describe('the pack', () => {
  it('says first that opening it sends the photos, and names no photo, tool, reason or place of the run', async () => {
    const { pack, out, root } = await release(), { dir, result, truth } = await pack();
    expect((await readFile(join(dir, '0-READ-FIRST.txt'), 'utf8')).split('\n', 1)).toEqual([NOTICE]);
    const list = JSON.parse(await readFile(join(dir, 'list.json'), 'utf8')) as { items: object[] };
    expect(Object.entries(list)[0]).toEqual(['notice', NOTICE]);
    expect(Object.keys(list.items[0]!)).toEqual(['item', 'photo', 'candidates']);
    // The tested method, word for word: another text is another reviewer, and needs its own test.
    expect(hash(await readFile(join(dir, 'method.txt')))).toBe('31e26c94da5243ad924092ad759a4cc05c7ad6e435a495526617ce40637d4add');
    for (const name of ['0-READ-FIRST.txt', 'list.json']) {
      expect(await readFile(join(dir, name), 'utf8')).not.toMatch(/ready-|stuck-|someone|review-check|segmentation|overlay|faulty|\bclean\b/u);
      expect(await readFile(join(dir, name), 'utf8')).not.toContain(root);
    }
    expect(result).toMatchObject({ items: 11, checked: true, leftOut: { personOrRoom: 1 } });
    expect(truth.items.filter(item => item.check === 'clean')).toHaveLength(2);
    expect(faulty(truth)).toHaveLength(6);
    expect(new Set(truth.items.map(item => item.source)).size).toBe(11);
    expect(truth.items.map(item => item.source)).not.toContain('someone.png');
    // Unsure holds come before holds that name a fault.
    expect(truth.items.filter(item => !item.check).map(item => item.source)).toEqual(['stuck-b.png', 'stuck-a.png', 'stuck-c.png']);
    // The same pack until somebody answers it: a second draw would show which items change.
    expect((await pack()).result.pack).toBe(result.pack);
    expect(await readdir(join(out, '.review-check'))).toEqual(['pack-1.json']);
  });

  it('does not tell the checks by its dates: all is drawn before the first write, and everything has one date', async () => {
    const { out, root } = await release(), dir = join(root, 'pack'), wrote: boolean[] = [];
    const result = await lockedRun(out, run => writeReviewPack(run, dir, async () => false, line => { if (line.includes('writing')) { wrote.push(existsSync(dir)); expect(line).toMatch(/writing \d+\.\d MB/u); } }));
    expect(wrote).toEqual([false]);
    const names = ['.', ...await readdir(dir, { recursive: true })];
    expect(names).toHaveLength(1 + result.items + result.pictures + 3);
    expect(new Set(await Promise.all(names.map(async name => (await stat(join(dir, name))).mtimeMs)))).toEqual(new Set([Date.UTC(2020, 0, 1)]));
  });

  it('says the whole command for an agent and for a person', async () => {
    const { pack } = await release(), { dir } = await pack(), text = await readFile(join(dir, '0-READ-FIRST.txt'), 'utf8');
    const commands = text.split('\n').filter(line => line.includes('npm run')).map(line => [...line.matchAll(/"[^"]*"|\S+/gu)].map(([word]) => word.replaceAll('"', '')));
    expect(commands.map(words => words.slice(0, 4))).toEqual([['npm', 'run', 'catalogue:release', '--'], ['npm', 'run', 'catalogue:release', '--']]);
    expect(commands.map(words => takeReviewFlags(words.slice(4)))).toEqual([
      { rest: ['--out', 'RUN'], flags: { answers: 'FILE', reviewer: 'YOUR NAME', ownerSaid: "THE OWNER'S WORDS", person: false } },
      { rest: ['--out', 'RUN'], flags: { answers: 'FILE', reviewer: 'YOUR NAME', person: true } }]);
  });

  it('counts a photo the person check cannot read as one with a person', async () => {
    let closed = 0;
    const verdicts = { clear: false, 'set-aside': false, person: true, unavailable: true } as const, read = async (path: string) => ({ verdict: path as keyof typeof verdicts });
    const find = personFinder({ photos: [{ folder: 'none' }] } as unknown as ReviewRun, undefined, () => ({ read, close: async () => { closed++; } }));
    for (const [original, person] of Object.entries(verdicts)) expect(await find({ original } as ReviewPhoto), original).toBe(person);
    await find.close();
    expect(closed).toBe(1);
  });

  it('leaves out a photo the person check finds somebody in, and refuses a folder that is in use or among the photos', async () => {
    const { out, input, root } = await release();
    const dir = join(root, 'pack');
    const result = await lockedRun(out, run => writeReviewPack(run, dir, async photo => photo.source === 'stuck-a.png', () => undefined));
    expect(result.leftOut.personOrRoom).toBe(2);
    expect((await readTruths(out))[0]!.items.map(item => item.source)).not.toContain('stuck-a.png');
    for (const place of [dir, join(input, 'pack'), join(out, 'pack')]) await expect(packFolder(place, [input, out])).rejects.toThrow('--review-pack needs');
  });

  it('holds 60 photos at the most, and no picture over 1,200 px', async () => {
    const { out, root } = await release(), dir = join(root, 'pack');
    const result = await lockedRun(out, run => {
      const stuck = run.photos.find(photo => photo.source === 'stuck-a.png')!, others = run.photos.filter(photo => photo.state === 'ready');
      return writeReviewPack({ ...run, photos: [...others, ...Array.from({ length: 62 }, (_, n) => ({ ...stuck, source: `many-${n}.png` }))] }, dir, async () => false, () => undefined);
    });
    expect([PACK_PHOTOS, result.items, result.leftOut.nextPack]).toEqual([60, 68, 2]);
    const reader = pictureReader();
    expect(await reader.read(png(drawn(0, 215, 1500)))).toMatchObject({ width: 1200, height: 1200 });
    expect(await reader.read(png(drawn(0, 215, 300)))).toMatchObject({ width: 300, height: 300 });
    await reader.close();
  });

  it('makes each fault the same way twice, and only where it can be seen', () => {
    for (const fault of FAULTS) {
      const picture = drawn(0, 255, 320), photo = drawn(0, 200, 320), made = withFault(picture, photo, fault, seeded('x'));
      expect(made, fault).not.toBeNull();
      expect(withFault(picture, photo, fault, seeded('x'))!.rgba).toEqual(made!.rgba);
      const changed = made!.rgba.filter((value, index) => Math.abs(value - picture.rgba[index]!) >= 16).length;
      expect(changed, fault).toBeGreaterThan(144);
    }
    expect(withFault(drawn(0, 255), drawn(0, 255), 'old-backdrop', seeded('x'))).toBeNull();
  });
});

describe('an agent\'s answers', () => {
  it('are suggestions while the switch is off, and stay suggestions when it is turned on', async () => {
    const { pack, answer, report, out, root } = await release(), { truth } = await pack();
    const { recorded, again } = await answer(truth);
    expect(recorded.round).toMatchObject({ effect: 'suggested', check: { faulty: 6, faultyAccepted: 0, clean: 2, cleanAccepted: 2, passed: true } });
    expect(await report()).toMatchObject({ released: 9, held: 4, exitCode: 2 });
    expect((await report()).rows.find(row => row.source === 'stuck-a.png')).toMatchObject({ status: 'held', outputs: [], suggestedBy: { name: 'claude' } });
    const before = await readFile(join(out, ACCEPTED_BY));
    expect((await again()).replayed).toBe(true);
    expect(await readFile(join(out, ACCEPTED_BY))).toEqual(before);
    await refreshNamed(out);
    expect([...(await namedAnswers(out)).values()].map(item => item.state)).toEqual(['suggested', 'suggested', 'suggested']);
    expect((await packageCatalogueRelease({ release: out, dir: join(root, 'package') })).packagedPhotos).toBe(9);
    expect(answersText(recorded).join('\n')).toContain(`npm run catalogue:review -- --release '${out}'`);
  });

  it('come once: a second pack is for a person, and failing its checks takes nothing away', async () => {
    const { pack, answer, out } = await release(20), { truth } = await pack();
    await answer(truth);
    expect((await pack(true)).result).toMatchObject({ dir: null, items: 0, personOnly: true, leftOut: { seenByAgent: 3 } });
    const next = await pack();
    expect(next).toMatchObject({ truth: { number: 2 }, result: { personOnly: true, checked: true } });
    expect(await readFile(join(next.dir, '0-READ-FIRST.txt'), 'utf8')).toContain('for a person only');
    await expect(answer(next.truth, Object.fromEntries(next.truth.items.map(({ item }) => [item, 'none'])))).rejects.toThrow('left for an agent');
    expect([...(await namedAnswers(out)).values()].map(({ state }) => state)).toEqual(['suggested', 'suggested', 'suggested']);
    expect((await answer(next.truth, {}, { kind: 'person' })).recorded.counts.accepted.count).toBe(3);
  });

  it('never accept without the owner\'s word, and stop after two looks at a photo', async () => {
    const asked = await release(), first = await asked.pack();
    expect((await asked.answer(first.truth, {}, { may: true, unasked: true })).recorded.round).toMatchObject({ effect: 'suggested', check: { passed: true } });
    const { pack, answer } = await release(20), one = await pack(), unsure = Object.fromEntries(one.truth.items.map(({ item }) => [item, 'unsure']));
    await answer(one.truth, unsure, { kind: 'person' });
    const two = await pack();
    expect(two.result.items).toBe(11);
    await answer(one.truth, unsure, { kind: 'person', name: 'Bo' });
    await expect(answer(two.truth, {}, { may: true })).rejects.toThrow('left for an agent');
    expect((await pack()).result).toMatchObject({ dir: null, leftOut: { lookedAtTwice: 3 } });
  });

  it('accept by name with the switch on: counted, filed and reported apart from Ready, and kept by the next run', async () => {
    const { pack, answer, report, out, root, run } = await release(), { truth } = await pack();
    const { recorded } = await answer(truth, { [itemOf(truth, 'stuck-c.png')]: 'unsure' }, { may: true });
    expect(recorded.counts).toMatchObject({ ready: 9, accepted: { count: 2, byName: { claude: 2 } }, left: 2 });
    const check = async () => {
      expect(await report()).toMatchObject({ released: 9, held: 4, exitCode: 2, accepted: { count: 2, byName: { claude: 2 } } });
      expect((await report()).rows.find(row => row.source === 'stuck-a.png')).toMatchObject({ status: 'held', outputs: [], acceptedBy: { name: 'claude' } });
      // Every other reader of the report: the photo stays held, and the name is counted beside it.
      expect(holdClusters(await report())).toMatchObject({ held: 4, accepted: 2 });
      expect(compareCatalogueReleases(await report(), await report()).b).toMatchObject({ released: 9, held: 4, accepted: 2 });
      expect((await releaseReviewRows(out)).rows.filter(row => row.photo.startsWith('stuck-')).map(row => row.status)).toEqual(['review', 'review', 'review']);
      expect(await namedCounts(out)).toMatchObject({ counts: { ready: 9, left: 2 } });
    };
    await check();
    const lines = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await run();
    expect(lines.mock.calls.flat()).toContain('Nothing changed since this release finished; every photo is kept.');
    await check();
    const packed = await packageCatalogueRelease({ release: out, dir: join(root, 'package') });
    expect(packed).toMatchObject({ released: 9, packagedPhotos: 11, accepted: 0, acceptedBy: { claude: 2 }, byRoute: { method: 9 }, exitCode: 2 });
    expect((await readdir(join(root, 'package', 'accepted-by-claude'))).sort()).toEqual(['stuck-a.png', 'stuck-b.png']);
  });

  it('count for nothing when it accepts two faulty checks, and no agent gets another try in this run', async () => {
    const { pack, answer, report, out } = await release(), { truth } = await pack(), [first, second] = faulty(truth);
    const { recorded } = await answer(truth, { [first!]: '1', [second!]: '1' }, { may: true });
    expect(recorded.round).toMatchObject({ effect: 'check-failed', check: { faultyAccepted: 2, passed: false } });
    expect(answersText(recorded).join(' ')).toContain('accepted 2 of 6 faulty');
    expect((await namedAnswers(out)).size).toBe(0);
    expect((await report()).rows.every(row => !row.acceptedBy && !row.suggestedBy)).toBe(true);
    await expect(answer(truth, {}, { may: true })).rejects.toThrow('answered already');
    await expect(answer((await pack()).truth, {}, { may: true, name: 'other' })).rejects.toThrow('failed the hidden checks');
  });

  it('count for nothing when it refuses every clean check, and are only suggestions when there are too few checks', async () => {
    const some = await release(), { truth } = await some.pack();
    const clean = Object.fromEntries(truth.items.filter(item => item.check === 'clean').map(item => [item.item, 'none']));
    expect((await some.answer(truth, clean, { may: true })).recorded).toMatchObject({ round: { effect: 'check-failed' }, cleanRefused: [expect.stringContaining('ready-'), expect.stringContaining('ready-')] });
    // A check whose picture is gone may be one that was answered wrong, as these two were.
    const lost = await release(), { truth: whole, dir } = await lost.pack(), [first, second] = faulty(whole);
    for (const item of [first!, second!]) await rm(join(dir, item, '1.jpg'));
    const { recorded } = await lost.answer(whole, { [first!]: '1', [second!]: '1' }, { may: true });
    expect(recorded.round).toMatchObject({ effect: 'suggested', check: { faulty: 4, damaged: 2, passed: null } });
    expect(answersText(recorded).join(' ')).toContain('2 of them are gone or changed');
    const few = await release(5), { truth: unchecked, result } = await few.pack();
    expect(result).toMatchObject({ items: 3, checked: false });
    expect((await few.answer(unchecked, {}, { may: true })).recorded.round).toMatchObject({ effect: 'suggested', check: { passed: null } });
  });

  it('count only for the exact bytes looked at', async () => {
    const { pack, answer, out, input } = await release(), { truth, dir } = await pack();
    await writeFile(join(dir, itemOf(truth, 'stuck-a.png'), '1.jpg'), 'another picture');
    await writeFile(join(out, 'method', 'needs-check', 'stuck-b.png'), 'made again');
    await writeFile(join(input, 'stuck-c.png'), 'another photo');
    const { recorded } = await answer(truth, {}, { may: true });
    expect(recorded.round.photos).toEqual([]);
    expect(recorded.round.void.map(({ why }) => why)).toEqual(['the picture was made again or changed after it was looked at', 'a picture in the pack is gone or was changed', 'the original was changed or removed']);
  });

  it('belong to the folder that was looked at, also when two packs hold the same pictures and no checks', async () => {
    for (const lost of ['changed', 'deleted'] as const) {
      const { pack, answer } = await release(5), one = await pack();
      // Only the first one is picked, so the second pack has the same photos in the same order.
      await answer(one.truth, { '002': 'unsure', '003': 'unsure' });
      const two = await pack();
      expect(two.truth.items).toEqual(one.truth.items);
      expect(two.truth.pack).not.toBe(one.truth.pack);
      if (lost === 'deleted') await rm(one.dir, { recursive: true });
      else for (const { item } of two.truth.items) await writeFile(join(two.dir, item, '1.jpg'), 'other picture');
      const { recorded } = await answer(two.truth, {}, { kind: 'person' });
      expect([recorded.counts.accepted.count, recorded.round.void.length], lost).toEqual(lost === 'deleted' ? [3, 0] : [0, 3]);
    }
    // One pack written twice before anybody answers: either folder may be the one that was looked at.
    for (const lost of ['changed', 'deleted'] as const) {
      const { pack, answer } = await release(5), one = await pack(), two = await pack();
      expect(two.truth).toMatchObject({ pack: one.truth.pack, dirs: [one.dir, two.dir] });
      if (lost === 'deleted') await rm(two.dir, { recursive: true });
      else for (const { item } of one.truth.items) await writeFile(join(one.dir, item, '1.jpg'), 'other picture');
      expect((await answer(two.truth, {}, { kind: 'person' })).recorded.counts.accepted.count, lost).toBe(lost === 'deleted' ? 3 : 0);
    }
  });

  it('are put into the report by a replay when the first command was stopped before that', async () => {
    const { pack, answer, out, root, report } = await release(5), { truth } = await pack();
    await cp(join(out, 'report.json'), join(root, 'before.json'));
    const { again } = await answer(truth, {}, { kind: 'person' });
    await cp(join(root, 'before.json'), join(out, 'report.json'));
    expect((await again()).replayed).toBe(true);
    expect((await report()).rows.filter(row => row.acceptedBy)).toHaveLength(3);
  });

  it('tell a person how to have an answer read again', async () => {
    const { pack, answer } = await release(5), { truth, dir } = await pack(), picture = join(dir, '001', '1.jpg'), bytes = await readFile(picture);
    await rm(picture);
    const { file, again, recorded } = await answer(truth, {}, { kind: 'person' });
    expect(recorded.counts.accepted.count).toBe(2);
    await writeFile(picture, bytes);
    expect(answersText(await again()).join(' ')).toContain('save the file with any change');
    await writeFile(file, await readFile(file, 'utf8') + '\n');
    expect((await again()).counts.accepted.count).toBe(3);
  });

  it('lose the photo when its accepted file is changed on disk', async () => {
    const { pack, answer, out } = await release(), { truth } = await pack();
    await answer(truth, {}, { may: true });
    await writeFile(join(out, 'method', 'needs-check', 'stuck-b.png'), 'changed later');
    expect([...(await namedAnswers(out)).keys()].sort()).toEqual(['stuck-a.png', 'stuck-c.png']);
  });

  it('lose the photo again when the release makes its picture anew', async () => {
    const { pack, answer, out, run } = await release(), { truth } = await pack();
    await answer(truth, {}, { may: true });
    expect((await namedAnswers(out)).size).toBe(3);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await run({ 'stuck-a.png': 1 });
    await refreshNamed(out);
    expect([...(await namedAnswers(out)).keys()].sort()).toEqual(['stuck-b.png', 'stuck-c.png']);
  });

  it('are closed words: anything else refuses the whole file, a missing or unknown item stays stuck', async () => {
    const { pack, answer, out } = await release(), { truth } = await pack(), a = itemOf(truth, 'stuck-a.png');
    for (const wrong of ['2', 'yes', 1, null]) await expect(answer(truth, { [a]: wrong })).rejects.toThrow('takes one of');
    await expect(answer({ ...truth, pack: 'other' })).rejects.toThrow('did not make');
    await expect(readFile(join(out, ACCEPTED_BY))).rejects.toThrow('ENOENT');
    const { recorded } = await answer(truth, { [a]: undefined, 999: '1' }, { may: true });
    expect(recorded).toMatchObject({ missing: [a], unknown: ['999'], counts: { accepted: { count: 2 } } });
  });
});

describe('a person\'s answers', () => {
  it('accept now, whatever an agent said, and the review page beats both', async () => {
    const { pack, answer, out, report } = await release(), { truth } = await pack();
    await answer(truth, {}, { may: true });
    const { recorded } = await answer(truth, { [itemOf(truth, 'stuck-a.png')]: 'none', [faulty(truth)[0]!]: '1', [faulty(truth)[1]!]: '1' }, { kind: 'person' });
    expect(recorded.round.effect).toBe('accepted');
    expect(Object.fromEntries([...await namedAnswers(out)].map(([source, item]) => [source, item.by.name]))).toEqual({ 'stuck-b.png': 'Ana', 'stuck-c.png': 'Ana' });
    const row = (await report()).rows.find(item => item.source === 'stuck-b.png') as unknown as { sourceSha256: string; draft: { outputs: { sha256: string }[] } };
    await recordReleaseDecisions(out, [{ source: 'stuck-b.png', decision: 'reject', sourceSha256: row.sourceSha256, pictures: [row.draft.outputs[0]!.sha256], decidedAt: new Date().toISOString() }]);
    expect([...(await namedAnswers(out)).keys()]).toEqual(['stuck-c.png']);
    expect((await refreshNamed(out))).toMatchObject({ ready: 9, accepted: { byName: { Ana: 1 } }, onPage: { rejected: 1 }, left: 2 });
  });

  it('need a name no agent has used in this run, in any script', async () => {
    const { pack, answer, out } = await release(), { truth } = await pack();
    await answer(truth, {}, { may: true, name: 'Ana' });
    const before = await readFile(join(out, ACCEPTED_BY));
    await expect(answer(truth, {}, { kind: 'person', name: 'ANA' })).rejects.toThrow('already the name of an agent');
    expect(await readFile(join(out, ACCEPTED_BY))).toEqual(before);
    expect((await answer(truth, {}, { kind: 'person', name: 'Ana B' })).recorded.round.effect).toBe('accepted');
    expect([reviewerId('José'), reviewerId('JOSE'), reviewerId('Ana B')]).toEqual(['jose', 'jose', 'ana-b']);
    const others = ['Анна', 'Иван', 'Анна 2', 'Иван 2', '安娜'].map(reviewerId);
    expect(new Set(others).size).toBe(5);
    for (const id of others) expect(id).toMatch(/^[a-z0-9-]+-[0-9a-f]{8}$/u);
  });

  it('come from a person: an agent\'s shell cannot use --person, nor --accept on the review command', async () => {
    const yes = async () => 'yes';
    await expect(confirmPerson('Ana', { env: { CLAUDECODE: '1' }, terminal: true, ask: yes })).rejects.toThrow('started by an agent');
    await expect(confirmPerson('Ana', { env: {}, terminal: false, ask: yes })).rejects.toThrow('started by an agent');
    await expect(confirmPerson('Ana', { env: {}, terminal: true, ask: async () => '' })).rejects.toThrow('Not confirmed');
    await confirmPerson('Ana', { env: {}, terminal: true, ask: yes });
    const { out } = await release(5), said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(await reviewPage(['--release', out], {})).toBe(0);
    expect(await reviewPage(['--release', out, '--accept', 'stuck-a.png'], { AI_AGENT: 'x' })).toBe(1);
    expect(said.mock.calls.flat().join()).toContain('started by an agent');
    await expect(readFile(join(out, 'review-decisions.json'))).rejects.toThrow('ENOENT');
    expect(await reviewPage(['--release', out, '--accept', 'stuck-a.png'], {})).toBe(0);
  });
});

describe('the command', () => {
  it('takes its own flags only in whole sets, and without them changes nothing', async () => {
    expect(takeReviewFlags(['--in', 'a', '--review-pack', 'p', '--out', 'b'])).toEqual({ rest: ['--in', 'a', '--out', 'b'], flags: { pack: 'p', person: false } });
    for (const args of [['--review-pack'], ['--reviewer', 'x'], ['--answers', 'f'], ['--answers', 'f', '--reviewer', 'x'], ['--answers', 'f', '--reviewer', 'x', '--person', '--owner-said', 'yes'],
      ['--answers', 'f', '--review-pack', 'p', '--reviewer', 'x', '--person']]) expect(() => takeReviewFlags(args), args.join(' ')).toThrow();
    const { out } = await release(5), files = async () => (await readdir(out, { recursive: true })).sort(), before = await files(), said = vi.spyOn(console, 'error');
    const report = { complete: true }, step = reviewStep(['--out', out]);
    await step.run(async () => { expect(await step.release(out, report, 'report.json')).toEqual(report); });
    expect(await files()).toEqual(before);
    expect(said).not.toHaveBeenCalled();
    let ran = false;
    await expect(reviewStep(['--in', 'x', '--out', out, '--answers', 'f', '--reviewer', 'claude', '--owner-said', 'yes']).run(async () => { ran = true; })).rejects.toThrow('starts nothing');
    await expect(reviewStep(['--out', out, '--answers', 'f', '--reviewer', 'Ready', '--owner-said', 'yes']).run(async () => { ran = true; })).rejects.toThrow('says nothing about who');
    for (const name of ['Ready to sell', 'R\u0435ady']) await expect(reviewStep(['--out', out, '--answers', 'f', '--reviewer', name, '--person']).run(async () => { ran = true; })).rejects.toThrow('says nothing about who');
    // The command itself asks for a person at the terminal, before it reads the answers.
    vi.stubEnv('CLAUDECODE', '1');
    await expect(reviewStep(['--out', out, '--answers', 'f', '--reviewer', 'Ana', '--person']).run(async () => { ran = true; })).rejects.toThrow('for a person at a terminal');
    expect(ran).toBe(false);
  });
});

describe('a saved Look', () => {
  it('takes the same pack and answers, packages a named accept apart, and keeps its receipt as it was', async () => {
    const root = await folder(), input = join(root, 'in'), out = join(root, 'out'), rows: MethodRunRow[] = [];
    for (let index = 0; index < 9; index++) {
      const source = `photo-${index}.png`, held = index > 6, base = `${held ? 'needs-check/' : ''}000${index + 1}-${source}-result`;
      const outputs = [];
      for (const [path, bytes] of [[base + '.png', png(drawn(index * 3, 255))], [base + '.gimpshop', Buffer.from('project ' + index)]] as const) outputs.push({ path, sha256: await put(join(out, path), bytes), verified: true as const });
      rows.push({ source, sourceSha256: await put(join(input, source), png(drawn(index * 3, 215))), originalUnchanged: true, status: held ? 'needs-check' : 'written', failures: held ? ['overlay-text'] : [], outputs, verdict: held ? 'held' : 'pass' });
    }
    const methodDigest = 'a'.repeat(64);
    await writeFile(join(out, 'run.json'), JSON.stringify({ schema: 'local-method-journal-v1', methodDigest, input }));
    await writeFile(join(out, 'rows.ndjson'), rows.map(row => JSON.stringify(row) + '\n').join(''));
    const receipt = JSON.stringify({ schema: 'local-method-files-v1', methodDigest, localOnly: true, providerRequests: 0, providerSpend: 0, count: 9, written: 7, needsCheck: 2, rows });
    await writeFile(join(out, 'receipt.json'), receipt);
    const asked: string[] = [], dir = join(root, 'pack');
    await lockedRun(out, run => writeReviewPack(run, dir, async photo => { asked.push(photo.source); return false; }, () => undefined));
    // Nothing looked for people in its Ready photos before.
    expect(asked.some(source => source < 'photo-7')).toBe(true);
    const [truth] = await readTruths(out), { answer } = await answering(root, out);
    await answer(truth!, { [itemOf(truth!, 'photo-8.png')]: 'keep' }, { kind: 'person' });
    expect(await namedCounts(out)).toMatchObject({ text: '7 Ready. 1 Accepted by Ana. 1 still need you.' });
    const skuMap = join(root, 'sku.json'), file = join(root, 'all.zip'), skus = Object.fromEntries(rows.slice(0, 7).map((row, index) => [row.source, `SKU-${index}`]));
    await writeFile(skuMap, JSON.stringify(skus));
    await expect(packageMethodCatalogue({ input, out, file, skuMap })).rejects.toThrow('Missing --sku-map SKU for "photo-7.png"');
    await writeFile(skuMap, JSON.stringify({ ...skus, 'photo-7.png': 'SKU-7' }));
    expect(await packageMethodCatalogue({ input, out, file, skuMap })).toMatchObject({ count: 9, written: 7, accepted: 1, needsCheck: 1 });
    expect(Object.keys(unzipSync(await readFile(file)))).toContain('accepted-by-ana/SKU-7.png');
    expect(await readFile(join(out, 'receipt.json'), 'utf8')).toBe(receipt);
  });
});
