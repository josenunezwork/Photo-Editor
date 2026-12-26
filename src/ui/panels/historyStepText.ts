/**
 * What a History row shows for a step: the words on screen and, where the command carries it, the figure.
 * Display only. Stored labels are untouched, since History groups, searches and tests compare them.
 */

import { getBlendModeDefinition } from '@/engine/blendModes';
import { getOpDefinition, hasOp } from '@/engine/ops/registry';
import type { ParamSpec } from '@/engine/ops/registry';
import {
  historyRecordedWitnessV1,
  readHistoryRecipeMintWitnessV1,
  readHistoryRecordedPayloadV1,
} from '@/lib/automation/recipe/historyRecipeMintWitness';
import type { AutomationMintedRecipeStep } from '@/lib/automation/recipe/recipeTypes';
import { canvasPointMoveOf } from '@/lib/document/canvasPointMoves';
import { effectParameterHistoryLabel } from '@/lib/effect/effectHistoryCopy';
import { effectName } from '@/lib/effect/effectName';
import { effectParamDisplaySpec, readsAsPercent } from '@/lib/effect/effectParamLabels';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { BlendMode } from '@/model/types';
import type { Command } from '@/state/history';
import { TRIM_COPY } from '@/ui/canvas/trimCopy';

import {
  HISTORY_STEP_BLEND_NAME,
  HISTORY_STEP_OPACITY_NAME,
  historyAddedTextName,
} from './historyPanelCopy';

export interface HistoryStepText {
  readonly name: string;
  /** Kept apart from the name so a narrow row cuts the words and never the number. */
  readonly figure?: string;
}

/** One line for places with no room for two parts: the hover card, the status readout. */
export function historyStepLine({ name, figure }: HistoryStepText): string {
  return figure ? name + ' ' + figure : name;
}

const percentText = (basisPoints: number) => Math.round(basisPoints / 100).toString() + '%';

/** A setting's value as its slider shows it; null for one that is no number. */
export function paramFigure(spec: ParamSpec, value: unknown): string | null {
  if ((spec.kind !== 'slider' && spec.kind !== 'angle') || typeof value !== 'number') return null;
  const percent = readsAsPercent(spec);
  const shown = Math.round((percent ? value * 100 : value) * 100) / 100;
  const sign = spec.min < 0 && shown > 0 ? '+' : '';
  const unit = percent ? '%' : spec.suffix?.trim() ?? '';
  return sign + shown.toString() + (/^[a-z]/i.test(unit) ? ' ' : '') + unit;
}

/** The setting a parameter step changed is the one whose stored label it carries. */
function effectStepText(label: string, step: Extract<AutomationMintedRecipeStep, { op: string }>): HistoryStepText | null {
  if (!hasOp(step.op)) return null;
  const node = { type: step.op, params: step.params ?? {} } as AdjustmentNode;
  const opName = effectName(node);
  if (label === 'Change ' + opName + ' opacity' && step.opacityBps !== undefined) {
    return { name: opName + ' opacity', figure: percentText(step.opacityBps) };
  }
  if (label === 'Add ' + opName + ' adjustment layer') return { name: 'Add ' + opName };
  const matches = getOpDefinition(step.op).params.filter((spec) => effectParameterHistoryLabel(node, [spec.name]) === label);
  if (matches.length !== 1) return null;
  const spec = effectParamDisplaySpec(step.op, matches[0]!);
  const figure = paramFigure(spec, step.params?.[spec.name]);
  if (figure === null) return null;
  // "Contrast +20%" says it where the adjustment is named for the setting; "Radius" alone would not.
  const named = opName.toLowerCase().includes(spec.label.toLowerCase());
  return { name: named ? spec.label : opName + ' ' + spec.label.toLowerCase(), figure };
}

/** Steps whose point is the photo's new size, by stored label. A turn changes the size too, but nobody asked it to. */
const SIZE_STEP_NAMES: Readonly<Record<string, string>> = {
  'Canvas size': 'Canvas', 'Image size': 'Image size', 'Scale image': 'Image size', Crop: 'Crop', 'Reveal All': 'Reveal All', [TRIM_COPY.title]: TRIM_COPY.title,
};

function sizeStepText(command: Command): HistoryStepText | null {
  const move = canvasPointMoveOf(command);
  if (!move || !Object.hasOwn(SIZE_STEP_NAMES, command.label)) return null;
  return { name: SIZE_STEP_NAMES[command.label]!, figure: dimensionText(move.to.w, move.to.h, '') };
}

function readStepText(command: Command): HistoryStepText | null {
  const { label } = command;
  const size = sizeStepText(command);
  if (size) return size;
  const minted = readHistoryRecipeMintWitnessV1(command.recipeMintWitness, command)?.step;
  if (minted?.type === 'minted-layer-property') {
    if (label === 'Change layer opacity' && minted.opacityBps !== undefined) {
      return { name: HISTORY_STEP_OPACITY_NAME, figure: percentText(minted.opacityBps) };
    }
    if (label === 'Change blend mode' && minted.blendMode !== undefined) {
      return { name: HISTORY_STEP_BLEND_NAME, figure: getBlendModeDefinition(minted.blendMode as BlendMode).label };
    }
  }
  if (minted?.type === 'minted-effect-add' || minted?.type === 'minted-adjustment-add') return effectStepText(label, minted);
  const recorded = readHistoryRecordedPayloadV1(historyRecordedWitnessV1(command), command)?.payload;
  if (recorded?.kind === 'add-text' && label === 'Add text layer') return { name: historyAddedTextName(recorded.content) };
  return null;
}

/** A command's witness never changes once it is attached, and reading one copies it. */
const known = new WeakMap<Command, HistoryStepText>();

export function historyStepText(command: Command | null, label: string): HistoryStepText {
  if (!command) return { name: label };
  const cached = known.get(command);
  if (cached) return cached;
  // Several layers at once carry no single figure, but still read in the screen's words.
  const read = readStepText(command)
    ?? (label === 'Change layer opacity' ? { name: HISTORY_STEP_OPACITY_NAME }
      : label === 'Change blend mode' ? { name: HISTORY_STEP_BLEND_NAME } : { name: label });
  // A witness may be attached just after its command is pushed, so a step is kept only once it has one.
  if (command.recipeMintWitness || historyRecordedWitnessV1(command) || canvasPointMoveOf(command)) known.set(command, read);
  return read;
}
