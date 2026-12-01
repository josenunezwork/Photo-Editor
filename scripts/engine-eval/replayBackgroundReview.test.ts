import { readFile, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Layer, LayerProgram, Rgb, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { measureBackgroundReview } from '@/lib/automation/generalImage/backgroundReviewMeasurements';
import { evaluateProgramMeasuredChecks } from '@/lib/automation/generalImage/measuredVerification';
import { readImageRgba, resizeRgbaBilinear, type RgbaImage } from './imageIo';

interface SweepReceipt {
  readonly sourceFile: string;
  readonly resultFile: string;
  readonly selectedCandidateId: string;
  readonly candidates: readonly { readonly id: string; readonly file: string }[];
  readonly layerProgram: {
    readonly layers: readonly {
      readonly id: string;
      readonly sourceKind: string | null;
      readonly sourceParams?: unknown;
    }[];
  };
}

const archive = process.env.BACKGROUND_REVIEW_SWEEP_DIR;
const planted = process.env.BACKGROUND_REVIEW_PLANTED_DIR;
const accepted = ['S01', 'S02', 'S06', 'S07', 'S11', 'S19', 'S24', 'S33', 'S37', 'S38', 'S39'];
const falseAccepts = [
  { id: 'S21', check: 'replace-bg:background-residue' },
  { id: 'S22', check: 'transparent-bg:background-flat-fill' },
] as const;

function assertDevelopmentPath(path: string): void {
  if (/(?:hold|held)[-_]?out|qualification/i.test(path)) throw new Error('Use development receipts only.');
}

async function developmentFile(root: string, relativePath: string): Promise<string> {
  assertDevelopmentPath(relativePath);
  const path = resolve(root, relativePath);
  assertDevelopmentPath(path);
  const actual = await realpath(path);
  assertDevelopmentPath(actual);
  if (!actual.startsWith(root + '/')) throw new Error('Receipt points outside the supplied sweep archive.');
  return actual;
}

async function developmentRoot(directory: string) {
  assertDevelopmentPath(directory);
  assertDevelopmentPath(resolve(directory));
  const root = await realpath(directory);
  assertDevelopmentPath(root);
  return root;
}

async function replay(id: string, native: boolean) {
  if (!archive) throw new Error('Supply BACKGROUND_REVIEW_SWEEP_DIR.');
  const root = await developmentRoot(archive);
  const receipt: SweepReceipt = JSON.parse(await readFile(await developmentFile(root, `runs/${id}.json`), 'utf8'));
  const candidate = receipt.candidates.find(item => item.id === receipt.selectedCandidateId);
  if (!candidate) throw new Error(`${id} has no saved selected draft.`);
  const [source, after] = await Promise.all([
    developmentFile(root, receipt.sourceFile).then(path => readImageRgba(path)),
    developmentFile(root, native ? receipt.resultFile : candidate.file).then(path => readImageRgba(path)),
  ]);
  // Receipts retain source operations and their parameters. The transparent-fill cutout fallback uses
  // the subject complement. Other fill receipts omit their target and are outside the background checks.
  const layers = receipt.layerProgram.layers.flatMap<Layer>(layer => {
    let source: Source;
    if (layer.sourceKind === 'op:replace-background') source = { op: 'replace-background', params: layer.sourceParams };
    else if (layer.sourceKind === 'op:cutout-background') source = { op: 'cutout-background', params: layer.sourceParams };
    else if (layer.sourceKind === 'fill:transparent') source = { fill: 'transparent' };
    else return [];
    return [{ kind: 'patch', id: layer.id, source, where: { not: { part: 'product' } }, detail: 'none' }];
  });
  const program: LayerProgram = {
    programId: id, sourceSha256: 'a'.repeat(64), steerEpoch: 0, intent: [], queries: [], attempts: [],
    pre: layers, post: [], reframe: null,
  };
  const before = source.width === after.width && source.height === after.height
    ? source : resizeRgbaBilinear(source, after.width, after.height);
  const start = performance.now();
  const result = evaluateProgramMeasuredChecks({ before, after, program });
  const ms = performance.now() - start;
  const failed = result.failedCheckIds.filter(check => check.includes(':background-'));
  console.log(JSON.stringify({ id, native, size: [after.width, after.height], checks: result.measurements.backgroundChecks, failed, ms: Math.round(ms) }));
  expect(result.fastFailed).toBe(false);
  return failed;
}

it('rejects a forbidden component before normalizing a replay path', async () => {
  await expect(developmentFile('/tmp', 'holdout/../development.png')).rejects.toThrow('Use development receipts only.');
  await expect(developmentRoot('/tmp/held-out/..')).rejects.toThrow('Use development receipts only.');
});

describe.skipIf(!archive)('saved development sweep background review', () => {
  it.each(falseAccepts)('finds $check in $id preview and native output', async ({ id, check }) => {
    expect(await replay(id, false)).toContain(check);
    expect(await replay(id, true)).toContain(check);
  }, 30_000);

  it.each(accepted)('keeps accepted %s clear of background findings', async id => {
    expect(await replay(id, false)).toEqual([]);
  }, 30_000);

  it('leaves the additional model-accepted framing draft outside the backdrop checks', async () => {
    expect(await replay('S29', false)).toEqual([]);
  }, 30_000);
});

const products = [
  '01-61362GY-A_f1', '02-62362TN-A_f', '03-63362BL-A_f1', '07-51365GY-A_f', '23-71024TN-A_f',
  '29-41361SW_f', '31-47361ST-BE_ff', '56-DesignerWoodLockers', '73-92368BLU-A_Featured', '79-92368gy-u_f2',
];

function onSolid(source: RgbaImage, rgb: Rgb): RgbaImage {
  const data = source.data.slice();
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3]! / 255;
    for (let c = 0; c < 3; c++) data[i + c] = Math.round(data[i + c]! * alpha + rgb[c]! * (1 - alpha));
    data[i + 3] = 255;
  }
  return { ...source, data };
}

describe.skipIf(!planted)('saved cutout fringe truth bank', () => {
  it.each(products)('keeps the three clean backdrops on %s clear across three targets', async id => {
    if (!planted) throw new Error('Supply BACKGROUND_REVIEW_PLANTED_DIR.');
    const root = await developmentRoot(planted);
    const read = async (suffix: string) => readImageRgba(await developmentFile(root, `${id}-preview-${suffix}.png`));
    const cutout = await read('truth');
    const white = [255, 255, 255] as const;
    const lavender = [118, 78, 155] as const;
    const onWhite = onSolid(cutout, white);
    const onLavender = onSolid(cutout, lavender);
    const findings = [];
    for (const name of ['light', 'dark', 'textured']) {
      const before = await read(name);
      findings.push(...measureBackgroundReview(before, cutout, 'transparent'));
      findings.push(...measureBackgroundReview(before, onWhite, white));
      findings.push(...measureBackgroundReview(before, onLavender, lavender));
    }
    expect(findings).toEqual([]);
    console.log(JSON.stringify({ id, targets: { transparent: 3, solid: 6 }, findings: findings.length }));
  }, 30_000);
});
