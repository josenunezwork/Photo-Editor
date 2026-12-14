import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { encodePngBytes } from '../engine-eval/imageIo';
import { runRoleProgramCatalogueFiles } from './roleProgramCatalogue';
import { ROLE_PROGRAM_SCHEMA, type RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';

function makeTinyProductPng(width: number, height: number, background = 250): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const inside = x >= width * 0.25 && x < width * 0.75 && y >= height * 0.25 && y < height * 0.75;
      data[p] = inside ? 90 : background;
      data[p + 1] = inside ? 60 : background;
      data[p + 2] = inside ? 40 : background;
      data[p + 3] = 255;
    }
  }
  return encodePngBytes({ width, height, data });
}

const framingProgram: RoleProgram = {
  schema: ROLE_PROGRAM_SCHEMA,
  templateId: 'catalogue-frame',
  name: 'Frame 256 max 1.0x',
  description: 'Frame without enlargement.',
  execution: 'device-local',
  parameters: [],
  pre: [],
  reframe: {
    kind: 'frame',
    width: 256,
    height: 256,
    square: true,
    margin: 0.08,
    marginPixels: null,
    subject: { role: 'subject' },
    padding: [255, 255, 255],
    maxEnlargement: 1,
    whenTooSmall: 'needs-check',
  },
  post: [],
  policies: { personProtection: 'fail-closed', browserFallback: 'degrade', maxEnlargement: 1, whenTooSmall: 'needs-check' },
};


const dirs: string[] = [];
afterEach(async () => {
  while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
});

describe('layer-program output root: runRoleProgramCatalogueFiles writes held/partial photos as <name>-result.png in the output root', () => {
  it('does not publish <name>-result.png in outDir when a photo fails gating checks (verdict.state === partial)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'audit-f8-'));
    dirs.push(dir);
    const inDir = join(dir, 'in');
    const outDir = join(dir, 'out');
    await mkdir(inDir);
    const photoPath = join(inDir, 'too-small.png');
    await writeFile(photoPath, makeTinyProductPng(64, 64));

    const program = framingProgram;

    const result = await runRoleProgramCatalogueFiles({
      programOrMethod: program,
      photoPaths: [photoPath],
      outDir,
    });

    // Confirm the photo IS held (verdict.state === 'partial' and outlier.severity === 'escalate')
    expect(result.photos[0]!.verdict.state).toBe('partial');
    expect(result.outliers[0]!.reasons).toContain('enlargement-exceeded');

    // Expected: a held photo is NOT published as too-small-result.png in the output root (matching
    // runAdmittedRoleProgramMethodFiles, runProjectRoleMethodFiles, and runRecordedAutomation).
    // Actual: roleProgramCatalogue.ts:118-124 unconditionally writes too-small-result.png!
    const publishedResultPng = join(outDir, 'too-small-result.png');
    const exists = await access(publishedResultPng).then(() => true, () => false);
    expect(exists).toBe(false);
    // The held draft is kept for review under needs-check/, as runMethodFiles does.
    expect(await access(join(outDir, 'needs-check', 'too-small-result.png')).then(() => true, () => false)).toBe(true);
  });

  it('publishes a clean photo in the output root and nothing under needs-check/', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'role-catalogue-clean-'));
    dirs.push(dir);
    const inDir = join(dir, 'in');
    const outDir = join(dir, 'out');
    await mkdir(inDir);
    const photoPath = join(inDir, 'big.png');
    await writeFile(photoPath, makeTinyProductPng(512, 512, 255));
    const result = await runRoleProgramCatalogueFiles({ programOrMethod: framingProgram, photoPaths: [photoPath], outDir });
    expect(result.photos[0]!.verdict.state).toBe('clean');
    expect(result.outliers).toHaveLength(0);
    expect(await access(join(outDir, 'big-result.png')).then(() => true, () => false)).toBe(true);
    expect(await access(join(outDir, 'needs-check')).then(() => true, () => false)).toBe(false);
  });
});
