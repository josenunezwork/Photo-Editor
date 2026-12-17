import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';
import type { NativeAdjustmentWebglCase } from '@/test/generalImageNativeAdjustmentWebglFixture';

const evidenceDirectory = process.env.GIA_NATIVE_GL_EVIDENCE_DIR ?? join(tmpdir(), 'gia-private-stage-negative-webgl-20261102');
const sourceRevision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

describe('General Image native adjustment actual WebGL qualification', () => {
  it.each<NativeAdjustmentWebglCase>(['ordered-original', 'accepted-current', 'mixed-capacity', 'private-replacement', 'wrong-dimension-collision'])('renders and checks %s using the actual native compositor', async scenario => {
    const { browser, url, close } = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage(); await page.goto(url);
      const receipt = await page.evaluate(async scenario => {
        const fixture = await (0, eval)('import("/src/test/generalImageNativeAdjustmentWebglFixture.ts")') as typeof import('@/test/generalImageNativeAdjustmentWebglFixture');
        return fixture.qualifyNativeAdjustmentWebgl(scenario);
      }, scenario);
      await mkdir(evidenceDirectory, { recursive: true });
      for (const image of receipt.images) await writeFile(`${evidenceDirectory}/${scenario}-${image.label}.png`, Buffer.from(image.pngBase64, 'base64'));
      for (const raw of receipt.rawSnapshots) await writeFile(`${evidenceDirectory}/${scenario}-${raw.label}.bin`, Buffer.from(raw.dataBase64, 'base64'));
      await writeFile(`${evidenceDirectory}/${scenario}.json`, JSON.stringify({ source: sourceRevision, observedAt: new Date().toISOString(), ...receipt, rawSnapshots: receipt.rawSnapshots.map(({ dataBase64: _dataBase64, ...raw }) => raw), images: receipt.images.map(({ pngBase64: _pngBase64, ...image }) => image) }, null, 2));
      expect(receipt.failures).toEqual([]);
      expect(receipt.textures.live).toBe(0);
      expect(receipt.checks.length).toBeGreaterThan(4);
    } finally { await close(); }
  }, 90_000);
});
