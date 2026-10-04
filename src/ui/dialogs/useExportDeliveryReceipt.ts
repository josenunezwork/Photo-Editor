import { useCallback, useLayoutEffect, useState } from 'react';
import { projectExportDeliveryReceipt, type ExportDeliveryReceipt } from './exportDeliveryReceiptModel';
import type { ExportRunRecord } from './exportWorkspaceModel';

/** One session-local metadata slot survives dialog visits, never native recovery or resource ownership. */
export function useExportDeliveryReceipt(liveRun: ExportRunRecord | null) {
  const [receipt, setReceipt] = useState<ExportDeliveryReceipt | null>(null);
  const publish = useCallback((run: ExportRunRecord) => {
    const next = projectExportDeliveryReceipt(run);
    if (next) setReceipt(next);
  }, []);
  const clear = useCallback(() => setReceipt(null), []);
  // Committed live recovery choices update metadata only; progress records cannot publish history.
  useLayoutEffect(() => {
    if (liveRun && liveRun.outcome !== 'running' && liveRun.files.some((file) => file.decision !== null)) publish(liveRun);
  }, [liveRun, publish]);
  return { receipt, publish, clear };
}
