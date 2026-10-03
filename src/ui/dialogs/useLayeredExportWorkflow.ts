import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { LayeredExportAction, LayeredExportDetails, LayeredExportMode, LayeredExportResult } from '@/lib/project/layeredExportWorkflow';
import { errorMessage } from '@/lib/platform/errors';
import { LAYERED_EXPORT_DIALOG_COPY } from './layeredExportCopy';

export interface LayeredExportDialogRequest {
  readonly mode: LayeredExportMode;
  readonly fileName: string;
}
type Phase = 'editing' | 'preparing' | 'ready' | 'requesting' | 'finished' | 'failed';
interface WorkflowState {
  phase: Phase;
  details: LayeredExportDetails | null;
  result: LayeredExportResult | null;
  error: string | null;
}
interface Attempt {
  controller: AbortController;
  decision: ((decision: 'download' | 'discard') => void) | null;
  completion: Promise<void> | null;
}
const emptyState = (): WorkflowState => ({ phase: 'editing', details: null, result: null, error: null });

export function useLayeredExportWorkflow(request: LayeredExportDialogRequest | null, action: LayeredExportAction | null) {
  const [fileName, setFileName] = useState(request?.fileName ?? '');
  const [state, setState] = useState<WorkflowState>(emptyState);
  const requestRef = useRef(request);
  const attemptRef = useRef<Attempt | null>(null);
  const retire = useCallback(() => {
    const attempt = attemptRef.current;
    attemptRef.current = null;
    if (attempt) {
      attempt.controller.abort();
      attempt.decision?.('discard');
      attempt.decision = null;
    }
    return attempt?.completion;
  }, []);
  useLayoutEffect(() => {
    requestRef.current = request;
    retire();
    setFileName(request?.fileName ?? '');
    setState(emptyState());
    return () => {
      requestRef.current = null;
      retire();
    };
  }, [request, retire]);

  const prepare = () => {
    if (!request || requestRef.current !== request || state.phase === 'preparing' || state.phase === 'requesting') return;
    if (!fileName.trim()) {
      setState({ ...emptyState(), phase: 'failed', error: LAYERED_EXPORT_DIALOG_COPY.invalidName });
      return;
    }
    const previous = retire();
    const attempt: Attempt = { controller: new AbortController(), decision: null, completion: null };
    attemptRef.current = attempt;
    const current = () => requestRef.current === request && attemptRef.current === attempt && !attempt.controller.signal.aborted;
    setState({ ...emptyState(), phase: 'preparing' });
    const run = async () => {
      // The previous native attempt releases its single held Blob before a new capture begins.
      if (previous) await previous;
      if (!current()) return;
      if (!action) {
        setState({ ...emptyState(), phase: 'failed', error: LAYERED_EXPORT_DIALOG_COPY.unavailable });
        return;
      }
      try {
        const result = await action(fileName, {
          signal: attempt.controller.signal,
          reviewPrepared: (details) => {
            if (!current()) return Promise.resolve<'download' | 'discard'>('discard');
            return new Promise<'download' | 'discard'>((resolve) => {
              attempt.decision = resolve;
              setState({ phase: 'ready', details, result: null, error: null });
            });
          },
        });
        if (!current()) return;
        setState({ phase: result.status === 'not-requested' ? 'failed' : 'finished',
          details: 'details' in result ? result.details : null, result,
          error: result.status === 'not-requested' ? result.reason : null });
      } catch (error) {
        if (current()) setState({ ...emptyState(), phase: 'failed', error: errorMessage(error, LAYERED_EXPORT_DIALOG_COPY.failed) });
      } finally {
        attempt.decision = null;
      }
    };
    attempt.completion = run();
  };
  const download = () => {
    const attempt = attemptRef.current;
    if (!request || requestRef.current !== request || !attempt?.decision || attempt.controller.signal.aborted) return;
    const resolve = attempt.decision;
    attempt.decision = null;
    setState(current => ({ ...current, phase: 'requesting' }));
    resolve('download');
  };
  return { fileName, setFileName, state, prepare, download, retire };
}
