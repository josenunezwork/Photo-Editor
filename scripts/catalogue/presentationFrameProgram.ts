import { compileRoleProgramToLayerProgram } from '@/lib/automation/generalImage/roleProgram';
import { ROLE_PROGRAM_SCHEMA, type RoleProgram, type RoleProgramPolicies } from '@/lib/automation/generalImage/roleProgramTypes';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { LayerProgram, PartAtlas, PixelRect, Raster, ReframeSpec, Rgb } from '@/lib/automation/generalImage/layerProgramTypes';
import type { MarkOptions } from '../studioAssets/pixels/contract';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { runSource } from '@/lib/automation/generalImage/sources/runSource';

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
  readonly render: (source: Raster, frame: Frame, policies: RoleProgramPolicies) => Promise<{ raster: Raster; evidence: T }> | { raster: Raster; evidence: T };
}): Promise<{ raster: Raster; evidence: T; continuation: PresentationFrameContinuation }> {
  const size = { width: input.source.width, height: input.source.height };
  if (input.subject.length !== size.width * size.height) throw new Error('Presentation subject dimensions do not match the source.');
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
      const rendered = await input.render(source, frame, template.policies);
      captured.evidence = rendered.evidence;
      return { raster: rendered.raster, frame: null };
    },
  });
  if (result.aborted || captured.evidence === undefined) throw new Error('Presentation framing did not produce evidence.');
  return { raster: result.raster, evidence: captured.evidence, continuation: { program: compiled.program, mark: input.mark ?? null } };
}
