import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { summarizeCatalogueSetMetrics, type CatalogueSetRowMetrics } from '@/lib/automation/generalImage/catalogueSetSummary';
import { deltaE2000Lab } from '@/lib/marketplace/color';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { Options } from './args';
import type { MethodRunOptions, MethodRunRow } from './methodRun';
import { auditCatalogueSet } from './auditSet';
import { hash } from './identity';
import { runCatalogueRelease } from './release';
import { auditReleaseDrift, formatReleaseDriftTable, hasReleaseDrift, parseReleaseDriftArgs, RELEASE_DRIFT_FLOORS, runReleaseDriftCommand } from './catalogueReleaseDrift';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

type Rgb = readonly [number, number, number];
const SIZE = 512;
/** A flat backdrop with one product rectangle; `top` is its top (and bottom) margin in pixels. Restated from auditSet.test.ts. */
function photo(size: number, bg: Rgb, fg: Rgb, top = Math.round(size * 0.1)) {
  const data = new Uint8Array(size * size * 4);
  const left = Math.round(size * 0.3);
  const right = size - left;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const inside = x >= left && x < right && y >= top && y < size - top;
    const c = inside ? fg : bg;
    const p = (y * size + x) * 4;
    data[p] = c[0]; data[p + 1] = c[1]; data[p + 2] = c[2]; data[p + 3] = 255;
  }
  return encodeRgba8Png({ width: size, height: size, data });
}

const WHITE: Rgb = [255, 255, 255];
const WARM: Rgb = [0xf4, 0xf2, 0xee];
const FG: readonly Rgb[] = [[40, 90, 160], [180, 60, 50], [60, 140, 70], [200, 150, 30], [120, 50, 140]];
interface Plan { route: 'prepare' | 'method'; margin: number; bg?: Rgb }
const image = (name: string, plan: Plan) =>
  photo(SIZE, plan.bg ?? WHITE, FG[[...name].reduce((sum, c) => sum + c.charCodeAt(0), 0) % FG.length]!, Math.round(SIZE * plan.margin));

/** Stub ports that write real PNG outputs (and Method's `.gimpshop`) with their true sha256, as a release would. */
function ports(plans: Record<string, Plan>) {
  return {
    prepare: async (options: Options) => {
      const { listings } = JSON.parse(await readFile(options.listings, 'utf8')) as { listings: { id: string; images: { path: string }[] }[] };
      await mkdir(options.out, { recursive: true });
      return Promise.all(listings.map(async listing => {
        const source = listing.images[0]!.path;
        const plan = plans[source]!;
        const base = { sourceImage: source, listingId: listing.id, imageId: source, complete: true, sourceSha256: 'a'.repeat(64) };
        if (plan.route !== 'prepare') return { ...base, status: 'held' as const, approvedForRelease: false, outputs: [], exceptions: [{ reason: 'segmentation', blocking: true }] };
        const bytes = image(source, plan);
        const path = source.replace(/\.[^.]+$/u, '') + '.png';
        await writeFile(join(options.out, path), bytes);
        return { ...base, status: 'prepared' as const, approvedForRelease: true, outputs: [{ path, sha256: hash(bytes) }], exceptions: [] };
      }));
    },
    method: async (options: MethodRunOptions): Promise<MethodRunRow[]> => {
      await mkdir(options.out, { recursive: true });
      return Promise.all((options.sources ?? []).map(async source => {
        const stem = source.replace(/\.[^.]+$/u, '') + '-result';
        const png = image(source, plans[source]!);
        const doc = new TextEncoder().encode('{"gimpshop":"' + source + '"}');
        await writeFile(join(options.out, stem + '.png'), png);
        await writeFile(join(options.out, stem + '.gimpshop'), doc);
        return { source, status: 'written' as const, failures: [], sourceSha256: 'a'.repeat(64), originalUnchanged: true,
          outputs: [{ path: stem + '.png', sha256: hash(png), verified: true as const }, { path: stem + '.gimpshop', sha256: hash(doc), verified: true as const }] };
      }));
    },
  };
}

async function temp() {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/release-drift-test-')); roots.push(root);
  return root;
}

async function release(plans: Record<string, Plan>) {
  const root = await temp();
  const input = join(root, 'input'); await mkdir(input);
  for (const name of Object.keys(plans)) await writeFile(join(input, name), name);
  const out = join(root, 'release');
  await runCatalogueRelease({ input, out, jobs: 1, concurrency: 1 }, ports(plans));
  return { root, input, out };
}

function eight(prepareMargin: number, methodMargin: number): Record<string, Plan> {
  const plans: Record<string, Plan> = {};
  for (let i = 0; i < 4; i++) plans[`p${i}.jpg`] = { route: 'prepare', margin: prepareMargin };
  for (let i = 0; i < 4; i++) plans[`m${i}.jpg`] = { route: 'method', margin: methodMargin };
  return plans;
}

const splitMetrics = (result: Awaited<ReturnType<typeof auditReleaseDrift>>) => result.routeSplit?.splits.map(split => `${split.metric}:${split.routes.join('/')}`) ?? [];

describe('release drift', () => {
  it('finds the Prepare/Method margin split the per-row test cannot see', async () => {
    const { root, out } = await release(eight(0.10, 0.20));
    const result = await auditReleaseDrift({ release: out });
    expect(result).toMatchObject({ schema: 'catalogue-release-drift-v1', localOnly: true, providerRequests: 0, providerSpend: 0,
      images: 8, measured: 8, byRoute: { prepare: 4, method: 4, outline: 0 } });
    expect(result.rows.some(row => row.path.endsWith('.gimpshop'))).toBe(false);
    expect(result.rows.flatMap(row => row.flags)).toEqual([]);
    expect(splitMetrics(result)).toEqual(expect.arrayContaining(['margin-top:prepare/method', 'margin-bottom:prepare/method']));
    expect(splitMetrics(result).some(metric => metric.startsWith('backdrop'))).toBe(false);
    expect(formatReleaseDriftTable(result)).toMatch(/margin-top: prepare vs method 0\.1\d\d vs 0\.(19|20)\d/u);

    // Main's set auditor over the same eight images: no margin or backdrop flag (pinned on main and the branch).
    const flat = join(root, 'flat'); await mkdir(flat);
    for (const row of result.rows) await copyFile(join(out, row.path), join(flat, row.route + '-' + basename(row.path)));
    const audit = await auditCatalogueSet({ input: flat });
    expect(audit.measured).toBe(8);
    expect(audit.setSummary.rows.flatMap(row => row.flags.map(flag => flag.metric)).filter(metric => metric.startsWith('margin-') || metric === 'backdrop-de00')).toEqual([]);
  });

  it('reports no split and no flag when both routes frame alike', async () => {
    const result = await auditReleaseDrift({ release: (await release(eight(0.15, 0.15))).out });
    expect(result.measured).toBe(8);
    expect(result.routeSplit?.splits).toEqual([]);
    expect(result.rows.flatMap(row => row.flags)).toEqual([]);
    expect(result.look?.backdrop).toMatchObject({ drift: false });
  });

  it('lists a changed image as output-changed without measuring it, and a changed .gimpshop while still measuring', async () => {
    const plans = { ...eight(0.15, 0.15), 'm4.jpg': { route: 'method' as const, margin: 0.15 } };
    const { out } = await release(plans);
    await writeFile(join(out, 'method/m4-result.png'), image('m4.jpg', { route: 'method', margin: 0.3 }));
    await writeFile(join(out, 'method/m0-result.gimpshop'), 'edited');
    const result = await auditReleaseDrift({ release: out });
    expect(result).toMatchObject({ images: 9, measured: 8 });
    expect(result.unreadable).toEqual([{ path: 'method/m4-result.png', route: 'method', reason: 'output-changed' }]);
    expect(result.sidecarsChanged).toEqual([{ path: 'method/m0-result.gimpshop', route: 'method' }]);
    expect(result.rows.map(row => row.path)).toContain('method/m0-result.png');
  });

  it('compares the set backdrop with the Look and splits a warm Method backdrop from white Prepare outputs', async () => {
    const plans: Record<string, Plan> = {};
    for (let i = 0; i < 3; i++) plans[`p${i}.jpg`] = { route: 'prepare', margin: 0.15 };
    for (let i = 0; i < 5; i++) plans[`m${i}.jpg`] = { route: 'method', margin: 0.15, bg: WARM };
    const result = await auditReleaseDrift({ release: (await release(plans)).out });
    expect(result.look).toMatchObject({ background: '#ffffff', backdrop: { set: '#f4f2ee', drift: true } });
    expect(splitMetrics(result)).toContain('backdrop-de00:prepare/method');
    expect(formatReleaseDriftTable(result)).toMatch(/Backdrop vs Look: set #f4f2ee vs #ffffff, dE00 [\d.]+ \(DRIFT/u);
  });

  it('has no split section for a single-route release', async () => {
    const plans: Record<string, Plan> = {};
    for (let i = 0; i < 4; i++) plans[`p${i}.jpg`] = { route: 'prepare', margin: 0.1 + i * 0.01 };
    const result = await auditReleaseDrift({ release: (await release(plans)).out });
    expect(result.measured).toBe(4);
    expect(result.routeSplit).toBeNull();
    expect(formatReleaseDriftTable(result)).not.toContain('Route split');
  });

  it('treats a recursive release as one set, naming rows by folder', async () => {
    const root = await temp();
    const input = join(root, 'input');
    const plans: Record<string, Plan> = {};
    for (const [folder, names] of [['a', ['ap0.jpg', 'ap1.jpg', 'am0.jpg']], ['b', ['bp0.jpg', 'bm0.jpg', 'bm1.jpg']]] as const) {
      await mkdir(join(input, folder), { recursive: true });
      for (const name of names) {
        await writeFile(join(input, folder, name), name);
        plans[name] = { route: name[1] === 'p' ? 'prepare' : 'method', margin: name[1] === 'p' ? 0.1 : 0.2 };
      }
    }
    const out = join(root, 'release');
    await runCatalogueRelease({ input, out, jobs: 1, concurrency: 1, recursive: true }, ports(plans));
    const result = await auditReleaseDrift({ release: out });
    expect(result.folders).toEqual(['a', 'b']);
    expect(result.measured).toBe(6);
    expect(result.rows.map(row => row.path).sort()).toEqual(['a/method/am0-result.png', 'a/prepared/ap0.png', 'a/prepared/ap1.png',
      'b/method/bm0-result.png', 'b/method/bm1-result.png', 'b/prepared/bp0.png']);
    expect(splitMetrics(result)).toContain('margin-top:prepare/method');
  });

  it('refuses a report path that escapes the release folder', async () => {
    const { root, out } = await release(eight(0.15, 0.15));
    await writeFile(join(root, 'escape.png'), image('x', { route: 'method', margin: 0.15 }));
    const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8')) as { rows: { route: string | null; outputs: { path: string }[] }[] };
    report.rows.find(row => row.route === 'method')!.outputs[0]!.path = '../escape.png';
    await writeFile(join(out, 'report.json'), JSON.stringify(report));
    await expect(auditReleaseDrift({ release: out })).rejects.toThrow('escapes the release folder');
  });

  it('writes release-drift.json only to a separate --out', async () => {
    const { root, input, out } = await release(eight(0.15, 0.15));
    const before = await readdir(out);
    await auditReleaseDrift({ release: out });
    expect(await readdir(out)).toEqual(before);
    await expect(auditReleaseDrift({ release: out, out: join(out, 'drift') })).rejects.toThrow('separate');
    await expect(auditReleaseDrift({ release: out, out: join(input, 'drift') })).rejects.toThrow('separate');
    const receipts = join(root, 'receipts');
    const result = await auditReleaseDrift({ release: out, out: receipts });
    expect(JSON.parse(await readFile(join(receipts, 'release-drift.json'), 'utf8'))).toEqual(JSON.parse(JSON.stringify(result)));
    const lines: { out: string[]; err: string[] } = { out: [], err: [] };
    const code = await runReleaseDriftCommand(['--', '--release', out], { out: line => lines.out.push(line), err: line => lines.err.push(line) });
    expect(code).toBe(0);
    expect(JSON.parse(lines.out.join('\n'))).toMatchObject({ schema: 'catalogue-release-drift-v1', measured: 8 });
    expect(lines.err.join('\n')).toContain('Release drift: 8 of 8 image outputs measured');
    for (const flag of ['--help', '-h']) {
      const help: { out: string[]; err: string[] } = { out: [], err: [] };
      const helpCode = await runReleaseDriftCommand([flag], { out: line => help.out.push(line), err: line => help.err.push(line) });
      expect(helpCode).toBe(0);
      expect(help.out.join('\n')).toContain('npm run catalogue:drift -- --release DIR [--out DIR]');
      expect(help.out.join('\n')).toContain('--fail-on-drift');
      expect(help.err).toEqual([]);
    }
    expect(parseReleaseDriftArgs(['--release', 'dir'])).toEqual({ release: 'dir' });
    expect(parseReleaseDriftArgs(['--release', 'dir', '--fail-on-drift'])).toEqual({ release: 'dir', failOnDrift: true });
    expect(parseReleaseDriftArgs(['--fail-on-drift', '--release', 'dir', '--out', 'r'])).toEqual({ release: 'dir', out: 'r', failOnDrift: true });
    expect(() => parseReleaseDriftArgs(['--release'])).toThrow();
    expect(() => parseReleaseDriftArgs(['--out', 'x'])).toThrow('--release is required');
    expect(() => parseReleaseDriftArgs(['--release', 'dir', '--out', '--fail-on-drift'])).toThrow('--out needs a value');
    expect(() => parseReleaseDriftArgs(['--release', 'dir', '--fail-on-drift', '--fail-on-drift'])).toThrow('--fail-on-drift given twice');
  });

  it('keeps exit 0 by default on drift and exits 2 only when --fail-on-drift is passed', async () => {
    const capture = async (args: readonly string[]) => {
      const out: string[] = [];
      const err: string[] = [];
      const code = await runReleaseDriftCommand(args, { out: line => out.push(line), err: line => err.push(line) });
      return { code, json: JSON.parse(out.join('\n')), err: err.join('\n') };
    };

    // Clean multi-route release: exit 0 with and without --fail-on-drift.
    const clean = await release(eight(0.15, 0.15));
    expect((await capture(['--release', clean.out])).code).toBe(0);
    expect((await capture(['--release', clean.out, '--fail-on-drift'])).code).toBe(0);

    // Clean single-route release (carries informational notes): exit 0 with --fail-on-drift.
    const singlePlans: Record<string, Plan> = {};
    for (let i = 0; i < 4; i++) singlePlans[`p${i}.jpg`] = { route: 'prepare', margin: 0.15 };
    const single = await release(singlePlans);
    const singleRun = await capture(['--release', single.out, '--fail-on-drift']);
    expect(singleRun.code).toBe(0);
    expect(singleRun.json.notes.length).toBeGreaterThan(0);

    // Route split: exit 0 without flag, exit 2 with --fail-on-drift, same JSON shape.
    const split = await release(eight(0.10, 0.20));
    const splitDefault = await capture(['--release', split.out]);
    const splitFail = await capture(['--release', split.out, '--fail-on-drift']);
    expect(splitDefault.code).toBe(0);
    expect(splitFail.code).toBe(2);
    expect({ ...splitFail.json, seconds: 0 }).toEqual({ ...splitDefault.json, seconds: 0 });

    // Backdrop drift against Look: exit 0 without flag, exit 2 with --fail-on-drift.
    const warmPlans: Record<string, Plan> = {};
    for (let i = 0; i < 4; i++) warmPlans[`m${i}.jpg`] = { route: 'method', margin: 0.15, bg: WARM };
    const warm = await release(warmPlans);
    expect((await capture(['--release', warm.out])).code).toBe(0);
    expect((await capture(['--release', warm.out, '--fail-on-drift'])).code).toBe(2);

    // Per-row outlier flag (single route, no route split, matching backdrop): exit 2 with --fail-on-drift.
    const outlierPlans: Record<string, Plan> = {};
    for (let i = 0; i < 5; i++) outlierPlans[`p${i}.jpg`] = { route: 'prepare', margin: 0.15 };
    outlierPlans['p5.jpg'] = { route: 'prepare', margin: 0.30 };
    const outlier = await release(outlierPlans);
    const outlierRun = await capture(['--release', outlier.out, '--fail-on-drift']);
    expect(outlierRun.json.routeSplit).toBeNull();
    expect(outlierRun.json.look.backdrop.drift).toBe(false);
    expect(outlierRun.code).toBe(2);

    // Output-changed image on an otherwise clean release: exit 2 with --fail-on-drift.
    const changedImg = await release(eight(0.15, 0.15));
    await writeFile(join(changedImg.out, 'method/m0-result.png'), image('m0.jpg', { route: 'method', margin: 0.15, bg: WARM }));
    expect((await capture(['--release', changedImg.out])).code).toBe(0);
    expect((await capture(['--release', changedImg.out, '--fail-on-drift'])).code).toBe(2);

    // Changed .gimpshop sidecar on an otherwise clean release: exit 2 with --fail-on-drift.
    const changedSidecar = await release(eight(0.15, 0.15));
    await writeFile(join(changedSidecar.out, 'method/m0-result.gimpshop'), 'edited');
    expect((await capture(['--release', changedSidecar.out])).code).toBe(0);
    expect((await capture(['--release', changedSidecar.out, '--fail-on-drift'])).code).toBe(2);
    expect(hasReleaseDrift(await auditReleaseDrift({ release: clean.out }))).toBe(false);
    expect(hasReleaseDrift(await auditReleaseDrift({ release: changedSidecar.out }))).toBe(true);
  });
});

describe('restated floors', () => {
  const row = (id: string, margin: number, groundlineY: number, backdropLab: readonly [number, number, number]): CatalogueSetRowMetrics => ({
    photoId: id, width: 512, height: 512, backdropRgb: [255, 255, 255], backdropLab, backdropPlain: true, subjectBox: null,
    margins: { left: 0.3, top: margin, right: 0.3, bottom: 0.2 }, groundlineY,
    shadow: { style: 'unknown', opacity: null, directionDeg: null, coverage: null },
  });
  const peers = (outlier: CatalogueSetRowMetrics) => [0, 1, 2, 3, 4].map(i => row(`peer${i}`, 0.2, 0.8, [95, 0, 0])).concat(outlier);
  const flagged = (rows: CatalogueSetRowMetrics[], metric: string) => summarizeCatalogueSetMetrics(rows).rows[5]!.flags.some(flag => flag.metric === metric);

  it('agree with summarizeCatalogueSetMetrics flags on a table of values (zero spread, so the floor is the limit)', () => {
    for (const delta of [0.01, 0.025, 0.029, 0.031, 0.04, 0.08]) {
      expect(flagged(peers(row('x', 0.2 + delta, 0.8, [95, 0, 0])), 'margin-top'), `margin ${delta}`).toBe(delta > RELEASE_DRIFT_FLOORS.margin);
      expect(flagged(peers(row('x', 0.2, 0.8 - delta, [95, 0, 0])), 'groundline-y'), `groundline ${delta}`).toBe(delta > RELEASE_DRIFT_FLOORS.groundline);
    }
    for (const dl of [0.5, 1.5, 2.5, 3, 3.5, 4, 5, 8]) {
      const de = deltaE2000Lab({ l: 95, a: 0, b: 0 }, { l: 95 - dl, a: 0, b: 0 });
      expect(flagged(peers(row('x', 0.2, 0.8, [95 - dl, 0, 0])), 'backdrop-de00'), `backdrop dE ${de}`).toBe(de > RELEASE_DRIFT_FLOORS.backdropDe00);
    }
  });
});
