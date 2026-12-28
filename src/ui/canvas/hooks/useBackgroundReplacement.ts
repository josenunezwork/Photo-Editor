import { useCallback, useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';

import type { BackdropReplacementPreviewSpec } from '@/engine/backdropReplacementPreview';
import type { Compositor } from '@/engine/Compositor';
import type { CutoutMendView } from '@/engine/gl/cutoutMendMask';
import { hexToRgba, rgbaToLinearTuple } from '@/lib/color/color';
import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import type { ShowNotification } from '@/lib/platform/notifications';
import { BACKGROUND_REPLACEMENT_COPY } from '@/lib/selection/backgroundReplacementCopy';
import { cutOutOn, type PhotoMaskTarget } from '@/lib/selection/photoMaskLayers';
import { SUBJECT_SELECTION_COPY } from '@/lib/selection/subjectSelectionCopy';
import { registerShopReadyPort, type ShopReadyCutout } from '@/lib/shell/shopReadyState';
import type { Document as EditorDocument } from '@/model/Document';
import type { Selection } from '@/model/Selection';
import { hasPendingRasterCommit, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { CutoutDoubt, CutoutMend } from '@/tools/paint/cutoutMend';
import type { ReviewedSubjectReceiver, SubjectFinderOffer, SubjectReview } from '@/ui/canvas/segmentation-lazy/subjectSelectionCanvas';

import { publishCutoutMending } from '@/ui/canvas/cutoutMendState';
import { layersAtDocumentPoint } from './gestureGeometry';
import type { useSubjectSelectionCommand } from './useSubjectSelectionCommand';

type SubjectSelectionCommand = ReturnType<typeof useSubjectSelectionCommand>;

const WHITE = '#ffffff';
const WORKSPACE_ID = 'canvas-workspace';
const topUndoCommand = () => useEditorStore.getState().history.undoStack.at(-1) ?? null;

export interface BackdropReview {
  readonly source: EditorDocument;
  readonly bridge: LayerResourceBridge;
  readonly target: PhotoMaskTarget;
  /** The cut-out, or null when the photo already has its mask. */
  readonly selection: Selection | null;
  /** What the app doubts about the cut-out, until a person has had it open for mending. */
  readonly doubt: CutoutDoubt | null;
  /** The mending so far, so a second look goes on from it. */
  readonly mend: CutoutMend | null;
  readonly color: string | null;
  /** The plain color already under the photo, which keeping again must not lay twice. */
  readonly ground: string | null;
  /** Whether no color at all can be kept: not over a ground that is locked. */
  readonly canClear: boolean;
  /** Present when Ask routed directly into Photo… mode (with optional single open tab id). */
  readonly photoStart?: { readonly tabId: string | null } | null;
}

interface Ports {
  readonly backdropPreviewRef: MutableRefObject<{ source: EditorDocument; spec: BackdropReplacementPreviewSpec } | null>;
  readonly canvasGeneration: number;
  readonly compositorRef: RefObject<Compositor>;
  readonly dirtyRef: MutableRefObject<boolean>;
  readonly editIsActive: () => boolean;
  readonly mend: SubjectSelectionCommand['mend'];
  readonly selectSubject: SubjectSelectionCommand['select'];
  readonly showToast: ShowNotification;
}

/** What the screen puts behind a cut-out being mended, in linear light. */
function mendBackdrop(backdrop: string | null): CutoutMendView['backdrop'] {
  if (backdrop === null || backdrop === 'tint') return backdrop;
  const [red, green, blue] = rgbaToLinearTuple(hexToRgba(backdrop));
  return [red, green, blue];
}

/** Here from the first Replace Background on. Loaded only when a mending opens, it would let the color flash over the whole picture. */
let mendInFrame: typeof import('@/ui/canvas/photoMask')['mendInFrame'] | null = null;
let activeBackdropReview: BackdropReview | null = null;
let pendingPhotoStart: { readonly tabId: string | null } | null = null;

export const currentBackdropReview = (): BackdropReview | null => activeBackdropReview;
export function requestPhotoBackdropStart(tabId: string | null = null): void { pendingPhotoStart = { tabId }; }
function takePhotoBackdropStart(): { readonly tabId: string | null } | null {
  const taken = pendingPhotoStart;
  pendingPhotoStart = null;
  return taken;
}

/** Has the screen show a cut-out that is being mended, or the photo as it is again. */
export function showCutoutMend(review: SubjectReview | null, shownRef: MutableRefObject<CutoutMendView | null>, renderer: Compositor | null, dirtyRef: Ports['dirtyRef']): void {
  const view = review && { mask: review.mend, backdrop: mendBackdrop(review.backdrop) }, { document } = useEditorStore.getState();
  shownRef.current = view && document && mendInFrame && view.backdrop !== 'tint' ? mendInFrame(view, document, renderer) : view;
  dirtyRef.current = true;
}

/** Select ▸ Replace Background: finds the subject, lets a person mend it, then puts a backdrop under it in one command. */
export function useBackgroundReplacement({
  backdropPreviewRef, canvasGeneration, compositorRef, dirtyRef, editIsActive, mend, selectSubject, showToast,
}: Ports) {
  const document = useEditorStore((state) => state.document);
  const [backdropReview, setBackdropReview] = useState<BackdropReview | null>(null);
  const cancelPendingFinderRef = useRef<(() => void) | null>(null);
  useEffect(() => () => { cancelPendingFinderRef.current?.(); cancelPendingFinderRef.current = null; }, []);

  const clearBackdropReview = useCallback(() => {
    backdropPreviewRef.current = null;
    pendingPhotoStart = null;
    setBackdropReview(null);
    dirtyRef.current = true;
  }, [backdropPreviewRef, dirtyRef]);
  const closeBackdropReview = useCallback(() => {
    cancelPendingFinderRef.current?.();
    cancelPendingFinderRef.current = null;
    clearBackdropReview();
  }, [clearBackdropReview]);
  useEffect(() => {
    if (backdropReview && (document !== backdropReview.source || useEditorStore.getState().resourceBridge !== backdropReview.bridge)) closeBackdropReview();
  }, [backdropReview, canvasGeneration, closeBackdropReview, document]);

  const choosing = backdropReview !== null;
  activeBackdropReview = backdropReview;
  useEffect(() => () => { activeBackdropReview = null; }, []);
  useEffect(() => {
    publishCutoutMending(choosing, 'backdrop');
    return () => publishCutoutMending(false, 'backdrop');
  }, [choosing]);

  // Worked out while the colors are being looked at, once the panel stands still, so that Keep does not wait for it.
  const readyEdges = backdropReview?.target.readyEdges;
  useEffect(() => {
    const later = readyEdges && setTimeout(() => { void readyEdges(); }, 400);
    return () => clearTimeout(later);
  }, [readyEdges]);

  const show = useCallback((review: BackdropReview, color: string | null) => {
    const { selection, source, target } = review;
    backdropPreviewRef.current = { source, spec: { layerId: target.layer.id, target, subjectSelection: selection, color } };
    dirtyRef.current = true;
  }, [backdropPreviewRef, dirtyRef]);

  const reviewBackdrop = useCallback((source: EditorDocument, target: PhotoMaskTarget, selection: Selection | null,
    { canClear = true, color = WHITE, doubt = null, ground = null, mend: mended = null, photoStart = null }: Partial<Pick<BackdropReview, 'canClear' | 'color' | 'doubt' | 'ground' | 'mend' | 'photoStart'>> = {}) => {
    // Returning from Mend Cut-Out with manual strokes supersedes any in-flight Download auto-rerun so hand edits are never wiped.
    if (mended?.canUndo) {
      cancelPendingFinderRef.current?.();
      cancelPendingFinderRef.current = null;
    }
    const present = () => {
      const { document: live, resourceBridge: bridge } = useEditorStore.getState();
      if (live !== source || !bridge) return;
      const review = { source, bridge, target, selection, doubt, mend: mended, color, ground, canClear, photoStart };
      show(review, photoStart ? null : color);
      setBackdropReview(review);
    };
    // On > 4 MP photos, let one frame paint between `findPhotoMaskTarget` readback and the 24 MP backdrop texture upload.
    if (selection && selection.width * selection.height > 4_000_000 && typeof requestAnimationFrame === 'function' && (typeof globalThis.document === 'undefined' || !globalThis.document.hidden)) {
      requestAnimationFrame(() => setTimeout(present, 0));
      return;
    }
    present();
  }, [show]);

  const previewBackdropColor = useCallback((color: string | null) => {
    if (!backdropReview) return;
    show(backdropReview, color);
    const asked = backdropPreviewRef.current;
    if (color !== null || backdropReview.selection) return;
    void import('@/ui/canvas/photoMask').then(({ showWithoutGround }) => showWithoutGround(backdropReview, compositorRef.current, backdropPreviewRef, asked)).then(() => { dirtyRef.current = true; }, () => undefined);
  }, [backdropPreviewRef, backdropReview, compositorRef, dirtyRef, show]);

  const receive = useCallback(async (color: string | null, photoStart: { readonly tabId: string | null } | null = null): Promise<ReviewedSubjectReceiver> => {
    const { findPhotoMaskTarget, mendInFrame: inFrame } = await import('@/ui/canvas/photoMask');
    mendInFrame = inFrame;
    return (source, selection, doubt, mended) => {
      const target = findPhotoMaskTarget(source, selection, compositorRef.current, showToast);
      if (target) reviewBackdrop(source, target, selection, { color, doubt, mend: mended, photoStart });
      return target !== null;
    };
  }, [compositorRef, reviewBackdrop, showToast]);

  /** The open photo, or null while another edit is under way or its full size is still loading, which is said. */
  const photoToCut = useCallback((): EditorDocument | null => {
    const { document: source } = useEditorStore.getState();
    if (!source || editIsActive() || hasPendingRasterCommit()) return null;
    const pending = fullResolutionBlockReason(source.id);
    if (pending) showToast(pending, 'info');
    return pending ? null : source;
  }, [editIsActive, showToast]);

  const openBackgroundReplacement = useCallback(async () => {
    // Consume photo-start intent atomically at entry so early exits or cancelled mends never leak it into later manual runs.
    const photoStart = takePhotoBackdropStart();
    const source = photoToCut();
    if (!source) return;
    try {
      const { backdropUnder, findCutOutPhoto } = await import('@/ui/canvas/photoMask');
      const accept = await receive(WHITE, photoStart);
      if (useEditorStore.getState().document !== source || editIsActive()) return;
      const cutOut = findCutOutPhoto(source, compositorRef.current, showToast);
      if (cutOut) {
        const ground = backdropUnder(source, cutOut.layer, compositorRef.current);
        reviewBackdrop(source, ground && !ground.layer.locked ? { ...cutOut, ground: ground.layer } : cutOut, null, {
          canClear: !ground?.layer.locked,
          color: ground?.color ?? WHITE,
          ground: ground?.fills ? ground.color : null,
          photoStart,
        });
      }
      if (cutOut !== undefined) return;
      if (source.selection?.bounds) accept(source, source.selection, null, null);
      else {
        cancelPendingFinderRef.current?.();
        cancelPendingFinderRef.current = null;
        let acceptCalled = false, accepted = false;
        let offerFinder: SubjectFinderOffer | null = null;
        const outcome = await selectSubject('subject', 'replace', true, {
          accept: (...args) => { acceptCalled = true; accepted = accept(...args); return accepted; },
          action: BACKGROUND_REPLACEMENT_COPY.continue,
          backdrop: WHITE,
          onFinderNeeded: (offer) => { offerFinder = offer; },
        });
        if (offerFinder && (!acceptCalled || accepted) && outcome.status === 'review') {
          cancelPendingFinderRef.current = (offerFinder as SubjectFinderOffer)(source, () => { clearBackdropReview(); void openBackgroundReplacement(); });
        }
      }
    } catch { showToast(BACKGROUND_REPLACEMENT_COPY.unavailable, 'error'); }
  }, [clearBackdropReview, compositorRef, editIsActive, photoToCut, receive, reviewBackdrop, selectSubject, showToast]);

  /** Layers ▸ Cut out subject: the same cut-out, kept at once and with nothing put behind it. */
  const cutOutSubject = useCallback(async (): Promise<boolean> => {
    const source = photoToCut(), { resourceBridge: bridge } = useEditorStore.getState();
    if (!source || !bridge) return false;
    cancelPendingFinderRef.current?.();
    cancelPendingFinderRef.current = null;
    const beforeTop = topUndoCommand();
    const found: Selection[] = [];
    let offerFinder: SubjectFinderOffer | null = null;
    try {
      const outcome = await selectSubject('subject', 'replace', false, {
        action: BACKGROUND_REPLACEMENT_COPY.cutOut,
        backdrop: null,
        accept: (_source, subject) => found.push(subject) > 0,
        onFinderNeeded: (offer) => { offerFinder = offer; },
      });
      const [subject] = found;
      if (!subject?.bounds) {
        if (outcome.status !== 'no-op') showToast(SUBJECT_SELECTION_COPY.noSubject, 'info');
        if (offerFinder && useEditorStore.getState().document === source) {
          cancelPendingFinderRef.current = (offerFinder as SubjectFinderOffer)(source, () => {
            if (topUndoCommand() === beforeTop && !editIsActive() && !hasPendingRasterCommit()) {
              void cutOutSubject();
            }
          });
        }
        return false;
      }
      const { findPhotoMaskTarget } = await import('@/ui/canvas/photoMask');
      const target = findPhotoMaskTarget(source, subject, compositorRef.current, showToast);
      if (!target) return false;
      await target.readyEdges?.();
      const kept = !editIsActive() && useEditorStore.getState().replaceLayerBackground(source, bridge, subject, null, target, BACKGROUND_REPLACEMENT_COPY.cutOut);
      showToast(kept ? 'Background hidden with a layer mask.' : SUBJECT_SELECTION_COPY.stale, 'info');
      if (kept && offerFinder) {
        const afterDoc = useEditorStore.getState().document, applied = topUndoCommand();
        if (afterDoc && applied && applied !== beforeTop) {
          cancelPendingFinderRef.current = (offerFinder as SubjectFinderOffer)(afterDoc, () => {
            const live = useEditorStore.getState();
            if (topUndoCommand() !== applied || editIsActive() || hasPendingRasterCommit()) return;
            live.undo();
            if (topUndoCommand() === beforeTop) void cutOutSubject();
          });
        }
      }
      return kept;
    } catch {
      showToast(SUBJECT_SELECTION_COPY.unavailable, 'error');
      return false;
    }
  }, [compositorRef, editIsActive, photoToCut, selectSubject, showToast]);

  // With the Move tool, a double-click on the plain ground under a cut-out opens its color.
  useEffect(() => {
    const press = (event: MouseEvent) => {
      const { activeTool, document: source, hubOpen, viewport } = useEditorStore.getState();
      const area = event.target instanceof HTMLCanvasElement || (event.target instanceof Element && event.target.id === WORKSPACE_ID)
        ? event.target.closest(`#${WORKSPACE_ID}`)?.getBoundingClientRect() : undefined;
      if (!area || !source || hubOpen || activeTool !== 'move' || event.defaultPrevented) return;
      const point = { x: (event.clientX - area.left - viewport.panX) / viewport.zoom, y: (event.clientY - area.top - viewport.panY) / viewport.zoom };
      const pressed = layersAtDocumentPoint(source, point, viewport.zoom)[0], cutOut = cutOutOn(source.layers, pressed);
      if (!cutOut) return;
      void import('@/ui/canvas/photoMask').then(({ groundUnder }) => {
        if (useEditorStore.getState().document === source && groundUnder(source, cutOut, compositorRef.current)) void openBackgroundReplacement();
      }).catch(() => showToast(BACKGROUND_REPLACEMENT_COPY.unavailable, 'error'));
    };
    window.addEventListener('dblclick', press);
    return () => window.removeEventListener('dblclick', press);
  }, [compositorRef, openBackgroundReplacement, showToast]);

  /** From the backdrop back to the photo, with the color still behind it; the panel leads here again. */
  const mendBackdropCutout = useCallback(async () => {
    const review = backdropReview;
    if (!review?.selection) return;
    const { doubt, mend: mended, selection, source, target } = review;
    const color = backdropPreviewRef.current?.spec.color ?? null;
    const mark = mended?.mark ?? 0;
    try {
      const accept = await receive(color);
      clearBackdropReview();
      await mend({
        ...(mended ? { mend: mended } : {}), found: selection, doubt, history: BACKGROUND_REPLACEMENT_COPY.history, action: BACKGROUND_REPLACEMENT_COPY.continue,
        backdrop: color, accept,
        back: () => {
          mended?.returnTo(mark);
          reviewBackdrop(source, target, selection, { color, mend: mended });
        },
      });
    } catch { showToast(BACKGROUND_REPLACEMENT_COPY.unavailable, 'error'); }
  }, [backdropPreviewRef, backdropReview, clearBackdropReview, mend, receive, reviewBackdrop, showToast]);

  const keepBackdrop = useCallback(async (): Promise<boolean | 'same'> => {
    if (!backdropReview || editIsActive()) return false;
    const { bridge, ground, selection, source, target } = backdropReview;
    // Nothing lies behind it as it is.
    if (!selection && !target.ground && backdropPreviewRef.current?.spec.color === null) return true;
    try {
      await target.readyEdges?.();
      // Kept is what shows now: while this waited, another color may have been picked, or the panel closed.
      const shown = backdropPreviewRef.current?.spec;
      if (!shown || shown.layerId !== target.layer.id || editIsActive()) return false;
      if (shown.color !== null && shown.color.toLowerCase() === ground) return 'same';
      return useEditorStore.getState().replaceLayerBackground(source, bridge, selection, shown.color, target);
    } catch { return false; }
  }, [backdropPreviewRef, backdropReview, editIsActive]);

  // Make Shop-Ready finds and mends its product the same way; its card asks for both through here.
  useEffect(() => registerShopReadyPort({
    editIsActive,
    find: async (question) => {
      let found: ShopReadyCutout | null = null;
      let offerFinder: SubjectFinderOffer | null = null;
      const { document: source } = useEditorStore.getState();
      await selectSubject('subject', 'replace', false, {
        action: BACKGROUND_REPLACEMENT_COPY.continue, backdrop: WHITE,
        accept: (from, selection, doubt) => { found = { source: from, selection, doubt }; return true; },
        refused: (doubt) => { if (source) found = { source, selection: null, doubt }; },
        ...(question ? { onFinderNeeded: (offer: SubjectFinderOffer) => { offerFinder = offer; } } : {}),
      });
      if (question && offerFinder && source && !question.signal.aborted) {
        question.signal.addEventListener('abort', (offerFinder as SubjectFinderOffer)(source, question.lookAgain), { once: true });
      }
      return found;
    },
    markDirty: () => { dirtyRef.current = true; },
    mend: ({ accept, action, back, backdrop = WHITE, doubt, found, history, mend: mended }) => mend({
      ...(mended ? { mend: mended } : {}), found, doubt, history, action, back, backdrop,
      accept: (_source, selection, _doubt, next) => { accept(selection, next); return true; },
    }),
    notify: showToast,
    renderer: () => compositorRef.current,
  }), [compositorRef, dirtyRef, editIsActive, mend, selectSubject, showToast]);

  return { backdropReview, closeBackdropReview, cutOutSubject, keepBackdrop, mendBackdropCutout, openBackgroundReplacement, previewBackdropColor };
}
