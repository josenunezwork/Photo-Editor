import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createFallbackCataloguePorts } from '@/lib/automation/generalImage/catalogueLayerRunner';
import { readProjectRoleMethod, runProjectRoleMethodPhoto } from '@/lib/automation/generalImage/projectMethodSynthesis';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { roleMethodDevelopmentPath, roleMethodFileReader } from '../../scripts/catalogue/projectRoleMethodFiles';
import { encodePngBytes, resizeRgbaBilinear } from '../../scripts/engine-eval/imageIo';

const counters = vi.hoisted(() => ({ scene: 0, frameFacts: 0, classicalReason: null as string | null }));

vi.mock('@/lib/automation/generalImage/sceneModelBuilder', async importOriginal => {
  const original = await importOriginal<typeof import('@/lib/automation/generalImage/sceneModelBuilder')>();
  return {
    ...original,
    buildTier0SceneModel(...args: Parameters<typeof original.buildTier0SceneModel>) {
      const scene = original.buildTier0SceneModel(...args);
      counters.scene++;
      if (scene?.getFrameFacts()) counters.frameFacts++;
      return scene;
    },
  };
});

vi.mock('@/lib/automation/generalImage/methodLocalSubject', async importOriginal => {
  const original = await importOriginal<typeof import('@/lib/automation/generalImage/methodLocalSubject')>();
  return {
    ...original,
    deriveClassicalSubject(...args: Parameters<typeof original.deriveClassicalSubject>) {
      const result = original.deriveClassicalSubject(...args);
      counters.classicalReason = result.evidence.reason;
      return result;
    },
  };
});

const development = `${homedir()}/Projects/Photo Editor/tests/fixtures/photos/smb/catalogue-full/mailboxes`;
const subject = { part: 'subject' } as const;
const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const readJson = async (path: string) => JSON.parse(await readFile(await roleMethodDevelopmentPath(path), 'utf8'));
const shortRow = (index: number) => String(index + 1).padStart(2, '0');

function maskReview(source: Raster, mask: Uint8Array) {
  const scale = Math.min(1, 530 / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  const photo = resizeRgbaBilinear(source, width, height);
  const data = new Uint8Array((width * 2 + 6) * height * 4).fill(255);
  const stride = width * 2 + 6;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const pixel = (y * width + x) * 4;
    const left = (y * stride + x) * 4;
    const right = left + (width + 6) * 4;
    data.set(photo.data.subarray(pixel, pixel + 4), left);
    data.set(photo.data.subarray(pixel, pixel + 4), right);
    const atMask = (mx: number, my: number) => mask[
      Math.min(source.height - 1, Math.floor((my + 0.5) * source.height / height)) * source.width
      + Math.min(source.width - 1, Math.floor((mx + 0.5) * source.width / width))
    ]!;
    const inside = atMask(x, y) >= 128;
    const edge = inside && (x === 0 || y === 0 || x === width - 1 || y === height - 1
      || atMask(x - 1, y) < 128 || atMask(x + 1, y) < 128 || atMask(x, y - 1) < 128 || atMask(x, y + 1) < 128);
    if (edge) data.set([0, 230, 255, 255], right);
    else if (inside) {
      data[right] = Math.round(data[right]! * 0.8);
      data[right + 1] = Math.round(data[right + 1]! * 0.8 + 34);
      data[right + 2] = Math.round(data[right + 2]! * 0.8 + 45);
    }
  }
  return encodePngBytes({ width: stride, height, data });
}

it('replays the saved method on the 50 registered development photos at native size', async () => {
  const arm = process.env.ROLE_REPLAY_ARM!;
  if (arm !== 'baseline' && arm !== 'strict' && arm !== 'revised') throw new Error('Choose a replay arm.');
  const started = performance.now();
  const root = await roleMethodDevelopmentPath(development);
  const output = await roleMethodDevelopmentPath('.tmp/g2learnq');
  await mkdir(join(output, arm));
  const original = await readJson('.tmp/g2learn/mailbox-results/receipt.json') as {
    methodDigest: string;
    rows: { photoId: string; originalSha256: string; output: { outputDigest: string } | null }[];
  };
  const method = await readProjectRoleMethod(await readJson('.tmp/g2learn/approved.role-method.json'));
  expect(method?.contentDigest).toBe(original.methodDigest);
  if (!method) throw new Error('Approved method is unavailable.');
  expect(original.rows).toHaveLength(50);
  expect(new Set(original.rows.map(row => row.photoId)).size).toBe(50);
  const comparator = arm === 'baseline' ? null : await readJson('.tmp/g2learnq/baseline.json') as {
    rows: { photoId: string; outputDigest: string | null }[];
  };
  const reader = roleMethodFileReader(root);
  const rows = [];
  try {
    for (const [index, registered] of original.rows.entries()) {
      const { photoId, originalSha256 } = registered;
      expect(photoId).toMatch(/^[a-f0-9]{64}\.(jpg|jpeg|webp|png)$/i);
      const requested = join(root, photoId);
      expect(await roleMethodDevelopmentPath(requested)).toBe(requested);
      expect(sha256(await readFile(requested))).toBe(originalSha256);
      const input = await reader.read(photoId);
      const { source } = input;
      let atlasCalls = 0;
      let strictCalls = 0;
      let suppliedCalls = 0;
      let renders = 0;
      let mask: Uint8Array | null = null;
      let reliable = false;
      counters.scene = 0;
      counters.frameFacts = 0;
      counters.classicalReason = null;
      const ports = createFallbackCataloguePorts();
      const realAtlas = ports.buildAtlas;
      const realRender = ports.render;
      const result = await runProjectRoleMethodPhoto(method, {
        ...input, photoId, ports: {
          ...ports,
          async buildAtlas(source, digest, options) {
            const atlas = await realAtlas(source, digest, options);
            atlasCalls++;
            if (Reflect.get(options ?? {}, 'strictSubject') === true) strictCalls++;
            if (options?.subjectMask) suppliedCalls++;
            mask = atlas.getMask(subject, 'native-roi');
            reliable = atlas.isReliable(subject);
            return atlas;
          },
          render(...args) {
            renders++;
            return realRender(...args);
          },
        },
      });
      expect(atlasCalls).toBe(input.peopleChecked === 'clear' ? 1 : 0);
      expect(counters.scene).toBe(atlasCalls);
      expect(strictCalls).toBe(arm === 'baseline' ? 0 : atlasCalls);
      expect(suppliedCalls).toBe(0);
      expect(Boolean(result.raster)).toBe(result.confidence.tier === 'auto-pass');
      if (result.confidence.reasons.includes('subject-unreliable')) expect(renders).toBe(0);
      const outputDigest = result.raster ? result.outputDigest : null;
      const sourceDigest = result.raster ? result.sourceDigest : null;
      let sheet = null;
      const baselineRow = comparator?.rows[index];
      if (baselineRow) expect(baselineRow.photoId).toBe(photoId);
      if (baselineRow?.outputDigest && !result.raster && mask !== null) {
        sheet = shortRow(index) + '.png';
        await writeFile(join(output, arm, sheet), maskReview(source, mask), { flag: 'wx' });
      }
      rows.push({ row: index + 1, photoId, originalSha256, width: source.width, height: source.height,
        peopleChecked: input.peopleChecked, confidence: result.confidence, outputDigest, sourceDigest,
        atlasCalls, strictCalls, suppliedCalls, renders, matte: mask !== null, reliable,
        frameFacts: counters.frameFacts, classicalReason: counters.classicalReason, sheet });
    }
  } finally {
    await reader.close();
  }
  const reasons: Record<string, number> = {};
  for (const row of rows) for (const reason of row.confidence.reasons) reasons[reason] = (reasons[reason] ?? 0) + 1;
  const applied = rows.filter(row => row.outputDigest).length;
  const sum = (field: 'atlasCalls' | 'strictCalls' | 'suppliedCalls' | 'renders' | 'frameFacts') =>
    rows.reduce((total, row) => total + row[field], 0);
  const summary = {
    arm, revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    methodDigest: method.contentDigest, checked: rows.length, applied, held: rows.length - applied, reasons,
    atlasCalls: sum('atlasCalls'), strictCalls: sum('strictCalls'), suppliedCalls: sum('suppliedCalls'),
    renders: sum('renders'), frameFacts: sum('frameFacts'),
    atLeast12MP: rows.filter(row => row.width * row.height >= 12_000_000).length,
    providerCalls: 0, spendMicros: 0, seconds: Number(((performance.now() - started) / 1000).toFixed(3)),
  };
  await writeFile(join(output, arm + '.json'), JSON.stringify({ summary, rows }, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(summary));
});
