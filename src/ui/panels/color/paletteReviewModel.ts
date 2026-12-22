import { normalizeSavedColors, savedColorsWithMany } from '@/lib/shell/savedColors';
import { useEditorStore } from '@/state/editorStore';
import type { SavedPaletteMutationReceipt } from '@/state/slices/workspaceSlice';

export type PaletteReviewSource = 'paste' | 'contrast' | 'recent' | 'harmony' | 'tones' | 'sample';
export type PaletteMutationKind = 'intake' | 'move' | 'sort' | 'remove' | 'clear' | 'undo';
export type PaletteMutationOutcome = {
  status: 'changed' | 'unchanged' | 'unconfirmed';
  kind: PaletteMutationKind;
  receipt?: SavedPaletteMutationReceipt;
};
export interface PaletteReviewBatch {
  source: PaletteReviewSource;
  context: string | null;
  incoming: readonly string[];
  omitted: number;
}
export interface PaletteReviewPlan {
  batch: PaletteReviewBatch;
  base: readonly string[];
  baseIdentity: readonly string[];
  result: readonly string[];
  added: readonly string[];
  displaced: readonly string[];
}

export function paletteColorsEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((color, index) => color === right[index]);
}

export function capturedPaletteBatch(source: PaletteReviewSource, colors: readonly string[], context: string | null): PaletteReviewBatch {
  const incoming = normalizeSavedColors(colors);
  return { source, context, incoming, omitted: Math.max(0, colors.length - incoming.length) };
}

export function planPaletteReview(batch: PaletteReviewBatch, baseIdentity: readonly string[]): PaletteReviewPlan {
  const base = [...baseIdentity];
  const result = savedColorsWithMany(base, batch.incoming);
  return { batch, base, baseIdentity, result, added: result.filter(color => !base.includes(color)), displaced: base.filter(color => !result.includes(color)) };
}

export function palettePlanIsCurrent(plan: PaletteReviewPlan): boolean {
  const palette = useEditorStore.getState().savedColors;
  return palette === plan.baseIdentity && paletteColorsEqual(palette, plan.base);
}

/** A returned native receipt and its live postimage must both match; throws stay unconfirmed. */
export function runPaletteMutation(kind: PaletteMutationKind, expected: readonly string[], mutate: () => SavedPaletteMutationReceipt | boolean): PaletteMutationOutcome {
  const before = [...useEditorStore.getState().savedColors];
  try {
    const receipt = mutate();
    const after = useEditorStore.getState().savedColors;
    const returned = typeof receipt === 'boolean' ? receipt || paletteColorsEqual(before, expected) : paletteColorsEqual(receipt.retained, expected);
    if (!returned || !paletteColorsEqual(after, expected)) return { status: 'unconfirmed', kind };
    return { status: paletteColorsEqual(before, after) ? 'unchanged' : 'changed', kind,
      ...(typeof receipt === 'boolean' || kind !== 'intake' ? {} : { receipt }) };
  } catch { return { status: 'unconfirmed', kind }; }
}
