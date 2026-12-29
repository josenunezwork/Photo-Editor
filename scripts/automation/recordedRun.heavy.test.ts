import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prepareProjectRoleSample } from '@/lib/automation/generalImage/projectMethodSynthesis';
import { recordedAutomationFileTextV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import { toProjectRoleMethodProgram } from '@/lib/automation/recorded/recordedBatch';
import { compileRecordedForReplayV1 } from '@/lib/automation/recorded/recordedReplayPlan';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { recordedAutomationFromDraftV1 } from '@/ui/panels/recorded-lazy/recordedSheetModel';
import { runRecordedAutomation, type RecordedRunReport } from './recordedRun';

let dir = '';
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), 'recorded-run-large-')); });
afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

describe('automation:run on a photo above the pixel limit', () => {
  it('releases clean framing photos above GENERAL_IMAGE_LIMITS.maxPixels with byte parity to the app (Fix 1 / F2)', async () => {
    const inDir = join(dir, 'fix2-in');
    const outDir = join(dir, 'fix2-out');
    await mkdir(inDir);
    const width = 2100;
    const height = 2100;
    const data = new Uint8Array(width * height * 4).fill(255);
    for (let y = 500; y < 1600; y++) {
      for (let x = 600; x < 1500; x++) {
        const p = (y * width + x) * 4;
        data[p] = 90;
        data[p + 1] = 100;
        data[p + 2] = 110;
        data[p + 3] = 255;
      }
    }
    const big = { width, height, data };
    await writeFile(join(inDir, 'big.png'), encodeRgba8Png(big));
    const frameSpec = {
      kind: 'frame' as const,
      width: 64,
      height: 64,
      square: true,
      margin: 0.1,
      marginPixels: null,
      subject: { role: 'subject' as const },
      padding: [255, 255, 255] as [number, number, number],
    };
    const automation = recordedAutomationFromDraftV1({
      id: 'recorded-fix2',
      name: 'Brighten and square big',
      createdAt: '2026-12-13T00:00:00.000Z',
      steerText: '',
      constraints: [],
      steps: [
        {
          id: 'exp',
          say: 'Exposure on the whole photo',
          from: { historyIndex: 0, producer: 'operator-add-adjustment' },
          kind: 'role-layer',
          literal: {
            id: 'exp',
            kind: 'adjust',
            intent: 'Recorded exposure',
            where: { role: 'full-frame' },
            node: { type: 'exposure', params: { exposure: 0.25 } },
          },
          binding: { kind: 'role', where: { role: 'full-frame' } },
          status: 'decided',
        },
        {
          id: 'frm',
          say: 'Square frame around the product',
          from: { historyIndex: 1, producer: 'operator-resize-canvas' },
          kind: 'reframe',
          literal: structuredClone(frameSpec),
          binding: { kind: 'frame', frame: structuredClone(frameSpec) },
          status: 'decided',
        },
      ],
    });
    const autoPath = join(dir, 'fix2.automation.json');
    await writeFile(autoPath, recordedAutomationFileTextV1(automation)!);
    const logs: string[] = [];
    const code = await runRecordedAutomation(['--automation', autoPath, '--in', inDir, '--out', outDir], line => logs.push(line));
    const report = JSON.parse(await readFile(join(outDir, 'report.json'), 'utf8')) as RecordedRunReport;

    const program = toProjectRoleMethodProgram(compileRecordedForReplayV1(automation))!;
    const appSample = await prepareProjectRoleSample(program, { photoId: 'big.png', source: big, peopleChecked: 'clear' });
    expect(appSample.raster).not.toBeNull();

    expect(code).toBe(0);
    expect(report.rows[0]?.status).toBe('released');
    const cliBytes = await readFile(join(outDir, 'big-result.png'));
    const appBytes = Buffer.from(encodeRgba8Png(appSample.raster!));
    expect(cliBytes.equals(appBytes)).toBe(true);
  }, 180_000);
});
