import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeSource } from '../marketplaceBatch/decode';
import { isAnchorEvidence } from './hardwareTone';

const exec = promisify(execFile);
const width = 300, height = 300;
const swatches = ['blue.png', 'gold.png', 'blank.png'];

it('accepts either exposure flag on neutral hardware and rejects duplicate or malformed anchors', () => {
  const neutral = { kind: 'neutral-hardware', luminance: 0.4, pixels: 400, neutralRgb: [1, 1, 1], canExp: true, canWb: true };
  const evidence = { frameKind: 'product', bodyRgb: [0.38, 0.38, 0.38], excludedRegions: [] };
  expect(isAnchorEvidence({ ...evidence, anchors: [neutral] })).toBe(true);
  expect(isAnchorEvidence({ ...evidence, anchors: [{ ...neutral, canExp: false }, { ...neutral, kind: 'hardware' }] })).toBe(true);
  expect(isAnchorEvidence({ ...evidence, anchors: [neutral, neutral] })).toBe(false);
  expect(isAnchorEvidence({ ...evidence, anchors: [{ ...neutral, canExp: 1 }] })).toBe(false);
  expect(isAnchorEvidence({ ...evidence, anchors: [{ ...neutral, canWb: false }] })).toBe(false);
});

function photo(background: number, body: readonly [number, number, number]) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([background, background, background, 255], i);
  for (let y = 65; y < 235; y++) for (let x = 65; x < 235; x++) data.set([...body, 255], (y * width + x) * 4);
  return encodeRgba8Png({ width, height, data });
}

async function fixture(root: string) {
  const inputs = join(root, 'input');
  await mkdir(inputs);
  const images = [photo(207, [51, 76, 118]), photo(234, [184, 98, 56]), photo(255, [31, 30, 34])];
  for (const [i, path] of swatches.entries()) await writeFile(join(inputs, path), images[i]!);
  return { inputs, images };
}

async function cli(script: string, args: string[], exit = 0) {
  const launched = exec(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/' + script, ...args], { timeout: 75_000 });
  if (exit) {
    await expect(launched).rejects.toMatchObject({ code: exit });
    return launched.catch((error: { stdout: string; stderr: string }) => error);
  }
  return launched;
}

async function inFixture(run: (root: string) => Promise<void>) {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/hardware-tone-cli-'));
  try { await run(root); } finally { await rm(root, { recursive: true, force: true }); }
}

it.concurrent('plans and fixes native hardware tone through the real CLI and fails closed on a changed report', async () => {
  await inFixture(async root => {
    const { inputs, images } = await fixture(root);
    const report = join(root, 'report'), reportFile = join(report, 'report.json'), out = join(root, 'out');
    // The three rejected invocations fail at argument parsing and never write, so they run beside the real plan.
    await Promise.all([
      cli('consistencyCli.ts', ['--input', inputs, '--out', report + '-guess', '--tone-anchors=guess'], 1),
      cli('consistencyCli.ts', ['--input', inputs, '--out', report + '-dup', '--tone-anchors=hardware', '--tone-anchors=off'], 1),
      cli('consistencyCli.ts', ['--input', inputs, '--out', report + '-scope', '--tone-anchors=hardware', '--tone-scope=whole-set'], 1),
      cli('consistencyCli.ts', ['--input', inputs, '--out', report, '--tone-anchors=hardware']),
    ]);
    const saved = JSON.parse(await readFile(reportFile, 'utf8'));
    expect(saved).toMatchObject({ providerRequests: 0, toneAnchors: { mode: 'hardware', sheetCalls: 0, providerSpendMicros: 0,
      setConsistencySummary: { abstainedCount: 1, newClippedPixels: null } } });
    expect(saved.rows.find((row: { path: string }) => row.path === 'blue.png').anchorAdjustment.exposureEv).toBeGreaterThan(0);
    expect(saved.rows.find((row: { path: string }) => row.path === 'gold.png').anchorAdjustment.exposureEv).toBeLessThan(0);
    saved.rows[0].anchorAdjustment.exposureEv = 0.7;
    const bad = join(root, 'bad.json');
    await writeFile(bad, JSON.stringify(saved));
    await cli('consistencyCli.ts', ['--report', bad, '--out', out], 1);
    const fixArgs = ['--report', reportFile, '--out', out];
    const fix = await cli('consistencyCli.ts', fixArgs, 2);
    const continued = await cli('consistencyCli.ts', [...fixArgs, '--resume', '--on-error', 'report-and-continue']);
    expect(JSON.parse(fix.stdout)).toMatchObject({ fixed: 3, skipped: 0, needsReview: 1, toneKept: 0 });
    expect(continued.stdout).toBe(fix.stdout);
    const triage = JSON.parse(await readFile(join(out, 'triage.json'), 'utf8'));
    expect(triage.counts).toMatchObject({ completed: 2, review: 1 });
    expect(triage.rows).toContainEqual(expect.objectContaining({ photo: 'blank.png', status: 'review' }));
    const manifest = JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8'));
    expect(manifest.toneAnchors.setConsistencySummary.newClippedPixels).toBe(0);
    const blank = manifest.rows.find((row: { path: string }) => row.path === 'blank.png');
    expect(blank.anchorAdjustment).toMatchObject({ identity: true, abstainReason: 'no-trustworthy-anchor' });
    const before = decodeSource(images[2]!);
    const after = decodeSource(await readFile(join(out, blank.output)));
    expect(before.ok && after.ok && before.source.rgba.every((value, index) => value === after.source.rgba[index])).toBe(true);
    expect(await readFile(join(inputs, 'blank.png'))).toEqual(Buffer.from(images[2]!));
    expect(await readFile(join(out, 'contact-sheet.html'), 'utf8')).toContain('Abstained — no-trustworthy-anchor');
    expect(JSON.parse(await readFile(join(out, 'exceptions.json'), 'utf8')).rows).toEqual([
      expect.objectContaining({ sourceImage: 'blank.png', blocking: false, stage: 'tone-anchors' }),
    ]);
  });
}, 120_000);

it.concurrent('applies native anchor adjustments through marketplace-cpu and editor prepare, including unchanged tone for an abstention', async () => {
  await inFixture(async root => {
    const { inputs } = await fixture(root);
    const original = JSON.parse(await readFile('scripts/catalogue/fixtures/shop-presentation.json', 'utf8'));
    const listings = join(root, 'listings.json');
    await writeFile(listings, JSON.stringify({ listings: swatches.map((path, i) => ({ id: 'sku-' + i, title: path, images: [{ path }] })) }));
    // Each separation writes its own out dir and spec; run them side by side.
    await Promise.all(['marketplace-cpu', 'editor'].map(async separation => {
      const spec = join(root, 'spec-' + separation + '.json');
      const out = join(root, separation);
      await writeFile(spec, JSON.stringify({ ...original, mark: null, stages: { separation, tone: 'match' } }));
      const args = ['--listings', listings, '--assets', inputs, '--spec', spec, '--out', out, '--local-only',
        '--on-error', 'report-and-continue', '--tone-anchors=hardware'];
      await cli('cli.ts', args);
      const plan = JSON.parse(await readFile(join(out, 'tone-plan.json'), 'utf8'));
      const manifest = JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8'));
      const blue = manifest.rows.find((row: { sourceImage: string }) => row.sourceImage === 'blue.png');
      expect(blue.outputs.length).toBeGreaterThan(0);
      const candidate = decodeSource(await readFile(join(out, blue.outputs[0].path)));
      expect(candidate.ok).toBe(true);
      if (!candidate.ok) throw new Error(candidate.reason);
      const { width, height, rgba } = candidate.source;
      expect(rgba[(Math.floor(height / 2) * width + Math.floor(width / 2)) * 4]).toBeGreaterThan(51);
      expect(plan.adjustments[blue.imageId]).toMatchObject({ hardwareAnchors: true, identity: false, expSources: ['backdrop'] });
      expect(manifest).toMatchObject({ providerRequests: 0, providerSpend: 0 });
      const blank = manifest.rows.find((row: { sourceImage: string }) => row.sourceImage === 'blank.png');
      expect(blank.exceptions).toEqual(expect.arrayContaining([expect.objectContaining({ stage: 'tone-anchors', blocking: false })]));
      const fingerprints = manifest.rows.map((row: { fingerprint: string }) => row.fingerprint);
      await cli('cli.ts', [...args, '--resume']);
      expect(JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8')).rows.map((row: { fingerprint: string }) => row.fingerprint)).toEqual(fingerprints);
    }));
  });
}, 150_000);
