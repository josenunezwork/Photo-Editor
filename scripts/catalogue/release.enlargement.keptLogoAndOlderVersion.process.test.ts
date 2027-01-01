import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { learnBrandMarks } from '@/lib/automation/generalImage/methodBrandMarks';
import * as pixels from '@/lib/automation/generalImage/methodLocalPixels';
import { loadLegacyLocalMethodCatalog } from '@/lib/automation/generalImage/methodLocalCatalog';
import { handBuiltMethodVersion, HAND_BUILT_DEFAULTS } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { executeMethodWork } from './methodWorker';
import { runCatalogueRelease } from './release';
import { bandedPhoto, removeRoots, roots } from './release.enlargement.testFixture';

afterEach(async () => {
  vi.restoreAllMocks();
  await removeRoots();
});

describe('a product past the enlargement limit, in the less common releases', () => {
  it('keeps the logo when removing it fails only once the product fits the limit', async () => {
    const photos = [0, 1, 2].map(v => bandedPhoto(1000, 560, { withMark: true, markVariant: v }));
    const markSet = learnBrandMarks(photos.map(({ width, height, rgba }) => ({ width, height, rgba })));
    expect(markSet.templates).toHaveLength(1);
    const { definition: method } = await handBuiltMethodVersion({
      ...HAND_BUILT_DEFAULTS,
      name: 'Catalogue fallback',
      request: '',
      size: { width: 1000, height: 1000 },
      margin: 0.075,
      maxEnlargement: 1.5,
      logos: { policy: 'remove' },
    });
    const render = pixels.renderLocalBackground;
    let calls = 0, limitCalls = 1;
    vi.spyOn(pixels, 'renderLocalBackground').mockImplementation(async options => {
      const output = await render(options);
      if (++calls <= limitCalls) {
        for (let y = output.height - 44; y < output.height - 12; y++) {
          for (let x = output.width - 112; x < output.width - 16; x++) {
            output.rgba.set([232, 232, 232, 255], (y * output.width + x) * 4);
          }
        }
      }
      return output;
    });
    const control = await executeMethodWork({
      method,
      parameters: { margin: 0.075 },
      bytes: bandedPhoto(1000, 700, { withMark: true }).png,
      markSet,
      allowSmaller: true,
      catalogueRelease: true,
    });
    expect(control.receipt.failures).toEqual([]);
    expect(control.status).toBe('checks-passed');
    expect(control.receipt).toMatchObject({ catalogueLogo: { status: 'kept-unsafe', refusal: 'logo-residual' } });
    calls = 0; limitCalls = 2;
    const result = await executeMethodWork({
      method,
      parameters: { margin: 0.075 },
      bytes: photos[0]!.png,
      markSet,
      allowSmaller: true,
      catalogueRelease: true,
    });
    expect(result.receipt.failures).not.toEqual(['source-enlargement-required']);
    expect(result.status).toBe('checks-passed');
    expect(result.receipt).toMatchObject({ catalogueLogo: { status: 'kept-unsafe', refusal: 'logo-residual' } });
  }, 120_000);

  it('does not blame the Look when an older version, with older check digests, started the --out', async () => {
    await mkdir('.tmp', { recursive: true });
    const root = resolve(await mkdtemp('.tmp/enlargement-more-older-out-'));
    roots.push(root);
    const input = join(root, 'in'), out = join(root, 'out');
    await mkdir(input);
    await writeFile(join(input, 'a.png'), bandedPhoto(1000, 850).png);
    const stop = async (): Promise<never> => { throw new Error('stopped'); };
    await runCatalogueRelease({ input, out, concurrency: 1, jobs: 1 }, { prepare: stop, method: stop });
    const file = join(out, 'release-run.json');
    const saved = JSON.parse(await readFile(file, 'utf8'));
    delete saved.spec.maxEnlargement;
    const legacy = await loadLegacyLocalMethodCatalog();
    saved.method.artifact.helpers = saved.method.artifact.helpers.map((h: { op: string }) => {
      const prev = legacy.helpers.find(entry => entry.op === h.op);
      return prev ? { ...h, digest: prev.digest } : h;
    });
    saved.method.artifact.checks = saved.method.artifact.checks.map((c: { metric: string }) => {
      const prev = legacy.checks.find(entry => entry.metric === c.metric);
      return prev ? { ...c, digest: prev.digest } : c;
    });
    await writeFile(file, JSON.stringify(saved));
    const error = await runCatalogueRelease({ input, out, concurrency: 1, jobs: 1 }, { prepare: stop, method: stop })
      .then(() => '', (e: Error) => e.message);
    expect(error).toContain('started by an older version');
    expect(error).not.toContain('Look or settings changed');
  }, 60_000);

  it('gives the older version as the reason when a --baseline release with older check digests is resumed', async () => {
    await mkdir('.tmp', { recursive: true });
    const root = resolve(await mkdtemp('.tmp/enlargement-more-older-baseline-'));
    roots.push(root);
    const input = join(root, 'in'), out = join(root, 'out');
    await mkdir(input);
    await writeFile(join(input, 'a.png'), bandedPhoto(1000, 850).png);
    const stop = async (): Promise<never> => { throw new Error('stopped'); };
    const options = { input, out, baseline: 0.9, concurrency: 1, jobs: 1 }, ports = { prepare: stop, method: stop };
    await runCatalogueRelease(options, ports);
    const file = join(out, 'release-run.json'), saved = JSON.parse(await readFile(file, 'utf8'));
    for (const entry of [...saved.method.artifact.helpers, ...saved.method.artifact.checks]) entry.digest = 'a'.repeat(64);
    await writeFile(file, JSON.stringify(saved));
    await expect(runCatalogueRelease(options, ports)).rejects.toThrow(/^This --out was started by an older version .*settings have not changed/u);
    await expect(runCatalogueRelease({ ...options, baseline: 0.8 }, ports)).rejects.toThrow('(it was started by an older version of this tool; --baseline changed)');
    saved.method.artifact.targetProfile.background = '#eeeeee';
    await writeFile(file, JSON.stringify(saved));
    await expect(runCatalogueRelease(options, ports)).rejects.toThrow('Look or settings changed');
  }, 60_000);
});
