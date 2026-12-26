import { useCallback, useEffect, useRef, useState } from 'react';

import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { recordedPixelDigestV1, type RecordedRasterV1 } from '@/lib/automation/recorded/recordedAnnotatedImage';
import { currentHistoryIndex } from '@/state/history';
import { useCanvasActions, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { isRecordedPictureV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { recordedFromHistoryV1, type RecordedFromHistoryResultV1 } from '@/lib/automation/recorded/recordedFromHistory';
import type { RecordedStepContextsV1 } from '@/lib/automation/recorded/recordedGeneralize';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { endHistoryRecording, historyRecordingStart, keepHistoryRecording, useHistoryRecordingStore, type HistoryRecordingSession } from '@/state/historyRecordingStore';

import { RecordedAutomationSheet } from './RecordedAutomationSheet';
import {
  observeRecordedChangeV1, observeRecordedTransitionV1, recordedBarePhotoV1, recordedContextsOfV1, recordedTextPhotosV1, setRecordedStepAtlasV1,
  standingRecordedCaptureV1, startRecordedContextCaptureV1, type RecordedContextCaptureV1,
} from './recordedContextCapture';
import { recordedHandsV1, type RecordedHandsV1 } from './recordedHandWork';
import { recordedLooksLeftV1 } from './recordedLooksLeft';
import { RecordedPicturesV1 } from './recordedPictures';
import { RECORDED_SHEET_COPY } from './recordedSheetModel';
import { forgetEndedRecordingV1, readEndedRecordingV1, writeEndedRecordingV1 } from './endedRecording';

type Session = HistoryRecordingSession;

export interface RecordedAutomationHostProps {
  /** The running recording; null shows the steps a reload left behind. */
  readonly session: Session | null;
  readonly onEndedShown: () => void;
}

interface SheetContent {
  readonly documentId: string;
  readonly recorded: Pick<RecordedFromHistoryResultV1, 'steps' | 'truncated' | 'unrecorded'>;
  readonly contexts: RecordedStepContextsV1;
  readonly raster: RecordedRasterV1 | null;
  /** Why the recording ended, when Stop did not end it. */
  readonly notice: string | null;
}

/** A thumbnail data URL as RGBA pixels; null when the browser cannot decode it. */
async function pixelsOfDataUrl(dataUrl: string): Promise<RecordedRasterV1 | null> {
  try {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    if (!context || canvas.width < 1 || canvas.height < 1) return null;
    context.drawImage(image, 0, 0);
    return { width: canvas.width, height: canvas.height, data: new Uint8Array(context.getImageData(0, 0, canvas.width, canvas.height).data.buffer) };
  } catch {
    return null;
  }
}

/** How long the recording's tab may show another photo before that photo counts as opened in its place. */
const REPLACED_AFTER_MS = 800;
/** The product is found on a picture this large where a run finds it on the photo itself. */
const PRODUCT_LONG_EDGE = 1024;
/** Stop waits no longer than this for it; the words then keep their place in the frame. */
const PRODUCT_WAIT_MS = 4000;

/** A recording as it stood at one moment. */
interface StandingRecording {
  readonly capture: RecordedContextCaptureV1;
  /** What was put on the photo by hand. */
  readonly hands: () => RecordedHandsV1;
  readonly steps: () => RecordedFromHistoryResultV1;
}

const putOnIds = ({ layers }: RecordedHandsV1): ReadonlySet<string> => new Set(layers.map(({ id }) => id));

/**
 * Finds the product on the photo that each recorded text lies on, as a run finds it: a look moves or hides it, and words
 * pass for a part of it, so on the bare photo. That is drawn when the text is added and after each crop, because the
 * photo may be closed by the time the recording stops, and searched when it does.
 */
function useTextProducts() {
  const [pictures] = useState(() => new Map<string, Promise<RecordedRasterV1 | null>>());
  const draw = useCallback((document: Document, putOn: ReadonlySet<string>, drawPhotoVersions: NonNullable<CanvasActions['drawPhotoVersions']>) => {
    const bare = recordedBarePhotoV1(document, putOn);
    if (bare.document.layers.length === 0 || pictures.has(bare.key)) return;
    pictures.set(bare.key, drawPhotoVersions([document, bare.document], PRODUCT_LONG_EDGE).then((drawn) => drawn?.[1] ?? null, () => null));
  }, [pictures]);
  const find = useCallback(async ({ capture, hands: handsNow, steps }: StandingRecording) => {
    const hands = handsNow(), indexes = [...hands.steps.values()].flat().filter(({ placed }) => !isRecordedPictureV1(placed)).map(({ historyIndex }) => historyIndex);
    const texts = recordedTextPhotosV1(capture, new Set(indexes), putOnIds(hands));
    if (texts.length === 0) return;
    const [{ recordedRoleAtlasV1 }, { recordedAdmitSubjectV1, recordedAdmittedAtlasV1 }] = await Promise.all([
      import('@/lib/automation/recorded/recordedBackdrop'), import('@/lib/automation/recorded/recordedRoleAtlas')]);
    for (const key of new Set(texts.map((text) => text.key))) {
      const picture = await pictures.get(key);
      if (!picture) continue;
      const here = texts.filter((text) => text.key === key);
      const set = (atlas: PartAtlas) => { for (const { revision } of here) setRecordedStepAtlasV1(capture, capture.documentId, revision, atlas); };
      const atlas = await recordedRoleAtlasV1(picture);
      set(atlas);
      const isBesideProduct = steps().steps.some(({ binding, from }) => binding.kind === 'anchor' && binding.of !== 'canvas'
        && here.some(({ index }) => index === from.historyIndex));
      // A run leaves out a product whose outline it does not trust, so words are not left to that one either.
      if (isBesideProduct) set(recordedAdmittedAtlasV1(atlas, await recordedAdmitSubjectV1(picture, await recordedPixelDigestV1(picture.width, picture.height, picture.data))));
    }
  }, [pictures]);
  return { draw, find };
}

/** The steps a reload left behind. */
function EndedRecording({ onEndedShown }: Pick<RecordedAutomationHostProps, 'onEndedShown'>) {
  const [kept] = useState(readEndedRecordingV1);
  useEffect(() => { forgetEndedRecordingV1(); if (!kept) onEndedShown(); }, [kept, onEndedShown]);
  if (!kept) return null;
  return <RecordedAutomationSheet contexts={new Map()} documentId={kept.documentId} initialSteps={kept.steps} notice={RECORDED_SHEET_COPY.endedByReload}
    onClose={onEndedShown} truncated={kept.truncated} unrecorded={kept.unrecorded} />;
}

/** Follows a running recording and, when it ends, shows its steps. It draws nothing while it runs: History and the photo's tab do. */
export default function RecordedAutomationHost({ onEndedShown, session }: RecordedAutomationHostProps) {
  return session ? <LiveRecording key={session.documentId} session={session} /> : <EndedRecording onEndedShown={onEndedShown} />;
}

function LiveRecording({ session }: { session: Session }) {
  const undoStack = useEditorStore((state) => state.history.undoStack);
  const stopAsked = useHistoryRecordingStore((state) => state.stopAsked);
  const tabId = useHistoryRecordingStore((state) => state.tabId);
  const [sheet, setSheet] = useState<SheetContent | null>(null);
  const [capture] = useState(() => {
    const { undoStack: now } = useEditorStore.getState().history;
    return startRecordedContextCaptureV1(session.documentId, now.slice(0, historyRecordingStart(session, now)));
  });
  const actions = useCanvasActions();
  const firstRaster = useRef<RecordedRasterV1 | null>(null);
  // The recorded photo as last seen: Stop works from another photo, and a closed one still gives its steps. `settled` is
  // the photo as it was when a command was last added or taken away.
  const last = useRef<{ document: Document; settled: Document; undoStack: readonly Command[] } | null>(null);
  const isDone = sheet !== null;
  const { draw: drawBarePhoto, find: findTextProducts } = useTextProducts();
  const [pictures] = useState(() => new RecordedPicturesV1());
  /** Keeps the pixels of the pictures that lie on the photo while it is open. */
  const keepPictures = useCallback(({ layers }: RecordedHandsV1, again = false) => {
    const { document, resourceBridge } = useEditorStore.getState(), read = resourceBridge?.readLayerPixels;
    if (document?.id === session.documentId && read) for (const layer of layers) if (!layer.text) pictures.keep(layer, read, again);
  }, [pictures, session.documentId]);

  // Each state the recording passes through is the before-document of the next step: read its pixels once, on
  // device, into that step's role atlas. The first one is also the picture the ask card may mark up.
  useEffect(() => {
    if (isDone || !actions) return undefined;
    const state = useEditorStore.getState();
    const document = state.document;
    if (!document || document.id !== session.documentId) return undefined;
    const controller = new AbortController();
    const revision = document.revision, { undoStack: entries } = state.history;
    const hands = recordedHandsV1(entries, { startIndex: historyRecordingStart(session, entries), endIndex: entries.length - 1 }, capture.changes, document, () => null);
    keepPictures(hands, hands.drawn.has(entries.length - 1));
    // Words and logos pass for a part of the product: the photo is read without them.
    const isPutOn = hands.said.has(entries.length - 1) || hands.left.has(entries.length - 1);
    if (actions.drawPhotoVersions && hands.layers.some(({ text }) => text)) drawBarePhoto(document, putOnIds(hands), actions.drawPhotoVersions);
    void actions.captureHistoryThumbnail({ entryIndex: currentHistoryIndex(state.history), signal: controller.signal })
      .then((shot) => (shot ? pixelsOfDataUrl(shot.dataUrl) : null))
      .then(async (pixels) => {
        if (!pixels || controller.signal.aborted) return;
        firstRaster.current ??= pixels;
        if (isPutOn) return;
        // The detector Try on and the run use (rec-bgrecord): a light-grey or beige backdrop is the background to a
        // recorded step too, so Select Background there records "the background", not the whole canvas.
        const { recordedRoleAtlasV1 } = await import('@/lib/automation/recorded/recordedBackdrop');
        if (controller.signal.aborted) return;
        const atlas = await recordedRoleAtlasV1(pixels);
        // The plain detector is async and heavier: a recording that moved on meanwhile keeps no stale atlas.
        if (controller.signal.aborted) return;
        setRecordedStepAtlasV1(capture, document.id, revision, atlas);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [actions, capture, drawBarePhoto, isDone, keepPictures, session, undoStack]);

  useEffect(() => {
    // Only this photo's own states are compared: a visit to another photo is no change to the recording.
    const see = ({ document, history: { undoStack: now } }: ReturnType<typeof useEditorStore.getState>) => {
      if (document?.id !== session.documentId) return;
      const before = last.current;
      if (!before || before.undoStack === now) {
        last.current = { document, settled: before?.settled ?? document, undoStack: now };
        return;
      }
      last.current = { document, settled: document, undoStack: now };
      observeRecordedChangeV1(capture, { entries: before.undoStack, settled: before.settled }, { entries: now, document });
      observeRecordedTransitionV1(
        capture,
        { document: before.document, length: before.undoStack.length, entries: before.undoStack },
        { document, length: now.length, entries: now },
      );
    };
    see(useEditorStore.getState());
    return useEditorStore.subscribe(see);
  }, [capture, session.documentId]);

  /** The recording as it stands now, whatever is done to the photo next; null when it has no steps. */
  const standing = useCallback((): StandingRecording | null => {
    if (!last.current) return null;
    const { document, undoStack: entries } = last.current;
    const range = { startIndex: historyRecordingStart(session, entries), endIndex: entries.length - 1 };
    if (range.startIndex === entries.length) return null;
    const kept = standingRecordedCaptureV1(capture, entries.length, document);
    const hands = () => recordedHandsV1(entries, range, capture.changes, document, pictures.of);
    const steps = () => {
      const handWork = hands(), looks = recordedLooksLeftV1(entries, range, capture.changes, document, handWork);
      return recordedFromHistoryV1(entries, range, recordedContextsOfV1(kept), { document, handWork, ...(looks ? { looks } : {}) });
    };
    return { capture: kept, hands, steps };
  }, [capture, pictures, session]);
  const isEnding = useRef(false);
  /** Shows the steps, once the products beside their texts are found. False when there are none. */
  const show = useCallback((notice: string | null) => {
    if (isEnding.current) return true;
    const recording = standing();
    if (!recording) return false;
    isEnding.current = true;
    keepPictures(recording.hands(), true);
    const waited = new Promise<void>((resolve) => { setTimeout(resolve, PRODUCT_WAIT_MS); });
    const found = findTextProducts(recording).catch(() => undefined);
    void Promise.race([Promise.all([found, pictures.ready()]), waited]).catch(() => undefined).then(() => {
      const recorded = recording.steps();
      setSheet({ documentId: session.documentId, recorded, contexts: recorded.contexts, raster: firstRaster.current, notice });
    });
    return true;
  }, [findTextProducts, keepPictures, pictures, session.documentId, standing]);

  useEffect(() => {
    if (!stopAsked || isDone || show(null)) return;
    keepHistoryRecording();
    actions?.showToast(RECORDED_SHEET_COPY.nothingRecorded, 'refused');
  }, [actions, isDone, show, stopAsked]);

  // The photo was closed, or another one was opened in its tab: its steps are shown instead of dropped.
  const isTabGone = tabId !== null && actions !== null && !actions.documentTabs.some((tab) => tab.id === tabId);
  const isReplaced = useEditorStore((state) => state.document?.id !== session.documentId) && tabId !== null && actions?.activeDocumentTabId === tabId;
  useEffect(() => {
    if (isDone || !(isTabGone || isReplaced)) return undefined;
    const timer = setTimeout(() => { if (!show(RECORDED_SHEET_COPY.endedByClose)) endHistoryRecording(); }, REPLACED_AFTER_MS);
    return () => clearTimeout(timer);
  }, [isDone, isReplaced, isTabGone, show]);

  useEffect(() => {
    if (isDone) return undefined;
    const keep = () => { const recorded = standing()?.steps(); if (recorded) writeEndedRecordingV1(session.documentId, recorded); };
    // A page the browser kept whole goes on recording.
    const forget = (event: PageTransitionEvent) => { if (event.persisted) forgetEndedRecordingV1(); };
    window.addEventListener('pagehide', keep);
    window.addEventListener('pageshow', forget);
    return () => { window.removeEventListener('pagehide', keep); window.removeEventListener('pageshow', forget); };
  }, [isDone, session.documentId, standing]);

  return sheet ? (
    <RecordedAutomationSheet contexts={sheet.contexts} documentId={sheet.documentId} initialSteps={sheet.recorded.steps} notice={sheet.notice}
      onClose={endHistoryRecording} raster={sheet.raster} truncated={sheet.recorded.truncated} unrecorded={sheet.recorded.unrecorded} />
  ) : null;
}
