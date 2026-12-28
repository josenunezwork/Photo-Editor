import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { batchJson } from './batchJournal';
import { packageCatalogueRelease } from './cataloguePackage';
import { answerRelease, releaseReviewRows, writeReleaseReview } from './catalogueReleaseReview';
import { main as reviewCliMain, parseReleaseReviewArgs } from './catalogueReleaseReviewCli';
import { FIRST_OUTLINE_FOLDER } from './firstOutlineDraft';
import { hash } from './identity';
import type { MethodRunRow } from './methodRun';
import { combineReleaseReport, planCatalogueRelease, runCatalogueRelease } from './release';
import { isReleaseEntry, RELEASE_ENTRIES } from './releaseState';
import { ACCEPTED_BY, roundsRecord } from './reviewPack/accepted';
import { saveTruth } from './reviewPack/truth';
import { SHOWN_FOLDER, SHOWN_PRODUCTS, shownProductsRecord } from './showProduct/record';
import { readReleaseDecisions, recordReleaseDecisions, RELEASE_DECISIONS, RELEASE_DECISIONS_SCHEMA, releaseReviewMarks, REVIEW_PAGE, standingDecision, type ReleaseDecision } from './releaseDecisions';

/** Every write of a run, counted. The run dies after the one numbered `at`, or `inside` it, and writes nothing more. */
const writes = vi.hoisted(() => ({ at: Infinity, inside: false, done: 0, async through<T>(write: () => Promise<T>, half: () => Promise<unknown>): Promise<T> {
  if (writes.done >= writes.at) throw new Error('killed');
  if (writes.inside && writes.done + 1 === writes.at) { writes.done++; await half(); throw new Error('killed'); }
  const result = await write();
  if (++writes.done >= writes.at) throw new Error('killed');
  return result;
} }));
vi.mock('./storage', async original => {
  const real = await original<typeof import('./storage')>();
  return { ...real, atomic: (root: string, name: string, value: unknown) => writes.through(() => real.atomic(root, name, value),
    () => writeFile(join(root, `${name}.pending-${randomUUID()}`), real.json(value).slice(0, 9))) };
});

/** Called before each file the release, the review and the package read. */
const reads = vi.hoisted(() => ({ before: undefined as undefined | ((path: string) => Promise<void>) }));
vi.mock('./batchJournal', async original => {
  const real = await original<typeof import('./batchJournal')>();
  return { ...real, batchRead: async (...args: Parameters<typeof real.batchRead>) => { await reads.before?.(args[0]); return real.batchRead(...args); } };
});

const roots: string[] = [];
afterEach(async () => { reads.before = undefined; for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

const picture = (shade: number, size = 24) => encodeRgba8Png({ width: size, height: size, data: new Uint8Array(size * size * 4).fill(shade) });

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
  const answered = async (at = out) => JSON.parse(await readFile(join(at, RELEASE_DECISIONS), 'utf8')) as { decisions: ReleaseDecision[] };
  return { root, out, folder, shades, run, pack, answered, file: join(out, RELEASE_DECISIONS) };
}

/**
 * A release over drawn photos whose stand-in stages keep their work the way the real ones do: Prepare by photo number
 * and file, Method in the folder it is given. `made` counts what each stage and the person check did in the last run.
 * A picture holds the tool version, for Method the logos it was checked with, and its original.
 */
async function changing(names = Array.from({ length: 8 }, (_, n) => `p${n + 1}.png`), recursive = false, size = 24) {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/release-changes-')); roots.push(root);
  const input = join(root, 'in'), out = join(root, 'out');
  await mkdir(input);
  const put = async (name: string, shade: number, edge = size) => {
    await mkdir(dirname(join(input, name)), { recursive: true });
    await writeFile(join(input, name), picture(shade, edge));
  };
  for (const [index, name] of names.entries()) await put(name, index + 1);
  const made = { prepare: [] as string[], method: [] as string[], people: [] as string[] };
  const set = { engine: 'v1', logo: 1, overlay: false, killMethod: false, prepareFails: '', secondOutline: false, firstOutline: false };
  const render = (by: string, source: Buffer) => Buffer.concat([Buffer.from(picture(200)), Buffer.from(by), source]);
  const emit = async (folder: string, path: string, by: string, source: Buffer) => {
    const bytes = render(by, source);
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), bytes);
    return { path, sha256: hash(bytes) };
  };
  const done = new Map<string, { path: string; sha256: string }>();
  const run = async (paid: { paidOutlineCapMicros?: number } = {}) => {
    for (const list of Object.values(made)) list.length = 0;
    const ports: Parameters<typeof runCatalogueRelease>[1] = {
      engine: async () => set.engine,
      secondOutlines: async () => set.secondOutline ? [{ name: 'other', identity: 'other', asks: () => true,
        open: async () => ({ runtime: '1', close: async () => {}, outline: async ({ width, height }) => ({ alpha: new Uint8Array(width * height) }) }) }] : [],
      ...(set.firstOutline ? { firstOutlines: async ({ out: at }) => { await mkdir(join(at, FIRST_OUTLINE_FOLDER), { recursive: true }); return null; } } : {}),
      prepare: async options => {
        const { listings } = JSON.parse(await readFile(options.listings, 'utf8')) as { listings: { id: string; images: { path: string }[] }[] };
        const rows = [];
        for (const { id, images: [image] } of listings) {
          if (options.only.length && !options.only.includes(id)) continue;
          const name = image!.path, bytes = await readFile(join(options.assets, name)), key = options.out + id + hash(bytes), approved = /p[1-4]/u.test(name);
          if (options.fresh && name === set.prepareFails) {
            rows.push({ sourceImage: name, listingId: id, imageId: id, status: 'error' as const, complete: true, approvedForRelease: false,
              sourceSha256: hash(bytes), outputs: [], exceptions: [{ reason: 'worker-lost', blocking: true }] });
            continue;
          }
          const kept = options.fresh ? undefined : done.get(key);
          const output = kept && await readFile(join(options.out, kept.path)).then(file => hash(file) === kept.sha256, () => false) ? kept
            : (made.prepare.push(name), await emit(options.out, `candidates/${id}-${set.engine}-${hash(bytes).slice(0, 8)}.png`, set.engine, bytes));
          done.set(key, output);
          rows.push({ sourceImage: name, listingId: id, imageId: id, status: approved ? 'prepared' as const : 'held' as const, complete: true, approvedForRelease: approved,
            sourceSha256: hash(bytes), outputs: approved ? [output] : [], exceptions: approved ? [] : [{ reason: 'halo', blocking: true }] });
        }
        return rows;
      },
      method: async options => {
        const rows: MethodRunRow[] = [];
        // Always one logo; what it looks like and how many photos carry it change.
        const photos = options.witnessSources!.length, about = { id: '', witnesses: photos, members: photos }, bytes = Uint8Array.of(set.logo);
        await options.onSetLearned!({ markSet: { photos, templates: [{ ...about, corner: 'top-left', patchRgba: bytes, patchInk: bytes, sample: { width: 1, height: 1, rgba: bytes },
          scaleAnchors: [{ widthFraction: 0.1, heightFraction: 0.1, insetXFraction: 0, insetYFraction: 0, count: photos }] }],
          ...(set.overlay ? { overlayTemplates: [{ ...about, space: 'frame', boxFraction: { x: 0, y: 0, width: 1, height: 1 }, patchWidth: 1, patchHeight: 1, patchRgba: bytes, patchMask: bytes }] } : {}) } });
        for (const source of options.sources!) {
          const bytes = await readFile(join(options.input, source));
          made.method.push(source);
          const held = source.includes('hold');
          rows.push({ source, status: held ? 'needs-check' : 'written', failures: held ? ['background-residual'] : [], sourceSha256: hash(bytes), originalUnchanged: true,
            outputs: [{ ...await emit(options.out, source + '-result.png', set.engine + set.logo, bytes), verified: true }] });
          await writes.through(() => writeFile(join(options.out, 'rows.ndjson'), rows.map(row => JSON.stringify(row) + '\n').join('')),
            () => writeFile(join(options.out, 'rows.ndjson'), JSON.stringify(rows[0]).slice(0, 40)));
          if (set.killMethod) throw new Error('killed');
        }
        return rows;
      },
      outline: async options => {
        await mkdir(join(options.out, 'outline'), { recursive: true });
        return { mattes: '', admittedSources: [], summary: { model: '', revision: '', eligible: 0, sent: 0, admitted: 0, refused: 0, failed: 0, cached: 0, notSent: 0,
          spend: { capMicros: options.capMicros ?? 0, reservePerPhotoMicros: 0, thisRunMicros: 0, ledgerMicros: 0 }, photos: [] } };
      },
      personCheck: async options => { made.people.push(...options.sources); return new Map(options.sources.map(source => [source, { verdict: 'clear' as const }])); },
    };
    return recursive ? runCatalogueRelease({ input, out, recursive: true }, ports) : runCatalogueRelease({ input, out, ...paid }, ports);
  };
  let count = 0;
  const pack = async () => (await packageCatalogueRelease({ release: out, dir: join(root, `package-${count++}`) }));
  /** Packaged photos that are not the present original as the present tool, with the present logos, makes it. */
  const stale = async ({ destination, files }: Awaited<ReturnType<typeof pack>>) => {
    const wrong: string[] = [];
    for (const { source, name } of files) {
      const by = set.engine + (/p[1-4]/u.test(source) ? '' : set.logo);
      if (!(await readFile(join(destination, name))).equals(render(by, await readFile(join(input, source))))) wrong.push(source);
    }
    return wrong;
  };
  return { input, out, put, made, set, run, pack, stale };
}

type ReleaseReport = Awaited<ReturnType<typeof combineReleaseReport>>;

describe('a release whose photos change', () => {
  const NOTHING = { prepare: [], method: [], people: [] };

  it('makes only a replaced or added photo again, and an answer about the old photo no longer counts', async () => {
    const { input, out, put, made, run, pack } = await changing();
    const first = await run() as ReleaseReport;
    expect(made.prepare).toHaveLength(8);
    await writeReleaseReview(out);
    await answerRelease(out, { accept: ['p5.png', 'p6.png'], reject: ['p1.png', 'p7.png'] });

    // One of each stage replaced, one added that sorts first, one removed.
    await put('p5.png', 105); await put('p2.png', 102); await put('a-new-p1.png', 101); await rm(join(input, 'p8.png'));
    const second = await run() as ReleaseReport;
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
    // The first photo comes back, and its answer with it. No held photo is new, so one is made again to learn the logos.
    await put('p5.png', 5);
    await run();
    expect([made.method, made.people]).toEqual([['p5.png'], []]);
    expect((await pack()).files.map(file => file.source)).toContain('p5.png');
  });

  it('makes again whatever it cannot prove: a damaged picture, another tool version, other shared logos, an unrecorded run', async () => {
    const { out, put, made, set, run } = await changing();
    const first = await run() as ReleaseReport;
    await writeFile(join(out, first.rows[5]!.outputs[0]!.path), 'damaged');
    expect((await run() as ReleaseReport).rows[5]!.outputs[0]!.sha256).toBe(first.rows[5]!.outputs[0]!.sha256);
    expect(made).toEqual({ prepare: [], method: ['p6.png'], people: [] });

    set.logo = 2;
    await put('p5.png', 105);
    await run();
    expect(made.method).toEqual(['p5.png', 'p6.png', 'p7.png', 'p8.png']);
    await run();
    expect(made).toEqual(NOTHING);
    set.overlay = true;
    await put('p1.png', 111);
    await run();
    expect(made.method).toEqual(['p5.png', 'p6.png', 'p7.png', 'p8.png']);
    await put('p1.png', 112);
    await run();
    expect(made.method).toEqual(['p5.png']);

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

  it('names the photos that changed in the plan, and still refuses another Look over them', async () => {
    const { input, out, put, run } = await changing();
    await run();
    await put('p1.png', 101); await rm(join(input, 'p2.png'));
    for (const name of ['a.png', 'b.png', 'c.png', 'd.png']) await put(name, 110);
    expect(await planCatalogueRelease({ input, out })).toMatchObject({ resumesExistingRun: true,
      changedPhotos: { added: ['a.png', 'b.png', 'c.png', 'd.png'], removed: ['p2.png'], modified: ['p1.png'] } });
    const look = JSON.parse(await readFile(join(out, 'remove-logo.look.json'), 'utf8'));
    Object.assign(look.artifact.targetProfile, { width: 1600, height: 1600 });
    await writeFile(join(out, '..', 'other.look.json'), JSON.stringify(look));
    await expect(planCatalogueRelease({ input, out, look: join(out, '..', 'other.look.json') }))
      .rejects.toThrow(/added a\.png, b\.png, c\.png \(\+1 more\); removed p2\.png; modified p1\.png; Look or settings changed/u);
  });

  it('keeps the canvas size of a recursive release when smaller photos and folders are added', async () => {
    const { input, out, put, run } = await changing(['A/p1.png', 'A/p2.png'], true, 1200);
    await run();
    for (const name of ['A/p3.png', 'A/p4.png', 'B/p1.png', 'B/p2.png']) await put(name, 110, 1000);
    expect(await planCatalogueRelease({ input, out, recursive: true })).toMatchObject({ frame: { width: 1200 } });
    expect(await run()).toMatchObject({ complete: true, count: 6 });
    expect(JSON.parse(await readFile(join(out, 'B', 'spec.json'), 'utf8')).sizes).toMatchObject([{ width: 1200 }]);
  });

  const FLAT = ['p1.png', 'p2.png', 'p3.png', 'p5.png', 'p6.png'], TREE = ['p1.png', 'p5.png', 'A/p2.png', 'A/p6.png'];
  type World = Awaited<ReturnType<typeof changing>>;
  const reject = async ({ run, out }: World, ...sources: string[]) => { await run(); await writeReleaseReview(out); await answerRelease(out, { reject: sources }); };
  interface Stopped { name: string; photos: string[]; before?: (world: World) => Promise<void>; packaged: string[]; leftOut: string[][] }
  it.each(([
    { name: 'the first run, flat', photos: FLAT, packaged: FLAT, leftOut: [] },
    { name: 'the first run, recursive', photos: TREE, packaged: TREE, leftOut: [] },
    // Every changed photo passes Prepare, and together they teach another logo.
    { name: 'a rejected photo swapping names with another and a third replaced, flat', photos: FLAT, packaged: ['p3.png', 'p5.png', 'p6.png'],
      leftOut: [['p1.png', 'picture-changed'], ['p2.png', 'rejected']], before: async world => {
        await reject(world, 'p1.png');
        await rename(join(world.input, 'p1.png'), join(world.input, 'x'));
        await rename(join(world.input, 'p2.png'), join(world.input, 'p1.png'));
        await rename(join(world.input, 'x'), join(world.input, 'p2.png'));
        await world.put('p3.png', 103);
        world.set.logo = 2;
      } },
    // The second one is made with the new logo there, so it is asked about again.
    { name: 'rejected photos moving to another folder, recursive', photos: TREE, packaged: ['p5.png', 'A/p2.png'],
      leftOut: [['p7.png', 'picture-changed'], ['A/p4.png', 'rejected']], before: async world => {
        await reject(world, 'p1.png', 'A/p6.png');
        await rename(join(world.input, 'p1.png'), join(world.input, 'A/p4.png'));
        await rename(join(world.input, 'A/p6.png'), join(world.input, 'p7.png'));
        world.set.logo = 2;
      } },
    ...[false, true].map(recursive => ({ name: `a new tool version while Prepare fails on one photo, ${recursive ? 'recursive' : 'flat'}`,
      photos: recursive ? TREE : FLAT, packaged: recursive ? TREE : FLAT, leftOut: [], before: async (world: World) => {
        await world.run();
        Object.assign(world.set, { engine: 'v2', prepareFails: 'p2.png' });
      } })),
  ] satisfies Stopped[] as Stopped[]).flatMap(item => [{ ...item, inside: false, where: 'after' },
    // Inside a write, the flat runs and one recursive run make every kind there is.
    ...(item.photos === FLAT || !item.before ? [{ ...item, inside: true, where: 'inside' }] : [])]))(
  'stopped $where any write, is never packaged half done, and the next run finishes it: $name', async ({ photos, before, packaged, leftOut, inside }) => {
    const packageable: number[] = [];
    let at = 1;
    for (let last = false; !last; at++) {
      const world = await changing(photos, photos === TREE);
      await before?.(world);
      Object.assign(writes, { at, inside, done: 0 });
      await world.run().catch(() => null);
      last = writes.done < at;
      writes.at = Infinity;
      const label = `killed at write ${at}`;
      // The last write is the one that says the release is complete.
      // Inside the first one nothing has changed yet: what was there before, if anything, still stands.
      const early = inside && at === 1 ? 'This release is not finished' : await world.pack().catch(String);
      if (typeof early === 'string') expect(early, label).toContain('This release is not finished');
      else { packageable.push(at); expect(await world.stale(early), label).toEqual([]); }
      world.set.prepareFails = '';
      expect(await world.run(), label).toMatchObject({ complete: true });
      const done = await world.pack();
      expect(await world.stale(done), label).toEqual([]);
      expect(done.files.map(file => file.source).sort(), label).toEqual([...packaged].sort());
      expect(done.leftOut.map(item => [item.source, item.why]), label).toEqual(leftOut);
    }
    // Only after the last write, and the run nobody stopped.
    expect(packageable).toEqual(inside ? [at - 1] : [at - 2, at - 1]);
  }, 120_000);

  it('gives no photo the number, and with it the older picture, of one that was removed', async () => {
    const { input, put, set, run, pack, stale } = await changing(['p1.png', 'p2.png', 'p3.png']);
    await run();
    Object.assign(set, { engine: 'v2', prepareFails: 'p3.png' });
    await run();
    set.prepareFails = '';
    await rm(join(input, 'p3.png'));
    await run();
    await put('p3.png', 3);
    await run();
    const packed = await pack();
    expect([packed.files.map(file => file.source), await stale(packed)]).toEqual([['p1.png', 'p2.png', 'p3.png'], []]);
  });

  it('lists every name it writes in a release, and nothing else', async () => {
    const seen = new Set<string>();
    /** The entries of a release and its folders, a file the run stopped inside under its own name. What is in a stage or dot folder is that stage's business. */
    const look = async (folder: string, photoFolders: string[] = []) => {
      for (const name of await readdir(folder)) {
        if (photoFolders.includes(name)) { await look(join(folder, name)); continue; }
        expect(isReleaseEntry(name), name).toBe(true);
        seen.add(name.replace(/\.pending-[\da-f-]{36}$/u, ''));
      }
    };
    for (const recursive of [false, true]) {
      const at = recursive ? 'A/' : '', world = await changing(['p1.png', at + 'p2.png', at + 'hold.png'], recursive);
      await world.run();
      await writeReleaseReview(world.out);
      // What a review pack and method show leave there. These drawn photos cannot be packed: their stand-in stages write more than a picture.
      await saveTruth(world.out, { number: 1, pack: '', seed: '', dirs: [], items: [] });
      await batchJson(world.out, ACCEPTED_BY, roundsRecord([]));
      await mkdir(join(world.out, SHOWN_FOLDER), { recursive: true });
      await batchJson(world.out, SHOWN_PRODUCTS, shownProductsRecord({}));
      await answerRelease(world.out, { reject: ['p1.png'], accept: [at + 'hold.png'] });
      await look(world.out, ['A']);
      // A replaced held photo gets a Method run of its own.
      await world.put(at + 'hold.png', 99);
      await world.run();
      await look(world.out, ['A']);
    }
    const paid = await changing(['hold.png']);
    await paid.run({ paidOutlineCapMicros: 1 });
    await look(paid.out);
    const again = await changing(['hold.png']);
    again.set.secondOutline = true;
    await again.run();
    await look(again.out);
    const guessed = await changing(['hold.png']);
    guessed.set.firstOutline = true;
    await guessed.run();
    await look(guessed.out);
    // One photo that Prepare releases and one that it holds: every file a run writes, and each of them half written.
    for (let at = 1, stopped = true; stopped; at++) {
      const world = await changing(['p1.png', 'hold.png']);
      Object.assign(writes, { at, inside: true, done: 0 });
      await world.run().catch(() => null);
      stopped = writes.done >= at;
      writes.at = Infinity;
      await look(world.out);
    }
    expect([...seen].sort()).toEqual(Object.keys(RELEASE_ENTRIES).sort());
  });

  it.each([false, true])('starts beside whatever it wrote, and in no folder that holds anything else (recursive: %s)', async recursive => {
    const { input, out, run } = await changing(['p1.png'], recursive);
    const start = [() => planCatalogueRelease({ input, out, ...(recursive ? { recursive } : {}) }), run];
    await mkdir(out);
    // All it can leave in a folder without a run: an empty JSON file stands for a damaged one.
    for (const [name, kind] of Object.entries(RELEASE_ENTRIES)) {
      if (kind === 'folder') await mkdir(join(out, name));
      if (kind === 'start' && !/tree|run/u.test(name)) for (const half of ['', '.pending-' + randomUUID()]) await writeFile(join(out, name + half), '{}');
    }
    await writeFile(join(out, 'release-run.json.pending-' + randomUUID()), '');
    await writeFile(join(out, 'review.html'), '');
    for (const name of ['notes.txt', 'release-run.json.pending-mine', 'report.json.bak', 'review.html.pending-' + randomUUID(), 'my-review.html', '.batch-other', '.DS_Store', 'prepared 2']) {
      await writeFile(join(out, name), '');
      for (const go of start) await expect(go(), name).rejects.toThrow('not a release run');
      await rm(join(out, name));
    }
    // A folder is only a release's own when all in it is.
    await mkdir(join(out, 'A/B'), { recursive: true });
    await writeFile(join(out, 'A/B/notes.txt'), '');
    for (const go of start) await expect(go()).rejects.toThrow('not a release run');
    await rm(join(out, 'A'), { recursive: true });
    // Finished work without the run it belongs to proves nothing, and may be somebody else's.
    for (const [name, kind] of Object.entries(RELEASE_ENTRIES)) if (kind === 'run' || kind === 'stage') {
      await writeFile(join(out, name), '');
      for (const go of start) await expect(go(), name).rejects.toThrow(`holds "${name}" but no release-run.json`);
      await rm(join(out, name));
    }
    expect(await run()).toMatchObject({ complete: true });
  });

  it.each([false, true])('takes the first photo of a folder that so far only held other folders (answered: %s)', async answered => {
    const { input, out, put, made, run, pack, stale } = await changing(['A/B/p1.png', 'A/B/p2.png', 'C/p3.png'], true);
    await run();
    if (answered) { await writeReleaseReview(out); await answerRelease(out, { reject: ['C/p3.png'] }); }
    await put('p4.png', 88); await put('A/p5.png', 89);
    await planCatalogueRelease({ input, out, recursive: true });
    expect(await run()).toMatchObject({ complete: true, count: 5 });
    expect(made.prepare).toEqual(['p4.png', 'p5.png']);
    const done = await pack();
    expect(done.files.map(file => file.source).sort()).toEqual([...(answered ? [] : ['C/p3.png']), 'A/B/p1.png', 'A/B/p2.png', 'A/p5.png', 'p4.png'].sort());
    expect(await stale(done)).toEqual([]);
  });

  it('takes a rejected photo moved to the top from a folder that is now empty, still rejected', async () => {
    const { input, out, run, pack } = await changing(['A/B/p1.png', 'C/p2.png'], true);
    await run(); await writeReleaseReview(out); await answerRelease(out, { reject: ['A/B/p1.png'] });
    await rename(join(input, 'A/B/p1.png'), join(input, 'p1.png'));
    expect(await run()).toMatchObject({ complete: true, count: 2 });
    const done = await pack();
    expect(done.files.map(file => file.source)).toEqual(['C/p2.png']);
    expect(done.leftOut.map(item => [item.source, item.why])).toEqual([['p1.png', 'rejected']]);
  });

  it.each([['stops', 3, 'This release is not finished'], ['finishes', Infinity, 'run again while it was being packaged']] as const)(
  'packages nothing when a run starts while the package reads the reports, and %s', async (_, at, why) => {
    const { out, put, run, pack } = await changing(['A/p1.png', 'B/p2.png'], true);
    await run();
    await put('A/p1.png', 101); await put('B/p2.png', 102);
    reads.before = async path => {
      if (path !== join(out, 'B', 'report.json')) return;
      reads.before = undefined;
      // Folder A's report is read; the run that stops does so before it reaches folder B.
      Object.assign(writes, { at, inside: false, done: 0 });
      await run().catch(() => null);
      writes.at = Infinity;
    };
    await expect(pack()).rejects.toThrow(why);
    expect(reads.before).toBeUndefined();
    await run();
    expect((await pack()).files).toHaveLength(2);
  });

  it('refuses a photo folder with a name it needs beside other photos', async () => {
    for (const name of ['method', 'report.json']) {
      const { input, out, run } = await changing(['p1.png', name + '/p2.png'], true);
      await expect(planCatalogueRelease({ input, out, recursive: true })).rejects.toThrow(`a subfolder named "${name}"`);
      await expect(run()).rejects.toThrow(`a subfolder named "${name}"`);
    }
  });

  it('is only continued in the form it was started in, also when it stopped or is older than its state record', async () => {
    for (const recursive of [true, false]) for (const stopped of [true, false]) {
      const world = await changing(['p1.png', 'A/p1.png'], recursive);
      if (stopped) Object.assign(writes, { at: 9, inside: false, done: 0 });
      await world.run().catch(() => null);
      writes.at = Infinity;
      if (!stopped) await rm(join(world.out, 'release-state.json'));
      const files = async () => (await readdir(world.out, { recursive: true })).sort(), before = await files();
      const other = { input: world.input, out: world.out, ...(recursive ? {} : { recursive: true as const }) };
      const advice = recursive ? /holds a release made with --recursive\. Run the command again with --recursive/u : /made without --recursive\. Run the command again without/u;
      await expect(planCatalogueRelease(other)).rejects.toThrow(advice);
      await expect(runCatalogueRelease(other as { input: string; out: string })).rejects.toThrow(advice);
      if (recursive) await expect(runCatalogueRelease({ input: join(world.input, 'A'), out: join(world.out, 'A') })).rejects.toThrow('one folder of the recursive release');
      expect(await files()).toEqual(before);
      expect(await world.run()).toMatchObject({ complete: true });
    }
  });

  it('takes no answer and packages nothing from any folder of a recursive release that stopped between folders', async () => {
    const { input, out, put, run, pack } = await changing(['A/p1.png', 'B/p2.png', 'B/p3.png'], true);
    await run(); await writeReleaseReview(out); await answerRelease(out, { reject: ['B/p2.png'] });
    await rename(join(input, 'B/p2.png'), join(input, 'A/p2.png'));
    await put('B/p3.png', 103);
    // Folder B's first write comes after A is complete.
    let at = 0;
    for (let stopped = false; !stopped;) {
      Object.assign(writes, { at: ++at, inside: false, done: 0 });
      await run().catch(() => null);
      writes.at = Infinity;
      stopped = JSON.parse(await readFile(join(out, 'A', 'release-state.json'), 'utf8')).state === 'complete' && at > 2;
    }
    await writeReleaseReview(out);
    for (const [release, accept] of [[out, 'A/p2.png'], [out, 'B/p3.png'], [join(out, 'A'), 'p2.png'], [join(out, 'B'), 'p3.png']] as const) {
      await expect(answerRelease(release, { accept: [accept] })).rejects.toThrow('This release is not finished');
      await expect(packageCatalogueRelease({ release, dir: join(out, '..', 'none') })).rejects.toThrow('This release is not finished');
    }
    await run();
    expect((await pack()).files.map(file => file.source)).toEqual(['A/p1.png', 'B/p3.png']);
  });

  // The person answers twice about one held photo. In between it stays, moves, moves away and back, gets a copy, or leaves for a while.
  type Step = (world: World, to: (from: string, to: string) => Promise<void>) => Promise<string>;
  const PLACES: Record<string, { step: Step; after?: Step; ends: string[] }> = {
    'in the same folder': { step: async () => 'A/hold.png', ends: ['A/hold.png'] },
    moved: { step: async (_, move) => { await move('A/hold.png', 'B/hold.png'); return 'B/hold.png'; }, ends: ['B/hold.png'] },
    'moved, then moved back': { step: async (_, move) => { await move('A/hold.png', 'B/hold.png'); return 'B/hold.png'; },
      after: async (_, move) => { await move('B/hold.png', 'A/hold.png'); return ''; }, ends: ['A/hold.png'] },
    copied: { step: async world => { await copyFile(join(world.input, 'A/hold.png'), join(world.input, 'B/hold.png')); await world.run(); return 'B/hold.png'; }, ends: ['A/hold.png', 'B/hold.png'] },
    'removed, then put back': { step: async (_, move) => { await move('A/hold.png', '../aside.png'); await move('../aside.png', 'A/hold.png'); return 'A/hold.png'; }, ends: ['A/hold.png'] },
    'removed after both answers, then put in another folder': { step: async () => 'A/hold.png',
      after: async (_, move) => { await move('A/hold.png', '../aside.png'); await move('../aside.png', 'B/hold.png'); return ''; }, ends: ['B/hold.png'] },
  };
  it.each(Object.keys(PLACES).flatMap(place => (['accept', 'reject'] as const).flatMap(second => [false, true].map(rerun =>
    ({ place, second, rerun, when: rerun ? 'after a rerun' : 'at once' })))))('follows the last answer, $second, about a photo $place, packaged $when', async ({ place, second, rerun }) => {
    const world = await changing(['A/hold.png', 'B/p2.png'], true), { step, after, ends } = PLACES[place]!;
    const move = async (from: string, to: string) => {
      await mkdir(dirname(join(world.input, to)), { recursive: true });
      await rename(join(world.input, from), join(world.input, to));
      await world.run();
    };
    const answer = async (decision: 'accept' | 'reject', source: string) => {
      await writeReleaseReview(world.out);
      // The clock says the opposite of the order.
      expect(await answerRelease(world.out, { [decision]: [source] }, new Date(decision === second ? 0 : 1e12))).toEqual({ recorded: [source], refused: [] });
    };
    await world.run();
    await answer(second === 'accept' ? 'reject' : 'accept', 'A/hold.png');
    await answer(second, await step(world, move));
    await after?.(world, move);
    if (rerun) await world.run();
    const packed = await world.pack();
    expect(packed.files.map(file => file.source)).toEqual(second === 'accept' ? [...ends, 'B/p2.png'].sort() : ['B/p2.png']);
    expect(packed.leftOut.map(item => [item.source, item.why])).toEqual(second === 'accept' ? [] : ends.map(source => [source, 'rejected']));
    // One folder of the release says the same.
    const one = await packageCatalogueRelease({ release: join(world.out, 'B'), dir: join(world.out, '..', 'one') });
    expect(one.files.map(file => file.source)).toEqual(second === 'accept' && ends.includes('B/hold.png') ? ['hold.png', 'p2.png'] : ['p2.png']);
  });

  it('reads in the answers each folder used to keep, and asks about two that disagree', async () => {
    const world = await changing(['A/hold.png', 'B/hold.png', 'C/hold.png', 'C/p1.png'], true);
    for (const name of ['B/hold.png', 'C/hold.png']) await world.put(name, 1);
    await world.run();
    // As the version before left it: no state, and an answers file in each folder, one of a folder that has since gone.
    const { rows } = await releaseReviewRows(join(world.out, 'A'));
    const old = (folder: string, ...decisions: ('accept' | 'reject')[]) => writeFile(join(world.out, folder, RELEASE_DECISIONS), JSON.stringify({ schema: RELEASE_DECISIONS_SCHEMA,
      decisions: decisions.map((decision, index) => ({ ...rows[0]!.answer!, decision, decidedAt: new Date(index).toISOString(), recordedOrder: index + 1 })) }));
    await rm(join(world.out, 'release-state.json'));
    await old('A', 'reject', 'accept'); await old('B', 'accept');
    expect((await world.pack()).files.map(file => file.source)).toEqual(['A/hold.png', 'B/hold.png', 'C/hold.png', 'C/p1.png']);
    await old('B', 'accept', 'reject');
    await rm(join(world.input, 'B'), { recursive: true });
    await world.run();
    const packed = await world.pack();
    expect(packed.leftOut.map(item => [item.source, item.why, item.reasons.join().includes('earlier answers')])).toEqual([['A/hold.png', 'needs-review', true], ['C/hold.png', 'needs-review', true]]);
    expect((await releaseReviewRows(join(world.out, 'A'))).rows[0]).toMatchObject({ status: 'review' });
    await writeReleaseReview(world.out);
    await answerRelease(join(world.out, 'C'), { accept: ['hold.png'] });
    expect((await world.pack()).leftOut).toEqual([]);
    // Read in once: the old files stay as they were and do not speak again.
    await answerRelease(world.out, { reject: ['A/hold.png'] });
    const saved = await readReleaseDecisions(world.out);
    expect(saved.map(item => item.recordedOrder)).toEqual(saved.map((_, index) => index + 1));
    expect((await world.pack()).leftOut.map(item => item.why)).toEqual(['rejected', 'rejected']);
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

  it('is asked for on a released photo that cuts its product off, whichever stage released it, and the photo is never held for it', () => {
    const prepared = (source: string, held: string | null, sides: string) => ({
      sourceImage: source, listingId: source, imageId: source, status: held ? 'held' as const : 'prepared' as const, complete: true, approvedForRelease: !held,
      sourceSha256: 'a'.repeat(64), outputs: held ? [] : [{ path: source, sha256: 'b'.repeat(64) }],
      exceptions: [...held ? [{ reason: held, blocking: true }] : [], ...sides ? [{ reason: `render:product-touches-photo-edge(${sides},limit=0.025)`, blocking: false }] : []],
    });
    const method = (source: string, failures: string[], execution?: unknown): MethodRunRow => ({ source, status: failures.length ? 'needs-check' : 'written', failures, execution,
      sourceSha256: 'a'.repeat(64), originalUnchanged: true, outputs: failures.length ? [] : [{ path: source + '.png', sha256: 'c'.repeat(64), verified: true }] });
    const rows = [prepared('a.jpg', null, 'bottom=0.402'), prepared('b.jpg', 'mark', 'top=0.207,right=0.503'), prepared('c.jpg', 'segmentation', 'left=0.100'), prepared('d.jpg', null, '')];
    const report = combineReleaseReport(rows, [method('b.jpg', [], { catalogueLogo: { status: 'kept-unsafe' } }), method('c.jpg', ['not-separated'])]);
    expect(report).toMatchObject({ released: 3, held: 1, logoKeptUnsafe: 1, productCutOff: 2 });
    expect(report.rows.map(row => releaseReviewMarks(row))).toEqual([['the photo cuts the product off at the bottom'],
      ['logo kept: removal unsafe; the photo cuts the product off at the top and right'], [], []]);
    expect(combineReleaseReport([rows[0]!, rows[3]!], []).exitCode).toBe(0);
    // Method's own outline stays clear of the border: what ran out of the photo was backdrop in the outline it refused.
    expect(combineReleaseReport([rows[1]!], [method('b.jpg', [], { subject: { borderContact: 0 } })]).productCutOff).toBe(0);
    expect(combineReleaseReport([rows[1]!], [method('b.jpg', [], { subject: { borderContact: 0.1 } })]).productCutOff).toBe(1);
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

  it('goes by the bytes of the original and the picture, and by name only for an answer that recorded no original', () => {
    const [a, b, shown, other] = ['a', 'b', 'c', 'd'].map(letter => letter.repeat(64)) as [string, string, string, string];
    const row = (source: string, sourceSha256: string, sha256 = shown) => ({ source, status: 'released' as const, sourceSha256, outputs: [{ path: 'x.png', sha256 }] });
    const answer = (sourceSha256: string | null): ReleaseDecision => ({ source: 'one.png', decision: 'reject', sourceSha256, pictures: [shown], decidedAt: '2026-01-01T00:00:00.000Z' });
    const known = [answer(a)], old = [answer(null)];
    expect(standingDecision(row('renamed.png', a), known)).toBe(known[0]);
    expect([row('one.png', b), row('renamed.png', a, other)].map(item => standingDecision(item, known))).toEqual(['changed', 'changed']);
    expect(standingDecision(row('two.png', b), known)).toBeNull();
    expect(standingDecision(row('one.png', b), old)).toBe(old[0]);
    expect([row('one.png', b, other), row('two.png', b)].map(item => standingDecision(item, old))).toEqual(['changed', null]);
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
    expect(await reviewCliMain(argv, {})).toBe(0);
    expect((await pack()).names).toEqual(['plain.png']);
  });

  it('leaves a rejection the page had not shown, names the photo, and applies the rest of the download', async () => {
    const { root, out, pack } = await released();
    const argv = await acceptOnReviewPage(join(out, 'review.html'), root);
    await answerRelease(out, { reject: ['plain.png'] }, new Date('2020-01-01T00:00:00.000Z'));
    const outcome = await answerRelease(out, { file: argv.at(-1)! });
    expect(outcome).toMatchObject({ recorded: ['drawn.png', 'held.png', 'soft.png'], refused: [{ source: 'plain.png', why: expect.stringContaining('--accept') }] });
    expect(await reviewCliMain(argv, {})).toBe(2);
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

  it('keeps the answers of a recursive release in one record, and carries them to a new release of the same pictures', async () => {
    const { root, out, folder, pack } = await released(true);
    expect((await answerRelease(out, { accept: [`${folder}/held.png`, 'held.png'] }))).toMatchObject({ recorded: [`${folder}/held.png`], refused: [{ source: 'held.png' }] });
    expect((await pack()).names).toEqual(['lockers/held.png', 'lockers/plain.png']);
    const other = await released();
    await copyFile(join(out, RELEASE_DECISIONS), join(other.root, 'before.json'));
// Read at the top of the release, it says nothing new.
    expect(await answerRelease(out, { file: join(other.root, 'before.json') })).toEqual({ recorded: [], refused: [] });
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
      expect(await reviewCliMain(argv, {})).toBe(0);
      // Replaying the same command changes nothing and exits 0.
      expect(await reviewCliMain(argv, {})).toBe(0);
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
