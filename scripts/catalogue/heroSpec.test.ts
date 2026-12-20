import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { writeSyntheticDng } from '@/lib/image/rawDng.testFixture';
import { describe, expect, it } from 'vitest';
import type { DecodedSource } from '../marketplaceBatch/decode';
import { deriveHeroSpec, measureHeroSpec, mergeHeroSpec, readHeroSpec } from './heroSpec';
import { parseArgs } from './args';
import { decodeSource } from '../marketplaceBatch/decode';

function hero(options: { shadowY?: number; vignette?: boolean; lowContrast?: boolean; noContact?: boolean } = {}): DecodedSource {
  const width = 120, height = 100;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const edge = Math.min(x, y, width - 1 - x, height - 1 - y);
    const subject = x >= 24 && x < 96 && y >= 12 && y < 86 &&
      (!options.noContact || y < 30 + Math.min(x - 24, 95 - x) * 1.6);
    const shadow = options.shadowY !== undefined && y >= options.shadowY && y < options.shadowY + 3 && x >= 25 && x < 95;
    const value = subject ? (options.lowContrast ? 235 : 70) : shadow ? 227 : options.vignette ? Math.min(255, 242 + edge) : 251;
    rgba.set([value, value, value, 255], (y * width + x) * 4);
  }
  return { width, height, rgba, orientation: 1, format: 'png', alphaInput: false };
}

describe('hero presentation', () => {
  it('derives exact size, white, fill and groundline from the existing cutout', () => {
    const result = measureHeroSpec(hero());
    expect(result.spec).toMatchObject({
      sizes: [{ name: 'hero', width: 120, height: 100 }], background: '#ffffff',
      framing: { rule: 'centre', margin: 0.13, baseline: { fraction: 0.86, role: 'product', view: 'front' } },
      shadow: 'none', mark: null,
    });
    expect(result.warnings).toContain('No contact shadow detected in the hero. Shadow is set to none.');
  });

  it('fits the existing output budgets while retaining the hero aspect', () => {
    const { spec } = deriveHeroSpec({ width: 4800, height: 2400, borderRgb: [242, 243, 244], fill: 0.8,
      contactY: null, subjectConfidence: 0, attachedShadow: false });
    expect(spec.sizes).toEqual([{ name: 'hero', width: 4000, height: 2000 }]);
    expect(spec.background).toBe('#f2f3f4');
  });

  it('omits the baseline below 0.95 confidence even when contact is reported', () => {
    const facts = { width: 120, height: 100, borderRgb: [255, 255, 255] as const, fill: 0.74,
      contactY: 86, subjectConfidence: 0.949, attachedShadow: false };
    expect(deriveHeroSpec(facts).spec.framing.baseline).toBeUndefined();
    expect(deriveHeroSpec({ ...facts, subjectConfidence: 0.95 }).spec.framing.baseline?.fraction).toBe(0.86);
    expect(measureHeroSpec(hero({ lowContrast: true })).spec.framing.baseline).toBeUndefined();
  });

  it('omits the baseline for a vignette and a subject with no supported contact', () => {
    const vignette = measureHeroSpec(hero({ vignette: true }));
    expect(vignette.spec.background).toBe('#f2f2f2');
    expect(vignette.spec.framing.baseline).toBeUndefined();
    expect(measureHeroSpec(hero({ noContact: true })).spec.framing.baseline).toBeUndefined();
  });

  it('rebuilds only a shadow touching the measured subject', () => {
    expect(measureHeroSpec(hero({ shadowY: 86 })).spec.shadow).toBe('rebuild');
    const detached = measureHeroSpec(hero({ shadowY: 89 }));
    expect(detached.spec.shadow).toBe('none');
    expect(measureHeroSpec(hero({ shadowY: 87 })).spec.shadow).toBe('none');
    expect(detached.warnings).toContain('No contact shadow detected in the hero. Shadow is set to none.');
  });

  it('measures past detached corner ink without extracting or modifying the artwork', () => {
    const photo = hero();
    for (let y = 93; y < 98; y++) for (let x = 103; x < 117; x++) {
      photo.rgba.set([70, 70, 70, 255], (y * photo.width + x) * 4);
    }
    const original = photo.rgba.slice();
    const result = measureHeroSpec(photo);
    expect(result.spec.framing.margin).toBe(0.13);
    expect(result.spec.framing.baseline?.fraction).toBe(0.86);
    expect(result.spec.mark).toBeNull();
    expect(photo.rgba).toEqual(original);
  });

  it('fills omitted fields and honours explicit fields, including a mark omission', () => {
    const measured = measureHeroSpec(hero());
    const explicit = { background: '#ceaabb', sizes: [{ name: 'small', width: 200, height: 144 }],
      framing: { margin: 0.2, baseline: { fraction: 0.8, role: 'alternate', view: 'side' } }, shadow: 'none', mark: null };
    expect(mergeHeroSpec(measured.spec, explicit)).toMatchObject(explicit);
    expect(mergeHeroSpec(measured.spec, { framing: { margin: 0.2 } }).framing).toMatchObject({
      margin: 0.2, baseline: measured.spec.framing.baseline,
    });
    expect(measured.warnings).toContain('Supply separate artwork in spec.mark.file to place a mark.');
    expect(() => mergeHeroSpec(measured.spec, { mark: {} })).toThrow('spec.mark.file');
    expect(mergeHeroSpec(measured.spec, { stages: { separation: 'marketplace-cpu' } }).framing.baseline).toBeUndefined();
    expect(mergeHeroSpec(measured.spec, { framing: { baseline: { fraction: 0.9 } } }).framing.baseline)
      .toEqual({ fraction: 0.9, role: 'product', view: 'front' });
  });

  it('allows a hero in place of a spec and accepts both for explicit overrides', () => {
    const argv = ['--assets', 'assets', '--listings', 'listings.json', '--out', 'out', '--local-only', '--on-error', 'fail'];
    expect(parseArgs([...argv, '--hero', 'reference.jpg']).hero).toMatch(/reference\.jpg$/u);
    expect(parseArgs([...argv, '--hero', 'reference.jpg', '--spec', 'spec.json']).spec).toMatch(/spec\.json$/u);
    expect(() => parseArgs(argv)).toThrow(/--spec|--hero/u);
  });
});

const runCli = promisify(execFile);
const executeCli = (script: string, args: string[]) => runCli(process.execPath,
  ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/' + script, ...args], { timeout: 25_000 });

it('refuses a held-out hero name and a symlink resolving to it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hero-path-'));
  try {
    const reserved = join(root, 'holdout.jpg'), alias = join(root, 'approved.jpg');
    await writeFile(reserved, 'must not decode');
    await symlink(reserved, alias);
    await expect(readHeroSpec(reserved)).rejects.toThrow('Batch processing refuses held-out paths');
    await expect(readHeroSpec(alias)).rejects.toThrow('Batch processing refuses held-out paths');
  } finally { await rm(root, { recursive: true, force: true }); }
});

it('derives a reusable consistency spec, applies it in fix and lets explicit dimensions and margin win', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hero-consistency-'));
  try {
    const input = join(root, 'assets'), heroPath = join(root, 'hero.png'), out = join(root, 'review');
    await mkdir(input);
    const packshot = hero();
    const inputPng = encodeRgba8Png({ ...packshot, data: packshot.rgba });
    await writeFile(join(input, 'sku.png'), inputPng);
    for (let p = 0; p < packshot.rgba.length; p += 4) {
      if (packshot.rgba[p] === 251) packshot.rgba.set([242, 243, 244], p);
    }
    await writeFile(heroPath, encodeRgba8Png({ ...packshot, data: packshot.rgba }));
    await executeCli('consistencyCli.ts', ['--input', input, '--out', out, '--hero', heroPath,
      '--width', '100', '--margin', '0.15']);
    const reportPath = join(out, 'report.json');
    const report = JSON.parse(await readFile(reportPath, 'utf8'));
    expect(report).toMatchObject({
      policy: { width: 100, height: 100, margin: 0.15 },
      spec: { background: '#f2f3f4', shadow: 'none', framing: { margin: 0.15, baseline: { fraction: 0.86 } } },
      hero: { derivedSpec: { sizes: [{ width: 120, height: 100 }], framing: { margin: 0.13 } },
        warnings: expect.arrayContaining(['Supply separate artwork in spec.mark.file to place a mark.']) },
    });
    expect(report.rows[0].measurement.subject.groundline).toBe(0.86);
    expect(report.rows[0].flags).toContainEqual(expect.objectContaining({ metric: 'background-colour', target: [242, 243, 244] }));
    const fixed = join(root, 'fixed');
    await executeCli('consistencyCli.ts', ['--report', reportPath, '--out', fixed, '--on-error', 'report-and-continue']);
    const manifest = JSON.parse(await readFile(join(fixed, 'manifest.json'), 'utf8'));
    expect(manifest.rows[0].operations).toMatchObject({ background: '#f2f3f4', shadow: 'none', baseline: { requested: 0.86 } });
    const decoded = decodeSource(await readFile(join(fixed, manifest.rows[0].output)));
    expect(decoded.ok && [...decoded.source.rgba.subarray(0, 4)]).toEqual([242, 243, 244, 255]);
    expect(await readFile(join(input, 'sku.png'))).toEqual(Buffer.from(inputPng));
  } finally { await rm(root, { recursive: true, force: true }); }
}, 60_000);

it('reads WebP, DNG, and profiled CMYK hero photos without crashing on decodeSource refusals', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hero-decode-parity-'));
  const webpBytes = await readFile(resolve('native/colour-wasm/testdata/webp-lossy.webp'));
  const dngBytes = writeSyntheticDng({
    patches: [[245, 245, 245], [70, 70, 70], [70, 70, 70], [245, 245, 245]],
    columns: 2,
    patchSize: 16,
  }).bytes;
  const cmykBytes = Buffer.from([
    '/9j/7gAOQWRvYmUAZAAAAAAA/+EAIkV4aWYAAE1NACoAAAAIAAEBEgADAAAAAQAGAAAAAAAA/+IBUElDQ19QUk9GSUxFAAEBAAAB',
    'QAAAAAACEAAAcHJ0ckNNWUtMYWIgB+oAAQABAAAAAAAAYWNzcAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPbWAAEAAAAA',
    '0y0AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQTJCMAAAAJAAAACwbWZ0MgAAAAAE',
    'AwIAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAQAAAAIAAgAA//8AAP//AAD//wAA////AIAAgADMOIAAgAD/AIAA',
    'cGDMOIAAcGD/AGx4gADMOGx4gAD/AGx4cGDMOGx4cGChQKE0nUxueKE0nUyhQKE0jaxueKE0jayhQI2snUxueI2snUyhQI2sjaxu',
    'eI2sjawAAP//AAD//wAA////2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB',
    'AQEBAQEBAQEBAQH/wAAUCAAIABAEQxEATREAWREASxEA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgED',
    'AwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdI',
    'SUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW',
    '19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oADgRDAE0AWQBLAAA/AP7+K/v4r+/iv7+K/wAAeiiiv//Z',
  ].join(''), 'base64');
  try {
    const webpPath = join(root, 'hero.webp');
    const dngPath = join(root, 'hero.dng');
    const cmykPath = join(root, 'hero-cmyk.jpg');
    await writeFile(webpPath, webpBytes);
    await writeFile(dngPath, dngBytes);
    await writeFile(cmykPath, cmykBytes);

    const webpHero = await readHeroSpec(webpPath);
    expect(webpHero.facts).toMatchObject({ width: 96, height: 64 });
    expect(webpHero.spec.sizes).toEqual([{ name: 'hero', width: 96, height: 64 }]);

    const dngHero = await readHeroSpec(dngPath);
    expect(dngHero.facts).toMatchObject({ width: 32, height: 32 });
    expect(dngHero.spec.sizes).toEqual([{ name: 'hero', width: 32, height: 32 }]);

    const cmykHero = await readHeroSpec(cmykPath);
    expect(cmykHero.facts).toMatchObject({ width: 8, height: 16 });
    expect(cmykHero.spec.sizes).toEqual([{ name: 'hero', width: 8, height: 16 }]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
