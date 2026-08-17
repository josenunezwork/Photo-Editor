/**
 * Closed Creative Studio V1 candidate compiler.
 *
 * Candidate specs are intentionally permissive data contracts: they can be
 * produced by a future local authoring surface without acquiring execution
 * authority. This compiler is the much narrower bridge to the renderer. It
 * recognizes only the built-in, human-audited layout presets below and emits
 * inert internal steps. Nothing in this module is an editor command.
 */
import {
  CREATIVE_STUDIO_V1,
  CREATIVE_STUDIO_CANVAS_MATERIALIZER_V1,
  CREATIVE_STUDIO_MATERIALIZATION_MAPPING_V1,
  digestCreativeStudioArtifactV1,
  parseCreativeDirectionV1,
  parseDesignCandidateSpecV1,
  type CreativeDirectionV1,
  type DesignCandidateSpecV1,
  type StudioDigest,
} from '../contracts';
import { AUTOMATION_CORE_BUDGETS } from '../../core/budgets';
import { digestCanonicalJson } from '../../core/digest';
import { readDenseDataArray, readExactDataRecord } from '../../core/exactData';
import {
  CREATIVE_STUDIO_CANDIDATE_COUNT_V1,
  CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1,
  CREATIVE_STUDIO_SYSTEM_PRESETS_V1,
  type CreativeStudioPresetFrameV1,
  type CreativeStudioSystemPresetIdV1,
  type CreativeStudioSystemPresetV1,
} from '../presets';

export { CREATIVE_STUDIO_CANDIDATE_COUNT_V1, CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1, CREATIVE_STUDIO_SYSTEM_PRESETS_V1 } from '../presets';
export type { CreativeStudioPresetFrameV1, CreativeStudioSystemPresetIdV1, CreativeStudioSystemPresetV1 } from '../presets';

export const CREATIVE_STUDIO_CANDIDATE_COMPILER_V1 = 'creative-studio-candidate-compiler-v1' as const;
/** Bumped only with a reviewed Canvas-owned materializer grammar change. */
export { CREATIVE_STUDIO_CANVAS_MATERIALIZER_V1, CREATIVE_STUDIO_MATERIALIZATION_MAPPING_V1 } from '../contracts';
/** @deprecated Use CREATIVE_STUDIO_CANVAS_MATERIALIZER_V1. */
export const CREATIVE_STUDIO_MATERIALIZER_VERSION_V1 = CREATIVE_STUDIO_CANVAS_MATERIALIZER_V1;
/** @deprecated Use CREATIVE_STUDIO_MATERIALIZATION_MAPPING_V1. */
export const CREATIVE_STUDIO_MATERIALIZATION_MAPPING_VERSION_V1 = CREATIVE_STUDIO_MATERIALIZATION_MAPPING_V1;

export type CompiledCandidateStepV1 =
  | Readonly<{ kind: 'embed-source-composite'; frame: CreativeStudioPresetFrameV1; fit: 'cover' }>
  | Readonly<{ kind: 'apply-system-look'; look: CreativeStudioSystemPresetV1['look']; frame: CreativeStudioPresetFrameV1 }>
  | Readonly<{ kind: 'add-editable-text-slot'; slot: 'headline' | 'body'; frame: CreativeStudioPresetFrameV1 }>
  | Readonly<{ kind: 'add-editable-shape-slot'; shape: 'rectangle'; frame: CreativeStudioPresetFrameV1 }>;

export interface CompiledDesignCandidateV1 {
  readonly version: typeof CREATIVE_STUDIO_CANDIDATE_COMPILER_V1;
  readonly kind: 'compiled-design-candidate';
  readonly candidateDigest: StudioDigest;
  readonly materializationDigest: StudioDigest;
  readonly materializerVersion: typeof CREATIVE_STUDIO_MATERIALIZER_VERSION_V1;
  readonly mappingVersion: typeof CREATIVE_STUDIO_MATERIALIZATION_MAPPING_VERSION_V1;
  readonly directionDigest: StudioDigest;
  readonly preset: CreativeStudioSystemPresetIdV1;
  readonly source: DesignCandidateSpecV1['source'];
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly layoutFrames: readonly CreativeStudioPresetFrameV1[];
  readonly steps: readonly CompiledCandidateStepV1[];
}
export type VerifiedCandidateMaterializationRequestV1 = CompiledDesignCandidateV1;

export type CompileDirectionsResultV1 =
  | Readonly<{ code: 'compiled'; candidates: readonly [CompiledDesignCandidateV1, CompiledDesignCandidateV1, CompiledDesignCandidateV1] }>
  | Readonly<{ code: 'invalid-input' | 'wrong-candidate-count' | 'source-mismatch' | 'brief-mismatch' | 'duplicate-direction' | 'duplicate-candidate' | 'unsupported-layout' }>;

function sameSource(left: DesignCandidateSpecV1['source'], right: DesignCandidateSpecV1['source']): boolean {
  return left.sourceDigest === right.sourceDigest && left.sourceRevision === right.sourceRevision;
}

function matchesFrame(element: DesignCandidateSpecV1['elements'][number], frame: CreativeStudioPresetFrameV1, width: number, height: number): boolean {
  return element.role === frame.role
    && element.textSource === frame.textSource && element.palette === frame.palette && element.emphasis === frame.emphasis && element.preset === frame.preset
    && element.x === Math.round((frame.x * width) / 10_000)
    && element.y === Math.round((frame.y * height) / 10_000)
    && element.width === Math.max(1, Math.round((frame.width * width) / 10_000))
    && element.height === Math.max(1, Math.round((frame.height * height) / 10_000));
}

function presetFor(spec: DesignCandidateSpecV1): CreativeStudioSystemPresetV1 | null {
  for (const id of CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1) {
    const preset = CREATIVE_STUDIO_SYSTEM_PRESETS_V1[id];
    if (preset.frames.length !== spec.elements.length) continue;
    if (preset.frames.every((frame, index) => matchesFrame(spec.elements[index]!, frame, spec.canvasWidth, spec.canvasHeight))) return preset;
  }
  return null;
}

async function compileOne(input: Readonly<{ direction: CreativeDirectionV1; spec: DesignCandidateSpecV1 }>): Promise<CompiledDesignCandidateV1 | null> {
  const preset = presetFor(input.spec);
  if (!preset) return null;
  const stepFor = (frame: CreativeStudioPresetFrameV1): CompiledCandidateStepV1 | null => {
    if (frame.role === 'image') return frame.fit === 'cover' ? Object.freeze({ kind: 'embed-source-composite', frame, fit: frame.fit }) : null;
    if (frame.role === 'treatment') return Object.freeze({ kind: 'apply-system-look', look: preset.look, frame });
    if (frame.role === 'headline' || frame.role === 'body') return Object.freeze({ kind: 'add-editable-text-slot', slot: frame.role, frame });
    return frame.shape === 'rectangle' ? Object.freeze({ kind: 'add-editable-shape-slot', shape: frame.shape, frame }) : null;
  };
  const mapped = preset.frames.map(stepFor);
  if (mapped.some((step) => step === null)) return null;
  const steps = Object.freeze(mapped as CompiledCandidateStepV1[]);
  const candidateDigest = await digestCreativeStudioArtifactV1(input.spec);
  const directionDigest = await digestCreativeStudioArtifactV1(input.direction);
  // Canonical JSON deliberately rejects object aliases. The executable plan
  // keeps shared frozen frame identities for runtime validation, while its
  // digest uses detached value snapshots to bind those same exact values.
  const digestFrames = preset.frames.map((frame) => ({ ...frame }));
  const digestSteps = steps.map((step) => ({ ...step, frame: { ...step.frame } }));
  const materializationDigest = await digestCanonicalJson({ version: CREATIVE_STUDIO_CANDIDATE_COMPILER_V1, materializerVersion: CREATIVE_STUDIO_MATERIALIZER_VERSION_V1, mappingVersion: CREATIVE_STUDIO_MATERIALIZATION_MAPPING_VERSION_V1, kind: 'compiled-materialization-plan', candidateDigest, directionDigest, preset: preset.id, source: input.spec.source, canvasWidth: input.spec.canvasWidth, canvasHeight: input.spec.canvasHeight, layoutFrames: digestFrames, steps: digestSteps }, AUTOMATION_CORE_BUDGETS.parser, { domain: CREATIVE_STUDIO_CANDIDATE_COMPILER_V1 });
  const compiled = Object.freeze({
    version: CREATIVE_STUDIO_CANDIDATE_COMPILER_V1,
    kind: 'compiled-design-candidate',
    candidateDigest,
    materializationDigest,
    materializerVersion: CREATIVE_STUDIO_MATERIALIZER_VERSION_V1,
    mappingVersion: CREATIVE_STUDIO_MATERIALIZATION_MAPPING_VERSION_V1,
    directionDigest,
    preset: preset.id,
    source: input.spec.source,
    canvasWidth: input.spec.canvasWidth,
    canvasHeight: input.spec.canvasHeight,
    layoutFrames: preset.frames,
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

function canonicalSteps(preset: CreativeStudioSystemPresetV1): readonly CompiledCandidateStepV1[] {
  const steps = preset.frames.map((frame): CompiledCandidateStepV1 | null => {
    if (frame.role === 'image') return frame.fit === 'cover' ? Object.freeze({ kind: 'embed-source-composite', frame, fit: frame.fit }) : null;
    if (frame.role === 'treatment') return Object.freeze({ kind: 'apply-system-look', look: preset.look, frame });
    if (frame.role === 'headline' || frame.role === 'body') return Object.freeze({ kind: 'add-editable-text-slot', slot: frame.role, frame });
    return frame.shape === 'rectangle' ? Object.freeze({ kind: 'add-editable-shape-slot', shape: frame.shape, frame }) : null;
  });
  if (steps.some((step) => step === null)) throw new TypeError('Invalid built-in Creative Studio preset.');
  return Object.freeze(steps as CompiledCandidateStepV1[]);
}

/** Rejects reordered, missing, duplicate, or foreign steps before rendering. */
const HASH = /^[0-9a-f]{64}$/;
function sameFrameValue(value: unknown, frame: CreativeStudioPresetFrameV1): boolean {
  const r = readExactDataRecord(value, { required: ['role', 'x', 'y', 'width', 'height', 'textSource', 'palette', 'emphasis', 'preset', 'fit', 'shape'] });
  return r !== null && r.role === frame.role && r.x === frame.x && r.y === frame.y && r.width === frame.width && r.height === frame.height && r.textSource === frame.textSource && r.palette === frame.palette && r.emphasis === frame.emphasis && r.preset === frame.preset && r.fit === frame.fit && r.shape === frame.shape;
}
function validSourceValue(value: unknown): boolean {
  const r = readExactDataRecord(value, { required: ['sourceDigest', 'sourceRevision'] });
  return r !== null && typeof r.sourceDigest === 'string' && HASH.test(r.sourceDigest) && typeof r.sourceRevision === 'number' && Number.isSafeInteger(r.sourceRevision) && r.sourceRevision >= 0;
}

/** Descriptor-safe validator for the only execution description a renderer may receive. */
export function validateCompiledCandidatePlanV1(value: unknown): value is CompiledDesignCandidateV1 {
  try {
    const r = readExactDataRecord(value, { required: ['version', 'kind', 'candidateDigest', 'materializationDigest', 'materializerVersion', 'mappingVersion', 'directionDigest', 'preset', 'source', 'canvasWidth', 'canvasHeight', 'layoutFrames', 'steps'] });
    if (!r || r.version !== CREATIVE_STUDIO_CANDIDATE_COMPILER_V1 || r.kind !== 'compiled-design-candidate' || r.materializerVersion !== CREATIVE_STUDIO_MATERIALIZER_VERSION_V1 || r.mappingVersion !== CREATIVE_STUDIO_MATERIALIZATION_MAPPING_VERSION_V1 || typeof r.preset !== 'string' || !Object.prototype.hasOwnProperty.call(CREATIVE_STUDIO_SYSTEM_PRESETS_V1, r.preset) || typeof r.candidateDigest !== 'string' || !HASH.test(r.candidateDigest) || typeof r.materializationDigest !== 'string' || !HASH.test(r.materializationDigest) || typeof r.directionDigest !== 'string' || !HASH.test(r.directionDigest) || typeof r.canvasWidth !== 'number' || typeof r.canvasHeight !== 'number' || !Number.isSafeInteger(r.canvasWidth) || !Number.isSafeInteger(r.canvasHeight) || r.canvasWidth < 1 || r.canvasHeight < 1 || r.canvasWidth > 100_000 || r.canvasHeight > 100_000) return false;
    const preset = CREATIVE_STUDIO_SYSTEM_PRESETS_V1[r.preset as CreativeStudioSystemPresetIdV1];
    if (!validSourceValue(r.source)) return false;
    const frames = readDenseDataArray(r.layoutFrames, preset.frames.length); const steps = readDenseDataArray(r.steps, preset.frames.length);
    if (!frames || !steps || frames.length !== preset.frames.length || steps.length !== preset.frames.length) return false;
    return preset.frames.every((frame, index) => {
      if (!sameFrameValue(frames[index], frame)) return false;
      const step = readExactDataRecord(steps[index], { required: frame.role === 'image' ? ['kind', 'frame', 'fit'] : frame.role === 'treatment' ? ['kind', 'look', 'frame'] : frame.role === 'shape' ? ['kind', 'shape', 'frame'] : ['kind', 'slot', 'frame'] });
      if (!step || !sameFrameValue(step.frame, frame)) return false;
      if (frame.role === 'image') return step.kind === 'embed-source-composite' && step.fit === 'cover';
      if (frame.role === 'treatment') return step.kind === 'apply-system-look' && step.look === preset.look;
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
    const r = readExactDataRecord(value, { required: ['version', 'kind', 'candidateDigest', 'materializationDigest', 'materializerVersion', 'mappingVersion', 'directionDigest', 'preset', 'source', 'canvasWidth', 'canvasHeight', 'layoutFrames', 'steps'] });
    const source = r && readExactDataRecord(r.source, { required: ['sourceDigest', 'sourceRevision'] });
    if (!r || !source || typeof r.preset !== 'string' || !Object.prototype.hasOwnProperty.call(CREATIVE_STUDIO_SYSTEM_PRESETS_V1, r.preset) || typeof r.candidateDigest !== 'string' || typeof r.materializationDigest !== 'string' || typeof r.directionDigest !== 'string' || typeof r.canvasWidth !== 'number' || typeof r.canvasHeight !== 'number' || typeof source.sourceDigest !== 'string' || typeof source.sourceRevision !== 'number') return null;
    const preset = CREATIVE_STUDIO_SYSTEM_PRESETS_V1[r.preset as CreativeStudioSystemPresetIdV1];
    const request: VerifiedCandidateMaterializationRequestV1 = Object.freeze({ version: CREATIVE_STUDIO_CANDIDATE_COMPILER_V1, kind: 'compiled-design-candidate', candidateDigest: r.candidateDigest as StudioDigest, materializationDigest: r.materializationDigest as StudioDigest, materializerVersion: CREATIVE_STUDIO_MATERIALIZER_VERSION_V1, mappingVersion: CREATIVE_STUDIO_MATERIALIZATION_MAPPING_VERSION_V1, directionDigest: r.directionDigest as StudioDigest, preset: preset.id, source: Object.freeze({ sourceDigest: source.sourceDigest as StudioDigest, sourceRevision: source.sourceRevision }), canvasWidth: r.canvasWidth, canvasHeight: r.canvasHeight, layoutFrames: preset.frames, steps: canonicalSteps(preset) });
    const layoutFrames = request.layoutFrames.map((frame) => ({ ...frame }));
    const steps = request.steps.map((step) => ({ ...step, frame: { ...step.frame } }));
    const digest = await digestCanonicalJson({ version: CREATIVE_STUDIO_CANDIDATE_COMPILER_V1, materializerVersion: request.materializerVersion, mappingVersion: request.mappingVersion, kind: 'compiled-materialization-plan', candidateDigest: request.candidateDigest, directionDigest: request.directionDigest, preset: request.preset, source: request.source, canvasWidth: request.canvasWidth, canvasHeight: request.canvasHeight, layoutFrames, steps }, AUTOMATION_CORE_BUDGETS.parser, { domain: CREATIVE_STUDIO_CANDIDATE_COMPILER_V1 });
    return digest === request.materializationDigest ? request : null;
  } catch { return null; }
}

/**
 * Compiles exactly three independently-authored directions. Ordering is kept
 * for a stable compare board; identical direction/candidate/preset work is
 * rejected rather than silently deduplicated.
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
  if (directions.some((value) => value === null) || specs.some((value) => value === null)) return Object.freeze({ code: 'invalid-input' });
  const parsedDirections = directions as CreativeDirectionV1[];
  const parsedSpecs = specs as DesignCandidateSpecV1[];
  if (parsedSpecs.some((spec) => spec.briefDigest !== input.briefDigest)) return Object.freeze({ code: 'brief-mismatch' });
  if (parsedSpecs.some((spec) => !sameSource(spec.source, parsedSpecs[0]!.source))) return Object.freeze({ code: 'source-mismatch' });
  const directionDigests = await Promise.all(parsedDirections.map((direction) => digestCreativeStudioArtifactV1(direction)));
  if (new Set(directionDigests).size !== CREATIVE_STUDIO_CANDIDATE_COUNT_V1) return Object.freeze({ code: 'duplicate-direction' });
  if (parsedSpecs.some((spec, index) => spec.directionDigest !== directionDigests[index])) return Object.freeze({ code: 'invalid-input' });
  const compiled = await Promise.all(parsedSpecs.map((spec, index) => compileOne({ direction: parsedDirections[index]!, spec })));
  if (compiled.some((value) => value === null)) return Object.freeze({ code: 'unsupported-layout' });
  const candidates = compiled as CompiledDesignCandidateV1[];
  if (new Set(candidates.map((candidate) => candidate.candidateDigest)).size !== CREATIVE_STUDIO_CANDIDATE_COUNT_V1 || new Set(candidates.map((candidate) => candidate.preset)).size !== CREATIVE_STUDIO_CANDIDATE_COUNT_V1) return Object.freeze({ code: 'duplicate-candidate' });
  const tuple: readonly [CompiledDesignCandidateV1, CompiledDesignCandidateV1, CompiledDesignCandidateV1] = Object.freeze([candidates[0]!, candidates[1]!, candidates[2]!]);
  return Object.freeze({ code: 'compiled' as const, candidates: tuple });
}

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
  const preset = CREATIVE_STUDIO_SYSTEM_PRESETS_V1[input.preset];
  const element = (frame: CreativeStudioPresetFrameV1) => Object.freeze({
    role: frame.role,
    x: Math.round((frame.x * input.canvasWidth) / 10_000),
    y: Math.round((frame.y * input.canvasHeight) / 10_000),
    width: Math.max(1, Math.round((frame.width * input.canvasWidth) / 10_000)),
    height: Math.max(1, Math.round((frame.height * input.canvasHeight) / 10_000)),
    textSource: frame.textSource, palette: frame.palette, emphasis: frame.emphasis, preset: frame.preset,
  });
  return Object.freeze({
    version: CREATIVE_STUDIO_V1,
    kind: 'design-candidate-spec',
    briefDigest: input.briefDigest,
    brandPolicyDigest: input.brandPolicyDigest,
    referenceBoardDigest: input.referenceBoardDigest,
    source: Object.freeze({ ...input.source }),
    directionDigest: input.directionDigest,
    canvasWidth: input.canvasWidth,
    canvasHeight: input.canvasHeight,
    elements: Object.freeze(preset.frames.map(element)),
  });
}
