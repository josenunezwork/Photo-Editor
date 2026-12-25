import { rememberBrushTip, ROUND_TIP_ID } from '@/lib/recent/recentBrushTips';
import type { ToolOptionsState } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';
import { getStarterBrushTips, type BrushTip } from '@/tools/paint/brushTip';

import { decodeStoredBrushTip } from './brushTipImages';

export interface BrushTipChoice { readonly id: string; readonly name: string; readonly tip?: BrushTip; readonly hardness?: number }
type TipTool = 'brush' | 'eraser';
type TipOptions = Pick<ToolOptionsState, 'brushHardness' | 'brushTipId' | 'eraserTipId'>;

/** Reads the imported tips that have not been used yet. One that cannot be read is left out; the options row says so. */
export async function readImportedTips(): Promise<void> {
  const { cacheDecodedBrushTip, customBrushTips, decodedBrushTips } = useEditorStore.getState();
  await Promise.all(customBrushTips.filter(({ id }) => !decodedBrushTips[id]).map((tip) => decodeStoredBrushTip(tip).then(cacheDecodedBrushTip, () => undefined)));
}

/** The round brush at its two ends, then the shaped tips and the person's own. */
export function brushTipChoices(stored: ReadonlyArray<{ readonly id: string }>, imported: Readonly<Record<string, BrushTip>>): BrushTipChoice[] {
  return [
    { id: 'soft', name: 'Soft Round', hardness: 0 },
    { id: 'hard', name: 'Hard Round', hardness: 100 },
    ...[...getStarterBrushTips(), ...stored.flatMap(({ id }) => imported[id] ?? [])].map((tip) => ({ id: tip.id, name: tip.name, tip })),
  ];
}

export function currentBrushTip(choices: readonly BrushTipChoice[], options: TipOptions, tool: TipTool): string {
  return (tool === 'eraser' ? options.eraserTipId : options.brushTipId) ?? choices.find((choice) => choice.hardness === options.brushHardness)?.id ?? '';
}

/** The options that choose this tip, which it also puts first among the recent ones. */
export function chooseBrushTip({ hardness, tip }: BrushTipChoice, tool: TipTool): Partial<ToolOptionsState> {
  const next = tip ? tip.id : null;
  rememberBrushTip(next ?? ROUND_TIP_ID);
  return { ...(tool === 'eraser' ? { eraserTipId: next } : { brushTipId: next }), ...(hardness === undefined ? {} : { brushHardness: hardness }) };
}

/** Photoshop's comma and period: the tip before or after this one, round again at the ends; with Shift the first or last. */
export function steppedBrushTip(choices: readonly BrushTipChoice[], options: TipOptions, tool: TipTool, direction: -1 | 1, toEnd: boolean): BrushTipChoice {
  const at = choices.findIndex(({ id }) => id === currentBrushTip(choices, options, tool));
  const next = toEnd ? (direction < 0 ? 0 : choices.length - 1) : at < 0 ? (direction < 0 ? 0 : 1) : (at + direction + choices.length) % choices.length;
  return choices[next]!;
}
