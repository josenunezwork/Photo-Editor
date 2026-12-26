/**
 * Recorded Automations (draft ADR `docs/adr/0271-adr-draft-recorded-automations-record-an-edit-once-repeat-it.md`, decision 1
 * and D10): a person records an edit once and repeats it on other photos.
 *
 * Every shape here is closed data. Literal values are frozen copies of what the
 * local History mint produced; a binding says how the step finds its place on
 * the next photo. Nothing in a recorded automation is code, and a model can at
 * most pick one of the `candidates` a step already lists.
 */

import type { RoleLayer, RoleMatteExpr, RoleName, RoleProgram, RoleReframeSpec } from '@/lib/automation/generalImage/roleProgramTypes';
import type { AutomationCanvasAnchor, AutomationRecipeStep } from '@/lib/automation/recipe/recipeTypes';
import type { CanvasSizeAsk } from '@/lib/document/canvasFrame';

export const RECORDED_AUTOMATION_SCHEMA = 'recorded-automation-v1' as const;

export const RECORDED_AUTOMATION_LIMITS = Object.freeze({
  maxSteps: 40,
  maxCandidates: 8,
  maxConstraints: 16,
  maxSteerChars: 500,
  maxSteerHistory: 5,
  maxSayChars: 80,
  maxNameChars: 80,
  maxIdChars: 80,
  maxHistoryIndex: 1_000_000,
  /** Canonical JSON bytes of one automation. */
  maxJsonBytes: 200_000,
  /** Automations kept in local storage; a 51st save is refused, never trimmed. */
  maxStoredAutomations: 50,
  minFraction: -0.5,
  maxFraction: 1.5,
  maxNounWords: 3,
  maxAnswerSayChars: 80,
  maxAnswerValueKeys: 8,
  /** The longest side a canvas may have, as in the editor (MAX_PROJECT_DIMENSION). */
  maxCanvasPx: 16_384,
});

/** Nouns go only into the existing `RoleQuery.find` grounding. */
export const RECORDED_NOUN_PATTERN = /^[a-z][a-z -]{0,30}$/;

/**
 * Where a step's History command came from. The first ten are the producers of
 * the local mint today (`HistoryRecipeMintProducerV1`); the rest are the
 * producers lane rec-witness adds for selections, canvas size, text, paint
 * traces, moves and kept engine programs. Kept as a runtime list here so a file
 * naming any other producer is refused.
 */
export const RECORDED_STEP_PRODUCERS = Object.freeze([
  'agent-add-effect',
  'agent-add-adjustment',
  'agent-layer-properties',
  'agent-add-text',
  'agent-resize-canvas',
  'agent-portable-look',
  'minted-recipe-replay',
  'operator-add-adjustment',
  'operator-add-effect',
  'operator-apply-look',
  'operator-layer-properties',
  'operator-selection',
  'operator-resize-canvas',
  'operator-crop',
  'operator-add-text',
  'operator-paint-trace',
  'operator-move-layer',
  'engine-layer-program',
] as const);

export type RecordedStepProducerV1 = (typeof RECORDED_STEP_PRODUCERS)[number];

export type RecordedRoleNameV1 = Exclude<RoleName, 'capability-mask'>;

/** The box a relative placement is measured against. */
export type RecordedReferenceV1 = 'canvas' | Readonly<{ role: RecordedRoleNameV1 }>;

/** A found object, grounded per photo through `RoleQuery.find`. */
export interface RecordedFindQueryV1 {
  readonly kind: 'find';
  /** `RECORDED_NOUN_PATTERN`, at most three words. */
  readonly noun: string;
  readonly count: 'one' | 'all';
}

/**
 * The closed set of ways a step finds its place on another photo. Fractions are
 * of the reference box and lie in [-0.5, 1.5] so a placement may sit just
 * outside the box it is measured from (text under the product).
 */
export type RecordedBindingV1 =
  | Readonly<{ kind: 'role'; where: RoleMatteExpr | RecordedFindQueryV1 }>
  | Readonly<{ kind: 'relative-box'; of: RecordedReferenceV1; x0: number; y0: number; x1: number; y1: number }>
  | Readonly<{
      kind: 'anchor';
      of: RecordedReferenceV1;
      anchor: AutomationCanvasAnchor;
      /** Offset of the placed box from the anchor point, as fractions of the reference box. */
      offsetX: number;
      offsetY: number;
      /** Placed box width as a fraction of the reference box width, in (0, 1.5]. */
      size: number;
    }>
  | Readonly<{ kind: 'frame'; frame: Extract<RoleReframeSpec, { kind: 'frame' }> }>
  | Readonly<{ kind: 'literal' }>;

export type RecordedBindingKindV1 = RecordedBindingV1['kind'];

export type RecordedStepKindV1 = 'role-layer' | 'reframe' | 'document' | 'crop' | 'canvas';

/** A crop as the person made it, in the recorded photo's own pixels. `recordedCropOnV1` says where it goes on another photo. */
export interface RecordedCropV1 {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Radians the photo was turned about its middle first; absent when it was not. */
  readonly angle?: number;
  /** The size of the photo it was made on. */
  readonly of: Readonly<{ width: number; height: number }>;
}

/** Canvas Size as a person set it by hand. `recordedCanvasOnV1` says what the same asks of another photo. */
export interface RecordedCanvasV1 {
  /** The canvas it left, and the size of the photo before it. */
  readonly width: number;
  readonly height: number;
  readonly of: Readonly<{ width: number; height: number }>;
  readonly anchor: AutomationCanvasAnchor;
  readonly asked: CanvasSizeAsk;
}

export type RecordedStepStatusV1 = 'decided' | 'needs-decision' | 'cannot-repeat';

interface RecordedStepBaseV1 {
  readonly id: string;
  /** Plain-language name shown to the person, at most 80 characters. */
  readonly say: string;
  /** Local lineage only: no recipe ids, digests or document names. */
  readonly from: Readonly<{ historyIndex: number; producer: RecordedStepProducerV1 }>;
  readonly binding: RecordedBindingV1;
  readonly candidates?: readonly RecordedBindingV1[];
  readonly status: RecordedStepStatusV1;
}

export type RecordedStepV1 =
  | (RecordedStepBaseV1 & Readonly<{ kind: 'role-layer'; literal: RoleLayer }>)
  | (RecordedStepBaseV1 & Readonly<{ kind: 'reframe'; literal: RoleReframeSpec }>)
  | (RecordedStepBaseV1 & Readonly<{ kind: 'document'; literal: AutomationRecipeStep }>)
  | (RecordedStepBaseV1 & Readonly<{ kind: 'crop'; literal: RecordedCropV1 }>)
  | (RecordedStepBaseV1 & Readonly<{ kind: 'canvas'; literal: RecordedCanvasV1 }>);

/**
 * Typed steering constraints (decision 14). The person's words map to these;
 * nothing in the steering text executes.
 */
export type RecordedConstraintV1 =
  | Readonly<{ kind: 'hold-if'; role: 'person'; present: true }>
  | Readonly<{ kind: 'hold-if'; role: 'subject'; count: 'more-than-one' }>
  | Readonly<{
      kind: 'policy';
      logos?: 'keep' | 'remove';
      shadow?: 'keep' | 'remove' | 'add';
      maxEnlargement?: number;
      whenTooSmall?: 'needs-check' | 'keep-size';
    }>
  | Readonly<{ kind: 'pin'; stepId: string; binding: RecordedBindingV1 }>
  | Readonly<{ kind: 'pin'; stepId: string; color: Readonly<{ kind: 'explicit'; rgb: readonly [number, number, number] }> }>
  | Readonly<{ kind: 'frame'; width: number; height: number; margin: number }>
  | Readonly<{ kind: 'tone'; toneSync: 'set-median'; stepId?: string }>
  | Readonly<{ kind: 'unmapped'; text: string }>;

export interface RecordedSteerV1 {
  /** At most 500 characters, control characters stripped. */
  readonly text: string;
  /** Earlier versions, newest first, at most 5. */
  readonly history: readonly string[];
}

/** A document-tier step as compiled: the frozen step plus how it binds per photo. */
export interface RecordedDocumentStepV1 {
  readonly stepId: string;
  readonly step: AutomationRecipeStep;
  readonly binding: RecordedBindingV1;
}

/** The stored answer of the one compile turn: a choice index per undecided step. */
export interface CompileAnswerV1 {
  readonly answers: readonly Readonly<{ stepId: string; choice: number; noun?: string; say?: string }>[];
  readonly constraints?: readonly Readonly<{
    phraseIndex: number;
    template: number;
    values: Readonly<Record<string, number | string | boolean>>;
  }>[];
}

export interface RecordedCompiledV1 {
  readonly roleProgram: RoleProgram | null;
  readonly documentSteps: readonly RecordedDocumentStepV1[];
  readonly cacheKey?: string;
  readonly answer?: CompileAnswerV1;
}

export interface RecordedAutomationV1 {
  readonly schema: typeof RECORDED_AUTOMATION_SCHEMA;
  readonly id: string;
  /** The only person-typed label in the file. */
  readonly name: string;
  /** ISO-8601 UTC, e.g. `2026-12-11T23:25:00.000Z`. */
  readonly createdAt: string;
  readonly steer: RecordedSteerV1 | null;
  readonly constraints: readonly RecordedConstraintV1[];
  readonly steps: readonly RecordedStepV1[];
  readonly compiled?: RecordedCompiledV1;
}
