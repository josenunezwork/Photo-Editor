import { clipboardErrorMessage, readPaletteFromClipboard } from '@/lib/clipboard/clipboardText';
import { savedColorsMoved, savedColorsWith, savedColorsWithout, sortSavedColorsByHue } from '@/lib/shell/savedColors';
import { useEditorStore } from '@/state/editorStore';
import { PALETTE_REVIEW_COPY as COPY } from './paletteReviewCopy';
import { capturedPaletteBatch, paletteColorsEqual, palettePlanIsCurrent, planPaletteReview, runPaletteMutation,
  type PaletteMutationOutcome, type PaletteReviewPlan, type PaletteReviewSource } from './paletteReviewModel';

type PaletteReview =
  | { id: number; phase: 'reading' | 'read-failed' | 'read-retired'; error: string | null }
  | { id: number; phase: 'ready' | 'applying' | 'unconfirmed'; plan: PaletteReviewPlan; stale: boolean };
export interface PaletteReviewSnapshot {
  review: PaletteReview | null;
  outcome: PaletteMutationOutcome | null;
  notificationFailed: boolean;
}

export function createPaletteReviewController() {
  let mounted = false, sequence = 0, mutating = false;
  let snapshot: PaletteReviewSnapshot = { review: null, outcome: null, notificationFailed: false };
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<PaletteReviewSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) {
      try { listener(); }
      catch { snapshot = { ...snapshot, notificationFailed: true }; }
    }
  };
  const readCurrent = (id: number) => mounted && snapshot.review?.id === id && snapshot.review.phase === 'reading';
  const begin = (source: PaletteReviewSource, colors: readonly string[], context: string | null = null) => {
    if (!mounted || mutating) return;
    const plan = planPaletteReview(capturedPaletteBatch(source, colors, context), useEditorStore.getState().savedColors);
    publish({ review: { id: ++sequence, phase: 'ready', plan, stale: false }, outcome: null, notificationFailed: false });
  };
  /** 'add' saves one color and reports as intake, so its receipt names any color the 24-color cap evicted. */
  const mutate = (kind: 'add' | 'sort' | 'remove' | 'clear' | 'undo', color?: string): PaletteMutationOutcome => {
    if (mutating || !mounted) return { status: 'unconfirmed', kind: kind === 'add' ? 'intake' : kind };
    const store = useEditorStore.getState();
    if (kind === 'add') {
      const expectedAdd = savedColorsWith(store.savedColors, color ?? '');
      mutating = true;
      let added: PaletteMutationOutcome;
      try { added = runPaletteMutation('intake', expectedAdd, () => store.addSavedColor(color ?? '')); }
      finally { mutating = false; }
      // A plain add shows itself as the new swatch; only an eviction or a failure needs words.
      if (mounted && (added.status === 'unconfirmed' || added.receipt?.evicted.length)) publish({ outcome: added });
      return added;
    }
    const expected = kind === 'sort' ? sortSavedColorsByHue(store.savedColors)
      : kind === 'remove' ? savedColorsWithout(store.savedColors, color ?? '')
      : kind === 'clear' ? [] : store.savedPaletteUndo ?? store.savedColors;
    mutating = true;
    let outcome: PaletteMutationOutcome;
    try {
      outcome = runPaletteMutation(kind, expected, () => kind === 'sort' ? store.sortSavedColorsByHue() : kind === 'remove' ? store.deleteSavedColor(color ?? '')
        : kind === 'clear' ? store.clearSavedColors() : store.undoSavedPaletteChange());
    } finally { mutating = false; }
    if (mounted) publish({ outcome });
    return outcome;
  };
  /** The swatch lands where it was dropped, so only a failure needs words. */
  const move = (color: string, index: number): PaletteMutationOutcome => {
    if (mutating || !mounted) return { status: 'unconfirmed', kind: 'move' };
    const store = useEditorStore.getState();
    mutating = true;
    let outcome: PaletteMutationOutcome;
    try { outcome = runPaletteMutation('move', savedColorsMoved(store.savedColors, color, index), () => store.moveSavedColor(color, index)); }
    finally { mutating = false; }
    if (mounted) publish({ outcome: outcome.status === 'unconfirmed' ? outcome : null });
    return outcome;
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    connect() {
      mounted = true;
      const unsubscribe = useEditorStore.subscribe((next, previous) => {
        if (next.savedColors === previous.savedColors) return;
        const review = snapshot.review;
        if (!review) return;
        if (review.phase === 'reading') publish({ review: { id: review.id, phase: 'read-retired', error: null } });
        else if ('plan' in review && review.phase !== 'applying') publish({ review: { ...review, stale: true } });
      });
      return () => { mounted = false; sequence++; unsubscribe(); snapshot = { ...snapshot, review: null }; };
    },
    begin,
    async paste() {
      if (!mounted || mutating) return;
      const id = ++sequence;
      const paletteIdentity = useEditorStore.getState().savedColors;
      const paletteValues = [...paletteIdentity];
      const heldPaletteIsCurrent = () => {
        if (!readCurrent(id)) return false;
        const palette = useEditorStore.getState().savedColors;
        if (palette === paletteIdentity && paletteColorsEqual(palette, paletteValues)) return true;
        publish({ review: { id, phase: 'read-retired', error: null } });
        return false;
      };
      publish({ review: { id, phase: 'reading', error: null }, outcome: null, notificationFailed: false });
      if (!heldPaletteIsCurrent()) return;
      let colors: string[];
      try { colors = await readPaletteFromClipboard(); }
      catch (error) {
        if (heldPaletteIsCurrent()) publish({ review: { id, phase: 'read-failed', error: clipboardErrorMessage(error, COPY.readFailed) } });
        return;
      }
      if (!heldPaletteIsCurrent()) return;
      const plan = planPaletteReview(capturedPaletteBatch('paste', colors, null), useEditorStore.getState().savedColors);
      publish({ review: { id, phase: 'ready', plan, stale: false } });
    },
    cancel() { if (!mutating) { sequence++; publish({ review: null }); } },
    recalculate() {
      const review = snapshot.review;
      if (!mounted || mutating || !review || !('plan' in review)) return;
      const plan = planPaletteReview(review.plan.batch, useEditorStore.getState().savedColors);
      publish({ review: { ...review, phase: 'ready', plan, stale: false } });
    },
    apply(hasCanvasActions: boolean): PaletteMutationOutcome | null {
      const review = snapshot.review;
      if (!mounted || mutating || !review || !('plan' in review) || review.phase !== 'ready' || review.stale) return null;
      if (review.plan.batch.source !== 'contrast' && review.plan.batch.source !== 'sample' && !hasCanvasActions) return null;
      if (!palettePlanIsCurrent(review.plan)) { publish({ review: { ...review, stale: true } }); return null; }
      const applying: PaletteReview = { ...review, phase: 'applying' };
      publish({ review: applying });
      if (!mounted || snapshot.review !== applying) return null;
      if (!palettePlanIsCurrent(review.plan)) { publish({ review: { ...review, stale: true } }); return null; }
      mutating = true;
      let outcome: PaletteMutationOutcome;
      try { outcome = runPaletteMutation('intake', review.plan.result, () => useEditorStore.getState().addSavedColors(review.plan.batch.incoming)); }
      finally { mutating = false; }
      if (mounted && snapshot.review === applying) publish({ review: outcome.status === 'unconfirmed'
        ? { ...review, phase: 'unconfirmed', stale: true } : null, outcome });
      return outcome;
    },
    notificationFailed() { if (mounted) publish({ notificationFailed: true }); },
    mutate,
    move,
  };
}

export type PaletteReviewController = ReturnType<typeof createPaletteReviewController>;
