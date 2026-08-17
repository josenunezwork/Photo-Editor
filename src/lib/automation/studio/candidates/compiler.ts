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
  digestCreativeStudioArtifactV1,
  parseCreativeDirectionV1,
  parseDesignCandidateSpecV1,
  type CreativeDirectionV1,
  type DesignCandidateSpecV1,
  type StudioDigest,
} from '../contracts';

export const CREATIVE_STUDIO_CANDIDATE_COMPILER_V1 = 'creative-studio-candidate-compiler-v1' as const;
export const CREATIVE_STUDIO_CANDIDATE_COUNT_V1 = 3 as const;

export type CreativeStudioSystemPresetIdV1 = 'editorial-hero' | 'asymmetric-poster' | 'minimal-quote';

interface NormalizedFrame {
  readonly role: 'headline' | 'body' | 'image' | 'shape' | 'treatment';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly textSource: 'none' | 'brief-objective' | 'brief-required-copy-1' | 'brief-required-copy-2';
  readonly palette: 'brand-primary' | 'brand-secondary' | 'neutral-light' | 'neutral-dark';
  readonly emphasis: 'normal' | 'strong' | 'muted';
  readonly preset: 'editorial' | 'minimal' | 'bold' | 'soft-photo' | 'high-contrast';
}
function frame(role: NormalizedFrame['role'], x: number, y: number, width: number, height: number, textSource: NormalizedFrame['textSource'] = 'none', palette: NormalizedFrame['palette'] = 'neutral-light', emphasis: NormalizedFrame['emphasis'] = 'normal', preset: NormalizedFrame['preset'] = 'editorial'): NormalizedFrame {
  return Object.freeze({ role, x, y, width, height, textSource, palette, emphasis, preset });
}

export interface CreativeStudioSystemPresetV1 {
  readonly id: CreativeStudioSystemPresetIdV1;
  readonly look: 'editorial-contrast' | 'warm-asymmetric' | 'quiet-monochrome';
  readonly frames: readonly NormalizedFrame[];
}

/** Immutable, application-authored presets. Candidate values cannot alter them. */
export const CREATIVE_STUDIO_SYSTEM_PRESETS_V1: Readonly<Record<CreativeStudioSystemPresetIdV1, CreativeStudioSystemPresetV1>> = Object.freeze({
  'editorial-hero': Object.freeze({
    id: 'editorial-hero', look: 'editorial-contrast',
    frames: Object.freeze([
      frame('image', 0, 0, 10_000, 10_000, 'none', 'neutral-light', 'normal', 'soft-photo'), frame('headline', 600, 680, 8_800, 1_600, 'brief-objective', 'neutral-light', 'strong', 'editorial'), frame('body', 600, 2_520, 5_800, 760, 'brief-required-copy-1', 'neutral-light', 'normal', 'editorial'), frame('treatment', 0, 0, 10_000, 10_000, 'none', 'neutral-light', 'normal', 'high-contrast'),
    ]),
  }),
  'asymmetric-poster': Object.freeze({
    id: 'asymmetric-poster', look: 'warm-asymmetric',
    frames: Object.freeze([
      frame('image', 3_800, 0, 6_200, 10_000, 'none', 'neutral-light', 'normal', 'soft-photo'), frame('headline', 540, 1_000, 4_700, 3_000, 'brief-objective', 'brand-primary', 'strong', 'bold'), frame('body', 620, 7_900, 3_900, 720, 'brief-required-copy-1', 'brand-primary', 'normal', 'bold'), frame('shape', 0, 0, 3_800, 10_000, 'none', 'brand-secondary', 'normal', 'bold'), frame('treatment', 0, 0, 10_000, 10_000, 'none', 'neutral-light', 'normal', 'high-contrast'),
    ]),
  }),
  'minimal-quote': Object.freeze({
    id: 'minimal-quote', look: 'quiet-monochrome',
    frames: Object.freeze([
      frame('image', 0, 0, 10_000, 10_000, 'none', 'neutral-light', 'normal', 'soft-photo'), frame('headline', 1_200, 3_000, 7_600, 2_300, 'brief-objective', 'neutral-dark', 'strong', 'minimal'), frame('body', 1_200, 5_650, 5_200, 680, 'brief-required-copy-1', 'neutral-dark', 'muted', 'minimal'), frame('treatment', 0, 0, 10_000, 10_000, 'none', 'neutral-light', 'normal', 'minimal'),
    ]),
  }),
});

export type CompiledCandidateStepV1 =
  | Readonly<{ kind: 'embed-source-composite' }>
  | Readonly<{ kind: 'apply-system-look'; look: CreativeStudioSystemPresetV1['look'] }>
  | Readonly<{ kind: 'add-editable-text-slot'; slot: 'headline' | 'body'; frame: NormalizedFrame }>;

export interface CompiledDesignCandidateV1 {
  readonly version: typeof CREATIVE_STUDIO_CANDIDATE_COMPILER_V1;
  readonly kind: 'compiled-design-candidate';
  readonly candidateDigest: StudioDigest;
  readonly directionDigest: StudioDigest;
  readonly preset: CreativeStudioSystemPresetIdV1;
  readonly source: DesignCandidateSpecV1['source'];
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly steps: readonly CompiledCandidateStepV1[];
}

export type CompileDirectionsResultV1 =
  | Readonly<{ code: 'compiled'; candidates: readonly [CompiledDesignCandidateV1, CompiledDesignCandidateV1, CompiledDesignCandidateV1] }>
  | Readonly<{ code: 'invalid-input' | 'wrong-candidate-count' | 'source-mismatch' | 'brief-mismatch' | 'duplicate-direction' | 'duplicate-candidate' | 'unsupported-layout' }>;

function sameSource(left: DesignCandidateSpecV1['source'], right: DesignCandidateSpecV1['source']): boolean {
  return left.sourceDigest === right.sourceDigest && left.sourceRevision === right.sourceRevision;
}

function normalized(value: number, extent: number): number {
  return Math.round((value * 10_000) / extent);
}

function matchesFrame(element: DesignCandidateSpecV1['elements'][number], frame: NormalizedFrame, width: number, height: number): boolean {
  // Values would otherwise provide a hidden model-authored command/value channel.
  const withinRounding = (actual: number, expected: number) => Math.abs(actual - expected) <= 5;
  return element.role === frame.role
    && element.textSource === frame.textSource && element.palette === frame.palette && element.emphasis === frame.emphasis && element.preset === frame.preset
    && withinRounding(normalized(element.x, width), frame.x)
    && withinRounding(normalized(element.y, height), frame.y)
    && withinRounding(normalized(element.width, width), frame.width)
    && withinRounding(normalized(element.height, height), frame.height);
}

function presetFor(spec: DesignCandidateSpecV1): CreativeStudioSystemPresetV1 | null {
  const candidates = Object.values(CREATIVE_STUDIO_SYSTEM_PRESETS_V1);
  for (const preset of candidates) {
    if (preset.frames.length !== spec.elements.length) continue;
    if (preset.frames.every((frame, index) => matchesFrame(spec.elements[index]!, frame, spec.canvasWidth, spec.canvasHeight))) return preset;
  }
  return null;
}

async function compileOne(input: Readonly<{ direction: CreativeDirectionV1; spec: DesignCandidateSpecV1 }>): Promise<CompiledDesignCandidateV1 | null> {
  const preset = presetFor(input.spec);
  if (!preset) return null;
  const candidateDigest = await digestCreativeStudioArtifactV1(input.spec);
  const steps: CompiledCandidateStepV1[] = [Object.freeze({ kind: 'embed-source-composite' as const })];
  steps.push(Object.freeze({ kind: 'apply-system-look' as const, look: preset.look }));
  for (const frame of preset.frames) {
    if (frame.role === 'headline' || frame.role === 'body') {
      steps.push(Object.freeze({ kind: 'add-editable-text-slot' as const, slot: frame.role, frame }));
    }
  }
  return Object.freeze({
    version: CREATIVE_STUDIO_CANDIDATE_COMPILER_V1,
    kind: 'compiled-design-candidate',
    candidateDigest,
    directionDigest: await digestCreativeStudioArtifactV1(input.direction),
    preset: preset.id,
    source: input.spec.source,
    canvasWidth: input.spec.canvasWidth,
    canvasHeight: input.spec.canvasHeight,
    steps: Object.freeze(steps),
  });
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
  const element = (frame: NormalizedFrame) => Object.freeze({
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
