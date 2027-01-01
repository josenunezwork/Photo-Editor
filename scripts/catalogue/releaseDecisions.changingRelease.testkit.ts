import { mkdir, mkdtemp, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { packageCatalogueRelease } from './cataloguePackage';
import { answerRelease, writeReleaseReview } from './catalogueReleaseReview';
import { FIRST_OUTLINE_FOLDER } from './firstOutlineDraft';
import { hash } from './identity';
import type { MethodRunRow } from './methodRun';
import { runCatalogueRelease } from './release';

interface WriteKill { at: number; inside: boolean; done: number; through<T>(write: () => Promise<T>, half: () => Promise<unknown>): Promise<T> }
let writes: WriteKill;
const countWritesWith = (counter: WriteKill) => { writes = counter; };

const roots: string[] = [];

const picture = (shade: number, size = 24) => encodeRgba8Png({ width: size, height: size, data: new Uint8Array(size * size * 4).fill(shade) });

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

  const FLAT = ['p1.png', 'p2.png', 'p3.png', 'p5.png', 'p6.png'], TREE = ['p1.png', 'p5.png', 'A/p2.png', 'A/p6.png'];
  type World = Awaited<ReturnType<typeof changing>>;
  const reject = async ({ run, out }: World, ...sources: string[]) => { await run(); await writeReleaseReview(out); await answerRelease(out, { reject: sources }); };
  interface Stopped { name: string; photos: string[]; before?: (world: World) => Promise<void>; packaged: string[]; leftOut: string[][] }
  const STOPPED_WRITES = ([
    { name: 'the first run, flat', photos: FLAT, packaged: FLAT, leftOut: [] },
    { name: 'the first run, recursive', photos: TREE, packaged: TREE, leftOut: [] },
    { name: 'a rejected photo swapping names with another and a third replaced, flat', photos: FLAT, packaged: ['p3.png', 'p5.png', 'p6.png'],
      leftOut: [['p1.png', 'picture-changed'], ['p2.png', 'rejected']], before: async world => {
        await reject(world, 'p1.png');
        await rename(join(world.input, 'p1.png'), join(world.input, 'x'));
        await rename(join(world.input, 'p2.png'), join(world.input, 'p1.png'));
        await rename(join(world.input, 'x'), join(world.input, 'p2.png'));
        await world.put('p3.png', 103);
        world.set.logo = 2;
      } },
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
    ...(item.photos === FLAT || !item.before ? [{ ...item, inside: true, where: 'inside' }] : [])]);
  const STOPPED_AFTER = STOPPED_WRITES.filter(row => !row.inside);
  const STOPPED_INSIDE = STOPPED_WRITES.filter(row => row.inside);

  const testStoppedWrites = (rows: typeof STOPPED_WRITES) => it.each(rows)(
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
    expect(packageable).toEqual(inside ? [at - 1] : [at - 2, at - 1]);
  }, 120_000);

export { countWritesWith, roots, picture, changing, FLAT, TREE, reject, STOPPED_WRITES, STOPPED_AFTER, STOPPED_INSIDE, testStoppedWrites };
export type { World };
