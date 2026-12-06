import { useEffect, useState, useSyncExternalStore } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import type { AutomationJobPlan } from '@/lib/automation/project/jobs/types';
import type { ProjectMethodInspection, ProjectMethodReviewRasters } from '@/lib/automation/project/jobs/projectMethodReviewRasters';
import { ProjectMethodInspectorViewport, type InspectorMode, type InspectorSide } from './ProjectMethodInspectorViewport';
import { PROJECT_METHOD_INSPECTOR_COPY as COPY } from './projectMethodInspectorCopy';
import { BUTTON } from './projectMethodsStyles';

interface InspectorProps {
  readonly jobId: string;
  readonly plan?: AutomationJobPlan;
  readonly ordinal: number;
  readonly title: string;
  readonly rasters: ProjectMethodReviewRasters | null;
  readonly refresh: unknown;
  readonly ready: boolean;
  readonly previous?: () => void;
  readonly next?: () => void;
  readonly onClose: () => void;
  readonly returnFocus: () => HTMLElement | null;
}
const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';
const subscribeUnavailable = () => () => undefined;
const unavailableSnapshot = () => 0;

export function ProjectMethodInspector(props: InspectorProps) {
  const { jobId, plan, ordinal, title, rasters, refresh, ready, previous, next, onClose, returnFocus } = props;
  const revision = useSyncExternalStore(rasters?.subscribe ?? subscribeUnavailable, rasters?.snapshot ?? unavailableSnapshot);
  const valid = ready && !!plan && !!rasters?.matches(plan, jobId);
  // Replacing this child clears its pixels before paint, including same-ordinal ledger refreshes.
  const [identity, setIdentity] = useState({ jobId, ordinal, rasters, refresh, revision, valid, sequence: 0 });
  if (identity.jobId !== jobId || identity.ordinal !== ordinal || identity.rasters !== rasters || identity.refresh !== refresh
    || identity.revision !== revision || identity.valid !== valid) {
    setIdentity({ jobId, ordinal, rasters, refresh, revision, valid, sequence: identity.sequence + 1 });
  }
  // Fit and Before/After belong to the inspector, not to one photo, so they survive Previous and Next.
  const [mode, setMode] = useState<InspectorMode>('actual');
  const [side, setSide] = useState<InspectorSide>('after');
  return <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70" />
      <Dialog.Content aria-describedby="method-inspector-help" className="fixed inset-4 z-50 flex min-h-0 flex-col gap-3 rounded-lg border border-border bg-panel p-4 text-primary shadow-2xl"
        onCloseAutoFocus={event => { event.preventDefault(); returnFocus()?.focus({ preventScroll: true }); }}
        onEscapeKeyDown={event => { event.preventDefault(); event.stopPropagation(); onClose(); }}
        onKeyDown={event => {
          const key = event.key.toLowerCase();
          const paging = key === 'j' || key === 'k';
          // Review's grid listens for J/K too. It must never move behind the open inspector.
          if (paging) event.stopPropagation();
          if (!paging && key !== 'f' && key !== 'b') return;
          if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.nativeEvent.isComposing
            || !(event.target instanceof Element) || event.target.closest(EDITABLE)) return;
          event.preventDefault();
          event.stopPropagation();
          if (key === 'j') next?.();
          else if (key === 'k') previous?.();
          else if (key === 'f') setMode(current => current === 'fit' ? 'actual' : 'fit');
          else setSide(current => current === 'before' ? 'after' : 'before');
        }}>
        <div className="flex flex-wrap items-center gap-2">
          <Dialog.Title className="mr-auto min-w-0 truncate text-base font-semibold">{COPY.title(title)}</Dialog.Title>
          <button className={BUTTON} disabled={!previous} onClick={previous} type="button">{COPY.previous}</button>
          <button className={BUTTON} disabled={!next} onClick={next} type="button">{COPY.next}</button>
          <button className={BUTTON} onClick={onClose} type="button">{COPY.close}</button>
        </div>
        <Dialog.Description className="text-xs text-secondary" id="method-inspector-help">{COPY.help}</Dialog.Description>
        <InspectorPixels key={identity.sequence} jobId={jobId} ordinal={ordinal} rasters={valid ? rasters : null}
          mode={mode} side={side} onMode={setMode} onSide={setSide} />
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

function InspectorPixels({ jobId, ordinal, rasters, mode, side, onMode, onSide }: Pick<InspectorProps, 'jobId' | 'ordinal' | 'rasters'> & {
  readonly mode: InspectorMode;
  readonly side: InspectorSide;
  readonly onMode: (mode: InspectorMode) => void;
  readonly onSide: (side: InspectorSide) => void;
}) {
  const [load, setLoad] = useState<ProjectMethodInspection | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    if (!rasters) { setLoad(null); return; }
    void rasters.inspect(ordinal).then(value => {
      if (active) setLoad(value?.jobId === jobId && value.ordinal === ordinal ? value : null);
    }).catch(() => { if (active) setLoad(null); });
    return () => { active = false; };
  }, [jobId, ordinal, rasters]);
  const result = load?.result;
  if (!rasters || load === null) return <p role="status">{COPY.unavailable} · {COPY.draft}</p>;
  if (!result) return <p role="status">{COPY.loading}</p>;
  if (result.kind === 'needs-check') return <p role="status">{COPY.failed(result.receipt.failures)}</p>;
  return <ProjectMethodInspectorViewport candidate={result.record.candidate} mode={mode} side={side} onMode={onMode} onSide={onSide} />;
}
