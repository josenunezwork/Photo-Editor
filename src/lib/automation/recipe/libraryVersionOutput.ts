/**
 * CR9 § 3A — the internal `library-version` output, and why it is not a recipe
 * step anyone can write.
 *
 * A cross-document rollout needs one terminal output that installs the edited
 * document as its Library head. The obvious move is a new member of
 * `AutomationRecipeStep`, and it is the wrong one: that union is the grammar
 * every provider plan, imported file, custom-library record and procedure is
 * parsed into, so adding a durable Library writer to it would hand a new class
 * of authority to authorship paths that must never have it (ADR 0030).
 *
 * So the sink lives here instead, in a closed shape that only trusted local
 * code can build: the mint produces an ordinary validated `AutomationRecipe`,
 * and this module wraps it with a terminal sink and a digest. Provider schemas,
 * the import codecs, the custom-recipe store and `AutomationRecipeStep` itself
 * are all unchanged and still reject the type structurally, because they never
 * learn it exists.
 *
 * The admission predicate here is deliberately STRICTER than the mint, not
 * looser. The mint proves that every committed edit is expressible; this adds
 * that every one of them is also a whole-image, node-derivable tone/colour
 * transform with document scope — the only class whose result is portable to a
 * different photo at all, and the only class a 192 px rehearsal can honestly
 * preview. Anything else refuses the whole recipe; there is no partial subset.
 */

import type {
  AutomationMintedAdjustmentAddStep,
  AutomationMintedEffectAddStep,
  AutomationRecipe,
} from './recipeTypes';
import { AUTOMATION_MINTED_RECIPE_TAG, validateAutomationRecipe } from './recipeValidation';
import { historyRecipeDigestV1 } from './historyRecipeDigest';
import { isRecord } from '@/lib/guards';

/** The terminal, internal-only output step. */
export type LibraryVersionOutputStepV1 = Readonly<{
  type: 'library-version';
  version: 1;
  output: 'replace-library-head';
}>;

export const LIBRARY_VERSION_OUTPUT_STEP_V1: LibraryVersionOutputStepV1 = Object.freeze({
  type: 'library-version',
  version: 1,
  output: 'replace-library-head',
});

export type ProjectLookMutationStepV1 =
  | AutomationMintedEffectAddStep
  | AutomationMintedAdjustmentAddStep;

export type ProjectLookExecutableRecipeV1 = Readonly<{
  /** Already validated, locally minted, and restricted to the closed subset. */
  recipe: AutomationRecipe;
  steps: readonly [...ProjectLookMutationStepV1[], LibraryVersionOutputStepV1];
  recipeDigest: string;
}>;

/**
 * The closed op subset, per minted-step family.
 *
 * Two constraints intersect here, and both are load-bearing:
 *
 * 1. **Portability.** Every id is `pointwise` in `OP_SPATIAL_CLASS` *and* free
 *    of geometry: its output at a texel depends only on that texel's colour, so
 *    it means the same thing on a different photo and at a different
 *    resolution. The position-dependent pointwise ops — vignette, film grain,
 *    halftone, dither, the procedural overlays — are deliberately absent: they
 *    compile at 192 px and lie about what the full-size run will produce.
 * 2. **Derivability.** Replay and rehearsal both go through the exact agent
 *    parsers, and those have different vocabularies per family:
 *    `minted-adjustment-add` is limited to the five-op provider adjustment
 *    contract, while `minted-effect-add` accepts the registry-derived effect
 *    set. `curves`, `3d-lut` and `gradient-map` are excluded even though they
 *    are pointwise, because their payloads are map- or asset-shaped and the
 *    scalar grammar cannot carry them — a look containing one could be minted
 *    and then refuse at every target, which is a worse outcome than refusing
 *    the whole rollout up front.
 *
 * The lists are literal rather than imported so this module adds no engine or
 * agent-parser edge; `libraryVersionOutput.test.ts` asserts each id against
 * `OP_SPATIAL_CLASS` and against its family's parser vocabulary, so the two
 * cannot silently diverge.
 */
export const PROJECT_LOOK_ALLOWED_EFFECT_OPS_V1: ReadonlySet<string> = Object.freeze(new Set([
  'black-white',
  'brightness-contrast',
  'channel-mixer',
  'color-balance',
  'color-temperature',
  'desaturate',
  'exposure',
  'hue-saturation',
  'invert-linear',
  'invert-perceptual',
  'levels',
  'photo-filter',
  'posterize',
  'selective-color',
  'sepia',
  'solarize',
  'split-toning',
  'threshold',
  'tritone',
  'vibrance',
])) as ReadonlySet<string>;

/** The provider adjustment contract is smaller; `sharpen` is spatial and out. */
export const PROJECT_LOOK_ALLOWED_ADJUSTMENT_OPS_V1: ReadonlySet<string> = Object.freeze(new Set([
  'brightness-contrast',
  'color-temperature',
  'exposure',
  'vibrance',
])) as ReadonlySet<string>;

/** Every op admissible in some family. Convenience for callers and copy. */
export const PROJECT_LOOK_ALLOWED_OPS_V1: ReadonlySet<string> = Object.freeze(new Set([
  ...PROJECT_LOOK_ALLOWED_EFFECT_OPS_V1,
  ...PROJECT_LOOK_ALLOWED_ADJUSTMENT_OPS_V1,
])) as ReadonlySet<string>;

/**
 * One target's identity, carried beside the recipe so the sink cannot be
 * pointed at a document nobody reviewed. The executor asserts it against the
 * open lease and the reservation before committing anything.
 */
export type ProjectLookTargetBindingV1 = Readonly<{
  jobId: string;
  ordinal: number;
  projectId: string;
  documentRefId: string;
}>;

/**
 * The proof that one target's pre-run Library version exists, produced by the
 * awaited AX21 target arm before the first mutation.
 *
 * It lives in this UI-neutral module rather than beside the arm that mints it
 * because the executor and the Jobs decoder both need the shape, and neither
 * may import Agent Run UI.
 */
export type ProjectLookVersionPreparationV1 = Readonly<{
  version: 1;
  state: 'prepared';
  projectId: string;
  documentRefId: string;
  /** The reserved version, which points at {@link priorTileId}. */
  versionId: string;
  /** The head tile at reservation time; still the installed head. */
  priorTileId: string;
  /** Retained version count immediately after the reservation. */
  versionCountAfter: number;
  /** Project `updatedAt` immediately after the reservation. */
  projectUpdatedAtAfter: number;
  preparedAt: number;
}>;

/** What came back from the head compare-and-swap. Ids only; never pixels. */
export type ProjectLookVersionCommitV1 = Readonly<{
  version: 1;
  state: 'committed';
  projectId: string;
  documentRefId: string;
  versionId: string;
  priorTileId: string;
  currentTileId: string;
  projectUpdatedAt: number;
  committedAt: number;
}>;

/** Every reason the compiler can refuse. Each is shown to a person as copy. */
export type ProjectLookRecipeRefusalV1 =
  | 'not-an-object'
  | 'recipe-invalid'
  | 'not-locally-minted'
  | 'no-mutations'
  | 'unsupported-step'
  | 'unsupported-op'
  | 'not-document-scope'
  | 'parameterized'
  | 'sink-missing'
  | 'sink-not-terminal'
  | 'steps-do-not-match-recipe'
  | 'digest-invalid';

export type ParseProjectLookExecutableRecipeResultV1 =
  | { readonly status: 'accepted'; readonly executable: ProjectLookExecutableRecipeV1 }
  | { readonly status: 'refused'; readonly reason: ProjectLookRecipeRefusalV1 };

function isLibraryVersionOutputStep(value: unknown): value is LibraryVersionOutputStepV1 {
  return isRecord(value)
    && Object.keys(value).length === 3
    && value.type === 'library-version'
    && value.version === 1
    && value.output === 'replace-library-head';
}

function isProjectLookMutationStep(value: unknown): value is ProjectLookMutationStepV1 {
  if (!isRecord(value)) return false;
  return value.type === 'minted-effect-add' || value.type === 'minted-adjustment-add';
}

/**
 * The synchronous half of admission: structure, subset, and sink position.
 *
 * The digest is checked separately by
 * {@link assertProjectLookExecutableRecipeDigestV1}, because computing it needs
 * WebCrypto and every durable decoder on this path is synchronous. Splitting it
 * keeps the plan decoder total and still forces the executor to prove identity
 * before it mutates anything.
 */
export function parseProjectLookExecutableRecipeV1(
  value: unknown,
): ParseProjectLookExecutableRecipeResultV1 {
  if (!isRecord(value) || !isRecord(value.recipe) || !Array.isArray(value.steps)) {
    return { status: 'refused', reason: 'not-an-object' };
  }
  if (typeof value.recipeDigest !== 'string' || !/^[0-9a-f]{16,128}$/.test(value.recipeDigest)) {
    return { status: 'refused', reason: 'digest-invalid' };
  }
  if (Object.keys(value).length !== 3) return { status: 'refused', reason: 'not-an-object' };

  // ADR 0030's provenance tag is the only thing separating a locally minted
  // replay from an authored recipe that happens to have the same steps. It is
  // checked before the validator so a recipe missing the tag is reported as
  // what it is — not locally minted — rather than as generic invalidity.
  if (!Array.isArray(value.recipe.tags) || !value.recipe.tags.includes(AUTOMATION_MINTED_RECIPE_TAG)) {
    return { status: 'refused', reason: 'not-locally-minted' };
  }
  const validation = validateAutomationRecipe(value.recipe);
  if (!validation.ok) return { status: 'refused', reason: 'recipe-invalid' };
  const recipe = value.recipe as unknown as AutomationRecipe;
  // A parameterized recipe binds values at run time. Nothing on this path may
  // be decided after the person pressed the button.
  if (recipe.parameters !== undefined && recipe.parameters.length > 0) {
    return { status: 'refused', reason: 'parameterized' };
  }

  if (value.steps.length < 2) return { status: 'refused', reason: 'sink-missing' };
  const sink = value.steps[value.steps.length - 1];
  if (!isLibraryVersionOutputStep(sink)) return { status: 'refused', reason: 'sink-missing' };
  const mutations = value.steps.slice(0, -1);
  if (mutations.length === 0) return { status: 'refused', reason: 'no-mutations' };
  // Exactly one sink, and it is last. A second one anywhere would install a
  // head from a partially applied look.
  if (mutations.some(isLibraryVersionOutputStep)) return { status: 'refused', reason: 'sink-not-terminal' };

  for (const step of mutations) {
    if (!isProjectLookMutationStep(step)) return { status: 'refused', reason: 'unsupported-step' };
    if (step.scope !== 'document') return { status: 'refused', reason: 'not-document-scope' };
    const allowed = step.type === 'minted-effect-add'
      ? PROJECT_LOOK_ALLOWED_EFFECT_OPS_V1
      : PROJECT_LOOK_ALLOWED_ADJUSTMENT_OPS_V1;
    if (typeof step.op !== 'string' || !allowed.has(step.op)) {
      return { status: 'refused', reason: 'unsupported-op' };
    }
    // Param shape is NOT re-checked here. `validateAutomationRecipe` above
    // already rejects a parameter token, a non-finite number, an oversized
    // array and an unbounded nested record in a minted step, and duplicating
    // that here would give two places to keep in step and one of them no test.
  }

  // The mutation list is not a second, independent copy of the recipe: it must
  // be exactly the recipe's own steps, or the digest would prove one thing and
  // the executor would run another.
  if (recipe.steps.length !== mutations.length) return { status: 'refused', reason: 'steps-do-not-match-recipe' };
  for (let index = 0; index < mutations.length; index += 1) {
    if (JSON.stringify(recipe.steps[index]) !== JSON.stringify(mutations[index])) {
      return { status: 'refused', reason: 'steps-do-not-match-recipe' };
    }
  }

  return {
    status: 'accepted',
    executable: Object.freeze({
      recipe,
      steps: [...(mutations as ProjectLookMutationStepV1[]), sink] as unknown as ProjectLookExecutableRecipeV1['steps'],
      recipeDigest: value.recipeDigest,
    }),
  };
}

/**
 * The asynchronous half: the recipe about to run is the recipe that was
 * reviewed. Called immediately before the first mutation of every target, not
 * once per job — a durable record can be edited between two targets.
 */
export async function assertProjectLookExecutableRecipeDigestV1(
  executable: ProjectLookExecutableRecipeV1,
): Promise<void> {
  const digest = await historyRecipeDigestV1(executable.recipe);
  if (digest !== executable.recipeDigest) {
    throw new Error('This rollout recipe no longer matches the look that was reviewed.');
  }
}

/** Builds the executable shape from an already-minted, already-validated recipe. */
export async function createProjectLookExecutableRecipeV1(
  recipe: AutomationRecipe,
): Promise<ParseProjectLookExecutableRecipeResultV1> {
  const recipeDigest = await historyRecipeDigestV1(recipe);
  return parseProjectLookExecutableRecipeV1({
    recipe,
    steps: [...recipe.steps, LIBRARY_VERSION_OUTPUT_STEP_V1],
    recipeDigest,
  });
}
