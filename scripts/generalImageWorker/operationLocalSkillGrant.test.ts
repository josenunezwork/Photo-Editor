import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentRequest, type GeneralImageExperimentOutcome } from '@/lib/automation/generalImage/types';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageOperationScene } from '@/lib/automation/generalImage/operationRegistry';
import {
  classifyGeneralImageRecolorRepairMode,
  GENERAL_IMAGE_LOCAL_SKILL_PROGRAM_ID,
  generalImageRecolorRepairProgram,
} from '@/lib/automation/generalImage/operationSkillSupport';
import { prepareLocalSkillDispatch, createLocalSkillGrant, verifyLocalSkillDispatch } from './operationLocalSkillGrant';
import { GeneralImageTaskRegionRegistry } from './taskRegionRegistry';

const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

function fixture() {
  const width = 48, height = 48;
  const size = { width, height };
  const data = new Uint8Array(width * height * 4).fill(192);
  const source = { ...encodeGeneralImagePixels(width, height, data)!, id: 'source', role: 'source' as const, name: 'Photo' };
  const registry = new GeneralImageTaskRegionRegistry('task', [source]);
  registry.useIntentEpoch(0);
  const alpha = new Uint8Array(width * height);
  for (let y = 18; y < 30; y++) alpha.fill(255, y * width + 18, y * width + 30);
  registry.admitNative([{ id: 'region_1_1', taskId: 'task', intentEpoch: 0, sourceAssetId: source.id,
    sourceSha256: digest(data), maskSha256: digest(alpha), width, height, provenance: 'model', modelId: 'sam3.1-multiplex',
    checkpointSha256: 'a'.repeat(64), version: 1, bounds: { x: 18, y: 18, width: 12, height: 12 }, coverage: 1 / 16,
    score: 0.9, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null, alpha8Base64: Buffer.from(alpha).toString('base64') }]);
  const scene: GeneralImageOperationScene = { native: size, working: size, backdrop: 'uncertain', subject: null,
    tilt: null, corners: [], logoReference: false, upscale: false, localSkills: 'evaluation', localSkillSegmentation: true };
  const grant = createLocalSkillGrant({ kind: 'recolor-surface', parameters: { left: 3750, top: 3750, right: 6250, bottom: 6250,
    red: 12, green: 44, blue: 75 }, variants: [{ strength: 1, featherPx: 1 }, { strength: 0.8, featherPx: 2 }] }, scene, 0)!;
  const input: GeneralImageExperimentRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0,
    program: GENERAL_IMAGE_LOCAL_SKILL_PROGRAM_ID + ':0', assets: [{ ...source, name: 'Native skill detail' }], maskRegionIds: ['region_1_1'] };
  return { data, input, registry, grant, source, inside: (width * 18 + 18) * 4 };
}

describe('local skill worker grant', () => {
  it('binds declared variants to one source crop and live semantic mask', () => {
    const { data, input, registry, grant, source } = fixture();
    expect(prepareLocalSkillDispatch({ ...input, intentEpoch: 1 }, grant, registry)).toBeNull();
    expect(prepareLocalSkillDispatch({ ...input, maskRegionIds: ['missing'] }, grant, registry)).toBeNull();
    const forged = data.slice(); forged[0] = 244;
    expect(prepareLocalSkillDispatch({ ...input, assets: [{ ...source, ...encodeGeneralImagePixels(source.width, source.height, forged)!,
      name: 'Native skill detail' }] }, grant, registry)).toBeNull();
    expect(prepareLocalSkillDispatch(input, grant, registry)?.request.program).toContain('def edit');
    expect(prepareLocalSkillDispatch(input, grant, registry)).toBeNull();
    expect(prepareLocalSkillDispatch({ ...input, program: GENERAL_IMAGE_LOCAL_SKILL_PROGRAM_ID + ':1' }, grant, registry)).not.toBeNull();
    expect(prepareLocalSkillDispatch({ ...input, program: GENERAL_IMAGE_LOCAL_SKILL_PROGRAM_ID + ':2' }, grant, registry)).toBeNull();
  });

  it.each(['supported', 'exterior', 'alpha'] as const)('checks a native worker patch with %s change', delta => {
    const { data, input, grant, registry, source, inside } = fixture();
    const dispatch = prepareLocalSkillDispatch(input, grant, registry)!;
    const output = data.slice();
    output[inside] = 50;
    if (delta === 'exterior') output[0] = 12;
    if (delta === 'alpha') output[inside + 3] = 255;
    const result: GeneralImageExperimentOutcome = { kind: 'candidate',
      pixels: encodeGeneralImagePixels(source.width, source.height, output)!,
      report: { summary: 'Local recolor.', measurements: {} } };
    expect(verifyLocalSkillDispatch(dispatch, result)).toBe(delta === 'supported' ? result : null);
  });

  it('admits at most one bounded recolor repair bound to the initial crop and mask and rejects changes outside the admitted box', () => {
    const { data, input, grant, registry, source } = fixture();
    const repairInput = { ...input, program: generalImageRecolorRepairProgram('edge-reach') };
    // Repair cannot run before an initial variant binds the crop and mask.
    expect(prepareLocalSkillDispatch(repairInput, grant, registry)).toBeNull();
    const first = prepareLocalSkillDispatch(input, grant, registry)!;
    expect(first).not.toBeNull();
    expect(first.request.program).toContain('"edgeMarginPx":12');

    const repaired = prepareLocalSkillDispatch(repairInput, grant, registry);
    expect(repaired?.request.program).toContain('"repairMode":"edge-reach"');
    // At most one bounded repair per task grant.
    expect(prepareLocalSkillDispatch({ ...input, program: generalImageRecolorRepairProgram('hardware-rim') }, grant, registry)).toBeNull();

    // A pixel just outside the admitted 18..30 scope box (17, 18) is still rejected even with edge growth enabled.
    const outsideBox = data.slice();
    outsideBox[(48 * 18 + 17) * 4] = 50;
    const rejected: GeneralImageExperimentOutcome = {
      kind: 'candidate',
      pixels: encodeGeneralImagePixels(source.width, source.height, outsideBox)!,
      report: { summary: 'Leaked outside admitted box.', measurements: {} },
    };
    expect(verifyLocalSkillDispatch(repaired!, rejected)).toBeNull();
  });

  it('classifies repairable recolor critic defects into closed repair modes and returns null on non-recolor failures', () => {
    expect(classifyGeneralImageRecolorRepairMode('Thin tan strips remain along the sloping top rim and right outer upright.', [])).toBe('edge-reach');
    expect(classifyGeneralImageRecolorRepairMode('Broken pale slivers along the lower door lip and base seams interrupt the navy finish.', [])).toBe('seam-highlights');
    expect(classifyGeneralImageRecolorRepairMode('The recessed handle rims show jagged pale borders against the blue.', [])).toBe('hardware-rim');
    expect(classifyGeneralImageRecolorRepairMode('The flat door crop reads darker than #2B4568.', [])).toBe('tone-lift');
    expect(classifyGeneralImageRecolorRepairMode('The locker finish is too pale and washed out.', [])).toBe('tone-deepen');
    expect(classifyGeneralImageRecolorRepairMode('The locker doors were warped and the white background changed.', [])).toBeNull();
  });
});
