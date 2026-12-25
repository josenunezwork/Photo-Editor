import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { LayeredExportAction, LayeredExportDetails, LayeredExportMode, LayeredExportResult } from '@/lib/project/layeredExportWorkflow';
import { LAYERED_EXPORT_DIALOG_COPY } from './layeredExportCopy';
import { captureLayeredExportReportReference } from './layeredExportReportReference';

export interface LayeredExportDialogRequest {
  readonly mode: LayeredExportMode;
  readonly fileName: string;
}
type Phase = 'editing' | 'preparing' | 'ready' | 'releasing' | 'requesting' | 'finished' | 'failed';
interface WorkflowState {
  phase: Phase;
  details: LayeredExportDetails | null;
  result: LayeredExportResult | null;
  error: string | null;
}
interface ReferenceState {
  details: LayeredExportDetails | null;
  message: string | null;
}
type ExportActions = Readonly<Record<LayeredExportMode, LayeredExportAction | null>>;
interface Attempt {
  controller: AbortController;
  decision: ((decision: 'download' | 'discard') => void) | null;
  completion: Promise<void> | null;
}
const emptyState = (): WorkflowState => ({ phase: 'editing', details: null, result: null, error: null });

export function useLayeredExportWorkflow(request: LayeredExportDialogRequest | null, actions: ExportActions) {
  const [fileName, setFileName] = useState(request?.fileName ?? '');
  const [mode, setMode] = useState<LayeredExportMode>(request?.mode ?? 'openraster');
  const [selectedLayersOnly, setSelectedLayersOnly] = useState(false);
  const [state, setState] = useState<WorkflowState>(emptyState);
  const [reference, setReference] = useState<ReferenceState>({ details: null, message: null });
  const stateRef = useRef(state);
  const requestRef = useRef(request);
  const attemptRef = useRef<Attempt | null>(null);
  // Retirement clears presentation ownership; native settlement still gates the next capture.
  const releaseRef = useRef<Promise<void> | null>(null);
  const publish = useCallback((next: WorkflowState) => {
    stateRef.current = next;
    setState(next);
    setReference(previous => previous.message === null ? previous : { ...previous, message: null });
  }, []);
  const retire = useCallback(() => {
    const attempt = attemptRef.current;
    attemptRef.current = null;
    if (attempt) {
      attempt.controller.abort();
      attempt.decision?.('discard');
      attempt.decision = null;
    }
    return releaseRef.current;
  }, []);
  useLayoutEffect(() => {
    requestRef.current = request;
    retire();
    setFileName(request?.fileName ?? '');
    setMode(request?.mode ?? 'openraster');
    setSelectedLayersOnly(false);
    publish(emptyState());
    setReference({ details: null, message: null });
    return () => {
      requestRef.current = null;
      retire();
    };
  }, [request, retire, publish]);

  const prepare = () => {
    if (!request || requestRef.current !== request
      || (stateRef.current.phase !== 'editing' && stateRef.current.phase !== 'failed')) return;
    if (!fileName.trim()) {
      publish({ ...emptyState(), phase: 'failed', error: LAYERED_EXPORT_DIALOG_COPY.invalidName });
      return;
    }
    const submitted = { mode, fileName, selectedLayersOnly: mode === 'svg' && selectedLayersOnly };
    const action = actions[submitted.mode];
    const previous = releaseRef.current;
    const attempt: Attempt = { controller: new AbortController(), decision: null, completion: null };
    attemptRef.current = attempt;
    const current = () => requestRef.current === request && attemptRef.current === attempt && !attempt.controller.signal.aborted;
    publish({ ...emptyState(), phase: 'preparing' });
    const run = async () => {
      try {
        // Yield even without a predecessor so completion ownership is installed before native work.
        await previous;
        if (!current()) return;
        if (!action) {
          publish({ ...emptyState(), phase: 'failed', error: LAYERED_EXPORT_DIALOG_COPY.unavailable });
          return;
        }
        const result = await action(submitted.fileName, {
          signal: attempt.controller.signal,
          selectedLayersOnly: submitted.selectedLayersOnly,
          reviewPrepared: (details) => {
            if (!current()) return Promise.resolve<'download' | 'discard'>('discard');
            return new Promise<'download' | 'discard'>((resolve) => {
              attempt.decision = resolve;
              publish({ phase: 'ready', details, result: null, error: null });
            });
          },
        });
        if (!current()) return;
        publish({ phase: result.status === 'not-requested' ? 'failed' : 'finished',
          details: 'details' in result ? result.details : null, result,
          error: result.status === 'not-requested' ? result.reason : null });
      } catch {
        if (current()) publish({ ...emptyState(), phase: 'failed', error: LAYERED_EXPORT_DIALOG_COPY.failed });
      } finally {
        attempt.decision = null;
        if (attemptRef.current === attempt) attemptRef.current = null;
        if (releaseRef.current === attempt.completion) releaseRef.current = null;
      }
    };
    attempt.completion = run();
    releaseRef.current = attempt.completion;
  };
  const changeSettings = async () => {
    if (!request || requestRef.current !== request || stateRef.current.phase !== 'ready') return;
    const releasing: WorkflowState = { ...emptyState(), phase: 'releasing' };
    publish(releasing);
    await retire();
    if (requestRef.current === request && stateRef.current === releasing) {
      publish({ ...emptyState(), result: { status: 'discarded' } });
    }
  };
  const download = () => {
    const attempt = attemptRef.current;
    if (!request || requestRef.current !== request || stateRef.current.phase !== 'ready'
      || !attempt?.decision || attempt.controller.signal.aborted) return;
    const resolve = attempt.decision;
    attempt.decision = null;
    publish({ ...stateRef.current, phase: 'requesting' });
    resolve('download');
  };
  const keepReference = () => {
    if (!request || requestRef.current !== request || stateRef.current.phase !== 'ready'
      || !stateRef.current.details) return;
    const captured = captureLayeredExportReportReference(stateRef.current.details);
    setReference(previous => captured
      ? { details: captured, message: previous.details ? LAYERED_EXPORT_DIALOG_COPY.referenceReplaced : LAYERED_EXPORT_DIALOG_COPY.referenceKept }
      : { ...previous, message: LAYERED_EXPORT_DIALOG_COPY.referenceTooLarge });
  };
  const clearReference = () => {
    if (!request || requestRef.current !== request) return;
    setReference(previous => previous.details ? { details: null, message: LAYERED_EXPORT_DIALOG_COPY.referenceCleared } : previous);
  };
  const dismiss = () => {
    requestRef.current = null;
    retire();
    setReference({ details: null, message: null });
  };
  return { fileName, setFileName, mode, setMode, selectedLayersOnly, setSelectedLayersOnly, state, reference, prepare, changeSettings, download, keepReference, clearReference, dismiss };
}
