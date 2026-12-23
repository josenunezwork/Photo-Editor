import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { packageCatalogueRelease } from './cataloguePackage';
import { answerRelease, releaseReviewRows, writeReleaseReview } from './catalogueReleaseReview';
import { parseReleaseReviewArgs } from './catalogueReleaseReviewCli';
import { hash } from './identity';
import type { MethodRunRow } from './methodRun';
import { runCatalogueRelease } from './release';
import { recordReleaseDecisions, RELEASE_DECISIONS, RELEASE_DECISIONS_SCHEMA, type ReleaseDecision } from './releaseDecisions';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

const picture = (shade: number) => encodeRgba8Png({ width: 24, height: 24, data: new Uint8Array(24 * 24 * 4).fill(shade) });

/**
 * A real release over drawn photos with stand-in stages: `held` ends with a Method draft, `drawn` with only a Prepare
 * picture, `soft` is released but marked, `plain` is released. `shades` changes what a rerun renders.
 */
async function released(recursive = false) {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/release-decisions-')); roots.push(root);
  const input = join(root, 'in'), out = join(root, 'out'), folder = recursive ? 'lockers' : '';
  const names = ['drawn.png', 'held.png', 'plain.png', 'soft.png'];
  const shades: Record<string, number> = { 'drawn.png': 60, 'held.png': 90, 'plain.png': 120, 'soft.png': 150 };
  await mkdir(join(input, folder), { recursive: true });
  for (const [index, name] of names.entries()) await writeFile(join(input, folder, name), picture(200 + index));
  const save = async (path: string, name: string) => {
    const bytes = picture(shades[name]!);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
    return hash(bytes);
  };
  const run = () => {
    const ports = {
      prepare: async (options: { out: string }) => Promise.all(names.map(async name => {
        const approved = name === 'plain.png' || name === 'soft.png';
        const outputs = name === 'held.png' ? [] : [{ path: `candidates/${name}`, sha256: await save(join(options.out, 'candidates', name), name) }];
        return { sourceImage: name, listingId: name, imageId: name, status: approved ? 'prepared' as const : 'held' as const, complete: true, approvedForRelease: approved,
          sourceSha256: hash(await readFile(join(input, folder, name))), outputs, exceptions: approved ? [] : [{ reason: 'segmentation:fail', blocking: true }],
          ...(name === 'soft.png' ? { marketplace: { canvasChoice: { width: 24, height: 24, scale: 4 }, metrics: { fillLongest: 0.85 } } as never } : {}) };
      })),
      method: async (options: { out: string }): Promise<MethodRunRow[]> => [
        { source: 'drawn.png', status: 'needs-check', failures: ['overlay-text'], sourceSha256: hash(picture(200)), originalUnchanged: true, outputs: [] },
        { source: 'held.png', status: 'needs-check', failures: ['background-residual'], sourceSha256: hash(picture(201)), originalUnchanged: true,
          outputs: [{ path: 'needs-check/held.png', sha256: await save(join(options.out, 'needs-check', 'held.png'), 'held.png'), verified: true }] },
      ],
    };
    return recursive ? runCatalogueRelease({ input, out, recursive: true }, ports) : runCatalogueRelease({ input, out }, ports);
  };
  await run();
  await writeReleaseReview(out);
  let count = 0;
  const pack = async () => {
    const dir = join(root, `package-${count++}`);
    const result = await packageCatalogueRelease({ release: out, dir });
    const files = Object.fromEntries(await Promise.all(result.files.map(async file => [file.name, await readFile(join(dir, file.name))] as const)));
    return { result, files, names: result.files.map(file => file.name).sort(), leftOut: Object.fromEntries(result.leftOut.map(item => [item.source, item.why])) };
  };
  const answered = async (at = join(out, folder)) => JSON.parse(await readFile(join(at, RELEASE_DECISIONS), 'utf8')) as { decisions: ReleaseDecision[] };
  return { root, out, folder, shades, run, pack, answered, file: join(out, folder, RELEASE_DECISIONS) };
}

describe("a person's answers about a release", () => {
  it('shows the finished draft of a held photo, and the package follows accept and reject', async () => {
    const { out, pack } = await released();
    const { rows } = await releaseReviewRows(out);
    expect(rows.map(row => [row.photo, row.variants?.[0]?.candidate?.path.slice(out.length + 1)])).toEqual([
      ['drawn.png', 'prepared/candidates/drawn.png'], ['held.png', 'method/needs-check/held.png'],
      ['plain.png', 'prepared/candidates/plain.png'], ['soft.png', 'prepared/candidates/soft.png']]);
    const before = await pack();
    expect(before.names).toEqual(['plain.png']);
    expect(before.leftOut).toEqual({ 'drawn.png': 'held', 'held.png': 'held', 'soft.png': 'needs-review' });

    expect(await answerRelease(out, { accept: ['drawn.png', 'held.png', 'soft.png'], reject: ['plain.png'] })).toMatchObject({ refused: [], recorded: { length: 4 } });
    const after = await pack();
    expect(after.names).toEqual(['drawn.png', 'held.png', 'soft.png']);
    expect(after.files['held.png']).toEqual(Buffer.from(picture(90)));
    expect(after.leftOut).toEqual({ 'plain.png': 'rejected' });
    expect(after.result).toMatchObject({ exitCode: 2, accepted: 3, packagedPhotos: 3, released: 2, held: 2 });
    // The release's own verdict is never rewritten.
    expect(JSON.parse(await readFile(join(out, 'report.json'), 'utf8')).rows[1]).toMatchObject({ status: 'held', outputs: [] });
  });

  it('keeps answers through a rerun, and asks again only about the picture that changed', async () => {
    const { out, pack, run, shades, answered } = await released();
    await answerRelease(out, { accept: ['held.png', 'soft.png'], reject: ['plain.png'] });
    shades['held.png'] = 91;
    shades['plain.png'] = 121;
    await run();
    expect((await answered()).decisions).toHaveLength(3);
    const changed = await pack();
    expect(changed.names).toEqual(['soft.png']);
    expect(changed.leftOut).toEqual({ 'drawn.png': 'held', 'held.png': 'picture-changed', 'plain.png': 'picture-changed' });
    // The sheet on screen still shows the old picture, so an answer from it is about something else.
    expect((await answerRelease(out, { accept: ['held.png'] })).refused).toMatchObject([{ source: 'held.png' }]);
    const [sheet] = (await releaseReviewRows(out)).rows.filter(row => row.photo === 'held.png');
    expect(sheet).toMatchObject({ status: 'review' });
    expect(sheet!.answer).not.toHaveProperty('saved');
    await writeReleaseReview(out);
    expect((await answerRelease(out, { accept: ['held.png'] })).refused).toEqual([]);
    expect((await pack()).names).toEqual(['held.png', 'soft.png']);
    // The first picture coming back brings its own answer back.
    shades['held.png'] = 90;
    await run();
    expect((await pack()).names).toEqual(['held.png', 'soft.png']);
  });

  it('refuses an answer about a picture file that was altered, and packages none of it', async () => {
    const { out, pack } = await released();
    await writeFile(join(out, 'method', 'needs-check', 'held.png'), picture(7));
    expect((await answerRelease(out, { accept: ['held.png', 'drawn.png', 'nothing.png'] }))).toMatchObject({ recorded: ['drawn.png'], refused: [{ source: 'nothing.png' }, { source: 'held.png' }] });
    expect((await pack()).names).toEqual(['drawn.png', 'plain.png']);
  });

  it('never reads a damaged or newer answers file as "no answers", and never writes over it', async () => {
    const { out, file, pack } = await released();
    await answerRelease(out, { reject: ['plain.png'] });
    const saved = await readFile(file, 'utf8');
    for (const damaged of [saved.slice(0, -40), saved.replace(RELEASE_DECISIONS_SCHEMA, 'catalogue-release-decisions-v2'), '']) {
      await writeFile(file, damaged);
      await expect(answerRelease(out, { accept: ['soft.png'] })).rejects.toThrow(RELEASE_DECISIONS);
      await expect(pack()).rejects.toThrow(RELEASE_DECISIONS);
      expect(await readFile(file, 'utf8')).toBe(damaged);
    }
  });

  it('keeps every answer when two are recorded at once, and lets the newest one stand whatever order they arrive in', async () => {
    const { root, out, answered, pack } = await released();
    const { rows } = await releaseReviewRows(out);
    const answer = (photo: string, decision: ReleaseDecision['decision'], decidedAt: string): ReleaseDecision => {
      const { source, sourceSha256, pictures } = rows.find(row => row.photo === photo)!.answer!;
      return { source, sourceSha256, pictures, decision, decidedAt };
    };
    const first = () => recordReleaseDecisions(out, [answer('held.png', 'accept', '2026-01-02T00:00:00.000Z')]);
    const second = () => recordReleaseDecisions(out, [answer('soft.png', 'accept', '2026-01-02T00:00:00.000Z')]);
    // A second writer may be turned away by the lock, but never silently.
    const results = await Promise.allSettled([first(), second()]);
    if (results[0]!.status === 'rejected') await first();
    if (results[1]!.status === 'rejected') await second();
    expect((await answered()).decisions.map(item => item.source).sort()).toEqual(['held.png', 'soft.png']);

    const older = join(root, 'older.json');
    await writeFile(older, JSON.stringify({ schema: RELEASE_DECISIONS_SCHEMA, decisions: [
      answer('held.png', 'reject', '2026-01-01T00:00:00.000Z'), answer('soft.png', 'reject', '2999-01-01T00:00:00.000Z')] }));
    await answerRelease(out, { file: older });
    await answerRelease(out, { file: older });
    expect((await pack()).leftOut).toEqual({ 'drawn.png': 'held', 'soft.png': 'rejected' });
    // An answer dated in the future does not outrank the next one.
    await new Promise(done => setTimeout(done, 5));
    await answerRelease(out, { accept: ['soft.png'] });
    expect((await pack()).names).toEqual(['held.png', 'plain.png', 'soft.png']);
  });

  it('keeps the answers of a recursive release in the folder they are about, and carries them to a new release of the same pictures', async () => {
    const { out, folder, pack } = await released(true);
    expect((await answerRelease(out, { accept: [`${folder}/held.png`, 'held.png'] }))).toMatchObject({ recorded: [`${folder}/held.png`], refused: [{ source: 'held.png' }] });
    expect((await pack()).names).toEqual(['lockers/held.png', 'lockers/plain.png']);
    const other = await released();
    await copyFile(join(out, folder, RELEASE_DECISIONS), join(other.root, 'before.json'));
    await answerRelease(other.out, { file: join(other.root, 'before.json') });
    expect((await other.pack()).names).toEqual(['held.png', 'plain.png']);
  });

  it('reads a release made before drafts and answers existed as it always did', async () => {
    const { out, pack } = await released();
    const path = join(out, 'report.json'), report = JSON.parse(await readFile(path, 'utf8'));
    for (const row of report.rows) delete row.draft;
    await writeFile(path, JSON.stringify(report));
    await writeReleaseReview(out);
    expect((await answerRelease(out, { accept: ['held.png'] })).refused).toHaveLength(1);
    await expect(stat(join(out, RELEASE_DECISIONS))).rejects.toThrow();
    expect((await pack()).leftOut).toMatchObject({ 'held.png': 'held' });
  });

  it('reads answers from the command line and refuses contradictions', () => {
    expect(parseReleaseReviewArgs(['--release', '/r', '--accept', 'a.png', '--accept', 'b.png', '--reject', 'c.png']))
      .toEqual({ release: '/r', answers: { accept: ['a.png', 'b.png'], reject: ['c.png'] } });
    expect(parseReleaseReviewArgs(['--release', '/r'])).toEqual({ release: '/r' });
    expect(() => parseReleaseReviewArgs(['--release', '/r', '--accept', 'a.png', '--reject', 'a.png'])).toThrow();
    expect(() => parseReleaseReviewArgs(['--release', '/r', '--answers', 'x.json', '--reject', 'a.png'])).toThrow();
  });
});
