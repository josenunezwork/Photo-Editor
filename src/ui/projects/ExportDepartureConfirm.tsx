import { useEffect, useRef, useState } from 'react';
import { Square } from 'lucide-react';
import { ConfirmDialog } from '@/ui/primitives';
import type { DialogFact } from '@/ui/primitives/dialogParts';
import { registerExportDepartureGuard } from './exportDepartureGuard';
import { PROJECT_BATCH_EXPORT_COPY } from './projectBatchExportCopy';

interface ExportDepartureConfirmProps {
  /** True only while an export is actually running (not stopping or settled). */
  running: boolean;
  /** Stops the running export through the workflow's own cancellation path. */
  onStop: () => void;
}

/** What leaving does to the running export, as the confirmation's rows. */
const DEPARTURE_FACTS: readonly DialogFact[] = [
  { label: 'The export stops', tone: 'warn' },
  { label: 'Photos already exported', value: 'Kept', tone: 'success' },
  { label: 'Photos not yet exported', value: 'Skipped', tone: 'muted' },
];

/** Asks before an in-app departure would stop a running export. Renders nothing otherwise. */
export function ExportDepartureConfirm({ running, onStop }: ExportDepartureConfirmProps) {
  const [pending, setPending] = useState<{ proceed: () => void } | null>(null);
  const runningRef = useRef(running);
  const stopRef = useRef(onStop);
  runningRef.current = running;
  stopRef.current = onStop;

  useEffect(() => {
    if (!running) { setPending(null); return; }
    return registerExportDepartureGuard(proceed => setPending({ proceed }));
  }, [running]);

  const copy = PROJECT_BATCH_EXPORT_COPY.departure;
  return (
    <ConfirmDialog
      body={copy.body}
      cancelLabel={copy.keep}
      confirmLabel={copy.stop}
      facts={DEPARTURE_FACTS}
      icon={Square}
      onConfirm={() => {
        const target = pending;
        if (!target) return;
        // The export may have settled while the question was open: then there is nothing to stop.
        if (runningRef.current) stopRef.current();
        setPending(null);
        target.proceed();
      }}
      onOpenChange={open => { if (!open) setPending(null); }}
      open={pending !== null}
      title={copy.title}
      tone="warn"
    />
  );
}
