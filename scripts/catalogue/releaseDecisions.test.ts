import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { packageCatalogueRelease } from './cataloguePackage';
import { answerRelease, releaseReviewRows, writeReleaseReview } from './catalogueReleaseReview';
import { main as reviewCliMain, parseReleaseReviewArgs } from './catalogueReleaseReviewCli';
import { hash } from './identity';
import type { MethodRunRow } from './methodRun';
import { planCatalogueRelease, runCatalogueRelease } from './release';
import { readReleaseDecisions, recordReleaseDecisions, RELEASE_DECISIONS, RELEASE_DECISIONS_SCHEMA, REVIEW_PAGE, standingDecision, type ReleaseDecision } from './releaseDecisions';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

const picture = (shade: number) => encodeRgba8Png({ width: 24, height: 24, data: new Uint8Array(24 * 24 * 4).fill(shade) });

const decodeHtml = (text: string) => text
  .replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

/** Runs a review page's own script, clicks Accept on each card and Save answers, and parses the printed command via /bin/sh. */
async function acceptOnReviewPage(htmlPath: string, homeDir: string, store = new Map<string, string>()): Promise<string[]> {
  const html = await readFile(htmlPath, 'utf8');
  const scriptMatch = /<script>([\s\S]*)<\/script>/u.exec(html);
  expect(scriptMatch).not.toBeNull();
  const cards = [...html.matchAll(/data-answer="([^"]*)"/gu)].map(match => {
    const handlers = new Map<string, () => void>();
    const buttons = ['accept', 'reject'].map(decision => ({
      dataset: { decision },
      setAttribute() {},
      addEventListener(event: string, fn: () => void) { if (event === 'click') handlers.set(decision, fn); },
    }));
    const state = { textContent: '' };
    return {
      dataset: { answer: decodeHtml(match[1]!) },
      querySelectorAll: (selector: string) => selector === 'button' ? buttons : [],
      querySelector: (selector: string) => selector === '.answer-state' ? state : null,
      click: (decision: 'accept' | 'reject') => handlers.get(decision)!(),
    };
  });
  expect(cards.length).toBeGreaterThan(0);
  const elements = new Map<string, { hidden: boolean; textContent: string; value: string; click?: () => void; addEventListener: (e: string, fn: () => void) => void; focus: () => void }>();
  const el = (id: string) => {
    let node = elements.get(id);
    if (!node) {
      node = { hidden: true, textContent: '', value: '', focus() {}, addEventListener(event, fn) { if (event === 'click') node!.click = fn; } };
      elements.set(id, node);
    }
    return node;
  };
  let savedJson = '', downloadName = '';
  const blobs = new Map<string, string>();
  runInNewContext(scriptMatch![1]!, {
    location: { pathname: pathToFileURL(htmlPath).pathname },
    localStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } },
    addEventListener() {},
    setTimeout() {},
    Blob: class { constructor(public parts: string[]) {} },
    URL: {
      createObjectURL(blob: { parts: string[] }) { blobs.set('blob:1', blob.parts.join('')); return 'blob:1'; },
      revokeObjectURL() {},
    },
    document: {
      querySelector: (selector: string) => el(selector),
      querySelectorAll: (selector: string) => selector === '[data-answer]' ? cards : [],
      getElementById: (id: string) => el('#' + id),
      createElement: () => ({ href: '', download: '', click() { savedJson = blobs.get(this.href) ?? ''; downloadName = this.download; } }),
    },
  });
  for (const card of cards) card.click('accept');
  el('#save-answers').click!();
  expect(downloadName).toMatch(/^release-answers-\d+\.json$/u);
  await mkdir(join(homeDir, 'Downloads'), { recursive: true });
  await writeFile(join(homeDir, 'Downloads', downloadName), savedJson);
  const command = el('#answers-command').textContent;
  expect(command).toContain('npm run catalogue:review -- ');
  const { stdout } = await promisify(execFile)('/bin/sh', [
    '-c',
    `npm() { [ "$1" = run ] && [ "$2" = catalogue:review ] && [ "$3" = -- ] || exit 99; shift 3; for a in "$@"; do printf '%s\\0' "$a"; done; }; ${command}`,
  ], { env: { ...process.env, HOME: homeDir } });
  return stdout.split('\0').slice(0, -1);
}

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

/**
 * A release over drawn photos whose stand-in stages keep their work the way the real ones do: Prepare by photo number
 * and file, Method in the folder it is given. `made` counts what each stage and the person check did in the last run.
 */
async function changing() {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/release-changes-')); roots.push(root);
  const input = join(root, 'in'), out = join(root, 'out');
  await mkdir(input);
  const put = (name: string, shade: number) => writeFile(join(input, name), picture(shade));
  for (let n = 1; n <= 8; n++) await put(`p${n}.png`, n);
  const made = { prepare: [] as string[], method: [] as string[], people: [] as string[] };
  const set = { engine: 'v1', templates: 1, killMethod: false };
  const emit = async (folder: string, path: string, source: Buffer) => {
    const bytes = Buffer.concat([Buffer.from(picture(200)), source]);
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), bytes);
    return { path, sha256: hash(bytes) };
  };
  const done = new Map<string, { path: string; sha256: string }>();
  const run = async () => {
    for (const list of Object.values(made)) list.length = 0;
    return runCatalogueRelease({ input, out }, {
      engine: async () => set.engine,
      prepare: async options => {
        const { listings } = JSON.parse(await readFile(options.listings, 'utf8')) as { listings: { id: string; images: { path: string }[] }[] };
        const rows = [];
        for (const { id, images: [image] } of listings) {
          const name = image!.path, bytes = await readFile(join(input, name)), key = id + hash(bytes), approved = /p[1-4]/u.test(name);
          const kept = options.fresh ? undefined : done.get(key);
          const output = kept && await readFile(join(options.out, kept.path)).then(file => hash(file) === kept.sha256, () => false) ? kept
            : (made.prepare.push(name), await emit(options.out, `candidates/${id}-${hash(bytes).slice(0, 8)}.png`, bytes));
          done.set(key, output);
          rows.push({ sourceImage: name, listingId: id, imageId: id, status: approved ? 'prepared' as const : 'held' as const, complete: true, approvedForRelease: approved,
            sourceSha256: hash(bytes), outputs: approved ? [output] : [], exceptions: approved ? [] : [{ reason: 'halo', blocking: true }] });
        }
        return rows;
      },
      method: async options => {
        const rows: MethodRunRow[] = [];
        for (const source of options.sources!) {
          const bytes = await readFile(join(input, source));
          made.method.push(source);
          rows.push({ source, status: 'written', failures: [], sourceSha256: hash(bytes), originalUnchanged: true,
            outputs: [{ ...await emit(options.out, source + '-result.png', bytes), verified: true }] });
          await writeFile(join(options.out, 'rows.ndjson'), rows.map(row => JSON.stringify(row) + '\n').join(''));
          if (set.killMethod) throw new Error('killed');
        }
        await writeFile(join(options.out, 'run.json'), JSON.stringify({ recurringCaptions: { digest: null } }));
        await writeFile(join(options.out, 'receipt.json'), JSON.stringify({ brandMarks: { mode: 'auto', photos: options.witnessSources!.length, templates: set.templates } }));
        return rows;
      },
      personCheck: async options => { made.people.push(...options.sources); return new Map(options.sources.map(source => [source, { verdict: 'clear' as const }])); },
    });
  };
  let count = 0;
  const pack = async () => (await packageCatalogueRelease({ release: out, dir: join(root, `package-${count++}`) }));
  return { input, out, put, made, set, run, pack };
}

describe('a release whose photos change', () => {
  const NOTHING = { prepare: [], method: [], people: [] };

  it('makes only a replaced or added photo again, and an answer about the old photo no longer counts', async () => {
    const { input, out, put, made, run, pack } = await changing();
    const first = await run();
    expect(made.prepare).toHaveLength(8);
    await writeReleaseReview(out);
    await answerRelease(out, { accept: ['p5.png', 'p6.png'], reject: ['p1.png', 'p7.png'] });

    // One of each stage replaced, one added that sorts first, one removed.
    await put('p5.png', 105); await put('p2.png', 102); await put('a-new-p1.png', 101); await rm(join(input, 'p8.png'));
    const second = await run();
    expect(made).toEqual({ prepare: ['a-new-p1.png', 'p2.png', 'p5.png'], method: ['p5.png'], people: ['a-new-p1.png', 'p2.png', 'p5.png'] });
    expect(second.rows.map(row => row.source)).toEqual(['a-new-p1.png', 'p1.png', 'p2.png', 'p3.png', 'p4.png', 'p5.png', 'p6.png', 'p7.png']);
    for (const name of ['p1.png', 'p3.png', 'p4.png', 'p6.png', 'p7.png']) {
      expect(second.rows.find(row => row.source === name)).toEqual(first.rows.find(row => row.source === name));
    }
    const packed = await pack();
    expect(packed.files.map(file => file.source)).toEqual(['a-new-p1.png', 'p2.png', 'p3.png', 'p4.png', 'p6.png']);
    expect(packed.leftOut.map(item => [item.source, item.why])).toEqual([['p1.png', 'rejected'], ['p5.png', 'picture-changed'], ['p7.png', 'rejected']]);

    expect(await run()).toEqual(second);
    expect(made).toEqual(NOTHING);
    // The first photo comes back, and its answer with it.
    await put('p5.png', 5);
    await run();
    expect([made.method, made.people]).toEqual([[], []]);
    expect((await pack()).files.map(file => file.source)).toContain('p5.png');
  });

  it('makes again whatever it cannot prove: a damaged picture, another tool version, other shared logos, an unrecorded run', async () => {
    const { out, put, made, set, run } = await changing();
    const first = await run();
    await writeFile(join(out, first.rows[5]!.outputs[0]!.path), 'damaged');
    expect((await run()).rows[5]!.outputs[0]!.sha256).toBe(first.rows[5]!.outputs[0]!.sha256);
    expect(made).toEqual({ prepare: [], method: ['p6.png'], people: [] });

    set.templates = 2;
    await put('p5.png', 105);
    await run();
    expect(made.method).toEqual(['p5.png', 'p6.png', 'p7.png', 'p8.png']);
    await run();
    expect(made).toEqual(NOTHING);

    // Killed after another version started: the older pictures stay unproven until each one is made again.
    set.engine = 'v2'; set.killMethod = true;
    expect(await run()).toMatchObject({ complete: false, error: 'killed' });
    expect(made.prepare).toHaveLength(8);
    set.killMethod = false;
    await run();
    expect([made.prepare, made.method.length, made.people.length]).toEqual([[], 4, 4]);

    await rm(join(out, 'release-work.json'));
    await put('p1.png', 101);
    await run();
    expect([made.prepare.length, made.method.length, made.people.length]).toEqual([8, 4, 8]);
  });

  it('names the photos that changed in the plan, and still refuses another Look or paid outlines over them', async () => {
    const { input, out, put, run } = await changing();
    await run();
    await put('p1.png', 101); await rm(join(input, 'p2.png'));
    for (const name of ['a.png', 'b.png', 'c.png', 'd.png']) await put(name, 110);
    expect(await planCatalogueRelease({ input, out })).toMatchObject({ resumesExistingRun: true,
      changedPhotos: { added: ['a.png', 'b.png', 'c.png', 'd.png'], removed: ['p2.png'], modified: ['p1.png'] } });
    // Paid replies belong to the photos they were bought for.
    await expect(planCatalogueRelease({ input, out, paidOutlineCapMicros: 1_000_000 })).rejects.toThrow(/uses paid outlines; use a fresh --out/u);
    const look = JSON.parse(await readFile(join(out, 'remove-logo.look.json'), 'utf8'));
    Object.assign(look.artifact.targetProfile, { width: 1600, height: 1600 });
    await writeFile(join(out, '..', 'other.look.json'), JSON.stringify(look));
    await expect(planCatalogueRelease({ input, out, look: join(out, '..', 'other.look.json') }))
      .rejects.toThrow(/added a\.png, b\.png, c\.png \(\+1 more\); removed p2\.png; modified p1\.png; Look or settings changed/u);
  });
});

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

  it('keeps recording order over file clocks, ignores replayed files, names older conflicting answers, and recovers from stale locks', async () => {
    const { root, out, file, answered, pack } = await released();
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

    // A page download given over the present answers wins regardless of whether its clock is behind (2026-01-01) or ahead (2026-12-22T12:10).
    const olderFile = join(root, 'older-clock-skew.json');
    await writeFile(olderFile, JSON.stringify({ schema: RELEASE_DECISIONS_SCHEMA, savedBy: REVIEW_PAGE, decisions: [
      answer('held.png', 'reject', '2026-01-01T00:00:00.000Z'), answer('soft.png', 'reject', '2026-12-22T12:10:00.000Z')]
      .map(item => ({ ...item, over: ['accept 2026-01-02T00:00:00.000Z'] })) }));
    const t1 = new Date('2026-12-22T12:00:00.000Z');
    const t2 = new Date('2026-12-22T12:01:00.000Z');
    const t3 = new Date('2026-12-22T12:02:00.000Z');
    expect(await answerRelease(out, { file: olderFile }, t1)).toEqual({ recorded: ['held.png', 'soft.png'], refused: [] });
    expect((await pack()).leftOut).toEqual({ 'drawn.png': 'held', 'held.png': 'rejected', 'soft.png': 'rejected' });

    // A later answer recorded on this machine wins even when the earlier file's clock was in the future.
    expect(await answerRelease(out, { accept: ['soft.png'] }, t2)).toEqual({ recorded: ['soft.png'], refused: [] });
    expect((await pack()).names).toEqual(['plain.png', 'soft.png']);

    // Replaying the older file changes nothing on disk and names only the answer that would overturn a newer one.
    const beforeReplay = await readFile(file, 'utf8');
    const replay = await answerRelease(out, { file: olderFile }, t3);
    expect(replay.recorded).toEqual([]);
    expect(replay.refused).toHaveLength(1);
    expect(replay.refused[0]!.source).toBe('soft.png');
    expect(await readFile(file, 'utf8')).toBe(beforeReplay);
    expect((await pack()).names).toEqual(['plain.png', 'soft.png']);

    // Files written without the optional recordedOrder still read in recording order.
    const legacy = JSON.parse(beforeReplay) as { schema: string; decisions: Record<string, unknown>[] };
    for (const item of legacy.decisions) delete item.recordedOrder;
    await writeFile(file, JSON.stringify({ schema: legacy.schema, decisions: legacy.decisions }));
    expect((await pack()).names).toEqual(['plain.png', 'soft.png']);

    // Crash-between-writes recovery: dead-PID lock and orphan pending file lose no prior decisions.
    await mkdir(join(out, '.batch-locks'), { recursive: true });
    await writeFile(join(out, '.batch-locks', '999999-00000000-0000-4000-8000-000000000001'), '');
    await mkdir(join(out, '.batch-pending'), { recursive: true });
    await writeFile(join(out, '.batch-pending', '00000000-0000-4000-8000-000000000002'), '{"truncated":');
    const beforeCount = (await readReleaseDecisions(out)).length;
    expect((await answerRelease(out, { accept: ['held.png'] })).refused).toEqual([]);
    expect(await readReleaseDecisions(out)).toHaveLength(beforeCount + 1);
    expect(await readdir(join(out, '.batch-locks'))).toEqual([]);
  });

  it('tries a refused answer again when the same file is run after its picture is back', async () => {
    const { root, out, pack } = await released();
    const { rows } = await releaseReviewRows(out);
    const file = join(root, 'answers.json'), shown = join(out, 'prepared', 'candidates', 'plain.png');
    await writeFile(file, JSON.stringify({ schema: RELEASE_DECISIONS_SCHEMA, savedBy: REVIEW_PAGE, decisions: ([['soft.png', 'accept'], ['plain.png', 'reject']] as const)
      .map(([photo, decision]) => ({ ...rows.find(row => row.photo === photo)!.answer!, decision, decidedAt: '2026-01-01T00:00:00.000Z' })) }));
    const bytes = await readFile(shown);
    await rm(shown);
    expect(await answerRelease(out, { file })).toMatchObject({ recorded: ['soft.png'], refused: [{ source: 'plain.png' }] });
    await writeFile(shown, bytes);
    expect(await answerRelease(out, { file })).toEqual({ recorded: ['plain.png'], refused: [] });
    expect((await pack()).names).toEqual(['soft.png']);
  });

  it('carries answers over only to photos without one, and names every conflict', async () => {
    const before = await released(), fresh = await released();
    // The old answers have the later clock: a date in a file is no reason to believe it.
    await answerRelease(before.out, { accept: ['plain.png', 'held.png'], reject: ['soft.png'] }, new Date('2030-01-01T00:00:00.000Z'));
    await answerRelease(fresh.out, { reject: ['plain.png'], accept: ['soft.png'] }, new Date('2026-01-01T00:00:00.000Z'));
    const outcome = await answerRelease(fresh.out, { file: before.file });
    expect(outcome.recorded).toEqual(['held.png']);
    expect(outcome.refused.map(item => item.source).sort()).toEqual(['plain.png', 'soft.png']);
    expect((await fresh.pack()).names).toEqual(['held.png', 'soft.png']);
  });

  it('keeps an unsaved click on the page only while the answer it was given over still stands, and records it over that one', async () => {
    const { root, out, pack } = await released(), store = new Map<string, string>(), page = join(out, 'review.html');
    await acceptOnReviewPage(page, root, store);
    // Rejected by name afterwards, on a computer whose clock is behind.
    await answerRelease(out, { reject: ['plain.png'] }, new Date('2020-01-01T00:00:00.000Z'));
    await writeReleaseReview(out);
    // The page clicks Accept on every card again: that takes back a kept click, and is a new answer where none was kept.
    const argv = await acceptOnReviewPage(page, root, store);
    const { decisions } = JSON.parse(await readFile(argv.at(-1)!, 'utf8')) as { decisions: ReleaseDecision[] };
    expect(decisions.map(item => item.source)).toEqual(['plain.png']);
    await expect(pack()).rejects.toThrow('rejected by you: plain.png');
    expect(await reviewCliMain(argv)).toBe(0);
    expect((await pack()).names).toEqual(['plain.png']);
  });

  it('leaves a rejection the page had not shown, names the photo, and applies the rest of the download', async () => {
    const { root, out, pack } = await released();
    const argv = await acceptOnReviewPage(join(out, 'review.html'), root);
    await answerRelease(out, { reject: ['plain.png'] }, new Date('2020-01-01T00:00:00.000Z'));
    const outcome = await answerRelease(out, { file: argv.at(-1)! });
    expect(outcome).toMatchObject({ recorded: ['drawn.png', 'held.png', 'soft.png'], refused: [{ source: 'plain.png', why: expect.stringContaining('--accept') }] });
    expect(await reviewCliMain(argv)).toBe(2);
    expect((await pack()).names).toEqual(['drawn.png', 'held.png', 'soft.png']);
  });

  it('agrees with a plain model over generated sequences of record, replay, carry over, refuse and retry', async () => {
    type Origin = 'named' | 'page' | 'carried';
    interface File { origin: Origin; answers: ReleaseDecision[] }
    const seen = { recorded: 0, replayed: 0, conflict: 0, replacedInView: 0, unclear: 0, refused: 0, retried: 0 };
    let state = 20261222;
    const pick = (n: number) => { state = Math.imul(state ^ state >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((state ^ state >>> 13) >>> 0) % n; };
    const root = resolve(await mkdtemp(join(tmpdir(), 'release-model-'))); roots.push(root);
    const photos = ['a.png', 'b.png'], shas = photos.map((_, i) => [hash(picture(i * 2)), hash(picture(i * 2 + 1))]);
    for (let round = 0; round < 5; round++) {
      const out = join(root, String(round)), shown = [0, 0], there = [true, true];
      await mkdir(out);
      const row = (i: number) => ({ source: photos[i]!, status: 'released' as const, sourceSha256: null, outputs: [{ path: photos[i]!, sha256: shas[i]![shown[i]!]! }] });
      const show = async (i: number) => {
        await writeFile(join(out, 'report.json'), JSON.stringify({ schema: 'catalogue-release-v1', complete: true, rows: photos.map((_, k) => row(k)) }));
        if (there[i]) await writeFile(join(out, photos[i]!), picture(i * 2 + shown[i]!));
        else await rm(join(out, photos[i]!), { force: true });
      };
      for (const i of photos.keys()) await show(i);
      // The model: for each picture, the answers recorded about it, oldest first. The last one stands.
      const model = new Map<string, ReleaseDecision[]>(), files: File[] = [], failed = new Set<ReleaseDecision>();
      for (let step = 0; step < 16; step++) {
        const move = pick(6);
        if (move === 0) { const i = pick(2); shown[i] = pick(2); there[i] = pick(3) > 0; await show(i); continue; }
        let file: File | undefined = files[pick(files.length || 1)];
        // Often enough, the picture of a refused answer comes back and its file is run again.
        const missed = move === 1 ? [...failed].at(-1) : undefined;
        if (missed) {
          const i = photos.indexOf(missed.source);
          shown[i] = shas[i]!.indexOf(missed.pictures[0]!); there[i] = true;
          await show(i);
          file = files.find(item => item.answers.includes(missed));
          failed.delete(missed);
          seen.retried++;
        }
        if (move > 3 || !file) {
          const origin = (['named', 'page', 'page', 'carried'] as const)[pick(4)]!, ordered = origin === 'carried' && pick(3) > 0, legacy = pick(2);
          file = { origin, answers: Array.from({ length: 1 + pick(4) }, (_, order): ReleaseDecision => {
            const i = pick(2);
            const sha = shas[i]![pick(4) ? shown[i]! : 1 - shown[i]!]!, past = model.get(sha) ?? [];
            // A page made now, or one still open from before the last answer.
            const inView = past.at(pick(3) ? -1 : -2);
            return { source: photos[i]!, decision: pick(2) ? 'accept' : 'reject', sourceSha256: null, pictures: [sha],
              ...(origin === 'page' ? { over: [inView ? `${inView.decision} ${inView.decidedAt}` : ''] } : {}),
              decidedAt: new Date(pick(2 ** 31)).toISOString(), ...(ordered && order >= legacy ? { recordedOrder: order + 1 } : {}) };
          }) };
          files.push(file);
        }
        const recorded: string[] = [], refused: string[] = [];
        for (const sha of new Set(file.answers.map(item => item.pictures[0]!))) {
          const about = file.answers.filter(item => item.pictures[0] === sha), i = photos.indexOf(about[0]!.source);
          const unclear = about.every(item => item.recordedOrder === undefined) && new Set(about.map(item => item.decision)).size === 2;
          const answer = unclear ? about.filter(item => item.decision === 'reject').at(-1)! : about.at(-1)!;
          if (sha !== shas[i]![shown[i]!] || !there[i]) { refused.push(answer.source); failed.add(answer); seen.refused++; continue; }
          if (unclear) { refused.push(answer.source); seen.unclear++; }
          const past = model.get(sha) ?? [], standing = past.at(-1);
          const again = past.includes(answer);
          if (again) seen.replayed++;
          const unseen = !!standing && file.origin !== 'named' && !answer.over?.includes(`${standing.decision} ${standing.decidedAt}`);
          if (standing && (again || unseen)) {
            if (standing.decision !== answer.decision) { refused.push(answer.source); seen.conflict++; }
            continue;
          }
          if (standing && file.origin === 'page') seen.replacedInView++;
          model.set(sha, [...past, answer]);
          recorded.push(answer.source);
          seen.recorded++;
        }
        const outcome = await recordReleaseDecisions(out, file.answers, file.origin === 'named' ? 'named' : 'file');
        expect({ recorded: [...outcome.recorded].sort(), refused: outcome.refused.map(item => item.source).sort() }, `round ${round} step ${step}`)
          .toEqual({ recorded: recorded.sort(), refused: refused.sort() });
        const saved = await readReleaseDecisions(out);
        expect(saved).toHaveLength([...model.values()].flat().length);
        for (const i of photos.keys()) {
          const standing = standingDecision(row(i), saved), expected = model.get(shas[i]![shown[i]!]!)?.at(-1);
          expect(standing === 'changed' ? undefined : standing?.decision, `round ${round} step ${step} ${photos[i]}`).toBe(expected?.decision);
        }
      }
    }
    // Every kind of step really happened.
    expect(Object.entries(seen).filter(([, times]) => times < 2)).toEqual([]);
  });

  it('keeps the answers of a recursive release in the folder they are about, and carries them to a new release of the same pictures', async () => {
    const { root, out, folder, pack } = await released(true);
    expect((await answerRelease(out, { accept: [`${folder}/held.png`, 'held.png'] }))).toMatchObject({ recorded: [`${folder}/held.png`], refused: [{ source: 'held.png' }] });
    expect((await pack()).names).toEqual(['lockers/held.png', 'lockers/plain.png']);
    // A recursive release whose top folder has no report still refuses --answers at the top folder.
    const other = await released();
    await copyFile(join(out, folder, RELEASE_DECISIONS), join(other.root, 'before.json'));
    await expect(answerRelease(out, { file: join(other.root, 'before.json') })).rejects.toThrow('Pass that folder to --release');
    await answerRelease(other.out, { file: join(other.root, 'before.json') });
    expect((await other.pack()).names).toEqual(['held.png', 'plain.png']);
    void root;
  });

  it('runs the exact command printed by every review page of a recursive release with root photos and special characters', async () => {
    await mkdir('.tmp', { recursive: true });
    const root = resolve(await mkdtemp('.tmp/release-review-cmd-')); roots.push(root);
    const input = join(root, 'in'), out = join(root, "out 'q' \"d\" <t> & s"), home = join(root, 'home');
    const sub = "sub '1' & <2>";
    const rootPhoto = `root 'a' "b" <c> & d.png`;
    const childPhoto = 'child.png';
    await mkdir(join(input, sub), { recursive: true });
    await writeFile(join(input, rootPhoto), picture(200));
    await writeFile(join(input, sub, childPhoto), picture(201));

    const save = async (path: string, shade: number) => {
      const bytes = picture(shade);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes);
      return hash(bytes);
    };
    await runCatalogueRelease({ input, out, recursive: true }, {
      prepare: async options => {
        const { listings } = JSON.parse(await readFile(options.listings, 'utf8')) as { listings: { id: string; images: { path: string }[] }[] };
        return Promise.all(listings.map(async listing => ({
          sourceImage: listing.images[0]!.path, listingId: listing.id, imageId: listing.images[0]!.path,
          status: 'held' as const, complete: true, approvedForRelease: false,
          sourceSha256: hash(await readFile(join(options.assets, listing.images[0]!.path))),
          outputs: [], exceptions: [{ reason: 'segmentation:fail', blocking: true }],
        })));
      },
      method: async (options): Promise<MethodRunRow[]> => Promise.all((options.sources ?? []).map(async source => ({
        source, status: 'needs-check' as const, failures: ['background-residual'],
        sourceSha256: hash(await readFile(join(options.input, source))), originalUnchanged: true,
        outputs: [{ path: `needs-check/${source}`, sha256: await save(join(options.out, 'needs-check', source), 90), verified: true as const }],
      }))),
    });

    const written = await writeReleaseReview(out);
    expect(written.map(sheet => sheet.html).sort()).toEqual([join(out, 'review.html'), join(out, sub, 'review.html')].sort());

    // Read the exact command printed by each folder's review.html and run catalogueReleaseReviewCli.main with it.
    for (const sheet of written) {
      const argv = await acceptOnReviewPage(sheet.html, home);
      expect(await reviewCliMain(argv)).toBe(0);
      // Replaying the same command changes nothing and exits 0.
      expect(await reviewCliMain(argv)).toBe(0);
    }

    const packaged = await packageCatalogueRelease({ release: out, dir: join(root, 'pkg') });
    expect(packaged.files.map(file => file.name).sort()).toEqual([rootPhoto, `${sub}/${childPhoto}`].sort());
  });

  it('resolves symlinked release ancestors (such as os.tmpdir on macOS) and refuses picture paths escaping through symlinks', async () => {
    const tmpRoot = await mkdtemp(join(tmpdir(), 'release-decisions-tmp-'));
    roots.push(tmpRoot);
    const out = join(tmpRoot, 'release');
    await mkdir(join(out, 'method'), { recursive: true });
    const bytes = picture(80);
    await writeFile(join(out, 'method', 'a.png'), bytes);
    const sha = hash(bytes);
    await writeFile(join(out, 'report.json'), JSON.stringify({
      schema: 'catalogue-release-v1', complete: true, skippedPhotos: 0,
      rows: [{
        source: 'a.png', status: 'held', route: null, sourceSha256: 'a'.repeat(64),
        outputs: [], draft: { stage: 'method', outputs: [{ path: 'method/a.png', sha256: sha }] },
        reasons: ['not-separated'], prepareReasons: [], methodReasons: ['not-separated'],
      }],
    }));
    const decision: ReleaseDecision = {
      source: 'a.png', decision: 'accept', sourceSha256: 'a'.repeat(64),
      pictures: [sha], decidedAt: '2026-12-22T12:00:00.000Z',
    };
    expect(await recordReleaseDecisions(out, [decision])).toEqual({ recorded: ['a.png'], refused: [] });

    // A picture reached through a symlinked directory outside the release folder is refused with the same escape reason.
    const outside = join(tmpRoot, 'outside');
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, 'escape.png'), bytes);
    await symlink(outside, join(out, 'method', 'needs-check'));
    await writeFile(join(out, 'report.json'), JSON.stringify({
      schema: 'catalogue-release-v1', complete: true, skippedPhotos: 0,
      rows: [{
        source: 'escape.png', status: 'held', route: null, sourceSha256: 'b'.repeat(64),
        outputs: [], draft: { stage: 'method', outputs: [{ path: 'method/needs-check/escape.png', sha256: sha }] },
        reasons: ['not-separated'], prepareReasons: [], methodReasons: ['not-separated'],
      }],
    }));
    const escaped = await recordReleaseDecisions(out, [{
      source: 'escape.png', decision: 'accept', sourceSha256: 'b'.repeat(64),
      pictures: [sha], decidedAt: '2026-12-22T12:00:00.000Z',
    }]);
    expect(escaped.recorded).toEqual([]);
    expect(escaped.refused).toHaveLength(1);
    expect(escaped.refused[0]!.why).toContain('escapes the release folder');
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
