import { useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import { ProjectMethodInspectorViewControls, ProjectMethodInspectorViewport, type InspectorMode, type InspectorSide, type InspectorViewportCandidate } from './ProjectMethodInspectorViewport';
import { PROJECT_METHOD_INSPECTOR_COPY as COPY } from './projectMethodInspectorCopy';
import { PROJECT_METHOD_SAMPLE_INSPECTOR_COPY as SAMPLE_COPY } from './projectMethodSampleInspectorCopy';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Tooltip } from '@/ui/primitives';
import { useBeforeKeyPeek } from '@/ui/hooks/useBeforePress';
import { PROJECT_TOOLBAR_GHOST } from '@/ui/projects/projectToolbarStyles';
import { DIALOG_OVERLAY_CLASS } from '@/ui/primitives/dialogLayout';

const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';

/**
 * True only when the sample already holds its result at full output size. A deferred review draft or a
 * smaller preview is not native, so it is never offered at 100%. This is a buffer-shape check, not a method check.
 */
export function hasNativeSamplePixels<Candidate extends InspectorViewportCandidate>(candidate: Candidate | null | undefined): candidate is Candidate {
  if (!candidate || (candidate as Partial<LocalMethodCandidate>).deferredRaster) return false;
  const { width, height, preview, source } = candidate;
  return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0
    && preview.width === width && preview.height === height && preview.rgba.length === width * height * 4
    && source.width > 0 && source.height > 0 && source.rgba.length === source.width * source.height * 4;
}

/**
 * Read-only full-frame view of one result: a sample the card already holds, or one of a run's results that
 * `ProjectRunResultInspector` loads. It loads nothing itself and offers no decision: Escape or Back returns to the
 * card, where Accept, Reject and Export stay.
 */
export function ProjectMethodSampleInspector({ title, candidate, onClose, returnFocus, pager, status, labels = SAMPLE_COPY, initialMode = 'actual' }: {
  readonly title: string;
  readonly candidate: InspectorViewportCandidate | null;
  readonly onClose: () => void;
  readonly returnFocus: () => HTMLElement | null;
  /** The set this result belongs to: Previous and Next (K and J, as in Review) and where it stands. */
  readonly pager?: Readonly<{ index: number; total: number; onIndex: (index: number) => void }>;
  /** Shown in place of the photo while there are no full-size pixels; omitted: the sample's draft sentence. */
  readonly status?: string;
  readonly labels?: Readonly<{ close: string; backTip: string; help: string }>;
  readonly initialMode?: InspectorMode;
}) {
  const [mode, setMode] = useState<InspectorMode>(initialMode);
  const [side, setSide] = useState<InspectorSide>('after');
  const beginBeforePeek = useBeforeKeyPeek();
  const native = hasNativeSamplePixels(candidate);
  const content = useRef<HTMLDivElement>(null);
  const step = (by: number) => {
    const next = pager ? pager.index + by : -1;
    if (pager && next >= 0 && next < pager.total) pager.onIndex(next);
  };
  return <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className={DIALOG_OVERLAY_CLASS} />
      <Dialog.Content aria-describedby="method-sample-inspector-help" className="fixed inset-4 z-50 flex min-h-0 flex-col overflow-hidden rounded-dialog bg-elevated text-primary [box-shadow:var(--shadow-dialog)] outline-none data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out"
        data-gimpshop-focus-layer="true"
        data-project-method-sample-inspector="true"
        ref={content}
        // Start on the photo, not on Back: focus on Back would open its tooltip, and Escape would close that first.
        onOpenAutoFocus={event => {
          event.preventDefault();
          (content.current?.querySelector<HTMLElement>('[role="region"][tabindex="0"]') ?? content.current)?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={event => { event.preventDefault(); returnFocus()?.focus({ preventScroll: true }); }}
        // Escape closes this view only; the method dialog behind it stays open on the sample.
        onEscapeKeyDown={event => { event.preventDefault(); event.stopPropagation(); onClose(); }}
        onKeyDown={event => {
          const key = event.key.toLowerCase();
          if (key !== 'f' && key !== 'b' && !(pager && (key === 'j' || key === 'k'))) return;
          if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.nativeEvent.isComposing
            || !(event.target instanceof Element) || event.target.closest(EDITABLE)) return;
          if (pager && (key === 'j' || key === 'k')) {
            event.preventDefault();
            event.stopPropagation();
            step(key === 'j' ? 1 : -1);
            return;
          }
          if (!native) return;
          event.preventDefault();
          event.stopPropagation();
          if (key === 'f') setMode(current => current === 'fit' ? 'actual' : 'fit');
          else if (!event.repeat) {
            beginBeforePeek(side === 'before' ? null : () => setSide('after'));
            setSide(side === 'before' ? 'after' : 'before');
          }
        }}>
        <div className="grid h-11 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 border-b border-hairline px-3">
          <div className="flex min-w-0 items-center gap-1">
            <Tooltip content={labels.backTip} side="bottom">
              <button aria-label={labels.close} className={`${PROJECT_TOOLBAR_GHOST} px-1.5`} onClick={onClose} type="button">
                <ChevronLeft aria-hidden="true" className="h-4 w-4" />
              </button>
            </Tooltip>
            <Dialog.Title className="min-w-0 truncate text-[13px] font-semibold">{COPY.title(title)}</Dialog.Title>
          </div>
          {native ? <ProjectMethodInspectorViewControls mode={mode} side={side} onMode={setMode} onSide={setSide} /> : <span />}
          {pager && pager.total > 1 ? <div className="flex items-center justify-end gap-1 text-[12px] text-secondary">
            <Tooltip content={`${COPY.previous} (K)`} side="bottom"><button aria-label={COPY.previous} aria-disabled={pager.index === 0 || undefined} className={`${PROJECT_TOOLBAR_GHOST} px-1.5 aria-disabled:opacity-40`}
              onClick={() => step(-1)} type="button"><ChevronLeft aria-hidden="true" className="h-4 w-4" /></button></Tooltip>
            <span aria-live="polite" className="tabular-nums">{COPY.position(pager.index + 1, pager.total)}</span>
            <Tooltip content={`${COPY.next} (J)`} side="bottom"><button aria-label={COPY.next} aria-disabled={pager.index === pager.total - 1 || undefined} className={`${PROJECT_TOOLBAR_GHOST} px-1.5 aria-disabled:opacity-40`}
              onClick={() => step(1)} type="button"><ChevronRight aria-hidden="true" className="h-4 w-4" /></button></Tooltip>
          </div> : <span />}
        </div>
        <Dialog.Description className="sr-only" id="method-sample-inspector-help">{labels.help}</Dialog.Description>
        {native
          ? <ProjectMethodInspectorViewport candidate={candidate} mode={mode} side={side} />
          : <p className="p-4 text-[13px]" role="status">{status ?? SAMPLE_COPY.draftOnly}</p>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
