import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { buildCatalogueFramingRoleProgram } from '@/lib/automation/generalImage/roleProgram';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { refuseHeldOutPath } from './batchJournal';
import { runRoleProgramBatch } from './roleProgramBatch';

function cataloguePhoto(stamped: boolean) {
  const width = 256, height = 256;
  const data = new Uint8Array(width * height * 4).fill(255);
  function paint(x: number, y: number, w: number, h: number, rgb: readonly number[]) {
    for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) {
      data.set(rgb, (row * width + col) * 4);
    }
  }
  paint(88, 25, 80, 206, [108, 118, 128, 255]);
  if (stamped) for (let glyph = 0; glyph < 7; glyph++) {
    paint(43 + 28 * glyph, 182 - 19 * glyph, 4, 16, [215, 45, 48, 255]);
  }
  return encodeRgba8Png({ width, height, data });
}

it('reports a surviving cross-subject stamp even when the corner patches are clean', async () => {
  await mkdir('.tmp', { recursive: true });
  const dir = refuseHeldOutPath(await mkdtemp('.tmp/role-program-verdict-'));
  try {
    const assets = join(dir, 'assets');
    await mkdir(assets);
    await writeFile(join(assets, 'clean.png'), cataloguePhoto(false));
    await writeFile(join(assets, 'stamp.png'), cataloguePhoto(true));
    const program = buildCatalogueFramingRoleProgram({
      name: 'Catalogue', width: 256, height: 256, margin: 0.075,
      background: [255, 255, 255], removeCornerMarks: true, shadow: 'remove',
    });
    const result = await runRoleProgramBatch({
      program: { ...program, reframe: null, pre: program.pre.filter(layer => layer.id === 'remove-corner-marks') },
      assets, destination: join(dir, 'out'), names: ['clean.png', 'stamp.png'],
      dryRun: false, resume: false, log: () => {},
    });
    expect(result?.failedInputs).toEqual([]);
    const [clean, stamped] = result!.photos;
    expect(clean?.verdict.state).toBe('clean');
    expect(stamped?.measurement.cornerMarkResidual).toBe(0);
    expect(stamped?.verdict).toMatchObject({ state: 'partial', doubts: expect.arrayContaining([
      expect.objectContaining({ layerId: 'remove-overlay-text', from: 'measured', gating: true, box: expect.any(Object) }),
    ]) });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);
