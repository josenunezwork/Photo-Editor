import { useId, useRef, useState, type KeyboardEvent } from 'react';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Spline } from 'lucide-react';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import { arrowStepDelta, stepNumericValue } from '@/lib/shell/scrub';
import type { VectorHandleKind } from '@/lib/vector/vectorPathEdit';
import { useEditorStore } from '@/state/editorStore';
import type { VectorGeometrySnapshot, VectorGeometryVisit } from '@/ui/layout/useVectorAnchorGeometryWorkflow';
import { VECTOR_ANCHOR_GEOMETRY_COPY as COPY, shownGeometryCoordinate as shown } from '@/ui/layout/vectorAnchorGeometryCopy';
import { choiceCardLabel } from '@/ui/primitives/choiceCard';
import { pressDialogActionFromChoice } from '@/ui/primitives/dialogChoiceEnter';
import { Checkbox, ChoiceControl } from '@/ui/primitives/Checkbox';
import { DIALOG_BODY_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_HEADER_RICH_CLASS, DIALOG_OVERLAY_CLASS, DIALOG_PINNED_FOOTER_CLASS, DIALOG_RICH_TITLE_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, dialogSurfaceClass } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails, DialogIconTile } from '@/ui/primitives/dialogParts';
import { escapeBelongsToActiveDraft } from '@/ui/primitives/draftInput';
import { FIELD_FIGURE_CLASS, TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';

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

const FIELD_CLASS = TEXT_FIELD_CLASS.dialog + FIELD_FIGURE_CLASS;
const APPLY_REFUSED_CLASS = ' aria-disabled:cursor-not-allowed aria-disabled:opacity-dim aria-disabled:hover:bg-action aria-disabled:hover:ring-0 aria-disabled:active:scale-100';

/** A 40 x 28 diagram of the point being edited: a curve with its anchor and two handles, the chosen one in accent. */
function TargetDiagram({ kind }: { kind: VectorHandleKind }) {
  const on = 'var(--accent)';
  const off = 'var(--text-muted)';
  return (
    <svg aria-hidden="true" className="h-7 w-10 shrink-0" viewBox="0 0 40 28">
      <path d="M4 21 Q 20 3 36 21" fill="none" stroke={off} strokeLinecap="round" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      <path d="M8 9 L20 15 L32 9" fill="none" stroke={off} strokeDasharray="2 2" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      <circle cx="8" cy="9" fill={kind === 'hIn' ? on : 'var(--bg-elevated)'} r="2.5" stroke={kind === 'hIn' ? on : off} strokeWidth="1" vectorEffect="non-scaling-stroke" />
      <circle cx="32" cy="9" fill={kind === 'hOut' ? on : 'var(--bg-elevated)'} r="2.5" stroke={kind === 'hOut' ? on : off} strokeWidth="1" vectorEffect="non-scaling-stroke" />
      <rect fill={kind === 'anchor' ? on : 'var(--bg-elevated)'} height="6" rx="1" stroke={kind === 'anchor' ? on : off} strokeLinejoin="round" strokeWidth="1" vectorEffect="non-scaling-stroke" width="6" x="17" y="12" />
    </svg>
  );
}

/** The one-line promise under the title; the full explanation sits in "How it works". */
const SUBTITLE = 'Nothing changes until you Apply.';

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
    const delta = arrowStepDelta(event, 1, composingRef.current);
    if (delta !== null) {
      event.preventDefault();
      const selected = targetPoint(source, draftRef.current.kind);
      const parsed = parseGeometryCoordinate(draftRef.current[axis]);
      const base = parsed ?? (selected ? selected[axis] : 0);
      const next = stepNumericValue(base, delta, { decimals: 2 });
      updateDraft({ ...draftRef.current, [axis]: shown(next), decision: draftRef.current.decision + 1 });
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
      <DialogPrimitive.Overlay className={DIALOG_OVERLAY_CLASS} />
      <DialogPrimitive.Content id={visit.token} data-gimpshop-focus-layer="true"
        className={dialogSurfaceClass({ className: 'data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out' })}
        onKeyDown={pressDialogActionFromChoice}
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
        <div className={DIALOG_HEADER_RICH_CLASS}>
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <DialogIconTile icon={Spline} />
            <DialogPrimitive.Title className={DIALOG_RICH_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
          </div>
        </div>
        <div className={DIALOG_BODY_CLASS}>
          <DialogPrimitive.Description className="text-[12px] leading-5 text-secondary">{SUBTITLE}</DialogPrimitive.Description>
        <p className="mt-3 break-words text-[12px] text-primary">{COPY.source(source.name)}</p>
        <p className="numeric mt-1 text-[11px] text-secondary">{COPY.address(source.ref.shapeIndex, source.ref.subpathIndex, source.ref.anchorIndex)}</p>
        <div className="mt-2">
          <DialogDetails summary="How it works">
            <p className="text-[12px] leading-5 text-secondary">{COPY.explanation}</p>
            <p className="mt-1 text-[11px] leading-4 text-secondary" id={id + '-bounds'}>{COPY.bounds}</p>
          </DialogDetails>
        </div>
        <fieldset className="mt-4 space-y-3" disabled={!editable}>
          <legend className={DIALOG_SECTION_LABEL_CLASS + ' mb-2'}>{COPY.target}</legend>
          <div className="grid grid-cols-3 gap-2">
            {(['anchor', 'hIn', 'hOut'] as const).map(kind => <ChoiceControl key={kind} type="radio" name={id + '-target'} value={kind} checked={draft.kind === kind}
              disabled={!editable || !targetPoint(source, kind)} onChange={() => choose(kind)}
              className={'relative [&_input]:sr-only !flex rounded-floating px-2 py-1.5 ' + choiceCardLabel(draft.kind === kind)}
              rowClassName="min-h-8 w-full items-start"
              label={<span className="flex min-w-0 flex-col items-start gap-1"><TargetDiagram kind={kind} /><span>{kind === 'anchor' ? COPY.anchor : kind === 'hIn' ? COPY.incoming : COPY.outgoing}</span></span>} />)}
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
            <Checkbox checked={draft.aligned} disabled={!editable} label={COPY.aligned} onChange={event => {
              if (!visit.retired && !visit.busy && !composingRef.current) updateDraft({ ...draftRef.current, aligned: event.currentTarget.checked, decision: draftRef.current.decision + 1 });
            }} />
            <p className="text-[11px] leading-4 text-secondary">{COPY.tangent}</p>
          </div> : null}
        </fieldset>
        {message ? <p className="mt-3 text-[12px] leading-5 text-secondary" role="status">{message}</p> : null}
        </div>
        <div className={DIALOG_PINNED_FOOTER_CLASS + ' flex-wrap'}>
          <button type="button" className={`${DIALOG_CANCEL_BUTTON_CLASS} mr-auto`} disabled={!editable} onClick={reset}>{COPY.reset}</button>
          <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} aria-label={COPY.close} onClick={() => { if (!visit.busy && !composingRef.current) close(visit); }}>{COPY.done}</button>
          <button type="button" className={DIALOG_SUBMIT_BUTTON_CLASS + APPLY_REFUSED_CLASS} disabled={!editable}
            aria-disabled={editable && !valid ? 'true' : undefined} aria-describedby={editable && !valid ? id + '-invalid' : undefined}
            title={editable && !valid ? COPY.invalid : undefined} onClick={applyDraft}>{COPY.apply}</button>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
