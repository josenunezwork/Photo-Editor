import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { describe, it, expect } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { parseGimpshopProject } from '@/lib/project/gimpshop';
import { decodeSource } from '../marketplaceBatch/decode';
import { parseTonePolicy } from '@/lib/automation/agent/creativePartner/tonePolicy';
import { startRenderer } from './browser';
import { runCatalogueTone } from './run';

const policy = parseTonePolicy({ allowed: { exposure: true, contrast: false, whiteBalance: false, shadowsHighlights: false, vibrance: false }, caps: { exposure: 300, contrast: 0, whiteBalance: 0, shadowsHighlights: 0, vibrance: 0 }, target: { exposure: 0.2, whiteBalance: 'keep-cast' }, holdIfUncertain: true })!;
describe('catalogue tone', () => {
  it('renders native effects, retains editable source, continues after errors, and repeats output bytes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'catalogue-tone-')); const input = join(root, 'input'); await mkdir(input);
    const rgba = new Uint8Array(32 * 32 * 4); for (let i = 0; i < rgba.length; i += 4) { rgba[i] = 90; rgba[i + 1] = 90; rgba[i + 2] = 90; rgba[i + 3] = 255; }
    await writeFile(join(input, 'good.png'), encodeRgba8Png({ width: 32, height: 32, data: rgba }));
    await writeFile(join(input, 'bad.png'), 'not an image');
    const renderer = await startRenderer();
    try {
      const first = join(root, 'first'), second = join(root, 'second');
      const options = { input, out: first, policy, cohere: false, assumeSrgb: true };
      const summary = await runCatalogueTone(options, renderer);
      expect([summary.count, summary.succeeded, summary.failed]).toEqual([2, 1, 1]);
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
      const uncertain = { ...policy, allowed: { ...policy.allowed, whiteBalance: true }, target: { ...policy.target, whiteBalance: 'neutral' as const, backdrop: { region: { x: 0, y: 0, width: 0.01, height: 0.01 }, target: [1, 1, 1] as const } } };
      const held = await runCatalogueTone({ ...options, out: join(root, 'held'), policy: uncertain }, renderer);
      expect(held.held).toBe(1);
      const changed = { ...renderer, async render(...args: Parameters<typeof renderer.render>) { const result = await renderer.render(...args); if (!args[2]) await writeFile(join(input, 'good.png'), 'changed'); return result; } };
      const drift = await runCatalogueTone({ ...options, out: join(root, 'drift') }, changed);
      expect(drift.failed).toBe(2);
      expect((drift.results[1] as { error: string }).error).toContain('changed after analysis');
    } finally { await renderer.close(); await rm(root, { recursive: true, force: true }); }
  }, 120_000);
});
