/**
 * History range → recorded steps (draft ADR rec-automate, decisions 1, 2, 4
 * and D11). Pure and local: reads only the exact mint witnesses
 * (`readHistoryRecipeMintWitnessV1`) and the recorded-only witnesses
 * (`readHistoryRecordedPayloadV1`) the local producers attached. History
 * labels are presentation copy and are never parsed.
 *
 * - Supersession is `mintHistoryRecipeV1`'s rule: within the range only the
 *   last command per `supersedesKey` is kept (a slider tuned nine times is one step).
 * - A selection produces no step of its own; an adjustment made in it becomes one `role-layer` step whose area
 *   is that selection ("select the product, then brighten it"), whatever is selected while it is tuned later.
 * - A look on an adjustment layer takes its area from its layer (`lookAreaV1`), not from the selection while tuning.
 *   When the recording cannot say that area exactly, the look is a "can't be repeated" step that says why.
 * - With `looks`, which the recording panel reads from the layers, a look is repeated as it was left and in the order
 *   the looks lie, and one that was taken or switched off again is not. Without it each look is its last command.
 * - Paint strokes and moves are kept as "can't be repeated" steps (D11).
 * - Commands with no witness at all are listed in `unrecorded`, as the mint
 *   lists them as `missing-exact-step`.
 * The result is then generalized by `generalizeRecordedV1`.
 */

import { getPreset, isSupportedOpPresetNode, loadCustomPresets } from '@/engine/ops/presets';
import type { GeneralizeLayerProgramInput } from '@/lib/automation/generalImage/roleProgram';
import type { RoleLayer } from '@/lib/automation/generalImage/roleProgramTypes';
import type { AdjustmentNodeValue } from '@/lib/automation/generalImage/layerProgramTypes';
import { historyRecordedWitnessV1, readHistoryRecipeMintTransitionV1, readHistoryRecipeMintWitnessV1, readHistoryRecordedPayloadV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import type { HistoryRecipeRangeV1 } from '@/lib/automation/recipe/historyRecipeRecorder';
import type { AutomationRecipe, AutomationRecipeStep, AutomationTextLayerStep } from '@/lib/automation/recipe/recipeTypes';
import { adjustmentAreaOriginV1, lookAreaV1, type LookAreaInexactWhyV1, type LookAreaV1 } from '@/lib/automation/recipe/lookArea';
import { AUTOMATION_MINTED_RECIPE_TAG, isAutomationMintedStepType, validateAutomationRecipe } from '@/lib/automation/recipe/recipeValidation';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { Command } from '@/state/history';
import { RECORDED_HOLD_REASON_COPY } from './recordedAutomationCopy';
import {
  isRecordedPictureV1, RECORDED_AUTOMATION_LIMITS, type RecordedLookCopyNodeV1, type RecordedLookCopyV1, type RecordedLookLeftV1, type RecordedPutOnV1, type RecordedStepProducerV1, type RecordedStepV1,
} from './recordedAutomationTypes';
import { recordedNeedsEditorRendererV1 } from './recordedCompile';
import { sayRecordedCanvasV1, sayRecordedCropV1 } from './recordedCrop';
import { generalizeKeptLayerProgramStepsV1, generalizeRecordedV1, recordedResizeOffsetV1, sayRoleLayerV1, type RecordedStepContextsV1 } from './recordedGeneralize';
import { recordedShapesWithinV1 } from './recordedShape';

/**
 * A text or a picture a person put on the photo, as the last command that changed it left it, or a crop that kept all of
 * it. It lies on the photo as that was before the command at `historyIndex`; one past the last is the photo as it is now.
 */
export type RecordedHandStepV1 = Readonly<{ historyIndex: number; literal: AutomationRecipeStep; placed: RecordedPutOnV1 }>;

/** What a person put on the photo by hand; the recording panel reads it from the layers (`recordedHandWork.ts`). */
export interface RecordedHandWorkV1 {
  /** By the command they take their turn before, one past the last for the end; the lowest layer first. */
  readonly steps: ReadonlyMap<number, readonly RecordedHandStepV1[]>;
  /** The commands those steps speak for, or that left nothing behind. */
  readonly said: ReadonlySet<number>;
  /** The commands on such a layer that no step can say. */
  readonly left: ReadonlySet<number>;
  /** Whether what is changed on this layer is changed on the photo itself. */
  readonly isPhoto: (document: Document, layer: Layer) => boolean;
}

/** One adjustment, or a Look that comes with the app. */
type LookLiteral = Extract<AutomationRecipeStep, { type: 'minted-adjustment-add' | 'minted-effect-add' | 'apply-look-preset' }>;

/** Where a look applies. */
export interface RecordedLookPlaceV1 {
  readonly area: LookAreaV1;
  /** The look's layer and the groups around it, nearest first. */
  readonly layers: readonly Layer[];
}

/** A look as the person left it. It was put on, or last set, by the command at `historyIndex`. */
export interface RecordedLookV1 extends RecordedLookPlaceV1 {
  readonly historyIndex: number;
  readonly literal: LookLiteral;
  readonly look?: RecordedLookLeftV1;
}

/** The looks a person put on or changed; the recording panel reads them from the layers (`recordedLooksLeft.ts`). */
export interface RecordedLooksV1 {
  /** By the command they take their turn before, one past the last for the end; the lowest first. */
  readonly steps: ReadonlyMap<number, readonly RecordedLookV1[]>;
  /** The commands those steps speak for, or that left nothing behind. */
  readonly said: ReadonlySet<number>;
}

export interface RecordedFromHistoryOptionsV1 {
  /** The photo as it is when recording stops; without it a look is judged as its last tuning left it. */
  readonly document?: Document;
  /** Omitted: a text repeats as it was added, and nothing else put on the photo does. */
  readonly handWork?: RecordedHandWorkV1;
  /** Omitted: a look repeats as its last command left it, whatever became of it. */
  readonly looks?: RecordedLooksV1;
  /** Local lookup of a kept LayerProgram by the digest its Keep witness retained. */
  readonly resolveLayerProgram?: (programDigest: string) => GeneralizeLayerProgramInput | null;
}

export interface RecordedFromHistoryResultV1 {
  /** Generalized steps, at most 40. */
  readonly steps: readonly RecordedStepV1[];
  /** The contexts to show with the steps: each at its step's own entry, with the area the step was recorded on. */
  readonly contexts: RecordedStepContextsV1;
  /** Commands that kept no witness (nothing to repeat or describe). */
  readonly unrecorded: readonly Readonly<{ historyIndex: number; label: string }>[];
  /** True when the range held more steps than an automation may carry; the rest were left out. */
  readonly truncated: boolean;
}

type Size = Readonly<{ width: number; height: number }>;

const CANNOT_REPEAT = RECORDED_HOLD_REASON_COPY['cannot-repeat'];

function historyRange(entries: readonly Command[], range: HistoryRecipeRangeV1): readonly Command[] {
  if (!Number.isSafeInteger(range.startIndex) || !Number.isSafeInteger(range.endIndex)
    || range.startIndex < 0 || range.endIndex < range.startIndex || range.endIndex >= entries.length) {
    return [];
  }
  return entries.slice(range.startIndex, range.endIndex + 1);
}

function documentStepOk(step: AutomationRecipeStep): boolean {
  const recipe: AutomationRecipe = {
    id: 'recorded-step', name: 'Recorded step', description: 'Recorded step', loop: 'product-cleanup',
    tags: isAutomationMintedStepType(step.type) ? [AUTOMATION_MINTED_RECIPE_TAG] : [],
    steps: [step],
  };
  return validateAutomationRecipe(recipe).ok;
}

function cannotRepeat(id: string, historyIndex: number, producer: RecordedStepProducerV1): RecordedStepV1 {
  return {
    id, say: CANNOT_REPEAT, from: { historyIndex, producer }, kind: 'document',
    literal: { type: 'operator-note', note: CANNOT_REPEAT }, binding: { kind: 'literal' }, status: 'cannot-repeat',
  };
}

function roleLayerFromMinted(
  id: string,
  step: Extract<AutomationRecipeStep, { type: 'minted-adjustment-add' | 'minted-effect-add' }>,
): RoleLayer {
  const node: AdjustmentNodeValue = {
    type: step.op as AdjustmentNodeValue['type'],
    params: JSON.parse(JSON.stringify(step.params ?? {})) as AdjustmentNodeValue['params'],
    ...(step.opacityBps !== undefined ? { opacity: step.opacityBps / 10_000 } : {}),
  };
  // The area is set by `generalizeRecordedV1` from the selection active before this command.
  const layer: RoleLayer = { id, kind: 'adjust', intent: 'Recorded ' + step.op.replace(/-/g, ' '), where: { role: 'full-frame' }, node };
  return layer;
}

/** A filter the CPU path cannot draw repeats over the whole photo, as the step it was minted from: the editor's renderer draws it. */
function drawnByEditorV1(step: RecordedStepV1, literal: AutomationRecipeStep | undefined): RecordedStepV1 {
  if (!literal || step.kind !== 'role-layer' || step.status === 'cannot-repeat' || !recordedNeedsEditorRendererV1(step.literal)) return step;
  const { binding } = step;
  if (binding.kind !== 'role' || 'kind' in binding.where || !('role' in binding.where) || binding.where.role !== 'full-frame') return step;
  return documentStepOk(literal) ? { id: step.id, say: step.say, from: step.from, kind: 'document', literal, binding: { kind: 'literal' }, status: 'decided' } : step;
}

function textStep(
  payload: Readonly<{ content: string; style: Readonly<Record<string, unknown>>; position: Readonly<{ x: number; y: number }> | null }>,
  size: Readonly<{ width: number; height: number }> | null,
): AutomationRecipeStep {
  const text: AutomationTextLayerStep = { content: payload.content };
  const style = payload.style as Partial<AutomationTextLayerStep> & { align?: string };
  if (style.align === 'left' || style.align === 'center' || style.align === 'right') text.align = style.align;
  if (style.bold !== undefined) text.bold = style.bold;
  if (style.color !== undefined) text.color = style.color;
  if (style.fontSize !== undefined) text.fontSize = style.fontSize;
  if (style.italic !== undefined) text.italic = style.italic;
  if (style.name !== undefined) text.name = style.name;
  if (payload.position && size) {
    text.position = { x: Math.round(payload.position.x * size.width), y: Math.round(payload.position.y * size.height) };
  }
  return { type: 'add-text-layer', text };
}

/**
 * Where a look applies: on an adjustment layer once recording stops, on any other layer as the look was left `on` it.
 * `beforeOf` knows the photo before commands that keep no record.
 */
export function lookPlaceV1(on: Document, nodeId: string, { document, handWork }: RecordedFromHistoryOptionsV1, entries: readonly Command[],
  beforeOf?: (entry: Command) => Document | undefined): RecordedLookPlaceV1 | null {
  const layer = on.layers.find((candidate) => candidate.effects.some((effect) => effect.id === nodeId));
  if (!layer) return null;
  if (layer.type !== 'adjustment') {
    if (handWork?.isPhoto(on, layer) === false) return { area: { kind: 'inexact', why: 'layer' }, layers: [layer] };
    const own = layer.effects.find((effect) => effect.id === nodeId)!.area;
    return { area: own ? adjustmentAreaOriginV1(on, layer, own, entries, beforeOf) : { kind: 'whole-photo' }, layers: [layer] };
  }
  const shown = document?.layers.some((candidate) => candidate.id === layer.id) ? document : on;
  const layers: Layer[] = [];
  for (let id: string | null = layer.id; id; ) {
    const next = shown.layers.find((candidate) => candidate.id === id);
    if (!next || layers.includes(next)) break;
    layers.push(next);
    id = next.parentId;
  }
  return { area: lookAreaV1(document ?? on, layer.id, entries, nodeId, true, beforeOf), layers };
}

/** The layers whose opacity, blend mode or visibility this command changed. */
function restyledLayerIdsV1(command: Command): string[] {
  const transition = readHistoryRecipeMintTransitionV1(command.recipeMintWitness, command);
  if (!transition) return [];
  const before = new Map(transition.before.layers.map((layer) => [layer.id, layer]));
  return transition.successor.layers.filter((layer) => {
    const was = before.get(layer.id);
    return was && (was.opacity !== layer.opacity || was.blendMode !== layer.blendMode || was.visible !== layer.visible);
  }).map((layer) => layer.id);
}

/** Whether this command put a Look on a layer that is not the photo itself, such as a cut-out. */
function isLookBesideV1(command: Command, handWork: RecordedHandWorkV1 | undefined): boolean {
  const transition = handWork && readHistoryRecipeMintTransitionV1(command.recipeMintWitness, command);
  if (!transition) return false;
  const { before, successor } = transition;
  return successor.layers.some((layer) => layer.type === 'raster' && !handWork.isPhoto(successor, layer)
    && before.layers.some(({ effects, id }) => id === layer.id && effects !== layer.effects));
}

const INEXACT_SAY = {
  mask: 'its mask was changed, or its area is not known',
  'not-shown': 'it is hidden, switched off or removed',
  merged: 'it was merged or flattened',
  opacity: 'its layer is not at full opacity',
  'blend-mode': 'its layer has its own blend mode',
  'blend-if': 'its layer uses Blend If',
  clipped: 'it is clipped to the layer below',
  layer: 'its layer has settings that cannot be repeated',
  group: 'it is in a group that limits it',
} as const satisfies Record<LookAreaInexactWhyV1, string>;

const LAYER_CHANGE_REFUSED = "Change the layer: the look on it can't be repeated";

export function recordedFromHistoryV1(
  undoStack: readonly Command[],
  range: HistoryRecipeRangeV1,
  contexts: RecordedStepContextsV1,
  options: RecordedFromHistoryOptionsV1 = {},
): RecordedFromHistoryResultV1 {
  const commands = historyRange(undoStack, range);
  const { handWork, looks } = options;
  const steps: RecordedStepV1[] = [];
  const unrecorded: { historyIndex: number; label: string }[] = [];
  const seen = new Set<Command>();
  const lastSupersessionOffset = new Map<string, number>();
  // The whole stack, not only the range: a recording may tune a look whose mask was made before it started.
  const entries = undoStack.slice(0, range.endIndex + 1);
  const stepContexts = new Map(contexts);
  /** The layers and groups of refused looks, and the layers each layer-property step changed. */
  const refusedOn = new Set<string>();
  const restyled = new Map<string, readonly string[]>();
  /** What each adjustment step was made from, by its id. */
  const literals = new Map<string, AutomationRecipeStep>();
  let counter = 0;
  const nextId = (): string => 's' + (++counter).toString();
  /** A canvas set on a photo of size `was`. One that only cuts into the photo is a crop, and repeats as one. */
  const canvasStep = (step: Extract<AutomationRecipeStep, { type: 'resize-canvas' }>, was: Size, from: RecordedStepV1['from']): RecordedStepV1 => {
    const id = nextId(), of = { width: was.width, height: was.height };
    if (step.width <= of.width && step.height <= of.height) {
      const { x, y } = recordedResizeOffsetV1(step, of), literal = { x: 0 - x, y: 0 - y, width: step.width, height: step.height, of };
      return { id, say: sayRecordedCropV1(literal), from, kind: 'crop', literal, binding: { kind: 'literal' }, status: 'decided' };
    }
    const own = contexts.get(from.historyIndex);
    if (own) stepContexts.set(from.historyIndex, { ...own, sizeBefore: of });
    return documentStepOk(step) ? { id, say: historyStepSay(step), from, kind: 'document', literal: step, binding: { kind: 'literal' }, status: 'decided' }
      : cannotRepeat(id, from.historyIndex, from.producer);
  };

  commands.forEach((command, offset) => {
    const minted = readHistoryRecipeMintWitnessV1(command.recipeMintWitness, command);
    const key = minted?.lineage.supersedesKey;
    if (!key) return;
    lastSupersessionOffset.set(key, offset);
  });

  /** One adjustment, where it applies; without a place, wherever it was put on. */
  const addAdjustment = (step: Extract<LookLiteral, { op: string }>, place: RecordedLookPlaceV1 | null, from: RecordedStepV1['from']): void => {
    const id = nextId(), { historyIndex, producer } = from, area = place?.area;
    const own = contexts.get(historyIndex);
    const source = area?.kind === 'area' && area.fromSelection ? contexts.get(area.entryIndex) : undefined;
    if (area && area.kind !== 'whole-photo' && !source?.selection) {
      const op = step.op.replace(/-/g, ' ');
      const say = op.charAt(0).toUpperCase() + op.slice(1) + ': ' + INEXACT_SAY[area.kind === 'inexact' ? area.why : 'mask'];
      steps.push({ ...cannotRepeat(id, historyIndex, producer), say });
      for (const layer of place!.layers) refusedOn.add(layer.id);
      return;
    }
    // The step stays at its own entry; only the area comes from where the mask was made.
    if (source) stepContexts.set(historyIndex, { ...source, layers: (own ?? source).layers, moreLayers: (own ?? source).moreLayers });
    else if (area && own?.selection) stepContexts.set(historyIndex, { ...own, selection: null });
    const literal = roleLayerFromMinted(id, step), binding = { kind: 'role', where: { role: 'full-frame' } } as const;
    const made: RecordedStepV1 = { id, say: sayRoleLayerV1(literal, binding), from, kind: 'role-layer', literal, binding, status: 'decided' };
    literals.set(id, step);
    // Its area lies on the photo as it was before any crop or canvas size that came after the area.
    const cropped = source && area?.kind === 'area'
      ? steps.findIndex((other) => (other.kind === 'crop' || other.kind === 'canvas') && other.from.historyIndex > area.entryIndex) : -1;
    steps.splice(cropped < 0 ? steps.length : cropped, 0, made);
  };
  /** A Look is fitted to the whole photo it is put on, so it cannot be told where to stop. */
  const addLook = (literal: Extract<LookLiteral, { presetId: string }>, { area, layers }: RecordedLookPlaceV1, look: RecordedLookLeftV1 | undefined, from: RecordedStepV1['from']): void => {
    const carried = literal.snapshot === undefined ? withRecordedLookCopy(literal.presetId, look) : look;
    const id = nextId(), say = historyStepSay(literal, carried), refused = cannotRepeat(id, from.historyIndex, from.producer);
    if (area.kind !== 'whole-photo') {
      steps.push({ ...refused, say: say + ': ' + INEXACT_SAY[area.kind === 'inexact' ? area.why : 'mask'] });
      for (const layer of layers) refusedOn.add(layer.id);
      return;
    }
    steps.push(documentStepOk(literal)
      ? { id, say, from, kind: 'document', literal, ...(carried ? { look: carried } : {}), binding: { kind: 'literal' }, status: 'decided' } : refused);
  };

  /** What takes its turn before this command: what was put on by hand, each on the photo as it lay before `at`, and the looks as they were left. */
  const putOn = (turn: number): void => {
    for (const { historyIndex: at, literal, placed } of handWork?.steps.get(turn) ?? []) {
      const id = nextId(), producer = isRecordedPictureV1(placed) ? 'operator-place-image' : 'operator-add-text';
      steps.push(...documentStepOk(literal)
        ? generalizeRecordedV1([{ id, say: historyStepSay(literal), from: { historyIndex: at, producer }, kind: 'document', literal, placed, binding: { kind: 'literal' }, status: 'decided' }], contexts)
        : [cannotRepeat(id, at, producer)]);
    }
    for (const { historyIndex: at, literal, look, ...place } of looks?.steps.get(turn) ?? []) {
      // A run draws what is on the photo's own layer before what lies over it.
      const isOver = place.layers[0]?.type === 'adjustment';
      if (literal.type === 'apply-look-preset') addLook(literal, place, look, { historyIndex: at, producer: isOver ? 'operator-add-adjustment' : 'operator-apply-look' });
      else addAdjustment(literal, place, { historyIndex: at, producer: isOver ? 'operator-add-adjustment' : 'operator-add-effect' });
    }
  };

  commands.forEach((command, offset) => {
    const historyIndex = range.startIndex + offset;
    if (seen.has(command)) {
      unrecorded.push({ historyIndex, label: command.label });
      return;
    }
    seen.add(command);
    putOn(historyIndex);
    if (handWork?.said.has(historyIndex) || looks?.said.has(historyIndex)) return;
    if (handWork?.left.has(historyIndex)) {
      unrecorded.push({ historyIndex, label: command.label });
      return;
    }
    const minted = readHistoryRecipeMintWitnessV1(command.recipeMintWitness, command);
    if (minted) {
      const key = minted.lineage.supersedesKey;
      if (key && lastSupersessionOffset.get(key) !== offset) return;
      const producer = minted.lineage.producer as RecordedStepProducerV1;
      const step = minted.step;
      const transition = readHistoryRecipeMintTransitionV1(command.recipeMintWitness, command);
      if ((step.type === 'minted-adjustment-add' || step.type === 'minted-effect-add') && /^[a-z][a-z0-9-]{0,63}$/.test(step.op)) {
        addAdjustment(step, key && transition ? lookPlaceV1(transition.successor, key, options, entries) : null, { historyIndex, producer });
        return;
      }
      const was = step.type === 'resize-canvas' && transition?.before;
      if (was) {
        steps.push(canvasStep(step, was, { historyIndex, producer }));
        return;
      }
      const id = nextId();
      if (step.type === 'minted-layer-property') restyled.set(id, restyledLayerIdsV1(command));
      if (step.type === 'apply-look-preset' && isLookBesideV1(command, handWork)) {
        steps.push({ ...cannotRepeat(id, historyIndex, producer), say: historyStepSay(step) + ': ' + INEXACT_SAY.layer });
        return;
      }
      const look = step.type === 'apply-look-preset' && step.snapshot === undefined ? withRecordedLookCopy(step.presetId, undefined) : undefined;
      steps.push(documentStepOk(step)
        ? { id, say: historyStepSay(step, look), from: { historyIndex, producer }, kind: 'document', literal: step, ...(look ? { look } : {}), binding: { kind: 'literal' }, status: 'decided' }
        : cannotRepeat(id, historyIndex, producer));
      return;
    }
    const recorded = readHistoryRecordedPayloadV1(historyRecordedWitnessV1(command), command);
    if (!recorded) {
      unrecorded.push({ historyIndex, label: command.label });
      return;
    }
    const producer = recorded.producer as RecordedStepProducerV1;
    const payload = recorded.payload;
    switch (payload.kind) {
      case 'selection':
        // Folded into the next adjustment through its before-document's selection.
        return;
      case 'resize-canvas': {
        const { of, width, height, anchor, asked } = payload;
        if (!asked) {
          steps.push(canvasStep({ type: 'resize-canvas', width, height, anchor }, of, { historyIndex, producer }));
          return;
        }
        const literal = { width, height, of, anchor, asked };
        steps.push({ id: nextId(), say: sayRecordedCanvasV1(literal), from: { historyIndex, producer }, kind: 'canvas', literal, binding: { kind: 'literal' }, status: 'decided' });
        return;
      }
      case 'crop': {
        const { kind: _kind, ...literal } = payload;
        steps.push({ id: nextId(), say: sayRecordedCropV1(literal), from: { historyIndex, producer }, kind: 'crop', literal, binding: { kind: 'literal' }, status: 'decided' });
        return;
      }
      case 'add-text': {
        const step = textStep(payload, contexts.get(historyIndex)?.size ?? null);
        const id = nextId();
        steps.push(documentStepOk(step)
          ? { id, say: historyStepSay(step), from: { historyIndex, producer }, kind: 'document', literal: step, binding: { kind: 'literal' }, status: 'decided' }
          : cannotRepeat(id, historyIndex, producer));
        return;
      }
      case 'engine-layer-program': {
        const input = options.resolveLayerProgram?.(payload.programDigest) ?? null;
        const kept = input ? generalizeKeptLayerProgramStepsV1(input, { historyIndex, producer }, nextId) : null;
        if (kept && kept.length > 0) steps.push(...kept);
        else steps.push(cannotRepeat(nextId(), historyIndex, producer));
        return;
      }
      case 'paint-trace':
      case 'move-layer':
        steps.push(cannotRepeat(nextId(), historyIndex, producer));
        return;
    }
  });
  putOn(range.endIndex + 1);

  // A layer change replays on the active layer. Without its look, that is some other layer, such as the photo itself.
  steps.forEach((step, index) => {
    if (restyled.get(step.id)?.some((layerId) => refusedOn.has(layerId))) {
      steps[index] = { ...cannotRepeat(step.id, step.from.historyIndex, step.from.producer), say: LAYER_CHANGE_REFUSED };
    }
  });

  const truncated = steps.length > RECORDED_AUTOMATION_LIMITS.maxSteps;
  // What was put on by hand has its place already.
  const generalized = steps.slice(0, RECORDED_AUTOMATION_LIMITS.maxSteps)
    .flatMap((step) => (step.kind === 'document' && step.placed ? [step] : generalizeRecordedV1([step], stepContexts)))
    .map((step) => drawnByEditorV1(step, literals.get(step.id)));
  return {
    steps: recordedShapesWithinV1(generalized),
    contexts: stepContexts,
    unrecorded,
    truncated,
  };
}

function recordedLookCopyV1(presetId: string): RecordedLookCopyV1 | undefined {
  const preset = getPreset(presetId) ?? loadCustomPresets().find((entry) => entry.id === presetId);
  if (!preset) return undefined;
  const nodes: RecordedLookCopyNodeV1[] = preset.nodes
    .filter(isSupportedOpPresetNode)
    .slice(0, RECORDED_AUTOMATION_LIMITS.maxLookParts)
    .map((node) => ({
      type: node.type as RecordedLookCopyNodeV1['type'],
      params: JSON.parse(JSON.stringify(node.params ?? {})) as RecordedLookCopyNodeV1['params'],
      ...(node.opacity !== undefined ? { opacity: node.opacity } : {}),
      ...(node.enabled !== undefined ? { enabled: node.enabled } : {}),
    }));
  if (nodes.length === 0) return undefined;
  // eslint-disable-next-line no-control-regex -- strips control characters so the Look's name passes validation
  const name = preset.label.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim().slice(0, RECORDED_AUTOMATION_LIMITS.maxNameChars) || 'Look';
  return { name, nodes };
}

function withRecordedLookCopy(presetId: string, look?: RecordedLookLeftV1): RecordedLookLeftV1 | undefined {
  if (look?.preset) return look;
  const preset = recordedLookCopyV1(presetId);
  return preset ? { ...look, preset } : look;
}

function historyStepSay(step: AutomationRecipeStep, look?: RecordedLookLeftV1): string {
  if (step.type === 'add-text-layer') {
    const content = step.text.content.replace(/\s+/g, ' ').trim();
    const shown = content.length > 40 ? content.slice(0, 39) + '…' : content;
    return 'Add text "' + shown + '"';
  }
  if (step.type === 'minted-layer-property') return 'Change the layer';
  if (step.type === 'resize-canvas') return 'Resize the canvas';
  if (step.type === 'apply-look-preset') {
    const label = look?.preset?.name ?? getPreset(step.presetId)?.label ?? loadCustomPresets().find((entry) => entry.id === step.presetId)?.label ?? 'a Look';
    return 'Apply ' + label
      + (look?.strength !== undefined ? ' at ' + Math.round(look.strength * 100).toString() + '%' : '') + (look?.parts ? ', adjusted' : '');
  }
  if (step.type === 'operator-note') return step.note;
  return 'Recorded step';
}
