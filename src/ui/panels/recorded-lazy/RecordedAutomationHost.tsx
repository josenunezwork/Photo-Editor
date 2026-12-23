import { useEffect, useRef, useState } from 'react';

import type { RecordedRasterV1 } from '@/lib/automation/recorded/recordedAnnotatedImage';
import { currentHistoryIndex } from '@/state/history';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { recordedFromHistoryV1, type RecordedFromHistoryResultV1 } from '@/lib/automation/recorded/recordedFromHistory';
import type { RecordedStepContextsV1 } from '@/lib/automation/recorded/recordedGeneralize';
import { useEditorStore } from '@/state/editorStore';

import { RecordedAutomationSheet } from './RecordedAutomationSheet';
import { observeRecordedTransitionV1, recordedContextsOfV1, setRecordedStepAtlasV1, startRecordedContextCaptureV1 } from './recordedContextCapture';
import {
  RECORDED_SHEET_COPY,
  recordedSessionStatusV1,
  recordingStepsLabelV1,
  recordingStepsShortV1,
  stopRecordedSessionV1,
  type RecordedSessionV1,
  type RecordedStopRefusalV1,
} from './recordedSheetModel';

export interface RecordedAutomationHostProps {
  readonly session: RecordedSessionV1;
  readonly onEnd: () => void;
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

const BUTTON_CLASS = 'btn btn-quiet focus-ring mo-press shrink-0 whitespace-nowrap rounded border border-transparent bg-button-fill px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-button-fill-hover';

/** The recording bar (red dot, step count, Stop) and, after Stop, the Automation sheet. */
export default function RecordedAutomationHost({ session, onEnd }: RecordedAutomationHostProps) {
  const documentId = useEditorStore((state) => state.document?.id ?? null);
  const undoStack = useEditorStore((state) => state.history.undoStack);
  // The whole result: the steps, and the changes that could not be recorded (and whether the list was cut), so none vanish unsaid.
  const [recorded, setRecorded] = useState<RecordedFromHistoryResultV1 | null>(null);
  const steps = recorded?.steps ?? null;
  const [contexts, setContexts] = useState<RecordedStepContextsV1>(() => new Map());
  const [refusal, setRefusal] = useState<RecordedStopRefusalV1 | null>(null);
  const [capture] = useState(() => startRecordedContextCaptureV1(session.documentId, useEditorStore.getState().history.undoStack.slice(0, session.startIndex)));
  const actions = useCanvasActions();
  const [raster, setRaster] = useState<RecordedRasterV1 | null>(null);
  const firstRaster = useRef<RecordedRasterV1 | null>(null);

  // Each state the recording passes through is the before-document of the next step: read its pixels once, on
  // device, into that step's role atlas. The first one is also the picture the ask card may mark up.
  useEffect(() => {
    if (steps || !actions) return undefined;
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
  }, [actions, capture, session.documentId, steps, undoStack]);

  useEffect(() => useEditorStore.subscribe((state, previous) => {
    if (state.history.undoStack === previous.history.undoStack) return;
    observeRecordedTransitionV1(
      capture,
      { document: previous.document, length: previous.history.undoStack.length, entries: previous.history.undoStack },
      { document: state.document, length: state.history.undoStack.length, entries: state.history.undoStack },
    );
  }), [capture]);

  if (recorded) {
    return (
      <RecordedAutomationSheet
        contexts={contexts}
        documentId={session.documentId}
        initialSteps={recorded.steps}
        onClose={onEnd}
        raster={raster}
        truncated={recorded.truncated}
        unrecorded={recorded.unrecorded}
      />
    );
  }

  const status = recordedSessionStatusV1(session, documentId, undoStack);
  const reason = refusal ?? (status.ok ? null : status.reason);
  if (reason) {
    return (
      <div className="flex min-w-0 flex-1 items-center gap-1 whitespace-nowrap" role="status">
        <span className="min-w-0 truncate whitespace-nowrap text-[11px] text-secondary" title={RECORDED_SHEET_COPY[reason]}>
          <span aria-hidden="true">{RECORDED_SHEET_COPY.stoppedShort[reason]}</span>
          <span className="sr-only">{RECORDED_SHEET_COPY[reason]}</span>
        </span>
        <button className={BUTTON_CLASS} onClick={onEnd} type="button">{RECORDED_SHEET_COPY.close}</button>
      </div>
    );
  }

  const stop = () => {
    const live = useEditorStore.getState();
    const result = stopRecordedSessionV1(session, live.document?.id ?? null, live.history.undoStack);
    if (!result.ok) {
      setRefusal(result.reason);
      return;
    }
    const captured = recordedContextsOfV1(capture);
    setRaster(firstRaster.current);
    const made = recordedFromHistoryV1(live.history.undoStack, result.range, captured, live.document ? { document: live.document } : {});
    setContexts(made.contexts);
    setRecorded(made);
  };

  return (
    <div className="flex min-w-0 flex-1 items-center gap-1 whitespace-nowrap" role="status">
      <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-danger-action" />
      <span className="min-w-0 truncate text-[11px] text-primary" data-recording-label="" title={recordingStepsLabelV1(status.ok ? status.count : 0)}>
        <span aria-hidden="true">{recordingStepsShortV1(status.ok ? status.count : 0)}</span>
        <span className="sr-only">{recordingStepsLabelV1(status.ok ? status.count : 0)}</span>
      </span>
      <button className={BUTTON_CLASS} onClick={stop} type="button">{RECORDED_SHEET_COPY.stop}</button>
      <button aria-label={RECORDED_SHEET_COPY.cancel} className={BUTTON_CLASS} onClick={onEnd} title={RECORDED_SHEET_COPY.cancel} type="button">{RECORDED_SHEET_COPY.cancelShort}</button>
    </div>
  );
}
