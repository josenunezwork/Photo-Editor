import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';

export const GENERAL_IMAGE_METHOD_LOCAL_REVISION = 'project-method-local-v1' as const;
export const GENERAL_IMAGE_METHOD_RECIPE_LIMITS = Object.freeze({ steps: 64, helpers: 16, checks: 32, pixels: 268435456, bytes: 1073741824, memoryBytes: 8589934592, milliseconds: 1200000 });
export type GeneralImageMethodNumberBinding = number | Readonly<{ parameter: string }>;
export type GeneralImageMethodBooleanBinding = boolean | Readonly<{ parameter: string }>;
/** Revision IDs and digests identify required implementations; only a runner's exact catalog match can admit them. */
type Helper<Op extends string, Fields = object> = Readonly<{ op: Op; revision: string; digest: string }> & Readonly<Fields>;
export type GeneralImageMethodRecipeHelper =
  | Helper<'measure-source', { measurement: 'subject-bounds' | 'background' | 'tone' }>
  | Helper<'subject-evidence', { policy: 'plain-or-admitted-matte' | 'admitted-matte' }>
  | Helper<'cutout-subject', { policy: 'admitted-matte'; minimumConfidence: GeneralImageMethodNumberBinding }>
  | Helper<'frame-subject', { margin: GeneralImageMethodNumberBinding; edgeClipped?: 'needs-check' | 'anchor-flush' }>
  | Helper<'background-fill', { mode: 'plain-or-admitted-matte' }>
  | Helper<'shadow', { preserve: GeneralImageMethodBooleanBinding }>
  | Helper<'reference-tone', { profileDigest: string; evidence: 'same-product' | 'neutral-reference'; maximumEv: GeneralImageMethodNumberBinding }>;
type Check<Metric extends string, Scope extends string, Unit extends string, Fields = object> = Readonly<{
  metric: Metric; revision: string; digest: string; scope: Scope; unit: Unit; required: boolean;
}> & Readonly<Fields>;
export type GeneralImageMethodRecipeCheck =
  | Check<'subject-position' | 'subject-fill', 'subject', 'fraction', { tolerance: GeneralImageMethodNumberBinding }>
  | Check<'background-evenness' | 'background-residual', 'background', 'channel-rms', { maximum: GeneralImageMethodNumberBinding }>
  | Check<'tone-clipping', 'output', 'fraction', { maximum: GeneralImageMethodNumberBinding }>
  | Check<'source-preservation', 'subject', 'fraction', { maximum: GeneralImageMethodNumberBinding }>
  | Check<'output-size', 'output', 'pixels'>;
export type GeneralImageMethodRecipeTone = Readonly<{ mode: 'preserve' }> | Readonly<{
  mode: 'reference'; evidence: 'same-product' | 'neutral-reference';
  linearRgb: readonly [number, number, number]; luminance: number;
}>;
export interface GeneralImageMethodRecipeArtifact {
  readonly kind: 'recipe';
  readonly execution: 'device-local';
  /** Required capability identity is data, never an execution grant. */
  readonly capabilityRevision: string;
  readonly referenceProfileDigest: string | null;
  readonly targetProfile: Readonly<{ width: number; height: number; background: string; tone: GeneralImageMethodRecipeTone; shadow: 'keep' | 'remove' }>;
  readonly limits: Readonly<{ steps: number; pixels: number; bytes: number; memoryBytes: number; checks: number; milliseconds: number }>;
  readonly helpers: readonly GeneralImageMethodRecipeHelper[];
  readonly recipe: AutomationRecipe;
  readonly checks: readonly GeneralImageMethodRecipeCheck[];
  readonly onCheckFailure: 'needs-check';
  /**
   * The product noun set at authoring ("bottle", "sneaker"). When the classical routes cannot separate the subject,
   * the local segmenter looks for this noun; a person or animal noun is never accepted.
   */
  readonly subjectPrompt?: string;
}
