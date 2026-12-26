/**
 * Recorded automation → role tier + document tier, and per-photo binding
 * (draft ADR rec-automate, decisions 1, 9 and 14). Deterministic, $0, no
 * provider and no store access.
 *
 * `compileRecordedV1` splits the steps: role-layer steps placed by a role go
 * into one `RoleProgram` (pre layers before the reframe step, post layers
 * after it); a role-layer step placed by a box goes into the same program
 * with a `{ box }` where, and is also listed in `boxLayers` so binding can
 * check its place lands on the canvas; document steps become `documentSteps`. `applyConstraintsV1` turns
 * steering constraints into holds, policies and binding overrides, and
 * `bindRecordedToPhotoV1` binds everything to one photo and checks every
 * precondition before a draft is made.
 */

import {
  compileRoleProgramToLayerProgram,
  parseRoleProgram,
  RECORDED_HOLD_ONE_TEMPLATE_ID,
  subjectProductsV1,
  type RoleProgramCompileContext,
} from '@/lib/automation/generalImage/roleProgram';
import { cpuDrawsAdjustment } from '@/lib/automation/generalImage/cpuAdjustmentOps';
import {
  ROLE_PROGRAM_LIMITS,
  ROLE_PROGRAM_SCHEMA,
  type RoleLayer,
  type RoleMatteExpr,
  type RoleName,
  type RoleProgram,
  type RoleProgramPolicies,
  type RoleProgramRuntimeTier,
  type RoleReframeSpec,
  type NamedRoleQuery,
} from '@/lib/automation/generalImage/roleProgramTypes';
import type { LayerProgram, MatteExpr, NormRect, PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import type { AutomationRecipe, AutomationRecipeStep } from '@/lib/automation/recipe/recipeTypes';
import { AUTOMATION_MINTED_RECIPE_TAG, isAutomationMintedStepType, MAX_AUTOMATION_TEXT_FONT_SIZE, validateAutomationRecipe } from '@/lib/automation/recipe/recipeValidation';
import type { RecordedHoldReasonKeyV1 } from './recordedAutomationCopy';
import {
  isRecordedPictureV1,
  type RecordedAutomationV1,
  type RecordedBindingV1,
  type RecordedCanvasV1,
  type RecordedCompiledV1,
  type RecordedConstraintV1,
  type RecordedCropV1,
  type RecordedDocumentStepV1,
  type RecordedPlacedTextV1,
  type RecordedReferenceV1,
  type RecordedRoleNameV1,
  type RecordedShapeV1,
  type RecordedSizeLineStyleV1,
} from './recordedAutomationTypes';
import { placeAnchoredV1, placeBesideV1, placeBoxInFrameV1, placeInFrameV1, recordedAnchorSizeV1, recordedOverhangV1, recordedResizeOffsetV1, recordedTextLeadV1, referenceBoxV1, type RecordedPixelBoxV1 } from './recordedGeneralize';
import type { RecordedStepContextV1 } from './recordedStepContext';

type FrameSpec = Extract<RoleReframeSpec, { kind: 'frame' }>;
type BoxBinding = Extract<RecordedBindingV1, { kind: 'relative-box' }>;

/** A role-tier step placed by a box relative to the canvas or a role. */
export interface RecordedBoxLayerV1 {
  readonly stepId: string;
  readonly layer: RoleLayer;
  readonly binding: BoxBinding;
  /** Which part of the box it covers; absent when it covers all of it. The program knows only the box. */
  readonly shape?: RecordedShapeV1;
}

export type RecordedHoldConstraintV1 = Extract<RecordedConstraintV1, { kind: 'hold-if' }>;

/** The compile result: the stored `RecordedCompiledV1` fields plus what binding needs. */
export interface RecordedCompiledPlanV1 extends RecordedCompiledV1 {
  readonly boxLayers: readonly RecordedBoxLayerV1[];
  /** Which RoleProgram layer each role-layer step became. */
  readonly layerSteps: readonly Readonly<{ stepId: string; layerId: string }>[];
  readonly reframeStepId: string | null;
  /** Steps that are held on every photo, with the engine reason and the plain cause (`why`). */
  readonly unrepeatable: readonly RecordedUnrepeatableV1[];
  readonly holds: readonly RecordedHoldConstraintV1[];
  /** Constraints that had nothing to act on (an unmapped phrase, a colour pin on an adjustment). */
  readonly ignoredConstraints: readonly RecordedConstraintV1[];
  /**
   * Text steps a steering pin placed (rec-textplace). A pin's `size` is a placement guess (`recordedSteer` reuses the
   * recorded fraction on another reference, or a default), not the recorded text width, so these keep their recorded
   * font size, as before text scaled with its anchor. Absent: none.
   */
  readonly pinnedTextStepIds?: readonly string[];
  /**
   * The crops and the canvas sizes set by hand, in order. The rest of the plan says nothing of them: a renderer binds each
   * step on the frame it was recorded on (`recordedCroppedPhotoV1`). Absent: none.
   */
  readonly crops?: readonly RecordedFrameStepV1[];
  /** Size-line style recorded for Measure so a product set stays consistent. Absent: none. */
  readonly sizeLineStyle?: Readonly<{ stepId: string; style: RecordedSizeLineStyleV1 }>;
}

/** A step that leaves another frame of the same photo. */
export type RecordedFrameStepV1 = Readonly<{ stepId: string; crop: RecordedCropV1 } | { stepId: string; canvas: RecordedCanvasV1 }>;

/** Why a step is held on every photo, so the sheet can name the real cause. */
export type RecordedUnrepeatableWhyV1 =
  | 'marked' | 'thin' | 'after-frame' | 'part-after-frame' | 'after-reframe' | 'part-after-reframe' | 'protect-box'
  | 'too-many' | 'second-reframe' | 'editor-only' | 'invalid';
export type RecordedUnrepeatableV1 = Readonly<{ stepId: string; reason: RecordedHoldReasonKeyV1; why: RecordedUnrepeatableWhyV1 }>;

const BASE_POLICIES: RoleProgramPolicies = { personProtection: 'fail-closed', browserFallback: 'degrade' };

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function buildProgram(
  name: string,
  pre: readonly RoleLayer[],
  reframe: RoleReframeSpec | null,
  post: readonly RoleLayer[],
  queries: readonly NamedRoleQuery[],
  policies: RoleProgramPolicies,
): RoleProgram | null {
  if (pre.length === 0 && post.length === 0 && reframe === null) return null;
  return parseRoleProgram(copy({
    schema: ROLE_PROGRAM_SCHEMA,
    templateId: 'recorded-automation',
    name: name.trim().slice(0, ROLE_PROGRAM_LIMITS.maxNameLength) || 'Recorded automation',
    description: 'Recorded on this device.',
    execution: 'device-local',
    parameters: [],
    ...(queries.length > 0 ? { queries } : {}),
    pre,
    reframe,
    post,
    policies,
  }));
}

/** The program `where` of a box-placed step: the same fractions, of the canvas or of a role's box. */
function boxWhere(binding: BoxBinding): RoleMatteExpr {
  const box = { x0: binding.x0, y0: binding.y0, x1: binding.x1, y1: binding.y1 };
  return binding.of === 'canvas' ? { box } : { box, of: { role: binding.of.role } };
}

/** The same expression with every plain subject reference asking for exactly one product. */
function oneSubjectV1(expr: RoleMatteExpr): RoleMatteExpr {
  if ('role' in expr) return expr.role === 'subject' && expr.selection === undefined ? { ...expr, selection: 'one' } : expr;
  if ('union' in expr) return { ...expr, union: expr.union.map(oneSubjectV1) };
  if ('intersect' in expr) return { ...expr, intersect: expr.intersect.map(oneSubjectV1) };
  if ('minus' in expr) return { ...expr, minus: [oneSubjectV1(expr.minus[0]), expr.minus[1]] };
  if ('ring' in expr) return { ...expr, ring: oneSubjectV1(expr.ring) };
  if ('holesOf' in expr) return { ...expr, holesOf: oneSubjectV1(expr.holesOf) };
  if ('box' in expr && expr.of) return { ...expr, of: oneSubjectV1(expr.of) as typeof expr.of };
  return expr;
}

/** True when a role expression carries a `box` measured on a part (`of`). */
function hasPartBox(expr: unknown): boolean {
  if (Array.isArray(expr)) return expr.some(hasPartBox);
  if (!expr || typeof expr !== 'object') return false;
  const record = expr as Record<string, unknown>;
  if ('box' in record && record.of !== undefined) return true;
  return Object.values(record).some(hasPartBox);
}

/** An adjustment the CPU path has no kernel for: only the editor's renderer draws it, over the whole photo. */
export function recordedNeedsEditorRendererV1(layer: RoleLayer): boolean {
  return layer.kind === 'adjust' && !cpuDrawsAdjustment(layer.node);
}

/** Splits a recorded automation into its role tier and document tier. */
export function compileRecordedV1(automation: RecordedAutomationV1): RecordedCompiledPlanV1 {
  const pre: RoleLayer[] = [];
  const post: RoleLayer[] = [];
  const queries: NamedRoleQuery[] = [];
  const boxLayers: RecordedBoxLayerV1[] = [];
  const layerSteps: { stepId: string; layerId: string }[] = [];
  const documentSteps: RecordedDocumentStepV1[] = [];
  const crops: RecordedFrameStepV1[] = [];
  let sizeLineStyle: Readonly<{ stepId: string; style: RecordedSizeLineStyleV1 }> | undefined;
  const unrepeatable: RecordedUnrepeatableV1[] = [];
  const hold = (stepId: string, why: RecordedUnrepeatableWhyV1, reason: RecordedHoldReasonKeyV1 = 'cannot-repeat') => {
    unrepeatable.push({ stepId, reason, why });
  };
  let reframe = null as RoleReframeSpec | null;
  let reframeStepId = null as string | null;
  // The last box pin per step, as `applyConstraintsV1` applies them (a role pin on a box step is ignored there).
  const pinnedBoxes = new Map<string, BoxBinding>();
  for (const constraint of automation.constraints) {
    if (constraint.kind === 'pin' && 'binding' in constraint && constraint.binding.kind === 'relative-box') pinnedBoxes.set(constraint.stepId, constraint.binding);
  }

  for (const step of automation.steps) {
    if (step.status === 'cannot-repeat') {
      hold(step.id, 'marked');
      continue;
    }
    switch (step.kind) {
      case 'role-layer': {
        // Replays and runs draw on the CPU. Held here, so automations saved before this are refused too, unrewritten.
        if (recordedNeedsEditorRendererV1(step.literal)) {
          hold(step.id, 'editor-only');
          continue;
        }
        const binding = step.binding;
        let where = step.literal.where;
        if (binding.kind === 'relative-box') {
          where = boxWhere(binding);
        } else if (binding.kind === 'role') {
          if ('kind' in binding.where) {
            const queryId = 'find-' + step.id;
            queries.push({ id: queryId, query: { kind: 'find', noun: binding.where.noun, count: binding.where.count } });
            where = { part: queryId };
          } else {
            where = binding.where;
          }
        }
        // After a reframe a layer runs on the reframed output, where a rect is fixed canvas fractions: a box measured
        // on a part of the source photo would land at the part's old place. Hold it until it is measured on the output.
        // Only a frame step says the output size; after a straighten or upscale a box has no grid to be placed on.
        // The causes are told apart so the sheet names the right one and offers another place only where it helps.
        // A part box in the recorded where counts only when the binding keeps that where.
        const placeHeld = reframeStepId === null ? null
          : hasPartBox(step.literal.protect) ? 'protect-box'
            : binding.kind !== 'relative-box' && binding.kind !== 'role' && hasPartBox(step.literal.where) ? (reframe?.kind === 'frame' ? 'part-after-frame' : 'part-after-reframe')
              : reframe?.kind !== 'frame' && binding.kind === 'relative-box' ? 'after-reframe'
                : binding.kind === 'relative-box' && binding.of !== 'canvas' ? 'after-frame'
                  : null;
        if (placeHeld) {
          hold(step.id, placeHeld);
          continue;
        }
        // A canvas box is placed by its own fractions, so one that is too thin (`RECORDED_MIN_BOX_GRID`) is held by the
        // binder on every photo. A part box is judged on the placed rectangle, per photo.
        // A saved box pin moves a box step before replay: thinness is judged at that pinned place, not the recorded one.
        const placed = binding.kind === 'relative-box' ? pinnedBoxes.get(step.id) ?? binding : null;
        if (placed && placed.of === 'canvas' && boxTooThinV1(placed, null)) {
          hold(step.id, 'thin', 'box-too-thin');
          continue;
        }
        // Thin only on the recorded frame's output grid: held, but kept in the program, so a frame constraint that
        // changes the output size hands it back to the binder, which judges it on the grid it really runs on.
        const frameThin = placed !== null && placed.of === 'canvas'
          && reframeStepId !== null && reframe?.kind === 'frame' && boxTooThinV1(placed, reframe);
        const target = reframeStepId === null ? pre : post;
        const limit = reframeStepId === null ? ROLE_PROGRAM_LIMITS.maxPreLayers : ROLE_PROGRAM_LIMITS.maxPostLayers;
        if (target.length >= limit) {
          hold(step.id, 'too-many');
          continue;
        }
        target.push(copy({ ...step.literal, where }) as RoleLayer);
        if (frameThin) hold(step.id, 'thin', 'box-too-thin');
        if (binding.kind === 'relative-box') boxLayers.push({ stepId: step.id, layer: copy(step.literal), binding: copy(binding), ...(step.shape ? { shape: step.shape } : {}) });
        else layerSteps.push({ stepId: step.id, layerId: step.literal.id });
        continue;
      }
      case 'reframe': {
        if (reframeStepId !== null) {
          // A RoleProgram frames once; a second framing step cannot be repeated as recorded.
          hold(step.id, 'second-reframe');
          continue;
        }
        reframe = copy(step.binding.kind === 'frame' ? step.binding.frame : step.literal);
        reframeStepId = step.id;
        continue;
      }
      case 'document':
        documentSteps.push({ stepId: step.id, step: copy(step.literal), binding: copy(step.binding), ...(step.placed ? { placed: copy(step.placed) } : {}),
          ...(step.look ? { look: copy(step.look) } : {}) });
        continue;
      case 'crop':
        crops.push({ stepId: step.id, crop: copy(step.literal) });
        continue;
      case 'canvas':
        crops.push({ stepId: step.id, canvas: copy(step.literal) });
        continue;
      case 'size-line-style':
        sizeLineStyle = { stepId: step.id, style: copy(step.literal) };
        continue;
    }
  }

  const cropped = { ...(crops.length > 0 ? { crops } : {}), ...(sizeLineStyle ? { sizeLineStyle } : {}) };
  const roleProgram = buildProgram(automation.name, pre, reframe, post, queries, BASE_POLICIES);
  if (!roleProgram && (pre.length > 0 || post.length > 0 || reframe !== null)) {
    // The program did not validate: no role-tier step may run.
    for (const entry of [...layerSteps, ...boxLayers]) hold(entry.stepId, 'invalid');
    if (reframeStepId) hold(reframeStepId, 'invalid');
    return { roleProgram: null, documentSteps, boxLayers: [], layerSteps: [], reframeStepId: null, unrepeatable, holds: [], ignoredConstraints: [], ...cropped };
  }
  return { roleProgram, documentSteps, boxLayers, layerSteps, reframeStepId, unrepeatable, holds: [], ignoredConstraints: [], ...cropped };
}

/** The stored part of a plan (`automation.compiled`), as rec-model's validator reads it. */
export function storedCompiledV1(plan: RecordedCompiledPlanV1): RecordedCompiledV1 {
  return {
    roleProgram: plan.roleProgram,
    documentSteps: plan.documentSteps,
    ...(plan.cacheKey !== undefined ? { cacheKey: plan.cacheKey } : {}),
    ...(plan.answer !== undefined ? { answer: plan.answer } : {}),
  };
}

// ── Steering constraints ────────────────────────────────────────────────

const TONE_TYPES = new Set<string>(['exposure', 'brightness-contrast', 'levels', 'curves', 'shadows-highlights']);

/**
 * The plan's holds once a frame constraint set the output grid: a post-frame canvas box is judged thin on that grid
 * (held there, kept when only the recorded grid was too small). Without a resized frame the holds are unchanged.
 */
function unrepeatableOnFrameV1(
  plan: RecordedCompiledPlanV1,
  boxLayers: readonly RecordedBoxLayerV1[],
  frame: RoleReframeSpec | null,
): readonly RecordedUnrepeatableV1[] {
  if (frame?.kind !== 'frame') return plan.unrepeatable;
  const postIds = new Set(plan.roleProgram?.post.map((layer) => layer.id) ?? []);
  const thin = new Set(boxLayers
    .filter((box) => postIds.has(box.layer.id) && box.binding.of === 'canvas' && boxTooThinV1(box.binding, frame))
    .map((box) => box.stepId));
  const kept = plan.unrepeatable.filter((entry) => !(entry.why === 'thin' && boxLayers.some((box) => box.stepId === entry.stepId)));
  const held = new Set(kept.map((entry) => entry.stepId));
  return [...kept, ...[...thin].filter((stepId) => !held.has(stepId)).map((stepId) => ({ stepId, reason: 'box-too-thin' as const, why: 'thin' as const }))];
}

/** Turns typed constraints into holds, policies and binding overrides. Unknown targets are reported, never guessed. */
export function applyConstraintsV1(plan: RecordedCompiledPlanV1, constraints: readonly RecordedConstraintV1[]): RecordedCompiledPlanV1 {
  const program = plan.roleProgram ? copy(plan.roleProgram) : null;
  let pre = program ? [...program.pre] : [];
  let post = program ? [...program.post] : [];
  let reframe = program?.reframe ?? null;
  let policies: RoleProgramPolicies = program ? { ...program.policies } : { ...BASE_POLICIES };
  let documentSteps = [...plan.documentSteps];
  let boxLayers = [...plan.boxLayers];
  const holds: RecordedHoldConstraintV1[] = [...plan.holds];
  const ignored: RecordedConstraintV1[] = [...plan.ignoredConstraints];
  let frameResized = false;
  const pinHeld: RecordedUnrepeatableV1[] = [];
  const pinnedText: string[] = [...(plan.pinnedTextStepIds ?? [])];
  const layerIdOf = (stepId: string): string | null => plan.layerSteps.find((entry) => entry.stepId === stepId)?.layerId ?? null;
  const mapLayer = (layerId: string, change: (layer: RoleLayer) => RoleLayer | null): boolean => {
    let hit = false;
    const apply = (layer: RoleLayer): RoleLayer => {
      if (layer.id !== layerId) return layer;
      const next = change(layer);
      if (!next) return layer;
      hit = true;
      return next;
    };
    pre = pre.map(apply);
    post = post.map(apply);
    return hit;
  };

  for (const constraint of constraints) {
    switch (constraint.kind) {
      case 'hold-if':
        holds.push(constraint);
        // Carried into the program too, so a role method (which never sees `holds`) asks for exactly one product.
        if (constraint.role === 'subject') {
          const one = (layer: RoleLayer): RoleLayer => ({ ...layer, where: oneSubjectV1(layer.where) }) as RoleLayer;
          pre = pre.map(one);
          post = post.map(one);
        }
        break;
      case 'policy': {
        const { kind: _kind, ...rules } = constraint;
        policies = { ...policies, ...rules };
        if (reframe?.kind === 'frame') {
          reframe = {
            ...reframe,
            ...(constraint.maxEnlargement !== undefined ? { maxEnlargement: constraint.maxEnlargement } : {}),
            ...(constraint.whenTooSmall !== undefined ? { whenTooSmall: constraint.whenTooSmall } : {}),
          };
        }
        break;
      }
      case 'frame': {
        const base: FrameSpec = reframe?.kind === 'frame' ? reframe
          : { kind: 'frame', width: constraint.width, height: constraint.height, square: false, margin: null, marginPixels: null, subject: { role: 'subject' }, padding: 'auto' };
        reframe = { ...base, width: constraint.width, height: constraint.height, square: constraint.width === constraint.height, margin: constraint.margin, marginPixels: null };
        frameResized = true;
        break;
      }
      case 'tone': {
        // Only a role method matches a set; a run with a crop, a text or an area of its own shape draws every photo by itself.
        if (plan.crops || plan.documentSteps.length > 0 || boxLayers.some(({ shape }) => shape)) {
          ignored.push(constraint);
          break;
        }
        const toneSync = { mode: 'set-median' as const, maxExposureEv: ROLE_PROGRAM_LIMITS.maxToneEv, matchWhiteBalance: false };
        const targets = constraint.stepId ? [layerIdOf(constraint.stepId)] : [...pre, ...post].map((layer) => layer.id);
        let hit = false;
        for (const layerId of targets) {
          if (!layerId) continue;
          hit = mapLayer(layerId, (layer) => layer.kind === 'adjust' && TONE_TYPES.has(layer.node.type) ? { ...layer, toneSync } : null) || hit;
        }
        if (hit) policies = { ...policies, toneSync: 'set-median' };
        else ignored.push(constraint);
        break;
      }
      case 'pin': {
        if ('color' in constraint) {
          const layerId = layerIdOf(constraint.stepId);
          const rgb = [constraint.color.rgb[0], constraint.color.rgb[1], constraint.color.rgb[2]] as const;
          const hit = layerId !== null && mapLayer(layerId, (layer) => layer.kind === 'patch' ? { ...layer, colorTarget: { kind: 'explicit', rgb: [...rgb] } } : null);
          if (!hit) ignored.push(constraint);
          break;
        }
        const binding = constraint.binding;
        const docIndex = documentSteps.findIndex((entry) => entry.stepId === constraint.stepId);
        if (docIndex >= 0) {
          // A canvas resize binds by its box only: an anchor pin ("keep the logo at the bottom right") has nothing to
          // move there, and would leave the resize at its literal size. Refused and reported.
          if (documentSteps[docIndex]!.step.type === 'resize-canvas' && binding.kind === 'anchor') {
            ignored.push(constraint);
            break;
          }
          documentSteps = documentSteps.map((entry, index) => index === docIndex ? { ...entry, binding: copy(binding) } : entry);
          if (documentSteps[docIndex]!.step.type === 'add-text-layer' && !pinnedText.includes(constraint.stepId)) pinnedText.push(constraint.stepId);
          break;
        }
        const boxIndex = boxLayers.findIndex((entry) => entry.stepId === constraint.stepId);
        if (boxIndex >= 0 && binding.kind === 'relative-box') {
          // After a frame only a canvas box has a grid to land on (the compiler holds a part box there): a pin that
          // moves a post-frame box onto a part holds the step instead of running it at the part's old place.
          const afterFrame = plan.reframeStepId !== null && post.some((layer) => layer.id === boxLayers[boxIndex]!.layer.id);
          if (afterFrame && binding.of !== 'canvas') {
            pinHeld.push({ stepId: constraint.stepId, reason: 'cannot-repeat', why: 'after-frame' });
            break;
          }
          boxLayers = boxLayers.map((entry, index) => index === boxIndex ? { ...entry, binding: copy(binding) } : entry);
          const layerId = boxLayers[boxIndex]!.layer.id;
          mapLayer(layerId, (layer) => ({ ...layer, where: boxWhere(binding) }) as RoleLayer);
          break;
        }
        const layerId = layerIdOf(constraint.stepId);
        const where = binding.kind === 'role' && !('kind' in binding.where) ? binding.where : null;
        if (!(layerId && where && mapLayer(layerId, (layer) => ({ ...layer, where: copy(where) }) as RoleLayer))) ignored.push(constraint);
        break;
      }
      case 'unmapped':
        ignored.push(constraint);
        break;
    }
  }

  const built = buildProgram(program?.name ?? 'Recorded automation', pre, reframe, post, program?.queries ?? [], policies);
  // A role method never sees `holds`: the program itself says it counts products, whatever its layers name.
  const roleProgram = built && holds.some((hold) => hold.role === 'subject') ? { ...built, templateId: RECORDED_HOLD_ONE_TEMPLATE_ID } : built;
  return {
    ...plan,
    roleProgram: roleProgram ?? (pre.length || post.length || reframe ? plan.roleProgram : null),
    documentSteps,
    boxLayers,
    // A box held as thin on the recorded frame's grid only (it stayed in the program) is judged by the binder on the
    // constrained output instead.
    unrepeatable: [...unrepeatableOnFrameV1(plan, boxLayers, frameResized ? reframe : null), ...pinHeld],
    holds,
    ignoredConstraints: ignored,
    ...(pinnedText.length > 0 ? { pinnedTextStepIds: pinnedText } : {}),
  };
}

// ── Binding to one photo ────────────────────────────────────────────────

export interface RecordedPhotoFactsV1 {
  readonly sourceSha256: string;
  readonly atlas: PartAtlas;
  /** `buildRecordedStepContextV1(document, null, atlas)` for this photo. */
  readonly context: RecordedStepContextV1;
  readonly tier?: RoleProgramRuntimeTier;
}

/** `stepId` is `'*'` for a hold on the whole photo (a steering rule). */
export interface RecordedPreconditionV1 {
  readonly stepId: string;
  readonly ok: boolean;
  readonly reason: RecordedHoldReasonKeyV1 | null;
  /**
   * On a failed 'part-missing': the part that was not found, so the sentence names it (`recordedHoldSentenceV1`).
   * Absent: the product (the stored sentence), or not known.
   */
  readonly part?: RecordedRoleNameV1;
}

export interface RecordedBoxPlacementV1 {
  readonly stepId: string;
  readonly layer: RoleLayer;
  /** Pixels on this photo. */
  readonly box: RecordedPixelBoxV1;
}

/** The output that a size rule or a frame step gives a photo, and where the photo lies on it. */
export interface RecordedFramedPhotoV1 {
  readonly width: number;
  readonly height: number;
  /** The photo's top-left on the output, and its scale. `isKeptSmall`: that is all it may be made bigger, and the size asks for more. */
  readonly photo: Readonly<{ x: number; y: number; scale: number; isKeptSmall?: true }>;
  /** What shows past the photo's edges. */
  readonly padding: FrameSpec['padding'];
}

export interface RecordedPhotoBindingV1 {
  readonly layerProgram: LayerProgram | null;
  /** Absent without a frame, or when the photo's place on it is not known. */
  readonly framed?: RecordedFramedPhotoV1;
  /** The bound document steps whose preconditions passed; null when there are none. */
  readonly recipe: AutomationRecipe | null;
  readonly placements: readonly RecordedBoxPlacementV1[];
  readonly preconditions: readonly RecordedPreconditionV1[];
  /** True when any precondition failed: the photo is held for review. */
  readonly held: boolean;
}

function rolesIn(expr: RoleMatteExpr, out: Set<RoleName> = new Set(), selectionOne: Set<RoleName> = new Set()): { roles: Set<RoleName>; one: Set<RoleName> } {
  if ('role' in expr) {
    out.add(expr.role);
    if (expr.role !== 'capability-mask' && expr.selection === 'one') selectionOne.add(expr.role);
  } else if ('union' in expr) for (const item of expr.union) rolesIn(item, out, selectionOne);
  else if ('intersect' in expr) for (const item of expr.intersect) rolesIn(item, out, selectionOne);
  else if ('minus' in expr) rolesIn(expr.minus[0], out, selectionOne);
  else if ('ring' in expr) rolesIn(expr.ring, out, selectionOne);
  else if ('holesOf' in expr) rolesIn(expr.holesOf, out, selectionOne);
  else if ('not' in expr) rolesIn(expr.not, out, selectionOne);
  else if ('box' in expr && expr.of) rolesIn(expr.of, out, selectionOne);
  return { roles: out, one: selectionOne };
}

/** Roles that are always available or resolved by their own query. */
const ALWAYS_BOUND = new Set<RoleName>(['full-frame', 'person', 'capability-mask']);

function rolePresent(context: RecordedStepContextV1, role: RoleName): boolean {
  return ALWAYS_BOUND.has(role) || context.roles.some((entry) => entry.role === role);
}

function instancesOf(context: RecordedStepContextV1, role: RoleName): number {
  return context.roles.find((entry) => entry.role === role)?.instances ?? 0;
}

const EDGE_EPSILON = 0.5;

function insideCanvas(box: RecordedPixelBoxV1, size: RecordedStepContextV1['size']): boolean {
  return box.x >= -EDGE_EPSILON && box.y >= -EDGE_EPSILON
    && box.x + box.width <= size.width + EDGE_EPSILON && box.y + box.height <= size.height + EDGE_EPSILON
    && box.width > 0 && box.height > 0;
}

function boxOn(binding: BoxBinding, reference: RecordedPixelBoxV1): RecordedPixelBoxV1 {
  return {
    x: reference.x + binding.x0 * reference.width,
    y: reference.y + binding.y0 * reference.height,
    width: (binding.x1 - binding.x0) * reference.width,
    height: (binding.y1 - binding.y0) * reference.height,
  };
}

/** Pixel edge of a 0..10000 rect coordinate, rounded exactly as `rectMatteAlpha` rasterises it. */
function rectEdge(value: number, extent: number): number {
  return Math.min(extent, Math.max(0, Math.ceil((value * extent) / 10_000 - 0.5)));
}

function rectPixelArea(rect: NormRect, size: Readonly<{ width: number; height: number }>): number {
  const width = rectEdge(rect.right, size.width) - rectEdge(rect.left, size.width);
  const height = rectEdge(rect.bottom, size.height) - rectEdge(rect.top, size.height);
  return width > 0 && height > 0 ? width * height : 0;
}

function rectToPixelBox(rect: NormRect, size: RecordedStepContextV1['size']): RecordedPixelBoxV1 {
  const x = (rect.left * size.width) / 10_000, y = (rect.top * size.height) / 10_000;
  return { x, y, width: (rect.right * size.width) / 10_000 - x, height: (rect.bottom * size.height) / 10_000 - y };
}

/**
 * A box under one pixel of a photo this size is refused before Save. A larger one, such as a speck of dust or a scratch,
 * is judged on each photo.
 */
const RECORDED_MIN_BOX_GRID = Object.freeze({ width: 1024, height: 1024 });

/** True when a canvas box rounds to nothing on that grid, or on the frame's output grid after one. */
function boxTooThinV1(binding: BoxBinding, frameOutput: Readonly<{ width: number; height: number }> | null): boolean {
  const scale = (value: number) => Math.round(value * 10_000);
  const rect = { left: scale(binding.x0), top: scale(binding.y0), right: scale(binding.x1), bottom: scale(binding.y1) };
  return rectPixelArea(rect, RECORDED_MIN_BOX_GRID) === 0 || (frameOutput !== null && rectPixelArea(rect, frameOutput) === 0);
}

/** Smallest legible text height after binding (decision 9). */
export const RECORDED_MIN_TEXT_PX = 8;
/** The editor's largest font size (`editorStore.addTextLayer`, the recipe's `fontSize` range). */
export const RECORDED_MAX_TEXT_PX = MAX_AUTOMATION_TEXT_FONT_SIZE;
export const RECORDED_GLYPH_WIDTH = 0.6;

/**
 * The canvas document steps run on: the photo after the role tier (the frame's output when it frames), then after
 * each bound resize-canvas. `photo` is where the source photo lands on it (its top-left and scale), so a part's box
 * follows the photo: after a frame it is measured on the frame's output, like a canvas box (rec-steerpin). Null when
 * the frame's placement of the photo is not known here: a part reference then holds instead of binding at the
 * part's old place.
 */
interface RecordedDocumentCanvasV1 {
  readonly width: number;
  readonly height: number;
  readonly photo: Readonly<{ x: number; y: number; scale: number }> | null;
}

function documentReferenceV1(of: RecordedReferenceV1, context: RecordedStepContextV1, canvas: RecordedDocumentCanvasV1): RecordedPixelBoxV1 | null {
  if (of === 'canvas') return { x: 0, y: 0, width: canvas.width, height: canvas.height };
  const box = referenceBoxV1(of, context);
  if (!box || !canvas.photo) return null;
  const { x, y, scale } = canvas.photo;
  return { x: x + box.x * scale, y: y + box.y * scale, width: box.width * scale, height: box.height * scale };
}

/** A part's box on a photo of this size, to the pixel of the frame it was found on; the context's is read on a coarse grid. */
function partBoxV1(expr: MatteExpr | undefined, atlas: PartAtlas, size: RecordedStepContextV1['size']): RecordedPixelBoxV1 | null {
  const mask = expr && 'part' in expr ? atlas.getMask(expr, 'working') : null;
  if (!mask) return null;
  const { width, height } = atlas.workingSize;
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = 0, at = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 1) {
    if (mask[at]! < 128) continue;
    left = Math.min(left, x);
    right = Math.max(right, x + 1);
    top = Math.min(top, y);
    bottom = y + 1;
  }
  if (right <= left) return null;
  const across = size.width / width, down = size.height / height;
  return { x: left * across, y: top * down, width: (right - left) * across, height: (bottom - top) * down };
}

/**
 * Where a frame puts the source photo on its output, as the layer runner frames (`planLayerSubjectFrame`): the
 * subject's box scaled to fit inside the margin (a fraction of the short edge, or pixels; 7.5% when unset; at most 49%),
 * though never past `largest`, and centred, a scale within 1e-4 of 1 snapped to 1 with a whole-pixel shift. `compiled` is
 * the same frame bound to the photo. Null when the subject is not one part that this photo has, so a part placement holds
 * rather than guess.
 */
function framedPhotoV1(frame: FrameSpec, largest: number, compiled: LayerProgram['reframe'], { atlas, context }: RecordedPhotoFactsV1): RecordedFramedPhotoV1['photo'] | null {
  // No subject frames the product, as `compileRoleProgramToLayerProgram` compiles it; the whole photo is always there.
  const expr = frame.subject ?? { role: 'subject' as const };
  const role = 'role' in expr && expr.role !== 'capability-mask' ? expr.role : null;
  const subject = role === 'full-frame' ? { x: 0, y: 0, width: context.size.width, height: context.size.height }
    : role ? partBoxV1(compiled?.kind === 'frame' ? compiled.subject : undefined, atlas, context.size) ?? referenceBoxV1({ role }, context) : null;
  if (!subject || !(subject.width > 0) || !(subject.height > 0)) return null;
  const shortEdge = Math.min(frame.width, frame.height);
  const margin = frame.marginPixels !== null && !(frame.marginPixels === 0 && frame.margin !== null) ? frame.marginPixels
    : frame.margin !== null ? frame.margin * shortEdge : 0.075 * shortEdge;
  const inset = Math.min(margin, 0.49 * shortEdge);
  const asked = Math.min(Math.max(1, frame.width - 2 * inset) / subject.width, Math.max(1, frame.height - 2 * inset) / subject.height);
  let scale = Math.min(largest, asked);
  if (Math.abs(scale - 1) < 1e-4) scale = 1;
  let x = frame.width / 2 - (subject.x + subject.width / 2) * scale;
  let y = frame.height / 2 - (subject.y + subject.height / 2) * scale;
  if (scale === 1) { x = Math.round(x); y = Math.round(y); }
  return { x, y, scale, ...(asked > largest + 1e-4 ? { isKeptSmall: true as const } : {}) };
}

/**
 * Text scales with its anchor (rec-textplace): the anchor's `size` is the recorded text width over its reference
 * width, so the font is that fraction of this reference. Where the recorded font still gives exactly the stored
 * `size` (the recording's own reference), it is kept to the byte. The editor's largest size caps it.
 */
function boundFontSizeV1(recorded: number, longest: number, binding: RecordedBindingV1, reference: RecordedPixelBoxV1): number {
  if (binding.kind !== 'anchor' || !(reference.width > 0)) return recorded;
  // The same product, in the same order, as `estimateTextBoxV1`, so the stored `size` is matched to the bit.
  if (recordedAnchorSizeV1(longest * recorded * RECORDED_GLYPH_WIDTH, reference.width) === binding.size) return recorded;
  return Math.round(((binding.size * reference.width) / (longest * RECORDED_GLYPH_WIDTH)) * 100) / 100;
}

/** A text kept at a part of the photo, not at its frame. */
export function isTextOnPartV1({ binding, step }: RecordedDocumentStepV1): boolean {
  return step.type === 'add-text-layer' && (binding.kind === 'anchor' || binding.kind === 'relative-box') && binding.of !== 'canvas';
}

/** The size and the middle of a text on this photo, by its measured words: nothing about it is estimated. */
function bindPlacedText(placed: RecordedPlacedTextV1, binding: Extract<RecordedBindingV1, { of: RecordedReferenceV1 }>, reference: RecordedPixelBoxV1,
  size: Readonly<{ width: number; height: number }>, keepFont: boolean, isAlone: boolean): Readonly<{ fontSize: number; position: { x: number; y: number } } | { reason: RecordedHoldReasonKeyV1 }> {
  const { box, lettering: { fontSize: recorded } } = placed, largest = RECORDED_MAX_TEXT_PX / recorded, isAnchor = binding.kind === 'anchor';
  let at = isAnchor && binding.of === 'canvas' && !keepFont ? placeBoxInFrameV1(binding, placed, size, largest) : null;
  if (!at) {
    const isAsRecorded = keepFont || !isAnchor || recordedAnchorSizeV1(box.width, reference.width) === binding.size;
    let scale = isAsRecorded ? 1 : Math.min(largest, (binding.size * reference.width) / box.width);
    let { x, y } = isAnchor ? placeAnchoredV1({ ...binding, size: (box.width * scale) / reference.width }, reference) : boxOn(binding, reference);
    const words = () => ({ x, y, width: box.width * scale, height: box.height * scale });
    const isInside = () => {
      const { left, top, right, bottom } = recordedOverhangV1(placed, scale);
      return insideCanvas({ x: x + left, y: y + top, width: box.width * scale - left - right, height: box.height * scale - top - bottom }, size);
    };
    const beside = isAnchor && binding.of !== 'canvas' && !keepFont && !isInside()
      ? placeBesideV1(words(), 'left', binding.anchor, reference, size, isAlone, 0) : null;
    if (beside) {
      scale *= beside.scale;
      x = beside.x - recordedTextLeadV1(beside.align) * box.width * scale;
      y = beside.y;
    }
    if (!isInside()) return { reason: insideCanvas({ x, y, width: 1, height: 1 }, size) ? 'text-does-not-fit' : 'box-outside' };
    at = { x, y, scale };
  }
  const fontSize = at.scale === 1 ? recorded : Math.floor(recorded * at.scale * 100) / 100;
  if (fontSize < Math.min(RECORDED_MIN_TEXT_PX, recorded)) return { reason: 'text-does-not-fit' };
  // A middle on half a pixel must round here as it did when it was recorded.
  return { fontSize, position: { x: Math.round(at.x + (box.width * at.scale) / 2 + 1e-6), y: Math.round(at.y + (box.height * at.scale) / 2 + 1e-6) } };
}

function bindDocumentStep(
  entry: RecordedDocumentStepV1,
  context: RecordedStepContextV1,
  canvas: RecordedDocumentCanvasV1,
  keepFont: boolean,
  /** No other text stands at a part, so the other side of it is free. */
  isAlone: boolean,
): Readonly<{ step: AutomationRecipeStep } | { reason: RecordedHoldReasonKeyV1; part?: RecordedRoleNameV1 }> {
  const step = copy(entry.step);
  const binding = entry.binding;
  const size = { width: canvas.width, height: canvas.height };
  if (binding.kind === 'literal' || binding.kind === 'frame' || binding.kind === 'role') return { step };
  const reference = documentReferenceV1(binding.of, context, canvas);
  if (!reference) return binding.of === 'canvas' ? { reason: 'part-missing' } : { reason: 'part-missing', part: binding.of.role };
  if (step.type === 'add-text-layer' && entry.placed && !isRecordedPictureV1(entry.placed)) {
    const text = bindPlacedText(entry.placed, binding, reference, size, keepFont, isAlone);
    return 'reason' in text ? text : { step: { ...step, text: { ...step.text, ...text } } };
  }
  if (step.type === 'add-text-layer') {
    const lines = step.text.content.split('\n');
    const longest = Math.max(1, ...lines.map((line) => line.length));
    const recorded = step.text.fontSize ?? 24;
    // Whether the letters themselves stay inside is the painter's to say: it measures them.
    const inFrame = binding.kind === 'anchor' && binding.of === 'canvas' && !keepFont
      ? placeInFrameV1(binding, step.text, size, RECORDED_MAX_TEXT_PX / recorded) : null;
    if (inFrame) {
      const fontSize = inFrame.scale === 1 ? recorded : Math.round(recorded * inFrame.scale * 100) / 100;
      if (fontSize < RECORDED_MIN_TEXT_PX) return { reason: 'text-does-not-fit' };
      if (fontSize !== recorded) step.text.fontSize = fontSize;
      step.text.position = { x: Math.round(inFrame.x), y: Math.round(inFrame.y) };
      return { step };
    }
    const scaled = keepFont ? recorded : boundFontSizeV1(recorded, longest, binding, reference);
    let fontSize = Math.min(RECORDED_MAX_TEXT_PX, scaled);
    // A capped font is narrower than the anchor's box: it is aligned by its own width. So is a pinned text, which keeps
    // its recorded font: the pin's `size` may be a fraction of another reference (a canvas fraction under the product,
    // a product fraction in a corner), so it would misplace the label (rec-steerpin).
    let placed = binding.kind === 'anchor'
      ? placeAnchoredV1((fontSize < scaled || keepFont) && reference.width > 0
        ? { ...binding, size: (longest * fontSize * RECORDED_GLYPH_WIDTH) / reference.width }
        : binding, reference)
      : (() => { const box = boxOn(binding, reference); return { x: box.x, y: box.y, width: box.width }; })();
    // A typed rule names a place for the words; a recorded step kept the x that holds them.
    if (keepFont) placed = { ...placed, x: placed.x + recordedTextLeadV1(step.text.align) * longest * fontSize * RECORDED_GLYPH_WIDTH };
    const wordsBox = () => ({ x: placed.x, y: placed.y, width: longest * fontSize * RECORDED_GLYPH_WIDTH, height: fontSize * 1.25 * lines.length });
    const drawn = () => { const words = wordsBox(); return { ...words, x: words.x - recordedTextLeadV1(step.text.align) * words.width }; };
    let box = drawn();
    const beside = binding.kind === 'anchor' && binding.of !== 'canvas' && !keepFont && !insideCanvas(box, size)
      ? placeBesideV1(wordsBox(), step.text.align, binding.anchor, reference, size, isAlone) : null;
    if (beside) {
      fontSize = Math.floor(fontSize * beside.scale * 100) / 100;
      placed = { ...placed, x: beside.x, y: beside.y };
      if (beside.align) step.text.align = beside.align;
      box = drawn();
    }
    if (fontSize < RECORDED_MIN_TEXT_PX || !insideCanvas(box, size)) {
      return { reason: insideCanvas({ ...box, width: 1, height: 1 }, size) ? 'text-does-not-fit' : 'box-outside' };
    }
    if (fontSize !== recorded) step.text.fontSize = fontSize;
    step.text.position = { x: Math.round(placed.x), y: Math.round(placed.y) };
    return { step };
  }
  if (step.type === 'resize-canvas' && binding.kind === 'relative-box') {
    const box = boxOn(binding, reference);
    // Each stored edge is rounded to a thousandth: within that, it is the size as it was recorded.
    const sized = (size: number, recorded: number, of: number) => (Math.abs(size - recorded) <= of / 1000 + 0.5 ? recorded : Math.round(size));
    const width = sized(box.width, step.width, reference.width), height = sized(box.height, step.height, reference.height);
    if (width < 1 || height < 1 || width > ROLE_PROGRAM_LIMITS.maxDimension || height > ROLE_PROGRAM_LIMITS.maxDimension) return { reason: 'box-outside' };
    return { step: { ...step, width, height } };
  }
  return { step };
}

/** The canvas after a bound document step: a resize-canvas sets it, every other step keeps it. */
function documentCanvasAfterV1(canvas: RecordedDocumentCanvasV1, step: AutomationRecipeStep): RecordedDocumentCanvasV1 {
  if (step.type !== 'resize-canvas') return canvas;
  const offset = recordedResizeOffsetV1(step, canvas);
  return { width: step.width, height: step.height, photo: canvas.photo ? { ...canvas.photo, x: canvas.photo.x + offset.x, y: canvas.photo.y + offset.y } : null };
}

/** Binds a compiled plan to one photo. Never calls a model; a failed precondition holds the photo. */
export function bindRecordedToPhotoV1(plan: RecordedCompiledPlanV1, photo: RecordedPhotoFactsV1): RecordedPhotoBindingV1 {
  const preconditions: RecordedPreconditionV1[] = [];
  const pass = (stepId: string) => preconditions.push({ stepId, ok: true, reason: null });
  const fail = (stepId: string, reason: RecordedHoldReasonKeyV1, part?: RecordedRoleNameV1 | null) =>
    preconditions.push(part && part !== 'subject' ? { stepId, ok: false, reason, part } : { stepId, ok: false, reason });
  const named = (roles: Iterable<RoleName>): RecordedRoleNameV1 | null =>
    [...roles].find((role): role is RecordedRoleNameV1 => role !== 'capability-mask' && role !== 'full-frame') ?? null;
  const { context } = photo;

  for (const hold of plan.holds) {
    if (hold.role === 'person') {
      if (context.person) fail('*', 'has-person');
    } else {
      // Separate products (not parts): one part can hold two products, and a shadow or cap is not a second one. When
      // the mask cannot tell two products from one product's parts, the photo is held as ambiguous for review.
      const products = subjectProductsV1(photo.atlas);
      if (products.count > 1) fail('*', products.ambiguous ? 'part-ambiguous' : 'more-than-one-product');
    }
  }

  let layerProgram = null as LayerProgram | null;
  let framed = null as RecordedFramedPhotoV1 | null;
  let compiledBoxHolds = [] as readonly string[];
  if (plan.roleProgram) {
    const compileContext: RoleProgramCompileContext = { sourceSha256: photo.sourceSha256, atlas: photo.atlas, tier: photo.tier ?? 'browser-only' };
    const result = compileRoleProgramToLayerProgram(plan.roleProgram, compileContext);
    layerProgram = result.program;
    compiledBoxHolds = result.boxHolds ?? [];
    const ambiguous = new Set<RoleName>(result.ambiguousRoles ?? []);
    // The hold-one program marks two products as ambiguous and required: a step reads ambiguous, not missing.
    const productsHeld = plan.roleProgram.templateId === RECORDED_HOLD_ONE_TEMPLATE_ID && ambiguous.has('subject') && rolePresent(context, 'subject');
    const missing = new Set<RoleName>(result.missingRequiredRoles.filter((role) => !(productsHeld && role === 'subject')));
    const layers = [...plan.roleProgram.pre, ...plan.roleProgram.post];
    if (plan.holds.some((hold) => hold.role === 'subject') && ambiguous.has('subject')
      && !preconditions.some((entry) => entry.stepId === '*' && (entry.reason === 'more-than-one-product' || entry.reason === 'part-ambiguous'))) {
      fail('*', 'more-than-one-product');
    }
    for (const entry of plan.layerSteps) {
      const layer = layers.find((candidate) => candidate.id === entry.layerId);
      if (!layer) continue;
      const { roles, one } = rolesIn(layer.where);
      const missingRoles = [...roles].filter((role) => missing.has(role) || !rolePresent(context, role));
      const isMissing = missingRoles.length > 0;
      const isAmbiguous = [...roles].some((role) => ambiguous.has(role)) || [...one].some((role) => instancesOf(context, role) > 1)
        || productsHeld;
      if (isMissing) fail(entry.stepId, 'part-missing', named(missingRoles));
      else if (isAmbiguous) fail(entry.stepId, 'part-ambiguous');
      else pass(entry.stepId);
    }
    const { reframe, policies } = plan.roleProgram;
    // A typed size has no step of its own: what stands in its way holds the photo.
    const frameId = plan.reframeStepId ?? '*';
    if (reframe?.kind === 'frame') {
      // The project's own method reads the same limits: the frame's, the program's, then the most there is.
      const maxEnlargement = reframe.maxEnlargement ?? policies.maxEnlargement ?? ROLE_PROGRAM_LIMITS.maxEnlargement;
      const missingSubject = [...rolesIn(reframe.subject ?? { role: 'subject' }).roles].filter((role) => missing.has(role) || !rolePresent(context, role));
      const placed = missingSubject.length > 0 ? null
        : framedPhotoV1(reframe, (reframe.whenTooSmall ?? policies.whenTooSmall) === 'keep-size' ? maxEnlargement : Infinity, layerProgram.reframe, photo);
      if (placed) framed = { width: reframe.width, height: reframe.height, photo: placed, padding: reframe.padding };
      if (missingSubject.length > 0) fail(frameId, 'part-missing', named(missingSubject));
      else if (placed && placed.scale > maxEnlargement + 1e-9) fail(frameId, 'frame-enlarges');
      else if (plan.reframeStepId) pass(plan.reframeStepId);
    } else if (reframe && plan.reframeStepId) pass(plan.reframeStepId);
  }

  // The compiled rect is the single judge of a box step: the hold check and the reported placement read the rect
  // that is written, never a second estimate of it.
  const placements: RecordedBoxPlacementV1[] = [];
  const compiledLayers = layerProgram ? [...layerProgram.pre, ...layerProgram.post] : [];
  const boxHeld = compiledBoxHolds.length > 0;
  for (const entry of plan.boxLayers) {
    const of = entry.binding.of;
    const reference = referenceBoxV1(of, context);
    if (!reference || (of !== 'canvas' && !rolePresent(context, of.role))) {
      fail(entry.stepId, 'part-missing', of === 'canvas' ? null : of.role);
      continue;
    }
    // A box of a role with more than one instance lands on whichever part binds first: hold, like a role step.
    if (of !== 'canvas' && instancesOf(context, of.role) > 1) {
      fail(entry.stepId, 'part-ambiguous');
      continue;
    }
    if (!insideCanvas(boxOn(entry.binding, reference), context.size)) {
      fail(entry.stepId, 'box-outside');
      continue;
    }
    const where = compiledLayers.find((layer) => layer.id === entry.layer.id)?.where;
    const rect = where && 'rect' in where ? where.rect : null;
    if (boxHeld || !rect) {
      // The engine drops a place too small to cover a pixel; say that, not a missing part.
      const placed = boxOn(entry.binding, reference);
      const norm = {
        left: Math.round((placed.x / context.size.width) * 10_000), top: Math.round((placed.y / context.size.height) * 10_000),
        right: Math.round(((placed.x + placed.width) / context.size.width) * 10_000), bottom: Math.round(((placed.y + placed.height) / context.size.height) * 10_000),
      };
      const thinOnGrid = [context.size, photo.atlas.workingSize, photo.atlas.nativeSize].some((grid) => rectPixelArea(norm, grid) === 0);
      if (thinOnGrid && of !== 'canvas') {
        fail(entry.stepId, 'box-too-thin', of.role);
        continue;
      }
      fail(entry.stepId, of === 'canvas' ? 'box-outside' : 'part-missing', of === 'canvas' ? null : of.role);
      continue;
    }
    // A post-frame layer runs on the framed output: its canvas box is checked on that grid, not the source's.
    const isPost = layerProgram?.post.some((layer) => layer.id === entry.layer.id) === true;
    const reframe = plan.roleProgram?.reframe ?? null;
    const outputSize = isPost ? (reframe?.kind === 'frame' ? { width: reframe.width, height: reframe.height } : null) : null;
    if (isPost && !outputSize) {
      fail(entry.stepId, 'cannot-repeat');
      continue;
    }
    const grids = outputSize ? [outputSize] : [context.size, photo.atlas.workingSize, photo.atlas.nativeSize];
    const box = rectToPixelBox(rect, outputSize ?? context.size);
    // A canvas box that is too thin before Save (`RECORDED_MIN_BOX_GRID`) holds on every photo; a part box is judged only
    // on the grids it is written on, as the role method does.
    if ((of === 'canvas' && rectPixelArea(rect, RECORDED_MIN_BOX_GRID) === 0) || grids.some((grid) => rectPixelArea(rect, grid) === 0)) {
      fail(entry.stepId, 'box-too-thin', of === 'canvas' ? null : of.role);
      continue;
    }
    placements.push({ stepId: entry.stepId, layer: copy(entry.layer), box });
    pass(entry.stepId);
  }
  // A box anywhere in the program (a role step's `protect` too) that could not be placed was dropped: never run the
  // program without it.
  if (boxHeld && plan.boxLayers.length === 0) fail('*', 'cannot-repeat');
  // A program with box steps that compiled to nothing would be reported ready and write nothing. Role steps alone
  // keep main's answer: an optional layer that binds nothing is a clean skip.
  if (layerProgram && plan.roleProgram && layerProgram.pre.length === 0 && layerProgram.post.length === 0
    && layerProgram.reframe === null && plan.boxLayers.length > 0
    && preconditions.every((entry) => entry.ok)) {
    fail('*', 'part-missing');
  }

  // Document steps run in order after the role tier: each binds on the canvas the steps before it left (the frame's
  // output after a frame, the new size after a resize-canvas), not on the source photo's size.
  const frame = layerProgram?.reframe && plan.roleProgram?.reframe?.kind === 'frame' ? plan.roleProgram.reframe : null;
  let canvas: RecordedDocumentCanvasV1 = frame
    ? { width: frame.width, height: frame.height, photo: framed?.photo ?? null }
    : { width: context.size.width, height: context.size.height, photo: { x: 0, y: 0, scale: 1 } };
  const bound: AutomationRecipeStep[] = [];
  const isOneTextOnPart = plan.documentSteps.filter(isTextOnPartV1).length === 1;
  for (const entry of plan.documentSteps) {
    const result = bindDocumentStep(entry, context, canvas, plan.pinnedTextStepIds?.includes(entry.stepId) === true, isOneTextOnPart);
    if ('reason' in result) {
      fail(entry.stepId, result.reason, 'part' in result ? result.part : null);
      continue;
    }
    bound.push(result.step);
    canvas = documentCanvasAfterV1(canvas, result.step);
    pass(entry.stepId);
  }
  for (const entry of plan.unrepeatable) fail(entry.stepId, entry.reason);
  if (plan.sizeLineStyle) pass(plan.sizeLineStyle.stepId);

  let recipe = null as AutomationRecipe | null;
  if (bound.length > 0) {
    const candidate: AutomationRecipe = {
      id: 'recorded-automation',
      name: 'Recorded automation',
      description: 'Recorded on this device and bound to this photo.',
      loop: 'product-cleanup',
      tags: bound.some((step) => isAutomationMintedStepType(step.type)) ? [AUTOMATION_MINTED_RECIPE_TAG] : [],
      steps: bound,
    };
    if (validateAutomationRecipe(candidate).ok) recipe = candidate;
    else for (const entry of plan.documentSteps) fail(entry.stepId, 'box-outside');
  }

  return { layerProgram, ...(framed ? { framed } : {}), recipe, placements, preconditions, held: preconditions.some((entry) => !entry.ok) };
}
