import { useCallback, useEffect, useRef, useState } from 'react';

import type { RecordedRasterV1 } from '@/lib/automation/recorded/recordedAnnotatedImage';
import { currentHistoryIndex } from '@/state/history';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { recordedFromHistoryV1, type RecordedFromHistoryResultV1 } from '@/lib/automation/recorded/recordedFromHistory';
import type { RecordedStepContextsV1 } from '@/lib/automation/recorded/recordedGeneralize';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { endHistoryRecording, historyRecordingStart, keepHistoryRecording, useHistoryRecordingStore, type HistoryRecordingSession } from '@/ui/panels/HistoryPanelRecording';

import { RecordedAutomationSheet } from './RecordedAutomationSheet';
import { observeRecordedTransitionV1, recordedContextsOfV1, setRecordedStepAtlasV1, startRecordedContextCaptureV1 } from './recordedContextCapture';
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
  // The recorded photo as last seen: Stop works from another photo, and a closed one still gives its steps.
  const last = useRef<{ document: Document; undoStack: readonly Command[] } | null>(null);
  const isDone = sheet !== null;

  // Each state the recording passes through is the before-document of the next step: read its pixels once, on
  // device, into that step's role atlas. The first one is also the picture the ask card may mark up.
  useEffect(() => {
    if (isDone || !actions) return undefined;
    const state = useEditorStore.getState();
    const document = state.document;
    if (!document || document.id !== session.documentId) return undefined;
    const controller = new AbortController();
    const revision = document.revision;
    void actions.captureHistoryThumbnail({ entryIndex: currentHistoryIndex(state.history), signal: controller.signal })
      .then((shot) => (shot ? pixelsOfDataUrl(shot.dataUrl) : null))
      .then(async (pixels) => {
        if (!pixels || controller.signal.aborted) return;
        // The detector Try on and the run use (rec-bgrecord): a light-grey or beige backdrop is the background to a
        // recorded step too, so Select Background there records "the background", not the whole canvas.
        const { recordedRoleAtlasV1 } = await import('@/lib/automation/recorded/recordedBackdrop');
        if (controller.signal.aborted) return;
        const atlas = await recordedRoleAtlasV1(pixels);
        // The plain detector is async and heavier: a recording that moved on meanwhile keeps no stale atlas.
        if (controller.signal.aborted) return;
        setRecordedStepAtlasV1(capture, document.id, revision, atlas);
        if (!firstRaster.current) firstRaster.current = pixels;
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [actions, capture, isDone, session.documentId, undoStack]);

  useEffect(() => {
    // Only this photo's own states are compared: a visit to another photo is no change to the recording.
    const see = ({ document, history: { undoStack: now } }: ReturnType<typeof useEditorStore.getState>) => {
      if (document?.id !== session.documentId) return;
      const before = last.current;
      last.current = { document, undoStack: now };
      if (!before || before.undoStack === now) return;
      observeRecordedTransitionV1(
        capture,
        { document: before.document, length: before.undoStack.length, entries: before.undoStack },
        { document, length: now.length, entries: now },
      );
    };
    see(useEditorStore.getState());
    return useEditorStore.subscribe(see);
  }, [capture, session.documentId]);

  /** The steps so far; null when there are none. */
  const made = useCallback(() => {
    if (!last.current) return null;
    const { document, undoStack: stack } = last.current;
    const startIndex = historyRecordingStart(session, stack);
    return startIndex === stack.length ? null
      : recordedFromHistoryV1(stack, { startIndex, endIndex: stack.length - 1 }, recordedContextsOfV1(capture), { document });
  }, [capture, session]);
  const show = useCallback((notice: string | null) => {
    const recorded = made();
    if (recorded) setSheet({ documentId: session.documentId, recorded, contexts: recorded.contexts, raster: firstRaster.current, notice });
    return recorded !== null;
  }, [made, session.documentId]);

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
    const keep = () => { const recorded = made(); if (recorded) writeEndedRecordingV1(session.documentId, recorded); };
    // A page the browser kept whole goes on recording.
    const forget = (event: PageTransitionEvent) => { if (event.persisted) forgetEndedRecordingV1(); };
    window.addEventListener('pagehide', keep);
    window.addEventListener('pageshow', forget);
    return () => { window.removeEventListener('pagehide', keep); window.removeEventListener('pageshow', forget); };
  }, [isDone, made, session.documentId]);

  return sheet ? (
    <RecordedAutomationSheet contexts={sheet.contexts} documentId={sheet.documentId} initialSteps={sheet.recorded.steps} notice={sheet.notice}
      onClose={endHistoryRecording} raster={sheet.raster} truncated={sheet.recorded.truncated} unrecorded={sheet.recorded.unrecorded} />
  ) : null;
}
