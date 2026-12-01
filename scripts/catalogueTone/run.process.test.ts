import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { describe, it, expect } from 'vitest';
import { PNG } from 'pngjs';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { parseGimpshopProject } from '@/lib/project/gimpshop';
import { decodeSource } from '../marketplaceBatch/decode';
import { parseTonePolicy, planToneCorrection } from '@/lib/automation/agent/creativePartner/tonePolicy';
import { startRenderer } from './browser';
import { runCatalogueTone } from './run';

const policy = parseTonePolicy({ allowed: { exposure: true, contrast: false, whiteBalance: false, shadowsHighlights: false, vibrance: false }, caps: { exposure: 300, contrast: 0, whiteBalance: 0, shadowsHighlights: 0, vibrance: 0 }, target: { exposure: 0.2, whiteBalance: 'keep-cast' }, holdIfUncertain: true })!;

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
      for (const ext of ['png', 'gimpshop']) {
        const name = `${source}.${ext}`;
        expect(await readFile(join(after, name))).toEqual(await readFile(join(before, name)));
      }
    }
    for (let i = 0; i < 4; i++) {
      expect(await readFile(join(after, `alias-${i}.png.gimpshop`))).toEqual(await readFile(join(before, 'bright.png.gimpshop')));
    }
  } finally { await renderer.close(); await rm(root, { recursive: true, force: true }); }
}, 120_000);

describe('catalogue tone', () => {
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
      for (const name of ['good.png.png', 'good.png.gimpshop']) expect(await readFile(join(first, name))).toEqual(await readFile(join(second, name)));
      const manifest = JSON.parse(strFromU8(unzipSync(await readFile(join(first, 'good.png.gimpshop')))['manifest.json']!));
      expect(manifest.layers[0].effects[0].type).toBe('exposure');
      const bytes = await readFile(join(first, 'good.png.gimpshop'));
      const reopened = await parseGimpshopProject(new File([bytes], 'project.gimpshop'));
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
  }, 120_000);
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
}, 120_000);
