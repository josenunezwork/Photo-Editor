import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import type { AutomationJobPlan } from '@/lib/automation/project/jobs/types';
import type { ProjectMethodInspection, ProjectMethodReviewRasters } from '@/lib/automation/project/jobs/projectMethodReviewRasters';
import { ProjectMethodInspectorViewport, type InspectorMode, type InspectorSide } from './ProjectMethodInspectorViewport';
import { PROJECT_METHOD_INSPECTOR_COPY as COPY } from './projectMethodInspectorCopy';
import { BUTTON, PRIMARY, TOGGLE } from './projectMethodsStyles';
import type { ProjectMethodGuides } from './projectMethodGuides';

/**
 * Warms the neighbouring photos' full-size results (next first) while the person looks at this one. Review passes the
 * rasters' own `prefetch`; the inspector never decodes ahead by itself.
 */
export type ProjectMethodInspectorPrefetch = (ordinals: readonly number[]) => void;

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
  readonly held?: boolean;
  readonly holdDisabled?: boolean;
  readonly onHold?: (ordinal: number) => void;
  readonly keepDisabled?: boolean;
  readonly keeping?: boolean;
  readonly onKeep?: (ordinal: number) => void;
  readonly onClose: () => void;
  readonly returnFocus: () => HTMLElement | null;
  /** The Look's framing; without it there is no Guides control. */
  readonly guides?: ProjectMethodGuides | null;
  /** Owned by Review so the choice outlives one inspector session. */
  readonly autoAdvance?: boolean;
  readonly onAutoAdvance?: (on: boolean) => void;
  readonly nextOrdinal?: number;
  readonly previousOrdinal?: number;
  readonly prefetch?: ProjectMethodInspectorPrefetch;
  /** Review's own Open in Editor handler for this photo; the button is the opener it returns focus to. */
  readonly onOpenInEditor?: (opener: HTMLButtonElement) => void;
}
const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';
const INTERACTIVE = 'button, a[href], summary, [role="button"], [role="link"]';
const subscribeUnavailable = () => () => undefined;
const unavailableSnapshot = () => 0;

export function ProjectMethodInspector(props: InspectorProps) {
  const {
    jobId, plan, ordinal, title, rasters, refresh, ready, previous, next,
    held = false, holdDisabled = false, onHold, keepDisabled = false, keeping = false, onKeep,
    onClose, returnFocus, guides = null, autoAdvance = false, onAutoAdvance, nextOrdinal, previousOrdinal, prefetch, onOpenInEditor,
  } = props;
  const editorButton = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const revision = useSyncExternalStore(rasters?.subscribe ?? subscribeUnavailable, rasters?.snapshot ?? unavailableSnapshot);
  const valid = ready && !!plan && !!rasters?.matches(plan, jobId);
  // Replacing this child clears its pixels before paint, including same-ordinal ledger refreshes.
  // While Keep runs on the same photo, hold the already-loaded pixels instead of blanking the view.
  const [identity, setIdentity] = useState({ jobId, ordinal, rasters, refresh, revision, valid, sequence: 0 });
  const samePhotoWhileKeeping = keeping && identity.jobId === jobId && identity.ordinal === ordinal;
  if (!samePhotoWhileKeeping && (identity.jobId !== jobId || identity.ordinal !== ordinal || identity.rasters !== rasters
    || identity.refresh !== refresh || identity.revision !== revision || identity.valid !== valid)) {
    setIdentity({ jobId, ordinal, rasters, refresh, revision, valid, sequence: identity.sequence + 1 });
  }
  // Fit and Before/After belong to the inspector, not to one photo, so they survive Previous and Next.
  const [mode, setMode] = useState<InspectorMode>('actual');
  const [side, setSide] = useState<InspectorSide>('after');
  const [showGuides, setShowGuides] = useState(false);
  const hold = () => {
    if (!onHold || holdDisabled) return;
    onHold(ordinal);
    // Only marking a photo held moves on; Unhold is a correction on the photo in front of you.
    if (autoAdvance && !held) next?.();
  };
  return <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70" />
      <Dialog.Content aria-describedby="method-inspector-help" className="fixed inset-4 z-50 flex min-h-0 flex-col gap-3 rounded-lg border border-border bg-panel p-4 text-primary shadow-2xl"
        ref={content}
        onOpenAutoFocus={event => {
          event.preventDefault();
          const target = content.current?.querySelector<HTMLElement>('[role="region"][tabindex="0"]') ?? content.current;
          target?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          const target = returnFocus();
          target?.focus({ preventScroll: true });
          target?.scrollIntoView?.({ block: 'nearest' });
        }}
        onEscapeKeyDown={event => { event.preventDefault(); event.stopPropagation(); onClose(); }}
        onKeyDown={event => {
          const key = event.key.toLowerCase();
          const gridKey = key === 'j' || key === 'k' || key === 'h';
          // Review's grid listens for J/K/H too. It must never move or toggle behind the open inspector.
          if (gridKey) event.stopPropagation();
          if (!gridKey && key !== 'f' && key !== 'b' && key !== 'enter' && key !== 'g' && key !== 'a' && key !== 's' && key !== 'e') return;
          if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.nativeEvent.isComposing
            || !(event.target instanceof Element) || event.target.closest(EDITABLE)) return;
          if (key === 'enter') {
            // Leave Enter alone on buttons and links in the header and toolbar.
            if (!onKeep || keepDisabled || event.target.closest(INTERACTIVE)) return;
            event.preventDefault();
            event.stopPropagation();
            onKeep(ordinal);
            return;
          }
          if (key === 'h') {
            if (!onHold || holdDisabled) return;
            event.preventDefault();
            event.stopPropagation();
            hold();
            return;
          }
          if ((key === 'g' && !guides) || (key === 'a' && !onAutoAdvance) || (key === 'e' && (!onOpenInEditor || !editorButton.current))) return;
          event.preventDefault();
          event.stopPropagation();
          if (key === 'j') next?.();
          else if (key === 'k') previous?.();
          else if (key === 'f') setMode(current => current === 'fit' ? 'actual' : 'fit');
          else if (key === 'g') setShowGuides(current => !current);
          else if (key === 'a') onAutoAdvance?.(!autoAdvance);
          else if (key === 's') setSide(current => current === 'split' ? 'after' : 'split');
          else if (key === 'e') onOpenInEditor?.(editorButton.current!);
          else setSide(current => current === 'before' ? 'after' : 'before');
        }}>
        <div className="flex flex-wrap items-center gap-2">
          <Dialog.Title className="mr-auto min-w-0 truncate text-base font-semibold">{COPY.title(title)}</Dialog.Title>
          {onKeep ? <button className={PRIMARY} disabled={keepDisabled} onClick={() => onKeep(ordinal)} type="button">{COPY.keep}</button> : null}
          {onHold ? <button aria-pressed={held} className={TOGGLE} disabled={holdDisabled} onClick={hold} type="button">{held ? COPY.held : COPY.hold}</button> : null}
          {onHold && onAutoAdvance ? <button aria-pressed={autoAdvance} className={TOGGLE} onClick={() => onAutoAdvance(!autoAdvance)} type="button">{COPY.autoAdvance}</button> : null}
          {guides ? <button aria-pressed={showGuides} className={TOGGLE} onClick={() => setShowGuides(current => !current)} type="button">{COPY.guides}</button> : null}
          {onOpenInEditor ? <button className={BUTTON} onClick={event => onOpenInEditor(event.currentTarget)} ref={editorButton} type="button">{COPY.openInEditor}</button> : null}
          <button className={BUTTON} disabled={!previous} onClick={previous} type="button">{COPY.previous}</button>
          <button className={BUTTON} disabled={!next} onClick={next} type="button">{COPY.next}</button>
          <button className={BUTTON} onClick={onClose} type="button">{COPY.close}</button>
        </div>
        <Dialog.Description className="text-xs text-secondary" id="method-inspector-help">{COPY.help}</Dialog.Description>
        <InspectorPixels key={identity.sequence} jobId={jobId} ordinal={ordinal} rasters={valid ? rasters : null}
          keeping={keeping} mode={mode} side={side} onMode={setMode} onSide={setSide} guides={showGuides ? guides : null}
          nextOrdinal={nextOrdinal} previousOrdinal={previousOrdinal} prefetch={prefetch} />
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

function InspectorPixels({ jobId, ordinal, rasters, keeping, mode, side, onMode, onSide, guides, nextOrdinal, previousOrdinal, prefetch }: Pick<InspectorProps, 'jobId' | 'ordinal' | 'rasters' | 'nextOrdinal' | 'previousOrdinal' | 'prefetch'> & {
  readonly guides: ProjectMethodGuides | null;
  readonly keeping: boolean;
  readonly mode: InspectorMode;
  readonly side: InspectorSide;
  readonly onMode: (mode: InspectorMode) => void;
  readonly onSide: (side: InspectorSide) => void;
}) {
  const [load, setLoad] = useState<ProjectMethodInspection | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    if (!rasters) {
      if (!keeping) setLoad(null);
      return;
    }
    void rasters.inspect(ordinal).then(value => {
      if (active) setLoad(value?.jobId === jobId && value.ordinal === ordinal ? value : null);
    }).catch(() => { if (active) setLoad(null); });
    return () => { active = false; };
  }, [jobId, ordinal, rasters, keeping]);
  const result = load?.result;
  // Ask for the neighbours only once this one has arrived, so they never compete with the photo on screen.
  const loaded = Boolean(result);
  const prefetchRef = useRef(prefetch);
  prefetchRef.current = prefetch;
  useEffect(() => {
    const neighbours = [nextOrdinal, previousOrdinal].filter((value): value is number => value !== undefined);
    if (loaded && neighbours.length) prefetchRef.current?.(neighbours);
  }, [loaded, nextOrdinal, previousOrdinal]);
  if ((!rasters && !(keeping && result)) || load === null) return <p role="status">{COPY.unavailable} · {COPY.draft}</p>;
  if (!result) return <p role="status">{COPY.loading}</p>;
  if (result.kind === 'needs-check') return <p role="status">{COPY.failed(result.receipt.failures)}</p>;
  return <ProjectMethodInspectorViewport allowSplit candidate={result.record.candidate} centerOnProduct guides={guides} mode={mode} side={side} onMode={onMode} onSide={onSide} />;
}
