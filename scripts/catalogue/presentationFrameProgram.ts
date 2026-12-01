import { compileRoleProgramToLayerProgram } from '@/lib/automation/generalImage/roleProgram';
import { ROLE_PROGRAM_SCHEMA, type RoleProgram, type RoleProgramPolicies } from '@/lib/automation/generalImage/roleProgramTypes';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { LayerProgram, PartAtlas, PixelRect, Raster, ReframeSpec, Rgb } from '@/lib/automation/generalImage/layerProgramTypes';
import type { MarkOptions } from '../studioAssets/pixels/contract';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { runSource } from '@/lib/automation/generalImage/sources/runSource';
import { alignApprovedBaseline, measureProductContactY, validBaselineFraction, type BaselineEvidence } from '@/lib/automation/generalImage/methodLocalFraming';
import { planLayout, type LayoutTransform } from '@/lib/marketplace/layout';
import type { Rect } from '@/lib/marketplace/types';
import { wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';

type Frame = Extract<ReframeSpec, { kind: 'frame' }>;
export interface PresentationMarkBinding {
  readonly sha256: string;
  readonly options: MarkOptions;
  readonly outputs: readonly { readonly name: string; readonly width: number; readonly height: number }[];
}
export interface PresentationFrameContinuation {
  readonly program: LayerProgram;
  readonly mark: PresentationMarkBinding | null;
}

export async function runPresentationFrame<T>(input: {
  readonly source: Raster;
  readonly sourceSha256: string;
  readonly subject: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly margin: number;
  readonly background: Rgb;
  readonly shadow: NonNullable<RoleProgramPolicies['shadow']>;
  readonly toneSync: NonNullable<RoleProgramPolicies['toneSync']>;
  readonly mark?: PresentationMarkBinding | null;
  readonly baseline?: { readonly fraction: number; readonly admitted: boolean; readonly clipped: boolean; readonly markBox?: Rect | null };
  readonly render: (source: Raster, frame: Frame, policies: RoleProgramPolicies, transform?: LayoutTransform) => Promise<{ raster: Raster; evidence: T }> | { raster: Raster; evidence: T };
}): Promise<{ raster: Raster; evidence: T; continuation: PresentationFrameContinuation; baseline?: BaselineEvidence }> {
  const size = { width: input.source.width, height: input.source.height };
  if (input.subject.length !== size.width * size.height) throw new Error('Presentation subject dimensions do not match the source.');
  const baseline = input.baseline;
  if (baseline && !validBaselineFraction(baseline.fraction)) throw new Error('Invalid presentation baseline.');
  let placement: ReturnType<typeof alignApprovedBaseline> | undefined;
  if (baseline) {
    const box = wholeProductBounds(input.subject, size);
    if (!box) throw new Error('Presentation subject is empty.');
    const canvas = { width: input.width, height: input.height };
    const centred = planLayout(box, size, { exportCanvas: canvas,
      fill: { min: null, targetMin: 0, targetMax: 1, layoutTarget: 1 - 2 * input.margin } });
    const clipped = baseline.clipped || box.x === 0 || box.y === 0 || box.x + box.width === size.width || box.y + box.height === size.height;
    const contactY = baseline.admitted && !clipped ? measureProductContactY(input.subject, size, box) : null;
    placement = alignApprovedBaseline(centred, baseline.fraction, contactY, input.margin, baseline.markBox, clipped);
  }
  const atlas: PartAtlas = {
    workingSize: size,
    nativeSize: size,
    listParts: () => input.mark ? ['subject', 'brand-mark-slot'] : ['subject'],
    listPicks: () => [],
    isReliable: () => true,
    getMask(ref, _grid, roi?: PixelRect) {
      if (!('part' in ref) || ref.part !== 'subject') return null;
      if (!roi) return input.subject;
      const crop = new Uint8Array(roi.width * roi.height);
      for (let y = 0; y < roi.height; y++) {
        const start = (roi.y + y) * size.width + roi.x;
        crop.set(input.subject.subarray(start, start + roi.width), y * roi.width);
      }
      return crop;
    },
  };
  const template: RoleProgram = {
    schema: ROLE_PROGRAM_SCHEMA,
    templateId: 'presentation-frame',
    name: 'Presentation frame',
    description: 'Frame the product for the presentation.',
    execution: 'device-local',
    parameters: [],
    pre: [],
    reframe: {
      kind: 'frame', width: input.width, height: input.height,
      square: input.width === input.height, margin: input.margin, marginPixels: null,
      subject: { role: 'subject' }, padding: input.background,
    },
    post: input.mark ? [{
      id: 'mark', kind: 'patch', intent: 'Place the supplied mark.',
      where: { role: 'brand-mark-slot' },
      source: { asset: `mark:${input.mark.sha256}`, fit: 'native', opacity: input.mark.options.opacity },
      detail: 'none',
    }] : [],
    policies: { personProtection: 'fail-closed', browserFallback: 'degrade', shadow: input.shadow, toneSync: input.toneSync },
  };
  const compiled = compileRoleProgramToLayerProgram(template, { sourceSha256: input.sourceSha256, atlas, tier: 'browser-only' });
  if (compiled.missingRequiredRoles.length) throw new Error('Presentation subject could not be bound.');
  const captured: { evidence?: T } = {};
  const result = await executeLayerProgram({
    program: { ...compiled.program, post: [] },
    atlas,
    cache: createLayerRenderCache(),
    target: 'native-keep',
    workingSource: input.source,
    resolveMatte,
    runSource,
    executeReframe: async (source, frame) => {
      if (frame.kind !== 'frame') throw new Error('Expected a presentation frame.');
      const rendered = await input.render(source, frame, template.policies, placement?.transform);
      captured.evidence = rendered.evidence;
      return { raster: rendered.raster, frame: null };
    },
  });
  if (result.aborted || captured.evidence === undefined) throw new Error('Presentation framing did not produce evidence.');
  return { raster: result.raster, evidence: captured.evidence, continuation: { program: compiled.program, mark: input.mark ?? null },
    ...(placement ? { baseline: placement.evidence } : {}) };
}
