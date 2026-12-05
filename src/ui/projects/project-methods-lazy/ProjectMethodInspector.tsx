import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import type { AutomationJobPlan } from '@/lib/automation/project/jobs/types';
import type { ProjectMethodInspection, ProjectMethodReviewRasters } from '@/lib/automation/project/jobs/projectMethodReviewRasters';
import { RgbaView } from './RgbaView';
import { clampInspectorPan, type InspectorPoint } from './projectMethodInspectorPixels';
import { PROJECT_METHOD_INSPECTOR_COPY as COPY } from './projectMethodInspectorCopy';
import { BUTTON, TOGGLE } from './projectMethodsStyles';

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
type InspectorMode = 'actual' | 'fit';
type InspectorSide = 'before' | 'after';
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
  // The mode this photo's pan was last computed for. A new photo starts in the inspector's current mode.
  const [shownMode, setShownMode] = useState(mode);
  const [pan, setPan] = useState<InspectorPoint>({ x: 0, y: 0 });
  const [size, setSize] = useState({ width: 0, height: 0 });
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; x: number; y: number; pan: InspectorPoint } | null>(null);
  useEffect(() => {
    let active = true;
    if (!rasters) { setLoad(null); return; }
    void rasters.inspect(ordinal).then(value => {
      if (active) setLoad(value?.jobId === jobId && value.ordinal === ordinal ? value : null);
    }).catch(() => { if (active) setLoad(null); });
    return () => { active = false; };
  }, [jobId, ordinal, rasters]);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [load]);
  const result = load?.result;
  const loaded = result && result.kind !== 'needs-check' ? result.record.candidate : null;
  if (shownMode !== mode) {
    // The mode changed by button or by F: keep the point at the centre of the view where it is.
    setShownMode(mode);
    if (loaded && size.width && size.height) {
      const fit = Math.min(1, size.width / loaded.width, size.height / loaded.height);
      const from = shownMode === 'actual' ? 1 : fit, to = mode === 'actual' ? 1 : fit;
      const at = clampInspectorPan(pan, loaded, size, from);
      setPan({ x: size.width / 2 - (size.width / 2 - at.x) / from * to, y: size.height / 2 - (size.height / 2 - at.y) / from * to });
    }
  }
  if (!rasters || load === null) return <p role="status">{COPY.unavailable} · {COPY.draft}</p>;
  if (!result) return <p role="status">{COPY.loading}</p>;
  if (result.kind === 'needs-check') return <p role="status">{COPY.failed(result.receipt.failures)}</p>;
  const { candidate } = result.record;
  const zoom = mode === 'actual' || !size.width || !size.height ? 1 : Math.min(1, size.width / candidate.width, size.height / candidate.height);
  const position = clampInspectorPan(pan, candidate, size, zoom);
  const transform = candidate.transform;
  return <>
    <div className="flex flex-wrap gap-2">
      <button aria-pressed={mode === 'fit'} className={TOGGLE} onClick={() => onMode('fit')} type="button">{COPY.fit}</button>
      <button aria-pressed={mode === 'actual'} className={TOGGLE} onClick={() => onMode('actual')} type="button">{COPY.actual}</button>
      <button aria-pressed={side === 'before'} className={TOGGLE} onClick={() => onSide('before')} type="button">{COPY.before}</button>
      <button aria-pressed={side === 'after'} className={TOGGLE} onClick={() => onSide('after')} type="button">{COPY.after}</button>
    </div>
    <div aria-label={COPY.viewport} className="focus-ring relative min-h-0 flex-1 touch-none overflow-hidden rounded border border-border bg-input" ref={viewport} role="region" tabIndex={0}
      onKeyDown={event => {
        const step = event.shiftKey ? Math.max(size.width, size.height) : 80;
        const delta = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[event.key];
        if (!delta) return;
        event.preventDefault(); event.stopPropagation();
        setPan(clampInspectorPan({ x: position.x + delta[0]!, y: position.y + delta[1]! }, candidate, size, zoom));
      }}
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, pan: position };
      }}
      onPointerMove={event => {
        const start = drag.current;
        if (!start || start.pointer !== event.pointerId) return;
        setPan(clampInspectorPan({ x: start.pan.x + event.clientX - start.x, y: start.pan.y + event.clientY - start.y }, candidate, size, zoom));
      }}
      onLostPointerCapture={() => { drag.current = null; }} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
      <div data-inspector-plane style={{ width: candidate.width, height: candidate.height, transformOrigin: '0 0',
        transform: `translate(${position.x}px, ${position.y}px) scale(${zoom})`, overflow: 'hidden' }}>
        <div style={{ transformOrigin: '0 0', transform: side === 'before' ? `matrix(${transform.scale}, 0, 0, ${transform.scale}, ${transform.translateX}, ${transform.translateY})` : undefined }}>
          <RgbaView actual className="block max-w-none" label={side === 'before' ? COPY.before : COPY.after}
            pixels={side === 'before' ? candidate.source : candidate.preview} />
        </div>
      </div>
    </div>
  </>;
}
