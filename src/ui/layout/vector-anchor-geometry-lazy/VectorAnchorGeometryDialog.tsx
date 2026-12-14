import { useId, useRef, useState, type KeyboardEvent } from 'react';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import type { VectorHandleKind } from '@/lib/vector/vectorPathEdit';
import { useEditorStore } from '@/state/editorStore';
import type { VectorGeometrySnapshot, VectorGeometryVisit } from '@/ui/layout/useVectorAnchorGeometryWorkflow';
import { VECTOR_ANCHOR_GEOMETRY_COPY as COPY, shownGeometryCoordinate as shown } from '@/ui/layout/vectorAnchorGeometryCopy';
import { escapeBelongsToActiveDraft } from '@/ui/primitives/draftInput';

import { parseGeometryCoordinate, type VectorGeometryDraft } from './vectorAnchorGeometryModel';

export { geometryModel } from './vectorAnchorGeometryModel';

interface Props {
  readonly visit: VectorGeometryVisit;
  readonly source: VectorGeometrySnapshot;
  readonly message: string;
  readonly present: (visit: VectorGeometryVisit) => boolean;
  readonly close: (visit: VectorGeometryVisit | null) => void;
  readonly apply: (draft: VectorGeometryDraft) => VectorGeometrySnapshot | null;
}

const FIELD_CLASS = 'focus-ring numeric h-8 w-full min-w-0 rounded border border-control bg-input px-2 text-[12px] text-primary disabled:opacity-40';
const BUTTON_CLASS = 'focus-ring rounded border border-control bg-input px-3 py-1.5 text-[12px] text-primary hover:bg-hover disabled:opacity-40';
const APPLY_REFUSED_CLASS = ' aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-action';

function targetPoint(source: VectorGeometrySnapshot, kind: VectorHandleKind) {
  return kind === 'anchor' ? source.anchor : source[kind];
}

/** A typed value equal to the shown (rounded) figure means "keep the exact stored value" for that axis. */
function unchangedAxis(raw: string, value: number): boolean {
  return parseGeometryCoordinate(raw) === Number(shown(value));
}

function settleShown(draft: VectorGeometryDraft, point: { x: number; y: number } | null): VectorGeometryDraft {
  if (!point) return draft;
  return { ...draft, x: unchangedAxis(draft.x, point.x) ? point.x.toString() : draft.x, y: unchangedAxis(draft.y, point.y) ? point.y.toString() : draft.y };
}

/** Draft-only inputs never dispatch on blur; each explicit Apply, or Enter in a position field (not composing, not repeating), is applied once. */
export function VectorAnchorGeometryDialog({ visit, source, message, present, close, apply }: Props) {
  const id = useId();
  const xRef = useRef<HTMLInputElement>(null);
  const composingRef = useRef(false);
  const [draft, setDraft] = useState<VectorGeometryDraft>({
    kind: 'anchor', x: shown(source.anchor.x), y: shown(source.anchor.y), aligned: true, decision: 0,
  });
  const draftRef = useRef(draft);
  const updateDraft = (next: VectorGeometryDraft) => { draftRef.current = next; setDraft(next); };
  const point = targetPoint(source, draft.kind);
  const editable = !visit.retired && !visit.busy;
  const valid = point !== null && parseGeometryCoordinate(draft.x) !== null && parseGeometryCoordinate(draft.y) !== null;
  const reset = () => {
    if (visit.retired || visit.busy || composingRef.current) return;
    const current = draftRef.current;
    const selected = targetPoint(source, current.kind);
    if (selected) updateDraft({ ...current, x: shown(selected.x), y: shown(selected.y), decision: current.decision + 1 });
  };
  const choose = (kind: VectorHandleKind) => {
    if (visit.retired || visit.busy || composingRef.current) return;
    const selected = targetPoint(source, kind);
    if (selected) updateDraft({ ...draftRef.current, kind, x: shown(selected.x), y: shown(selected.y), decision: draftRef.current.decision + 1 });
  };
  const fieldKey = (event: KeyboardEvent<HTMLInputElement>, axis: 'x' | 'y') => {
    if (visit.retired || visit.busy || event.nativeEvent.isComposing || event.keyCode === 229 || composingRef.current) return;
    if (event.key === 'Enter') {
      event.preventDefault(); event.stopPropagation();
      if (!event.repeat) applyDraft();
      return;
    }
    if (event.key === 'Escape' && event.currentTarget.getAttribute('data-draft-active') === 'true') {
      event.preventDefault(); event.stopPropagation();
      const selected = targetPoint(source, draftRef.current.kind);
      if (selected) updateDraft({ ...draftRef.current, [axis]: shown(selected[axis]), decision: draftRef.current.decision + 1 });
    }
  };
  const applyDraft = () => {
    if (visit.retired || visit.busy || composingRef.current || !valid) return;
    const submitted = draftRef.current;
    updateDraft({ ...submitted, decision: submitted.decision + 1 });
    const next = apply(settleShown(submitted, targetPoint(source, submitted.kind)));
    const selected = next && targetPoint(next, submitted.kind);
    if (selected) updateDraft({ ...submitted, x: shown(selected.x), y: shown(selected.y), decision: submitted.decision + 1 });
  };

  return <DialogPrimitive.Root open onOpenChange={open => { if (!open && !composingRef.current) close(visit); }}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55" />
      <DialogPrimitive.Content id={visit.token} data-gimpshop-focus-layer="true"
        className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-24px)] w-[min(420px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded border border-border bg-panel p-4 text-primary shadow-2xl shadow-black/50"
        onOpenAutoFocus={event => {
          event.preventDefault();
          if (present(visit)) { xRef.current?.focus(); xRef.current?.select(); }
          else close(visit);
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          const state = useEditorStore.getState();
          const active = globalThis.document.activeElement;
          const closingSurface = globalThis.document.getElementById(visit.token);
          const claimed = active instanceof HTMLElement && active.isConnected && active !== globalThis.document.body
            && active !== globalThis.document.documentElement && !closingSurface?.contains(active)
            && !active.closest('[data-gimpshop-focus-layer="true"][data-state="closed"]');
          if (!claimed && globalThis.document.visibilityState === 'visible' && !state.hubOpen && !state.zenMode
            && state.document === visit.document.deref() && state.documentReplacementEpoch === visit.epoch
            && !globalThis.document.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)) {
            visit.opener.deref()?.focus({ preventScroll: true });
          }
        }}
        onEscapeKeyDown={event => {
          if (event.isComposing || event.keyCode === 229 || composingRef.current || escapeBelongsToActiveDraft(event.target)) event.preventDefault();
        }}>
        <DialogPrimitive.Title className="text-[14px] font-semibold">{COPY.title}</DialogPrimitive.Title>
        <DialogPrimitive.Description className="mt-2 text-[12px] leading-5 text-secondary">{COPY.explanation}</DialogPrimitive.Description>
        <p className="mt-3 break-words text-[12px] text-primary">{COPY.source(source.name)}</p>
        <p className="mt-1 text-[11px] text-secondary">{COPY.address(source.ref.shapeIndex, source.ref.subpathIndex, source.ref.anchorIndex)}</p>
        <p className="mt-1 text-[11px] leading-4 text-secondary" id={id + '-bounds'}>{COPY.bounds}</p>
        <fieldset className="mt-4 space-y-3" disabled={!editable}>
          <legend className="mb-2 text-[12px] text-secondary">{COPY.target}</legend>
          <div className="flex flex-wrap gap-2">
            {(['anchor', 'hIn', 'hOut'] as const).map(kind => <label key={kind} className="flex min-h-8 items-center gap-1.5 text-[12px] text-primary">
              <input type="radio" name={id + '-target'} value={kind} checked={draft.kind === kind}
                disabled={!targetPoint(source, kind)} onChange={() => choose(kind)} className="focus-ring accent-[var(--accent)]" />
              {kind === 'anchor' ? COPY.anchor : kind === 'hIn' ? COPY.incoming : COPY.outgoing}
            </label>)}
          </div>
          {!source.hIn || !source.hOut ? <p className="text-[11px] leading-4 text-secondary">{COPY.absent}</p> : null}
          <div className="grid grid-cols-2 gap-3">
            {(['x', 'y'] as const).map(axis => <label key={axis} className="min-w-0 space-y-1 text-[12px] text-secondary">
              <span>{axis === 'x' ? COPY.x : COPY.y}</span>
              <input ref={axis === 'x' ? xRef : undefined} aria-describedby={valid ? id + '-bounds' : id + '-bounds ' + id + '-invalid'} aria-invalid={parseGeometryCoordinate(draft[axis]) === null}
                className={FIELD_CLASS} type="text" inputMode="decimal" autoComplete="off" spellCheck={false} maxLength={32}
                data-draft-active={point && !unchangedAxis(draft[axis], point[axis]) ? 'true' : undefined} value={draft[axis]}
                onCompositionStart={() => { composingRef.current = true; }} onCompositionEnd={() => { composingRef.current = false; }}
                onKeyDown={event => fieldKey(event, axis)} onChange={event => {
                  if (!visit.retired && !visit.busy) updateDraft({ ...draftRef.current, [axis]: event.currentTarget.value.slice(0, 32), decision: draftRef.current.decision + 1 });
                }} />
            </label>)}
          </div>
          {valid ? null : <p id={id + '-invalid'} className="text-[11px] leading-4 text-secondary">{COPY.invalid}</p>}
          {draft.kind !== 'anchor' ? <div className="space-y-1">
            <label className="flex min-h-8 items-center gap-2 text-[12px] text-primary">
              <input type="checkbox" className="focus-ring accent-[var(--accent)]" checked={draft.aligned} onChange={event => {
                if (!visit.retired && !visit.busy && !composingRef.current) updateDraft({ ...draftRef.current, aligned: event.currentTarget.checked, decision: draftRef.current.decision + 1 });
              }} />{COPY.aligned}
            </label>
            <p className="text-[11px] leading-4 text-secondary">{COPY.tangent}</p>
          </div> : null}
        </fieldset>
        {message ? <p className="mt-3 text-[12px] leading-5 text-secondary" role="status">{message}</p> : null}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button type="button" className={BUTTON_CLASS} disabled={!editable} onClick={reset}>{COPY.reset}</button>
          <button type="button" className={BUTTON_CLASS + ' border-action-border bg-action hover:bg-action-hover' + APPLY_REFUSED_CLASS} disabled={!editable}
            aria-disabled={editable && !valid ? 'true' : undefined} aria-describedby={editable && !valid ? id + '-invalid' : undefined}
            title={editable && !valid ? COPY.invalid : undefined} onClick={applyDraft}>{COPY.apply}</button>
          <button type="button" className={BUTTON_CLASS} aria-label={COPY.close} onClick={() => { if (!visit.busy && !composingRef.current) close(visit); }}>{COPY.done}</button>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
