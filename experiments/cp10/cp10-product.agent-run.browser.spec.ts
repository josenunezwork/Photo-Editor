import { mkdir, writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { NativeProductScenario } from './nativeProductQualification';

const sizes = [[2000, 1500], [4000, 3000], [6000, 4000]] as const;
for (const fallback of [false, true]) for (const [width, height] of sizes) {
  test(`CP10 product pointwise ${width}x${height} RGBA8=${fallback}`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto('/');
    const scenario: NativeProductScenario = { width, height, fallback, cycles: process.env.CP10_LIFECYCLE_20 === '1' ? 20 : 0 };
    const receipt = await page.evaluate(async scenario => {
      const { qualifyNativeProduct } = await (0, eval)('import("/experiments/cp10/nativeProductQualification.ts")') as typeof import('./nativeProductQualification');
      return qualifyNativeProduct(scenario);
    }, scenario);
    await mkdir('/private/tmp/cp10-evidence/product', { recursive: true });
    await writeFile(`/private/tmp/cp10-evidence/product/${width}x${height}-${fallback ? 'rgba8' : 'rgba16f'}-cycles${scenario.cycles}.json`, `${JSON.stringify({ observedAt: new Date().toISOString(), receipt }, null, 2)}\n`);
    if (width * height <= 3_000_000 || process.env.CP10_REQUIRE_SCALE === '1') expect(receipt.code).toBe('qualified');
    if (receipt.code === 'refused') { expect(receipt.historyCount).toBe(0); expect(receipt.sourceUnchanged).toBe(true); }
    if (process.env.CP10_REQUIRE_STREAMING === '1' && receipt.code === 'qualified') {
      expect(receipt.nativeReadCancellation).toBe('refused');
      for (const [phase, values] of Object.entries(receipt.observation.phases)) if (['admission', 'prepare', 'keep'].includes(phase)) expect(values.maxReadBytes).toBeLessThanOrEqual(256 * 256 * (fallback ? 4 : 16));
    }
    if (process.env.CP10_REQUIRE_PROGRESSIVE === '1' && receipt.code === 'qualified') expect(receipt.progressive.length).toBeGreaterThanOrEqual(2);
  });
}
