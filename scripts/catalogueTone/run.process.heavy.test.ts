import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { unzipSync, strFromU8 } from 'fflate';
import { describe, it, expect } from 'vitest';
import { PNG } from 'pngjs';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { parseGimpshopProject } from '@/lib/project/gimpshop';
import { PROJECT_FILE_EXTENSION } from '@/lib/project/projectFileKinds';
import { decodeSource } from '../marketplaceBatch/decode';
import { parseTonePolicy, planToneCorrection } from '@/lib/automation/agent/creativePartner/tonePolicy';
import { startRenderer } from './browser';
import { runCatalogueTone } from './run';

const policy = parseTonePolicy({ allowed: { exposure: true, contrast: false, whiteBalance: false, shadowsHighlights: false, vibrance: false }, caps: { exposure: 300, contrast: 0, whiteBalance: 0, shadowsHighlights: 0, vibrance: 0 }, target: { exposure: 0.2, whiteBalance: 'keep-cast' }, holdIfUncertain: true })!;

const exec = promisify(execFile);
async function runToneCli(args: string[]) {
  try {
    const result = await exec(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogueTone/cli.ts', ...args], { timeout: 30_000 });
    return { ...result, code: 0 };
  } catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string };
    if (typeof failure.code !== 'number' || failure.stdout === undefined || failure.stderr === undefined) throw error;
    return { stdout: failure.stdout, stderr: failure.stderr, code: failure.code };
  }
}

it('coheres by decoded capture and retains a separate editable result for each requested row', async () => {
  const root = await mkdtemp(join(tmpdir(), 'catalogue-tone-captures-')), input = join(root, 'input');
  await mkdir(input);
  const renderer = await startRenderer();
  try {
    for (const [name, gray] of [['dim', 105], ['middle', 125], ['bright', 145]] as const) {
      const rgba = new Uint8Array(32 * 32 * 4);
      for (let i = 0; i < rgba.length; i += 4) rgba.set([gray, gray, gray, 255], i);
      await writeFile(join(input, `${name}.png`), encodeRgba8Png({ width: 32, height: 32, data: rgba }));
    }
    const before = join(root, 'before'), after = join(root, 'after'), options = { input, policy, cohere: true, assumeSrgb: true };
    const baseline = await runCatalogueTone({ ...options, out: before }, renderer);
    const bright = await readFile(join(input, 'bright.png'));
    const reencoded = PNG.sync.write(PNG.sync.read(bright), { deflateLevel: 0 });
    expect(reencoded.equals(bright)).toBe(false);
    for (let i = 0; i < 4; i++) await writeFile(join(input, `alias-${i}.png`), reencoded);
    const repeated = await runCatalogueTone({ ...options, out: after }, renderer);
    expect(repeated.policy).toEqual(baseline.policy);
    expect(repeated.toneReferences).toEqual({ rowCount: 7, captureCount: 3, comparablePeerCount: 3 });
    expect(repeated.succeeded + repeated.held).toBe(7);
    for (const source of ['dim.png', 'middle.png', 'bright.png']) {
      for (const ext of ['.png', PROJECT_FILE_EXTENSION]) {
        const name = source + ext;
        expect(await readFile(join(after, name))).toEqual(await readFile(join(before, name)));
      }
    }
    for (let i = 0; i < 4; i++) {
      expect(await readFile(join(after, `alias-${i}.png${PROJECT_FILE_EXTENSION}`))).toEqual(await readFile(join(before, 'bright.png' + PROJECT_FILE_EXTENSION)));
    }
  } finally { await renderer.close(); await rm(root, { recursive: true, force: true }); }
}, 180_000);

describe('catalogue tone', () => {
  it('renders matching subject views and a shared paper target as independent native adjustment masks', async () => {
    const root = await mkdtemp(join(tmpdir(), 'catalogue-view-tone-'));
    const input = join(root, 'input'), out = join(root, 'out'), mapping = join(root, 'views.json');
    const width = 97, height = 95;
    const rows = [
      ['front', 'matte', 150, 207],
      ['front', 'matte', 175, 205],
      ['rear', 'matte', 82, 209],
      ['rear', 'matte', 102, 210],
      ['front', 'gloss', 137, 204],
    ] as const;
    const names = rows.map((_, i) => 'SKU_0' + (i + 1) + '.png');
    const source = (product: number, paper: number) => {
      const data = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const gray = x >= 23 && x < 74 && y >= 21 && y < 73 ? product : paper;
        data.set([gray, gray, gray, 255], (y * width + x) * 4);
      }
      return data;
    };
    const renderer = await startRenderer();
    try {
      await mkdir(input);
      for (const [index, [, , product, paper]] of rows.entries()) {
        await writeFile(join(input, names[index]!), encodeRgba8Png({ width, height, data: source(product, paper) }));
      }
      await writeFile(mapping, JSON.stringify(rows.map(([view, finish], i) => ({ path: names[i], view, finish }))));
      const sharedPaperPolicy = { ...policy, caps: { ...policy.caps, exposure: 450 },
        target: { ...policy.target, backdrop: { region: { x: 0, y: 0, width: 0.15, height: 0.15 }, target: [0.86, 0.86, 0.86] as const } } };
      const summary = await runCatalogueTone({ input, out, policy: sharedPaperPolicy, cohere: true, assumeSrgb: true, comparableViewsPath: mapping }, renderer);
      expect(summary.results.filter(row => (row as { status: string }).status === 'error')).toEqual([]);
      expect(summary).toMatchObject({ failed: 0, comparableViews: { eligiblePairs: 2, subjectCorrections: 4 } });
      const rendered = await Promise.all(names.map(async name => {
        const decoded = decodeSource(await readFile(join(out, name + '.png')));
        if (!decoded.ok) throw new Error(decoded.reason);
        return decoded.source.rgba;
      }));
      const mid = (47 * width + 48) * 4;
      const bodies = rendered.map(bytes => bytes[mid]!);
      expect(Math.abs(bodies[0]! - bodies[1]!)).toBeLessThanOrEqual(2);
      expect(Math.abs(bodies[2]! - bodies[3]!)).toBeLessThanOrEqual(2);
      expect(bodies[0]! - bodies[2]!).toBeGreaterThan(50);
      expect(bodies[4]).toBe(137);
      expect(Math.max(...rendered.map(bytes => bytes[0]!)) - Math.min(...rendered.map(bytes => bytes[0]!))).toBeLessThanOrEqual(2);
      const archive = await parseGimpshopProject(new File([await readFile(join(out, names[4] + PROJECT_FILE_EXTENSION))], 'singleton' + PROJECT_FILE_EXTENSION));
      expect(archive.manifest.layers.map(layer => layer.id)).toEqual(['source', 'backdrop']);
      const mask = decodeSource(archive.files[archive.manifest.layers[1]!.maskAsset!]!);
      if (!mask.ok) throw new Error(mask.reason);
      const original = source(137, 204);
      expect(mask.source.rgba[mid]).toBe(0);
      expect(mask.source.rgba[0]).toBe(255);
      expect(rendered[4]!.filter((_, i) => mask.source.rgba[i - i % 4] === 0 || i % 4 === 3))
        .toEqual(original.filter((_, i) => mask.source.rgba[i - i % 4] === 0 || i % 4 === 3));

      const originals = await Promise.all(names.map(name => readFile(join(input, name))));
      const labels = rows.map(([view, finish], i) => ({ path: names[i], view, finish,
        ...(i !== 4 ? { sourceSha256: createHash('sha256').update(originals[i]!).digest('hex') } : {}),
      }));
      await writeFile(join(input, names[0]!), originals[2]!);
      await writeFile(join(input, 'SKU_06.png'), originals[1]!);
      await writeFile(join(input, 'SKU_07.png'), originals[2]!);
      await writeFile(join(input, 'SKU_08.png'), originals[3]!);
      await writeFile(join(input, 'SKU_09.png'), originals[2]!);
      await writeFile(mapping, JSON.stringify({ schema: 'catalogue-comparable-views-v1', labels: [
        ...labels,
        { ...labels[1], path: 'SKU_06.png' },
        { ...labels[2], path: 'SKU_07.png', sourceSha256: '0'.repeat(64) },
        { ...labels[3], path: 'SKU_08.png', sourceSha256: 'tampered' },
      ] }));
      const boundOut = join(root, 'bound');
      const options = { input, out: boundOut, policy: sharedPaperPolicy, cohere: true, assumeSrgb: true, comparableViewsPath: mapping };
      const bound = await runCatalogueTone(options, renderer);
      expect(bound).toMatchObject({ failed: 0, comparableViews: { eligiblePairs: 1, subjectCorrections: 2 } });
      const bySource = new Map(bound.results.map(row => {
        const report = row as { source: string; comparableViewApproval?: { status: string }; regionalOperations: { id: string }[] };
        return [report.source, report];
      }));
      expect([...bySource.values()].map(row => row.comparableViewApproval?.status)).toEqual([
        'source-mismatch', 'verified', 'verified', 'verified', 'missing-digest', 'verified', 'source-mismatch', 'invalid-digest', undefined,
      ]);
      for (const index of [0, 1, 4, 5, 6, 7, 8]) {
        const name = 'SKU_0' + (index + 1) + '.png';
        expect(bySource.get(name)?.regionalOperations.map(operation => operation.id)).not.toContain('subject');
        const decoded = decodeSource(await readFile(join(boundOut, name + '.png')));
        const input = decodeSource(await readFile(join(options.input, name)));
        expect(decoded.ok && decoded.source.rgba[mid]).toEqual(input.ok && input.source.rgba[mid]);
      }
      for (const name of names.slice(2, 4)) {
        expect(await readFile(join(boundOut, name + '.png'))).toEqual(await readFile(join(out, name + '.png')));
      }

      let replaced = false;
      const changingRenderer = { ...renderer, async render(...args: Parameters<typeof renderer.render>) {
        const result = await renderer.render(...args);
        if (!replaced && !args[2] && args[0].rgba[mid] === 102) {
          replaced = true;
          await writeFile(join(input, names[3]!), originals[0]!);
        }
        return result;
      } };
      const raceOut = join(root, 'race');
      const race = await runCatalogueTone({ ...options, out: raceOut }, changingRenderer);
      expect(replaced).toBe(true);
      expect(race).toMatchObject({ failed: 1, comparableViews: { eligiblePairs: 0, subjectCorrections: 0 } });
      expect(race.results[3]).toMatchObject({ source: names[3], status: 'error',
        comparableViewApproval: { status: 'source-changed-after-analysis' } });
      await expect(readFile(join(raceOut, names[3] + '.png'))).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await renderer.close();
      await rm(root, { recursive: true, force: true });
    }
  }, 180_000);

  it('renders native effects, retains editable source, continues after errors, and repeats output bytes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'catalogue-tone-')); const input = join(root, 'input'); await mkdir(input);
    const rgba = new Uint8Array(32 * 32 * 4); for (let i = 0; i < rgba.length; i += 4) { rgba[i] = 90; rgba[i + 1] = 90; rgba[i + 2] = 90; rgba[i + 3] = 255; }
    await writeFile(join(input, 'good.png'), encodeRgba8Png({ width: 32, height: 32, data: rgba }));
    await writeFile(join(input, 'bad.png'), 'not an image');
    await writeFile(join(input, 'unsupported.webp'), 'unsupported');
    const renderer = await startRenderer();
    try {
      const first = join(root, 'first'), second = join(root, 'second');
      const options = { input, out: first, policy, cohere: false, assumeSrgb: true };
      const summary = await runCatalogueTone(options, renderer);
      expect([summary.count, summary.succeeded, summary.failed]).toEqual([3, 1, 2]);
      await runCatalogueTone({ ...options, out: second }, renderer);
      const project = 'good.png' + PROJECT_FILE_EXTENSION;
      for (const name of ['good.png.png', project]) expect(await readFile(join(first, name))).toEqual(await readFile(join(second, name)));
      const manifest = JSON.parse(strFromU8(unzipSync(await readFile(join(first, project)))['manifest.json']!));
      expect(manifest.layers[0].effects[0].type).toBe('exposure');
      const bytes = await readFile(join(first, project));
      const reopened = await parseGimpshopProject(new File([bytes], project));
      expect(reopened.document.layers[0]!.effects[0]!.type).toBe('exposure');
      const sourceAsset = reopened.manifest.layers[0]!.rasterAsset!;
      const original = decodeSource(reopened.files[sourceAsset]!);
      expect(original.ok && original.source.rgba).toEqual(rgba);
      const report = JSON.parse(await readFile(join(first, 'good.png.report.json'), 'utf8'));
      expect(report.operations[0].kind).toBe('exposure'); expect(report.after.medianLuminance).toBeGreaterThan(report.before.medianLuminance);
      await expect(runCatalogueTone(options, renderer)).rejects.toThrow();
      const uncertain = { ...policy, caps: { ...policy.caps, whiteBalance: 150 }, allowed: { ...policy.allowed, whiteBalance: true }, target: { ...policy.target, whiteBalance: 'neutral' as const, backdrop: { region: { x: 0, y: 0, width: 0.01, height: 0.01 }, target: [1, 1, 1] as const } } };
      const held = await runCatalogueTone({ ...options, out: join(root, 'held'), policy: uncertain }, renderer);
      expect(held.held).toBe(1);
      const subpixel = await renderer.render({ width: 256, height: 16, rgba: new Uint8Array(256 * 16 * 4).fill(180) }, [], false, { x: 0, y: 0, width: .001, height: 1 });
      expect(subpixel.backdropStatistics).toBeNull();
      const changed = { ...renderer, async render(...args: Parameters<typeof renderer.render>) { const result = await renderer.render(...args); if (!args[2]) await writeFile(join(input, 'good.png'), 'changed'); return result; } };
      const drift = await runCatalogueTone({ ...options, out: join(root, 'drift') }, changed);
      expect(drift.failed).toBe(3);
      expect((drift.results[1] as { error: string }).error).toContain('changed after analysis');
    } finally { await renderer.close(); await rm(root, { recursive: true, force: true }); }
  }, 180_000);
});

it('reduces warm and cool casts through native shaders within the policy cap', async () => {
  const renderer = await startRenderer();
  const policy = parseTonePolicy({ allowed: { exposure: false, contrast: false, whiteBalance: true, shadowsHighlights: false, vibrance: false }, caps: { exposure: 0, contrast: 0, whiteBalance: 150, shadowsHighlights: 0, vibrance: 0 }, target: { exposure: .2, whiteBalance: 'neutral' }, holdIfUncertain: true })!;
  try {
    for (const color of [[180, 160, 140], [140, 160, 180], [160, 180, 160], [180, 160, 180]]) {
      const rgba = new Uint8Array(32 * 32 * 4);
      for (let i = 0; i < rgba.length; i += 4) rgba.set([...color, 255], i);
      const source = { width: 32, height: 32, rgba };
      const before = await renderer.render(source, [], false);
      const plan = planToneCorrection(before.statistics, policy);
      expect(plan.held).toBe(false);
      expect(plan.operations).toHaveLength(1);
      const operation = plan.operations[0]!;
      expect(operation.kind).toBe('temperature');
      if (operation.kind === 'temperature') {
        expect(Math.abs(operation.temperaturePermille)).toBeLessThanOrEqual(150);
        expect(Math.abs(operation.tintPermille)).toBeLessThanOrEqual(150);
      }
      const after = await renderer.render(source, plan.operations, true);
      const spread = (values: readonly number[]) => (Math.max(...values) - Math.min(...values)) / (values.reduce((a, b) => a + b, 0) / values.length);
      expect(spread(after.statistics.neutralMean)).toBeLessThan(spread(before.statistics.neutralMean));
    }
  } finally { await renderer.close(); }
}, 180_000);

describe('catalogue:tone command line', () => {
  it('runs --dry-run and rejects missing --assume-srgb via CLI without starting Chromium', async () => {
    const root = await mkdtemp(join(tmpdir(), 'catalogue-tone-cli-dryrun-'));
    const input = join(root, 'input');
    const out = join(root, 'out');
    const policyPath = join(root, 'policy.json');
    try {
      await mkdir(input);
      await writeFile(join(input, 'good.png'), encodeRgba8Png({ width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).fill(100) }));
      await writeFile(join(input, 'extra.webp'), 'webp');
      await writeFile(join(input, '._hidden.jpg'), 'junk');
      await writeFile(policyPath, JSON.stringify({
        allowed: { exposure: true, contrast: false, whiteBalance: false, shadowsHighlights: false, vibrance: false },
        caps: { exposure: 300, contrast: 0, whiteBalance: 0, shadowsHighlights: 0, vibrance: 0 },
        target: { exposure: 0.2, whiteBalance: 'keep-cast' },
        holdIfUncertain: true,
      }));

      const dry = await runToneCli(['--input', input, '--policy', policyPath, '--out', out, '--assume-srgb', '--dry-run']);
      expect(dry.code, dry.stderr).toBe(0);
      expect(JSON.parse(dry.stdout)).toMatchObject({
        dryRun: true,
        count: 2,
        files: ['._hidden.jpg', 'good.png'],
        unsupportedCount: 1,
        unsupported: [{ file: 'extra.webp', extension: '.webp', reason: 'unsupported-format' }],
      });
      expect(dry.stderr).toContain('.webp');
      await expect(readFile(join(out, 'summary.json'))).rejects.toMatchObject({ code: 'ENOENT' });

      const noFlag = await runToneCli(['--input', input, '--policy', policyPath, '--out', out]);
      expect(noFlag.code).toBe(1);
      expect(noFlag.stderr).toContain('--assume-srgb');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});
