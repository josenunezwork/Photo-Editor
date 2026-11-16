import { applyFeatherRadius, type Selection } from '@/model/Selection';
import { clampColorRangeFeather, clampColorRangeThreshold, colorRangeReference } from '@/lib/color/colorRange';
import { selectByColor, type PixelBuffer } from '@/tools/select/fuzzy';

export * from './agentColorRangeSelectionContract';
import type { AgentColorRangeSelectionV1 } from './agentColorRangeSelectionContract';

/** Browser-local only: pixels enter and leave this call without reaching an agent result. */
export function computeAgentColorRangeSelectionV1(pixels: PixelBuffer, request: AgentColorRangeSelectionV1, humanColor: string): Selection {
  const selection = selectByColor(pixels, colorRangeReference(humanColor), { antialias: true, criterion: request.criterion, threshold: clampColorRangeThreshold(request.threshold) });
  return applyFeatherRadius(selection, clampColorRangeFeather(request.feather), true);
}
