import type { SnapGap, SnapLine } from '@/lib/layer/layerSnapLines';

interface TextMoveMarks {
  readonly gaps: readonly SnapGap[];
  readonly lines: readonly SnapLine[];
}

let marks: TextMoveMarks | null = null;

/** What words line up with while they are dragged and typed at once. The overlay reads it on each paint, so a drag re-renders nothing. */
export const textMoveMarks = (): TextMoveMarks | null => marks;
export function showTextMoveMarks(next: TextMoveMarks | null): void { marks = next; }
