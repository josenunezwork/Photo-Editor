import { useEffect, useRef, useState } from 'react';
import { Square } from 'lucide-react';
import type { ProjectExportDeliveryKind } from '@/lib/library/batchExport';
import { ConfirmDialog } from '@/ui/primitives';
import type { DialogFact } from '@/ui/primitives/dialogParts';
import { registerExportDepartureGuard } from './exportDepartureGuard';
import { PROJECT_BATCH_EXPORT_COPY } from './projectBatchExportCopy';

interface ExportDepartureConfirmProps {
  /** True only while an export is actually running (not stopping or settled). */
  running: boolean;
  /** Destination kind of the running export, so ZIP departures warn that no file will be saved. */
  delivery?: ProjectExportDeliveryKind;
  /** Stops the running export through the workflow's own cancellation path. */
  onStop: () => void;
}

// The same strings as desktop/src/main.ts and AutomationJobCoordinatorProvider (not imported: that module is heavy).
const DESKTOP_QUIT_ANSWERED_EVENT = 'gimpshop-desktop-quit-answered';
const DESKTOP_QUIT_WITHDRAWN_EVENT = 'gimpshop-desktop-quit-withdrawn';

/** What leaving does to a folder or Downloads export, as the confirmation's rows. */
const DEPARTURE_FACTS: readonly DialogFact[] = [
  { label: 'The export stops', tone: 'warn' },
  { label: 'Photos already exported', value: 'Kept', tone: 'success' },
  { label: 'Photos not yet exported', value: 'Skipped', tone: 'muted' },
];

/** What leaving does to an in-progress ZIP export: stopping discards the staged archive. */
const ZIP_DEPARTURE_FACTS: readonly DialogFact[] = [
  { label: 'The ZIP is discarded', tone: 'warn' },
  { label: 'Photos saved', value: 'None', tone: 'muted' },
  { label: 'Photos not yet exported', value: 'Skipped', tone: 'muted' },
];

/** Asks before an in-app departure or tab close/reload would stop a running export. Renders nothing otherwise. */
export function ExportDepartureConfirm({ running, delivery, onStop }: ExportDepartureConfirmProps) {
  const [pending, setPending] = useState<{ proceed: () => void; onCancel?: () => void } | null>(null);
  const pendingRef = useRef<{ proceed: () => void; onCancel?: () => void } | null>(null);
  const runningRef = useRef(running);
  const stopRef = useRef(onStop);
  runningRef.current = running;
  stopRef.current = onStop;

  useEffect(() => {
    if (!running) {
      const target = pendingRef.current;
      pendingRef.current = null;
      setPending(null);
      target?.onCancel?.();
      return;
    }
    const unregisterGuard = registerExportDepartureGuard((proceed, onCancel) => {
      const displaced = pendingRef.current;
      const next = { proceed, onCancel };
      pendingRef.current = next;
      setPending(next);
      displaced?.onCancel?.();
    });
    // The desktop app's own "still working" quit sheet already asked; refusing again would add an unsaved-edits sheet.
    let quitAnswered = false;
    const onQuitAnswered = () => { quitAnswered = true; };
    const onQuitWithdrawn = () => { quitAnswered = false; };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (quitAnswered) return;
      event.preventDefault();
      // Chromium before 119 and Safari still need returnValue to show the prompt.
      event.returnValue = '';
    };
    window.addEventListener(DESKTOP_QUIT_ANSWERED_EVENT, onQuitAnswered);
    window.addEventListener(DESKTOP_QUIT_WITHDRAWN_EVENT, onQuitWithdrawn);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      unregisterGuard();
      window.removeEventListener(DESKTOP_QUIT_ANSWERED_EVENT, onQuitAnswered);
      window.removeEventListener(DESKTOP_QUIT_WITHDRAWN_EVENT, onQuitWithdrawn);
      window.removeEventListener('beforeunload', onBeforeUnload);
      const target = pendingRef.current;
      pendingRef.current = null;
      target?.onCancel?.();
    };
  }, [running]);

  const copy = PROJECT_BATCH_EXPORT_COPY.departure;
  const isZip = delivery === 'zip';
  return (
    <ConfirmDialog
      body={isZip ? copy.zipBody : copy.body}
      cancelLabel={copy.keep}
      confirmLabel={copy.stop}
      facts={isZip ? ZIP_DEPARTURE_FACTS : DEPARTURE_FACTS}
      icon={Square}
      onConfirm={() => {
        const target = pendingRef.current;
        if (!target) return;
        pendingRef.current = null;
        // The export may have settled while the question was open: then there is nothing to stop.
        if (runningRef.current) stopRef.current();
        setPending(null);
        target.proceed();
      }}
      onOpenChange={open => {
        if (!open) {
          const target = pendingRef.current;
          pendingRef.current = null;
          setPending(null);
          target?.onCancel?.();
        }
      }}
      open={pending !== null}
      title={copy.title}
      tone="warn"
    />
  );
}
