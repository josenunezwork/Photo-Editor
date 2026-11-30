/** Run with npm run engine:guards -- packing before changing host-shipped worker Python. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { GeneralImageLayerSourceRequest } from '@/lib/automation/generalImage/layerSourceProtocol';
import { GENERAL_IMAGE_REMOVAL_SOURCE_ID, GENERAL_IMAGE_REMOVAL_SOURCE_NAME } from '@/lib/automation/generalImage/operationRemoval';
import { GENERAL_IMAGE_RECOLOR_REPAIR_MODES } from '@/lib/automation/generalImage/operationSkillSupport';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';
import { executeWorkerLayerSource } from './layerSourceExecutor';
import { prepareMeasuredMarkRemoval } from './measuredMarkRemoval';
import { OVERLAY_PLATE_RESTORE_PROGRAM } from './overlayPlateRestore';
import { prepareGeneralImageWorkerSkillVariant, type WorkerLocalSkillOperation } from './operationLocalSkillProgram';
import { GENERAL_IMAGE_HOST_PYTHON_SHA256, GENERAL_IMAGE_PYTHON_HELPER_NAMES, generalImageProgramCharacterBudget, prepareGeneralImageProgram } from './pythonPreludes';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from './pythonToolContext';
import type { GeneralImageComputeRunner } from './service';

const HEADROOM = 1500;
const version = GENERAL_IMAGE_PROTOCOL;
const taskId = 'packing-proof';
const crop = encodeGeneralImagePixels(16, 16, new Uint8Array(16 * 16 * 4).fill(255))!;
const full = { x: 0, y: 0, width: 16, height: 16 };
const mask = new Uint8Array(16 * 16 * 4);
mask[(8 * 16 + 8) * 4 + 3] = 255;
const alpha8Base64 = Buffer.from(mask.filter((_, i) => i % 4 === 3)).toString('base64');
const source = { ...crop, role: 'source' as const, id: GENERAL_IMAGE_REMOVAL_SOURCE_ID, name: GENERAL_IMAGE_REMOVAL_SOURCE_NAME };
const request = { version, taskId, intentEpoch: 0, program: '', assets: [source] };
const floor = new Uint8Array(mask.length);
floor[(9 * 16 + 8) * 4 + 3] = 255;
const bools = [false, true];
const boolPairs = bools.flatMap(a => bools.map(b => [a, b] as const));
const maxPrecision = 0.12345678901234568;

function checkHeadroom(entry: string, program: string) {
  const prepared = prepareGeneralImageProgram(program);
  expect(prepared, `${entry} exceeds the worker cap`).not.toBeNull();
  expect(GENERAL_IMAGE_LIMITS.maxProgramCharacters - prepared!.program.length, entry).toBeGreaterThanOrEqual(HEADROOM);
}

describe('worker entrypoint packing', () => {
  it('leaves headroom in the programs emitted by both measured removal entrypoints and all layer source flag combinations', async () => {
    const shared = { version, taskId, crop, alpha8Base64 };
    const recolors = [0, maxPrecision].flatMap(featherPx => boolPairs.flatMap(([protectHardware, unmixEdges]) =>
      [undefined, alpha8Base64].map(protect8Base64 => ({
        ...shared, kind: 'recolor-surface' as const, strength: 0.9876543210987654, featherPx, protectHardware, unmixEdges,
        targetRgb: [255, 255, 255] as const, protect8Base64,
      }))));
    const requests: GeneralImageLayerSourceRequest[] = [
      ...recolors,
      ...bools.map(requireVerified => ({ version, taskId, kind: 'donor' as const, fullPhoto: crop, roi: full, alpha8Base64, requireVerified })),
      ...boolPairs.map(([inpaintQualified, ventGuard]) => ({ ...shared, kind: 'remove-mark' as const, inpaintQualified, ventGuard })),
      { ...shared, kind: 'lama' },
      { version, taskId, crop, kind: 'ground-composite', subjectAlpha8Base64: alpha8Base64, floorAlpha8Base64: alpha8Base64,
        harmonize: maxPrecision, contact: maxPrecision },
    ];
    for (const layerRequest of requests) {
      const captured: GeneralImageExperimentRequest[] = [];
      const runner: GeneralImageComputeRunner = {
        available: async () => true, cancel: async () => {},
        qualifiedPythonTools: () => qualifiedGeneralImagePythonTools({
          imageId: `sha256:${'a'.repeat(64)}`, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, inpaintRegion: GENERAL_IMAGE_INPAINT_HELPER_REVISION,
        }),
        async experiment(input) {
          captured.push(input);
          return { kind: 'observation', report: { summary: 'Packing probe', measurements: {} } };
        },
      };
      await executeWorkerLayerSource(layerRequest, runner, new AbortController().signal);
      expect(captured, layerRequest.kind).toHaveLength(1);
      checkHeadroom(layerRequest.kind, captured[0]!.program);
    }
    for (const [inpaint, vent] of boolPairs) {
      const typed = prepareMeasuredMarkRemoval(request, { crop: full, mask: { x: 6, y: 6, width: 4, height: 4 } }, inpaint, vent);
      expect(typed).not.toBeNull();
      checkHeadroom(`typed measured removal inpaint=${inpaint} vent=${vent}`, typed!.program);
    }
  });

  it('leaves headroom for local skills and every individual named helper entrypoint', () => {
    for (const helper of GENERAL_IMAGE_PYTHON_HELPER_NAMES) checkHeadroom(helper, `edit = ${helper}`);
    checkHeadroom('overlay plate restore', OVERLAY_PLATE_RESTORE_PROGRAM);
    const box = { left: 1100, top: 1200, right: 8900, bottom: 8700 };
    const subject = { ...encodeGeneralImagePixels(16, 16, mask)!, id: 'subject-mask', name: 'Subject', role: 'mask' as const };
    const floorAsset = { ...encodeGeneralImagePixels(16, 16, floor)!, id: 'floor-mask', name: 'Floor', role: 'reference' as const };
    const recolor: WorkerLocalSkillOperation = {
      kind: 'recolor-surface', parameters: { ...box, red: 255, green: 255, blue: 255 },
      variants: [{ strength: 0.9876543210987654, featherPx: maxPrecision }, { strength: 0.5, featherPx: 0 }],
    };
    const ground: WorkerLocalSkillOperation = {
      kind: 'ground-composite', parameters: { ...box, floorLeft: 0, floorTop: 8700, floorRight: 10000, floorBottom: 10000 },
      variants: [{ harmonize: maxPrecision, contact: maxPrecision }, { harmonize: 0, contact: 0.65 }],
    };
    for (const scope of [undefined, [9997, 9998, 9999, 10000] as const]) {
      for (const repairMode of [undefined, ...GENERAL_IMAGE_RECOLOR_REPAIR_MODES]) {
        const prepared = prepareGeneralImageWorkerSkillVariant({ ...request, assets: [source, subject] }, recolor, 0, { scope, repairMode });
        expect(prepared).not.toBeNull();
        checkHeadroom('recolor local skill', prepared!.program);
      }
    }
    const prepared = prepareGeneralImageWorkerSkillVariant({ ...request, assets: [source, subject, floorAsset] }, ground, 0);
    expect(prepared).not.toBeNull();
    checkHeadroom('ground local skill', prepared!.program);
  });

  it('rejects the reconstructed historical 33,150-character measured-removal payload', () => {
    const raw = readFileSync(new URL('./measuredMarkRemoval.py', import.meta.url), 'utf8')
      + '\n_MEASURED_REMOVAL_INPAINT_QUALIFIED = False\n_MEASURED_REMOVAL_VENT_GUARD = False';
    const legacyHeadroom = generalImageProgramCharacterBudget(raw).previousProgramRemainingCharacters!;
    // Reconstruct the overflow without depending on the old branch or a worker container.
    const overflow = raw + '#'.repeat(Math.max(0, legacyHeadroom + (33_150 - GENERAL_IMAGE_LIMITS.maxProgramCharacters)));
    expect(prepareGeneralImageProgram(overflow)).toBeNull();
  });

  it('hashes the raw bytes of each shipped source file', () => {
    expect(Object.keys(GENERAL_IMAGE_HOST_PYTHON_SHA256)).toHaveLength(14);
    for (const [path, digest] of Object.entries(GENERAL_IMAGE_HOST_PYTHON_SHA256)) {
      expect(digest, path).toBe(createHash('sha256').update(readFileSync(new URL(path, import.meta.url))).digest('hex'));
    }
  });
});
