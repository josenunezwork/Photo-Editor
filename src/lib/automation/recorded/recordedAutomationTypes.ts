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
import type { LayerStyle, TextContent } from '@/model/Layer';
import type { BlendMode } from '@/model/types';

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
  maxLayerStyles: 16,
  maxLookParts: 16,
  /** Base64 of every picture put on the photo, together: the rest of the automation has to fit beside them. */
  maxPictureChars: 150_000,
  /** Cells along the longer side of a stored shape, base64 of one, and of all of them together. */
  maxShapeCells: 512,
  maxShapeChars: 12_000,
  maxShapesChars: 24_000,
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
  'operator-place-image',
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

/** Where a person put something on the photo by hand, and how its layer was set. */
export interface RecordedPlaceV1 {
  /** The size of the photo it was put on. */
  readonly of: Readonly<{ width: number; height: number }>;
  /** The upright box around what is seen of it, in that photo's pixels. */
  readonly box: Readonly<{ x: number; y: number; width: number; height: number }>;
  /** Radians it is turned about the middle of that box; absent when it is upright. */
  readonly angle?: number;
  readonly opacity?: number;
  readonly blendMode?: BlendMode;
  /** Its shadows, glows and outlines, as they are sized on the recorded photo. */
  readonly styles?: readonly Readonly<Omit<LayerStyle, 'enabled' | 'id'>>[];
}

/** What the recipe step of a text cannot say: its font, spacing, box and the letters set apart, at the recorded size. */
export type RecordedLetteringV1 = Readonly<Omit<TextContent, 'align' | 'bold' | 'color' | 'content' | 'italic' | 'x' | 'y'> & { align?: 'justify' }>;

/** Beside an `add-text-layer`, whose `position` is then the middle of the box. */
export interface RecordedPlacedTextV1 extends RecordedPlaceV1 {
  /** The text's own x and y from that middle, before it is turned. */
  readonly at: Readonly<{ x: number; y: number }>;
  readonly lettering: RecordedLetteringV1;
}

/** A picture put on the photo, such as a logo, beside an `operator-note`: no recipe step holds a picture. */
export interface RecordedPictureV1 extends RecordedPlaceV1 {
  /** Its pixels as a PNG in base64: the file it came from is not there when the recording repeats. */
  readonly png: string;
  /** Its size on the recorded photo before it is turned. */
  readonly size: Readonly<{ width: number; height: number }>;
}

/** What a person put on the photo by hand. */
export type RecordedPutOnV1 = RecordedPlacedTextV1 | RecordedPictureV1;

export const isRecordedPictureV1 = (placed: RecordedPutOnV1 | undefined): placed is RecordedPictureV1 => placed !== undefined && 'png' in placed;

/** A part of a Look that is not as the Look sets it, by its place in the Look. */
export interface RecordedLookPartV1 {
  readonly at: number;
  /** Only the settings a person changed; null when the part was taken or switched off. */
  readonly node: Extract<RoleLayer, { kind: 'adjust' }>['node'] | null;
}

/** One adjustment inside a Look's carried copy. */
export interface RecordedLookCopyNodeV1 {
  readonly type: Extract<RoleLayer, { kind: 'adjust' }>['node']['type'];
  readonly params: Extract<RoleLayer, { kind: 'adjust' }>['node']['params'];
  readonly opacity?: number;
  readonly enabled?: boolean;
}

/** A frozen copy of the Look's name and settings, so steps repeat if the Look is changed, deleted or moved to another device. */
export interface RecordedLookCopyV1 {
  readonly name: string;
  readonly nodes: readonly RecordedLookCopyNodeV1[];
}

/** Beside an `apply-look-preset`: how a person left the Look. The rest of it is fitted to each photo. */
export interface RecordedLookLeftV1 {
  /** Its strength, below 1; absent at full strength. */
  readonly strength?: number;
  readonly parts?: readonly RecordedLookPartV1[];
  /** A copy of the Look as recorded; the stored Look is used only if it is still the same. */
  readonly preset?: RecordedLookCopyV1;
}

/** The shape of an area that is no plain box, such as an oval or a soft edge, as cells over the box it lies in. */
export interface RecordedShapeV1 {
  readonly columns: number;
  readonly rows: number;
  /** Row by row, neighbouring cells that are alike as two bytes, how many and how much of each is taken (0 to 255), in base64. */
  readonly runs: string;
  /** Its edge is sharp, however large the photo; absent when it fades. */
  readonly sharp?: true;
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
  /** `shape` counts where the step is bound to a box. */
  | (RecordedStepBaseV1 & Readonly<{ kind: 'role-layer'; literal: RoleLayer; shape?: RecordedShapeV1 }>)
  | (RecordedStepBaseV1 & Readonly<{ kind: 'reframe'; literal: RoleReframeSpec }>)
  /** Automations saved before `placed` have none: their texts are set in the app's own font. */
  | (RecordedStepBaseV1 & Readonly<{ kind: 'document'; literal: AutomationRecipeStep; placed?: RecordedPutOnV1; look?: RecordedLookLeftV1 }>)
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
  readonly placed?: RecordedPutOnV1;
  readonly look?: RecordedLookLeftV1;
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
