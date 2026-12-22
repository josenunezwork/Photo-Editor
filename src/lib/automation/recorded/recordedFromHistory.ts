/**
 * History range → recorded steps (draft ADR rec-automate, decisions 1, 2, 4
 * and D11). Pure and local: reads only the exact mint witnesses
 * (`readHistoryRecipeMintWitnessV1`) and the recorded-only witnesses
 * (`readHistoryRecordedPayloadV1`) the local producers attached. History
 * labels are presentation copy and are never parsed.
 *
 * - Supersession is `mintHistoryRecipeV1`'s rule: within the range only the
 *   last command per `supersedesKey` is kept (a slider tuned nine times is one step).
 * - A selection produces no step of its own; the next adjustment or effect
 *   becomes one `role-layer` step whose area comes from the selection active
 *   in its before-document ("select the product, then brighten it").
 * - A new adjustment layer turns that selection into its mask and clears it, so a look on an adjustment layer takes
 *   its area from the layer's add, found by the layer's id in the witnesses, not from the selection while tuning.
 * - Paint strokes and moves are kept as "can't be repeated" steps (D11).
 * - Commands with no witness at all are listed in `unrecorded`, as the mint
 *   lists them as `missing-exact-step`.
 * The result is then generalized by `generalizeRecordedV1`.
 */

import type { GeneralizeLayerProgramInput } from '@/lib/automation/generalImage/roleProgram';
import type { RoleLayer } from '@/lib/automation/generalImage/roleProgramTypes';
import type { AdjustmentNodeValue } from '@/lib/automation/generalImage/layerProgramTypes';
import { historyRecordedWitnessV1, readHistoryRecipeMintTransitionV1, readHistoryRecipeMintWitnessV1, readHistoryRecordedPayloadV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import type { HistoryRecipeRangeV1 } from '@/lib/automation/recipe/historyRecipeRecorder';
import type { AutomationRecipe, AutomationRecipeStep, AutomationTextLayerStep } from '@/lib/automation/recipe/recipeTypes';
import { AUTOMATION_MINTED_RECIPE_TAG, isAutomationMintedStepType, validateAutomationRecipe } from '@/lib/automation/recipe/recipeValidation';
import { layerMaskInEffect } from '@/lib/layer/maskProperties';
import type { Layer } from '@/model/Layer';
import type { Command } from '@/state/history';
import { RECORDED_HOLD_REASON_COPY } from './recordedAutomationCopy';
import { RECORDED_AUTOMATION_LIMITS, type RecordedStepProducerV1, type RecordedStepV1 } from './recordedAutomationTypes';
import { generalizeKeptLayerProgramStepsV1, generalizeRecordedV1, sayRoleLayerV1, type RecordedStepContextsV1 } from './recordedGeneralize';

export interface RecordedFromHistoryOptionsV1 {
  /** Local lookup of a kept LayerProgram by the digest its Keep witness retained. */
  readonly resolveLayerProgram?: (programDigest: string) => GeneralizeLayerProgramInput | null;
}

export interface RecordedFromHistoryResultV1 {
  /** Generalized steps, at most 40. */
  readonly steps: readonly RecordedStepV1[];
  /** Commands that kept no witness (nothing to repeat or describe). */
  readonly unrecorded: readonly Readonly<{ historyIndex: number; label: string }>[];
  /** True when the range held more steps than an automation may carry; the rest were left out. */
  readonly truncated: boolean;
}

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

/** The adjustment layer this command added, read from the command's own before and after documents. */
export function adjustmentLayerAddedByV1(command: Command): Layer | null {
  const transition = readHistoryRecipeMintTransitionV1(command.recipeMintWitness, command);
  return transition?.successor.layers.find((layer) => layer.type === 'adjustment'
    && !transition.before.layers.some((earlier) => earlier.id === layer.id)) ?? null;
}

/**
 * Which History entry's context says where a look applies. A look on an adjustment layer applies through that layer's
 * mask, whatever is selected while it is tuned, and the mask came from the selection when the layer was added.
 * `whole-photo`: the layer has no mask in effect now. A look anywhere else keeps its own entry.
 */
function areaOfLook(
  command: Command,
  historyIndex: number,
  key: string | null,
  added: ReadonlyMap<string, Readonly<{ historyIndex: number; layer: Layer }>>,
): number | 'whole-photo' {
  const layer = key ? readHistoryRecipeMintTransitionV1(command.recipeMintWitness, command)?.successor.layers
    .find((candidate) => candidate.type === 'adjustment' && candidate.effects.some((effect) => effect.id === key)) : undefined;
  if (!layer) return historyIndex;
  const masked = layerMaskInEffect(layer);
  const add = added.get(layer.id);
  if (add && layerMaskInEffect(add.layer) === masked) return add.historyIndex;
  // Masked with no add to read (a layer from a saved file, or a mask made later): only this entry's selection is known.
  return masked ? historyIndex : 'whole-photo';
}

export function recordedFromHistoryV1(
  undoStack: readonly Command[],
  range: HistoryRecipeRangeV1,
  contexts: RecordedStepContextsV1,
  options: RecordedFromHistoryOptionsV1 = {},
): RecordedFromHistoryResultV1 {
  const commands = historyRange(undoStack, range);
  const steps: RecordedStepV1[] = [];
  const unrecorded: { historyIndex: number; label: string }[] = [];
  const seen = new Set<Command>();
  const lastSupersessionOffset = new Map<string, number>();
  // The whole stack, not only the range: a recording may tune a look that was added before it started.
  const added = new Map<string, Readonly<{ historyIndex: number; layer: Layer }>>();
  undoStack.slice(0, range.endIndex + 1).forEach((command, historyIndex) => {
    const layer = adjustmentLayerAddedByV1(command);
    if (layer && !added.has(layer.id)) added.set(layer.id, { historyIndex, layer });
  });
  const stepContexts = new Map(contexts);
  let counter = 0;
  const nextId = (): string => 's' + (++counter).toString();

  commands.forEach((command, offset) => {
    const minted = readHistoryRecipeMintWitnessV1(command.recipeMintWitness, command);
    const key = minted?.lineage.supersedesKey;
    if (!key) return;
    lastSupersessionOffset.set(key, offset);
  });

  commands.forEach((command, offset) => {
    const historyIndex = range.startIndex + offset;
    if (seen.has(command)) {
      unrecorded.push({ historyIndex, label: command.label });
      return;
    }
    seen.add(command);
    const minted = readHistoryRecipeMintWitnessV1(command.recipeMintWitness, command);
    if (minted) {
      const key = minted.lineage.supersedesKey;
      if (key && lastSupersessionOffset.get(key) !== offset) return;
      const producer = minted.lineage.producer as RecordedStepProducerV1;
      const step = minted.step;
      if ((step.type === 'minted-adjustment-add' || step.type === 'minted-effect-add') && /^[a-z][a-z0-9-]{0,63}$/.test(step.op)) {
        const id = nextId();
        const literal = roleLayerFromMinted(id, step);
        const binding = { kind: 'role', where: { role: 'full-frame' } } as const;
        const area = areaOfLook(command, historyIndex, key, added);
        const own = contexts.get(historyIndex);
        if (area === 'whole-photo' && own) stepContexts.set(historyIndex, { ...own, selection: null });
        steps.push({ id, say: sayRoleLayerV1(literal, binding), from: { historyIndex: area === 'whole-photo' ? historyIndex : area, producer }, kind: 'role-layer', literal, binding, status: 'decided' });
        return;
      }
      const id = nextId();
      steps.push(documentStepOk(step)
        ? { id, say: historyStepSay(step), from: { historyIndex, producer }, kind: 'document', literal: step, binding: { kind: 'literal' }, status: 'decided' }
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
        const step: AutomationRecipeStep = { type: 'resize-canvas', width: payload.width, height: payload.height, anchor: payload.anchor };
        const id = nextId();
        steps.push(documentStepOk(step)
          ? { id, say: 'Resize the canvas', from: { historyIndex, producer }, kind: 'document', literal: step, binding: { kind: 'literal' }, status: 'decided' }
          : cannotRepeat(id, historyIndex, producer));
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

  const truncated = steps.length > RECORDED_AUTOMATION_LIMITS.maxSteps;
  return {
    steps: generalizeRecordedV1(steps.slice(0, RECORDED_AUTOMATION_LIMITS.maxSteps), stepContexts),
    unrecorded,
    truncated,
  };
}

function historyStepSay(step: AutomationRecipeStep): string {
  if (step.type === 'add-text-layer') {
    const content = step.text.content.replace(/\s+/g, ' ').trim();
    const shown = content.length > 40 ? content.slice(0, 39) + '…' : content;
    return 'Add text "' + shown + '"';
  }
  if (step.type === 'minted-layer-property') return 'Change the layer';
  if (step.type === 'resize-canvas') return 'Resize the canvas';
  return 'Recorded step';
}
