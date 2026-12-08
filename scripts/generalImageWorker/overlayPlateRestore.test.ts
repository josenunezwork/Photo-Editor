import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset, GeneralImageExperimentOutcome, GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';
import {
  isOverlayPlateRestoreIntent,
  isOverlayTextRemovalTask,
  localRemovalProvesOpaque,
  recordLocalRemovalEvidence,
  OVERLAY_PLATE_RESTORE_PROGRAM,
  OVERLAY_SUBSTRATE_EVIDENCE_PROGRAM,
  runPostEditOverlayPlateRestore,
} from './overlayPlateRestore';

const W = 8;
const H = 8;
const asset = (id: string, role: GeneralImageAsset['role']): GeneralImageAsset => {
  const pixels = encodeGeneralImagePixels(W, H, new Uint8Array(W * H * 4).fill(255))!;
  return { id, name: id, role, ...pixels };
};
const pixels = encodeGeneralImagePixels(W, H, new Uint8Array(W * H * 4).fill(200))!;

function stubRunner(evidence: 0 | 1) {
  const programs: string[] = [];
  return {
    programs,
    runner: {
      async experiment(request: GeneralImageExperimentRequest): Promise<GeneralImageExperimentOutcome> {
        programs.push(request.program);
        if (request.program === OVERLAY_SUBSTRATE_EVIDENCE_PROGRAM) {
          return { kind: 'observation', report: { summary: 'evidence', measurements: { overlaySubstrateTransmits: evidence } } };
        }
        return {
          kind: 'candidate',
          pixels,
          report: {
            summary: 'Restored overlay-text plates and leveled flat panels on device. [rects plates=1,1,4,4 panels=]',
            measurements: { overlayPlateRestoreApplied: 1, overlayPlateIsTranslucent: 1, overlayPlateHasDropShadow: 0, overlayPlateCount: 1, overlayPlatePixels: 9, overlayPlateWhiteCleanedPx: 0, overlayPlateChangedPixels: 9 },
          },
        };
      },
    },
  };
}

const run = (runner: ReturnType<typeof stubRunner>['runner']) => runPostEditOverlayPlateRestore({
  taskId: 't', intentEpoch: 0, source: asset('source', 'source'), editResult: pixels, mask: asset('mask', 'mask'), runner, signal: new AbortController().signal,
});

describe('overlay plate restore trigger', () => {
  it('runs the restore program when the substrate shows through the mark', async () => {
    const { runner, programs } = stubRunner(1);
    const outcome = await run(runner);
    expect(programs).toEqual([OVERLAY_SUBSTRATE_EVIDENCE_PROGRAM, OVERLAY_PLATE_RESTORE_PROGRAM]);
    expect(outcome?.applied).toBe(true);
  });

  it('never runs the restore program, or touches pixels, without substrate evidence (opaque sticker)', async () => {
    const { runner, programs } = stubRunner(0);
    expect(await run(runner)).toBeNull();
    expect(programs).toEqual([OVERLAY_SUBSTRATE_EVIDENCE_PROGRAM]);
  });

  it('spawns no sandbox probe when pass 1 proved the target opaque (sticker/cable)', async () => {
    const { runner, programs } = stubRunner(1);
    const evidence = recordLocalRemovalEvidence(undefined, { removalMethod: 3 });
    expect(localRemovalProvesOpaque(evidence)).toBe(true);
    const outcome = await runPostEditOverlayPlateRestore({
      taskId: 't', intentEpoch: 0, source: asset('source', 'source'), editResult: pixels, mask: asset('mask', 'mask'), runner,
      signal: new AbortController().signal, skipSubstrateProbe: localRemovalProvesOpaque(evidence),
    });
    expect(outcome).toBeNull();
    expect(programs).toEqual([]);
  });

  it('keeps the probe for translucent overlays and when pass 1 left no evidence', async () => {
    expect(localRemovalProvesOpaque(undefined)).toBe(false);
    expect(localRemovalProvesOpaque(recordLocalRemovalEvidence(undefined, { removalMethod: 0 }))).toBe(false);
    const translucent = recordLocalRemovalEvidence(undefined, { removalMethod: 2, overlayAlpha: 0.4 });
    expect(localRemovalProvesOpaque(translucent)).toBe(false);
    // One opaque and one translucent mark in the same task: the probe still runs.
    expect(localRemovalProvesOpaque(recordLocalRemovalEvidence(translucent, { removalMethod: 3 }))).toBe(false);
    // Translucent ink that failed unmix (flag set, fell back to LaMa) is still translucent evidence.
    expect(localRemovalProvesOpaque(recordLocalRemovalEvidence(undefined, { removalMethod: 3, translucentInkEvidence: 1 }))).toBe(false);
    const { runner, programs } = stubRunner(1);
    const outcome = await runPostEditOverlayPlateRestore({
      taskId: 't', intentEpoch: 0, source: asset('source', 'source'), editResult: pixels, mask: asset('mask', 'mask'), runner,
      signal: new AbortController().signal, skipSubstrateProbe: localRemovalProvesOpaque(translucent),
    });
    expect(programs).toEqual([OVERLAY_SUBSTRATE_EVIDENCE_PROGRAM, OVERLAY_PLATE_RESTORE_PROGRAM]);
    expect(outcome?.applied).toBe(true);
  });

  it('treats a failed or refused evidence probe as no evidence', async () => {
    const throwing = { async experiment(): Promise<GeneralImageExperimentOutcome> { throw new Error('sandbox down'); } };
    expect(await run(throwing)).toBeNull();
  });

  it('opens only for a removal request; the retired text predicate stays off', () => {
    expect(isOverlayPlateRestoreIntent(['Remove the red promotional text', 'keep the mailbox'])).toBe(true);
    expect(isOverlayPlateRestoreIntent(['Make the sky bluer'])).toBe(false);
    expect(isOverlayPlateRestoreIntent([null, undefined])).toBe(false);
    expect(isOverlayTextRemovalTask(['Remove the red promotional text'])).toBe(false);
  });
});

const PYTHON_HARNESS = `
import json, sys
import numpy as np
exec(open(sys.argv[1]).read())
h, w = 184, 220
y, x = np.indices((h, w))
base = np.zeros((h, w, 3), dtype=np.float32)
base[:] = (152, 154, 158)
base += (y[..., None] - h / 2) * 0.15
base[(x >= 90) & (x < 130) & (y >= 50) & (y < 135)] = (58, 60, 66)
base[(x >= 106) & (x < 114) & (y >= 85) & (y < 105)] = (18, 18, 20)
base[:, 40:42] = (110, 112, 116)
base += np.random.default_rng(5).normal(0, 1.5, size=base.shape)
source = np.full((h, w, 4), 255, dtype=np.uint8)
source[..., :3] = np.clip(np.rint(base), 0, 255)
mask = np.zeros((h, w), dtype=bool)
mask[64:120, 30:200] = True
def measure(marked):
    m = np.zeros((h, w, 4), dtype=np.uint8)
    m[mask, 3] = 255
    r = edit({'src': marked, 'mask': m}, {'sourceAssetId': 'src'})
    return r['measurements']['overlaySubstrateTransmits']
translucent = source.copy()
translucent[mask, :3] = np.clip(np.rint(0.35 * source[mask, :3] + 0.65 * np.array([210, 28, 28])), 0, 255)
sticker = source.copy()
sticker[mask, :3] = (210, 28, 28)
print(json.dumps({'translucent': measure(translucent), 'sticker': measure(sticker), 'clean': measure(source)}))
`;

const pythonReady = spawnSync('python3', ['-c', 'import numpy, scipy'], { encoding: 'utf8' }).status === 0;

describe.skipIf(!pythonReady)('substrate evidence program in the real sandbox toolkit', () => {
  it('measures translucent ink as transmitting and an opaque sticker or a clean mask as not', async () => {
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'plate-evidence-'));
    const program = join(dir, 'program.py');
    const harness = join(dir, 'harness.py');
    writeFileSync(program, OVERLAY_SUBSTRATE_EVIDENCE_PROGRAM);
    writeFileSync(harness, PYTHON_HARNESS);
    const result = spawnSync('python3', [harness, program], { encoding: 'utf8', timeout: 60_000 });
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toEqual({ translucent: 1, sticker: 0, clean: 0 });
  });
});
