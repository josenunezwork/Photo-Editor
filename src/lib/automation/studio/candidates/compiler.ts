/**
 * Creative Studio V1 candidate compiler.
 *
 * Candidate specs are intentionally permissive data contracts: they can be
 * produced by a local authoring surface without acquiring execution authority.
 * This compiler is the narrow bridge to the renderer. It admits any candidate
 * whose authored `CreativeLayoutV1` survives the closed layout grammar and
 * whose pixel elements are the exact projection of that layout through the one
 * shared `mapStudioFrameToPixelsV1`, and emits inert internal steps. Widening
 * what a layout may *say* grants it nothing: nothing in this module is an
 * editor command, and no parsed value reaches execution from here.
 */
import {
  CREATIVE_STUDIO_V1,
  CREATIVE_STUDIO_CANVAS_MATERIALIZER_V1,
  CREATIVE_STUDIO_MATERIALIZATION_MAPPING_V1,
  digestCreativeStudioArtifactV1,
  parseCreativeDirectionV1,
  parseCreativeLayoutV1,
  parseDesignCandidateSpecV1,
  type CreativeDirectionV1,
  type CreativeLayoutV1,
  type CreativeStudioLayoutFrameV1,
  type DesignCandidateSpecV1,
  type StudioDigest,
} from '@/lib/automation/studio/contracts';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { digestCanonicalJson } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import {
  CREATIVE_STUDIO_CANDIDATE_COUNT_V1,
  CREATIVE_STUDIO_SYSTEM_PRESETS_V1,
  type CreativeStudioSystemPresetIdV1,
} from '@/lib/automation/studio/presets';
import { mapStudioFrameToPixelsV1 } from '@/lib/automation/studio/frameMapping';
import { projectedCreativeLayoutV1 } from '@/lib/automation/studio/layoutProjection';
import { STUDIO_PREPARATION_LIMITS_V1 } from '@/lib/automation/studio/preparationLimits';
import { assessCreativeLayoutSetDistinctnessV1 } from './distinctness';

export { CREATIVE_STUDIO_CANDIDATE_COUNT_V1, CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1, CREATIVE_STUDIO_SYSTEM_PRESETS_V1 } from '@/lib/automation/studio/presets';
export type { CreativeStudioPresetFrameV1, CreativeStudioSystemPresetIdV1, CreativeStudioSystemPresetV1 } from '@/lib/automation/studio/presets';

export const CREATIVE_STUDIO_CANDIDATE_COMPILER_V1 = 'creative-studio-candidate-compiler-v1' as const;
/** Bumped only with a reviewed Canvas-owned materializer grammar change. */
export { CREATIVE_STUDIO_CANVAS_MATERIALIZER_V1, CREATIVE_STUDIO_MATERIALIZATION_MAPPING_V1 } from '@/lib/automation/studio/contracts';
/** @deprecated Use CREATIVE_STUDIO_CANVAS_MATERIALIZER_V1. */
export const CREATIVE_STUDIO_MATERIALIZER_VERSION_V1 = CREATIVE_STUDIO_CANVAS_MATERIALIZER_V1;
/** @deprecated Use CREATIVE_STUDIO_MATERIALIZATION_MAPPING_V1. */
export const CREATIVE_STUDIO_MATERIALIZATION_MAPPING_VERSION_V1 = CREATIVE_STUDIO_MATERIALIZATION_MAPPING_V1;

export type CompiledCandidateStepV1 =
  | Readonly<{ kind: 'embed-source-composite'; frame: CreativeStudioLayoutFrameV1; fit: 'cover' }>
  | Readonly<{ kind: 'apply-system-look'; look: CreativeLayoutV1['look']; frame: CreativeStudioLayoutFrameV1 }>
  | Readonly<{ kind: 'add-editable-text-slot'; slot: 'headline' | 'body'; frame: CreativeStudioLayoutFrameV1 }>
  | Readonly<{ kind: 'add-editable-shape-slot'; shape: 'rectangle'; frame: CreativeStudioLayoutFrameV1 }>;

export interface CompiledDesignCandidateV1 {
  readonly version: typeof CREATIVE_STUDIO_CANDIDATE_COMPILER_V1;
  readonly kind: 'compiled-design-candidate';
  readonly candidateDigest: StudioDigest;
  readonly materializationDigest: StudioDigest;
  readonly materializerVersion: typeof CREATIVE_STUDIO_MATERIALIZER_VERSION_V1;
  readonly mappingVersion: typeof CREATIVE_STUDIO_MATERIALIZATION_MAPPING_VERSION_V1;
  readonly directionDigest: StudioDigest;
  /** Layout identity is a digest of parsed data, never a preset table position. */
  readonly layoutDigest: StudioDigest;
  readonly layout: CreativeLayoutV1;
  readonly source: DesignCandidateSpecV1['source'];
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly steps: readonly CompiledCandidateStepV1[];
}
export type VerifiedCandidateMaterializationRequestV1 = CompiledDesignCandidateV1;

/**
 * A collapsed set is a different failure from a duplicated one, and says so.
 * `duplicate-candidate` means two proposals are literally the same artifact;
 * `collapsed-direction-set` means they are different artifacts expressing one
 * composition. The refusal carries the maximum mutually-distinct subset and a
 * plain-language reason so the caller can surface a short board honestly — it
 * deliberately carries no substitute for the collapsed slot.
 */
export interface CollapsedDirectionSetV1 {
  readonly code: 'collapsed-direction-set';
  /** Candidate digests of the directions that survive as independent proposals. */
  readonly distinctSubset: readonly StudioDigest[];
  readonly collapsedPairs: readonly (readonly [StudioDigest, StudioDigest])[];
  readonly reason: string;
}

export type CompileDirectionsResultV1 =
  | Readonly<{ code: 'compiled'; candidates: readonly [CompiledDesignCandidateV1, CompiledDesignCandidateV1, CompiledDesignCandidateV1] }>
  | Readonly<CollapsedDirectionSetV1>
  | Readonly<{ code: 'invalid-input' | 'wrong-candidate-count' | 'source-mismatch' | 'brief-mismatch' | 'duplicate-direction' | 'duplicate-candidate' | 'unsupported-layout' }>;

function sameSource(left: DesignCandidateSpecV1['source'], right: DesignCandidateSpecV1['source']): boolean {
  return left.sourceDigest === right.sourceDigest && left.sourceRevision === right.sourceRevision;
}

/**
 * The one verification rule: the candidate's authored layout must survive the
 * closed grammar, and its pixel elements must be exactly what the single shared
 * mapping produces from that layout. Authoring and verification therefore
 * cannot drift, because verification is recompute-and-require-equality — never
 * a tolerance, never a repair. It is shared with the Creative Council, which
 * gates the paths that have no compile behind them.
 */
const layoutFor = projectedCreativeLayoutV1;

/**
 * What this layout will cost the preparer, in exact RGBA bytes, at this exact
 * canvas. The treatment frame is skipped because the look it carries is an
 * effect chain on the image layer and allocates nothing of its own — the same
 * accounting `plannedStudioCandidateBytesV1` performs downstream.
 *
 * The byte budget is part of what a layout may say. Without this, the grammar
 * admits layouts — a full-bleed photograph under a full-bleed panel, say — that
 * the preparer must then refuse, and the caller is told the render failed when
 * the truthful answer is that the layout is not supported.
 */
function plannedLayoutBytesV1(layout: CreativeLayoutV1, canvasWidth: number, canvasHeight: number): number | null {
  let total = 0;
  for (const frame of layout.frames) {
    if (frame.role === 'treatment') continue;
    const mapped = mapStudioFrameToPixelsV1(frame, canvasWidth, canvasHeight);
    if (!mapped) return null;
    const bytes = mapped.width * mapped.height * 4;
    if (!Number.isSafeInteger(bytes) || !Number.isSafeInteger(total + bytes)) return null;
    total += bytes;
  }
  return total;
}
/** Detached value snapshots; canonical JSON deliberately rejects object aliases. */
function detachedLayout(layout: CreativeLayoutV1): unknown {
  return { version: layout.version, kind: layout.kind, look: layout.look, frames: layout.frames.map((frame) => ({ ...frame })) };
}

/** The one role-to-step mapping; presets and authored layouts both go through it. */
function stepForFrame(frame: CreativeStudioLayoutFrameV1, look: CreativeLayoutV1['look']): CompiledCandidateStepV1 | null {
  if (frame.role === 'image') return frame.fit === 'cover' ? Object.freeze({ kind: 'embed-source-composite', frame, fit: frame.fit }) : null;
  if (frame.role === 'treatment') return Object.freeze({ kind: 'apply-system-look', look, frame });
  if (frame.role === 'headline' || frame.role === 'body') return Object.freeze({ kind: 'add-editable-text-slot', slot: frame.role, frame });
  return frame.shape === 'rectangle' ? Object.freeze({ kind: 'add-editable-shape-slot', shape: frame.shape, frame }) : null;
}

async function compileOne(input: Readonly<{ direction: CreativeDirectionV1; spec: DesignCandidateSpecV1 }>): Promise<CompiledDesignCandidateV1 | null> {
  const layout = layoutFor(input.spec);
  if (!layout) return null;
  const plannedBytes = plannedLayoutBytesV1(layout, input.spec.canvasWidth, input.spec.canvasHeight);
  if (plannedBytes === null || plannedBytes > STUDIO_PREPARATION_LIMITS_V1.maxPreparedBytes) return null;
  const mapped = layout.frames.map((frame) => stepForFrame(frame, layout.look));
  if (mapped.some((step) => step === null)) return null;
  const steps = Object.freeze(mapped as CompiledCandidateStepV1[]);
  const candidateDigest = await digestCreativeStudioArtifactV1(input.spec);
  const directionDigest = await digestCreativeStudioArtifactV1(input.direction);
  const layoutDigest = await digestCreativeStudioArtifactV1(layout);
  // Canonical JSON deliberately rejects object aliases. The executable plan
  // keeps shared frozen frame identities for runtime validation, while its
  // digest uses detached value snapshots to bind those same exact values.
  const digestSteps = steps.map((step) => ({ ...step, frame: { ...step.frame } }));
  const materializationDigest = await digestCanonicalJson({ version: CREATIVE_STUDIO_CANDIDATE_COMPILER_V1, materializerVersion: CREATIVE_STUDIO_MATERIALIZER_VERSION_V1, mappingVersion: CREATIVE_STUDIO_MATERIALIZATION_MAPPING_VERSION_V1, kind: 'compiled-materialization-plan', candidateDigest, directionDigest, layoutDigest, source: input.spec.source, canvasWidth: input.spec.canvasWidth, canvasHeight: input.spec.canvasHeight, layout: detachedLayout(layout), steps: digestSteps }, AUTOMATION_CORE_BUDGETS.parser, { domain: CREATIVE_STUDIO_CANDIDATE_COMPILER_V1 });
  const compiled = Object.freeze({
    version: CREATIVE_STUDIO_CANDIDATE_COMPILER_V1,
    kind: 'compiled-design-candidate',
    candidateDigest,
    materializationDigest,
    materializerVersion: CREATIVE_STUDIO_MATERIALIZER_VERSION_V1,
    mappingVersion: CREATIVE_STUDIO_MATERIALIZATION_MAPPING_VERSION_V1,
    directionDigest,
    layoutDigest,
    layout,
    source: input.spec.source,
    canvasWidth: input.spec.canvasWidth,
    canvasHeight: input.spec.canvasHeight,
    steps,
  });
  return validateCompiledCandidatePlanV1(compiled) ? compiled : null;
}

/** Rebuilds one closed plan from the exact direction/spec pair for evidence binding. */
export async function compileExactCreativeStudioCandidateV1(directionValue: unknown, specValue: unknown): Promise<CompiledDesignCandidateV1 | null> {
  const direction = parseCreativeDirectionV1(directionValue);
  const spec = parseDesignCandidateSpecV1(specValue);
  if (!direction || !spec) return null;
  const directionDigest = await digestCreativeStudioArtifactV1(direction);
  if (spec.directionDigest !== directionDigest) return null;
  return compileOne({ direction, spec });
}

function canonicalSteps(layout: CreativeLayoutV1): readonly CompiledCandidateStepV1[] {
  const steps = layout.frames.map((frame) => stepForFrame(frame, layout.look));
  if (steps.some((step) => step === null)) throw new TypeError('Invalid Creative Studio layout.');
  return Object.freeze(steps as CompiledCandidateStepV1[]);
}

/** Rejects reordered, missing, duplicate, or foreign steps before rendering. */
const HASH = /^[0-9a-f]{64}$/;
function sameFrameValue(value: unknown, frame: CreativeStudioLayoutFrameV1): boolean {
  const r = readExactDataRecord(value, { required: ['role', 'x', 'y', 'width', 'height', 'textSource', 'palette', 'emphasis', 'preset', 'fit', 'shape'] });
  return r !== null && r.role === frame.role && r.x === frame.x && r.y === frame.y && r.width === frame.width && r.height === frame.height && r.textSource === frame.textSource && r.palette === frame.palette && r.emphasis === frame.emphasis && r.preset === frame.preset && r.fit === frame.fit && r.shape === frame.shape;
}
function validSourceValue(value: unknown): boolean {
  const r = readExactDataRecord(value, { required: ['sourceDigest', 'sourceRevision'] });
  return r !== null && typeof r.sourceDigest === 'string' && HASH.test(r.sourceDigest) && typeof r.sourceRevision === 'number' && Number.isSafeInteger(r.sourceRevision) && r.sourceRevision >= 0;
}

/**
 * Descriptor-safe validator for the only execution description a renderer may
 * receive. The layout is re-parsed out of the plan itself rather than looked up
 * in a preset table, so one code path serves preset and authored layouts alike.
 */
const PLAN_KEYS = ['version', 'kind', 'candidateDigest', 'materializationDigest', 'materializerVersion', 'mappingVersion', 'directionDigest', 'layoutDigest', 'layout', 'source', 'canvasWidth', 'canvasHeight', 'steps'] as const;
export function validateCompiledCandidatePlanV1(value: unknown): value is CompiledDesignCandidateV1 {
  try {
    const r = readExactDataRecord(value, { required: PLAN_KEYS });
    if (!r || r.version !== CREATIVE_STUDIO_CANDIDATE_COMPILER_V1 || r.kind !== 'compiled-design-candidate' || r.materializerVersion !== CREATIVE_STUDIO_MATERIALIZER_VERSION_V1 || r.mappingVersion !== CREATIVE_STUDIO_MATERIALIZATION_MAPPING_VERSION_V1 || typeof r.candidateDigest !== 'string' || !HASH.test(r.candidateDigest) || typeof r.materializationDigest !== 'string' || !HASH.test(r.materializationDigest) || typeof r.directionDigest !== 'string' || !HASH.test(r.directionDigest) || typeof r.layoutDigest !== 'string' || !HASH.test(r.layoutDigest) || typeof r.canvasWidth !== 'number' || typeof r.canvasHeight !== 'number' || !Number.isSafeInteger(r.canvasWidth) || !Number.isSafeInteger(r.canvasHeight) || r.canvasWidth < 1 || r.canvasHeight < 1 || r.canvasWidth > 100_000 || r.canvasHeight > 100_000) return false;
    const layout = parseCreativeLayoutV1(r.layout);
    if (!layout || !validSourceValue(r.source)) return false;
    const steps = readDenseDataArray(r.steps, layout.frames.length);
    if (!steps || steps.length !== layout.frames.length) return false;
    return layout.frames.every((frame, index) => {
      const step = readExactDataRecord(steps[index], { required: frame.role === 'image' ? ['kind', 'frame', 'fit'] : frame.role === 'treatment' ? ['kind', 'look', 'frame'] : frame.role === 'shape' ? ['kind', 'shape', 'frame'] : ['kind', 'slot', 'frame'] });
      if (!step || !sameFrameValue(step.frame, frame)) return false;
      if (frame.role === 'image') return step.kind === 'embed-source-composite' && step.fit === 'cover';
      if (frame.role === 'treatment') return step.kind === 'apply-system-look' && step.look === layout.look;
      if (frame.role === 'headline' || frame.role === 'body') return step.kind === 'add-editable-text-slot' && step.slot === frame.role;
      return step.kind === 'add-editable-shape-slot' && step.shape === 'rectangle';
    });
  } catch { return false; }
}

/** Verifies the digest separately because hashing is intentionally async. */
export async function verifyCompiledCandidateMaterializationDigestV1(value: unknown): Promise<boolean> {
  return (await createVerifiedCandidateMaterializationRequestV1(value)) !== null;
}

/** Rebuilds a safe canonical request, so ports never receive caller objects. */
export async function createVerifiedCandidateMaterializationRequestV1(value: unknown): Promise<VerifiedCandidateMaterializationRequestV1 | null> {
  try {
    if (!validateCompiledCandidatePlanV1(value)) return null;
    const r = readExactDataRecord(value, { required: PLAN_KEYS });
    const source = r && readExactDataRecord(r.source, { required: ['sourceDigest', 'sourceRevision'] });
    // Re-parsed here, never trusted from the caller object: the rebuilt plan is
    // made of parser output only, and both digests must then agree with it.
    const layout = r && parseCreativeLayoutV1(r.layout);
    if (!r || !source || !layout || typeof r.candidateDigest !== 'string' || typeof r.materializationDigest !== 'string' || typeof r.directionDigest !== 'string' || typeof r.layoutDigest !== 'string' || typeof r.canvasWidth !== 'number' || typeof r.canvasHeight !== 'number' || typeof source.sourceDigest !== 'string' || typeof source.sourceRevision !== 'number') return null;
    const request: VerifiedCandidateMaterializationRequestV1 = Object.freeze({ version: CREATIVE_STUDIO_CANDIDATE_COMPILER_V1, kind: 'compiled-design-candidate', candidateDigest: r.candidateDigest as StudioDigest, materializationDigest: r.materializationDigest as StudioDigest, materializerVersion: CREATIVE_STUDIO_MATERIALIZER_VERSION_V1, mappingVersion: CREATIVE_STUDIO_MATERIALIZATION_MAPPING_VERSION_V1, directionDigest: r.directionDigest as StudioDigest, layoutDigest: r.layoutDigest as StudioDigest, layout, source: Object.freeze({ sourceDigest: source.sourceDigest as StudioDigest, sourceRevision: source.sourceRevision }), canvasWidth: r.canvasWidth, canvasHeight: r.canvasHeight, steps: canonicalSteps(layout) });
    const steps = request.steps.map((step) => ({ ...step, frame: { ...step.frame } }));
    const [digest, layoutDigest] = await Promise.all([
      digestCanonicalJson({ version: CREATIVE_STUDIO_CANDIDATE_COMPILER_V1, materializerVersion: request.materializerVersion, mappingVersion: request.mappingVersion, kind: 'compiled-materialization-plan', candidateDigest: request.candidateDigest, directionDigest: request.directionDigest, layoutDigest: request.layoutDigest, source: request.source, canvasWidth: request.canvasWidth, canvasHeight: request.canvasHeight, layout: detachedLayout(layout), steps }, AUTOMATION_CORE_BUDGETS.parser, { domain: CREATIVE_STUDIO_CANDIDATE_COMPILER_V1 }),
      digestCreativeStudioArtifactV1(layout),
    ]);
    return digest === request.materializationDigest && layoutDigest === request.layoutDigest ? request : null;
  } catch { return null; }
}

/** Reads one own data property without invoking a caller-supplied getter. */
function ownDataDescriptor(value: unknown, key: string): PropertyDescriptor | null {
  if (value === null || typeof value !== 'object') return null;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor && descriptor.enumerable && Object.prototype.hasOwnProperty.call(descriptor, 'value') ? descriptor : null;
}

/**
 * Compiles exactly three independently-authored directions. Ordering is kept
 * for a stable compare board; identical direction/candidate/layout work is
 * rejected rather than silently deduplicated, and a set of *different* layouts
 * that is nonetheless one composition three times is rejected separately.
 *
 * The two checks are kept apart on purpose. Identity comes first, so a literal
 * duplicate keeps reading as `duplicate-candidate` rather than being absorbed
 * into the softer-sounding collapse code. The distinctness gate then runs on the
 * authored layouts *before* compilation and therefore before any render budget
 * is spent, which is the whole reason it lives here rather than downstream.
 */
export async function compileCreativeStudioDirectionsV1(input: Readonly<{
  readonly briefDigest: StudioDigest;
  readonly directions: readonly unknown[];
  readonly candidates: readonly unknown[];
}>): Promise<CompileDirectionsResultV1> {
  if (!Array.isArray(input.directions) || !Array.isArray(input.candidates)) return Object.freeze({ code: 'invalid-input' });
  if (input.directions.length !== CREATIVE_STUDIO_CANDIDATE_COUNT_V1 || input.candidates.length !== CREATIVE_STUDIO_CANDIDATE_COUNT_V1) return Object.freeze({ code: 'wrong-candidate-count' });
  const directions = input.directions.map(parseCreativeDirectionV1);
  const specs = input.candidates.map(parseDesignCandidateSpecV1);
  // A candidate that actually *carries* a layout the grammar refuses is an
  // unsupported layout. A candidate that is not a record, or carries no layout
  // at all, is plain invalid input — routing that to `unsupported-layout` too
  // would make `invalid-input` unreachable and mislead whoever reads the code.
  if (specs.some((value, index) => {
    if (value !== null) return false;
    const descriptor = ownDataDescriptor(input.candidates[index], 'layout');
    return descriptor !== null && parseCreativeLayoutV1(descriptor.value) === null;
  })) return Object.freeze({ code: 'unsupported-layout' });
  if (directions.some((value) => value === null) || specs.some((value) => value === null)) return Object.freeze({ code: 'invalid-input' });
  const parsedDirections = directions as CreativeDirectionV1[];
  const parsedSpecs = specs as DesignCandidateSpecV1[];
  if (parsedSpecs.some((spec) => spec.briefDigest !== input.briefDigest)) return Object.freeze({ code: 'brief-mismatch' });
  if (parsedSpecs.some((spec) => !sameSource(spec.source, parsedSpecs[0]!.source))) return Object.freeze({ code: 'source-mismatch' });
  const directionDigests = await Promise.all(parsedDirections.map((direction) => digestCreativeStudioArtifactV1(direction)));
  if (new Set(directionDigests).size !== CREATIVE_STUDIO_CANDIDATE_COUNT_V1) return Object.freeze({ code: 'duplicate-direction' });
  if (parsedSpecs.some((spec, index) => spec.directionDigest !== directionDigests[index])) return Object.freeze({ code: 'invalid-input' });

  // Identity first, so a literal duplicate keeps its own legible code.
  const [candidateDigests, layoutDigests] = await Promise.all([
    Promise.all(parsedSpecs.map((spec) => digestCreativeStudioArtifactV1(spec))),
    Promise.all(parsedSpecs.map((spec) => digestCreativeStudioArtifactV1(spec.layout))),
  ]);
  if (new Set(candidateDigests).size !== CREATIVE_STUDIO_CANDIDATE_COUNT_V1 || new Set(layoutDigests).size !== CREATIVE_STUDIO_CANDIDATE_COUNT_V1) return Object.freeze({ code: 'duplicate-candidate' });

  // Then distinctness, on the authored layouts, before a single step is
  // compiled or a single preview rendered. A collapsed set is refused whole and
  // never repaired: no preset tops up the board, no direction's prose is spliced
  // onto another's layout. The maximum mutually-distinct subset travels with the
  // refusal so the caller can show fewer directions and say why.
  const assessment = assessCreativeLayoutSetDistinctnessV1(parsedSpecs.map((spec, index) => ({ id: candidateDigests[index]!, layout: spec.layout })));
  if (!assessment) return Object.freeze({ code: 'invalid-input' });
  if (!assessment.distinct) {
    return Object.freeze({
      code: 'collapsed-direction-set' as const,
      distinctSubset: Object.freeze(assessment.distinctSubset.map((id) => id as StudioDigest)),
      collapsedPairs: Object.freeze(assessment.collapsedPairs.map((pair) => Object.freeze([pair[0] as StudioDigest, pair[1] as StudioDigest] as const))),
      reason: assessment.reason,
    });
  }

  const compiled = await Promise.all(parsedSpecs.map((spec, index) => compileOne({ direction: parsedDirections[index]!, spec })));
  if (compiled.some((value) => value === null)) return Object.freeze({ code: 'unsupported-layout' });
  const candidates = compiled as CompiledDesignCandidateV1[];
  const tuple: readonly [CompiledDesignCandidateV1, CompiledDesignCandidateV1, CompiledDesignCandidateV1] = Object.freeze([candidates[0]!, candidates[1]!, candidates[2]!]);
  return Object.freeze({ code: 'compiled' as const, candidates: tuple });
}

/**
 * Derives the pixel elements of a candidate from an authored layout. Callers
 * never author pixels: there is exactly one percentage-to-pixel mapping, and
 * both this builder and the compiler's verification use it.
 */
export function createCreativeStudioCandidateSpecV1(input: Readonly<{
  readonly briefDigest: StudioDigest;
  readonly brandPolicyDigest: StudioDigest | null;
  readonly referenceBoardDigest: StudioDigest;
  readonly source: DesignCandidateSpecV1['source'];
  readonly directionDigest: StudioDigest;
  readonly layout: unknown;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
}>): DesignCandidateSpecV1 {
  const layout = parseCreativeLayoutV1(input.layout);
  if (!layout) throw new TypeError('Invalid Creative Studio layout.');
  const element = (frame: CreativeStudioLayoutFrameV1) => {
    const mapped = mapStudioFrameToPixelsV1(frame, input.canvasWidth, input.canvasHeight);
    if (!mapped) throw new TypeError('Invalid Creative Studio canvas dimensions.');
    return Object.freeze({ role: frame.role, ...mapped, textSource: frame.textSource, palette: frame.palette, emphasis: frame.emphasis, preset: frame.preset });
  };
  const spec = parseDesignCandidateSpecV1({
    version: CREATIVE_STUDIO_V1,
    kind: 'design-candidate-spec',
    briefDigest: input.briefDigest,
    brandPolicyDigest: input.brandPolicyDigest,
    referenceBoardDigest: input.referenceBoardDigest,
    source: { sourceDigest: input.source.sourceDigest, sourceRevision: input.source.sourceRevision },
    directionDigest: input.directionDigest,
    canvasWidth: input.canvasWidth,
    canvasHeight: input.canvasHeight,
    layout: { version: layout.version, kind: layout.kind, look: layout.look, frames: layout.frames.map((frame) => ({ ...frame })) },
    elements: layout.frames.map(element),
  });
  if (!spec) throw new TypeError('Invalid Creative Studio candidate specification.');
  return spec;
}

/** The local fallback tier is one authored layout among others, not a fast path. */
export function createSystemPresetCandidateSpecV1(input: Readonly<{
  readonly briefDigest: StudioDigest;
  readonly brandPolicyDigest: StudioDigest | null;
  readonly referenceBoardDigest: StudioDigest;
  readonly source: DesignCandidateSpecV1['source'];
  readonly directionDigest: StudioDigest;
  readonly preset: CreativeStudioSystemPresetIdV1;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
}>): DesignCandidateSpecV1 {
  return createCreativeStudioCandidateSpecV1({ ...input, layout: CREATIVE_STUDIO_SYSTEM_PRESETS_V1[input.preset].layout });
}
