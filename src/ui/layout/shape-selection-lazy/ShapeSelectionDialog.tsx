import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Shapes } from '@/ui/icons/toolIcons';
import { selectionModeToggleItems } from '@/lib/shell/toolOptionControls';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import { arrowStepDelta } from '@/lib/shell/scrub';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { SHAPE_SELECTION_COPY as COPY } from '@/ui/layout/shapeSelectionCopy';
import type { ShapeSelectionSource, ShapeSelectionVisit } from '@/ui/layout/useShapeSelectionWorkflow';
import { choiceCardLabel } from '@/ui/primitives/choiceCard';
import { pressDialogActionFromChoice } from '@/ui/primitives/dialogChoiceEnter';
import { ChoiceControl } from '@/ui/primitives/Checkbox';
import { DIALOG_BODY_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_HEADER_RICH_CLASS, DIALOG_OVERLAY_CLASS, DIALOG_PINNED_FOOTER_CLASS, DIALOG_RICH_TITLE_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBTITLE_CLASS, dialogSurfaceClass } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogIconTile } from '@/ui/primitives/dialogParts';
import { escapeBelongsToActiveDraft } from '@/ui/primitives/draftInput';
import { FIELD_FIGURE_CLASS, TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';

import { parseShapeDraft, parseShapeNumber, stepShapeSelectionField, type ShapeNumericField, type ShapeSelectionDraft } from './shapeSelectionModel';

export { shapeSelectionModel } from './shapeSelectionModel';

interface Props {
  readonly visit: ShapeSelectionVisit;
  readonly source: ShapeSelectionSource;
  readonly message: string;
  readonly present: (visit: ShapeSelectionVisit) => boolean;
  readonly close: (visit: ShapeSelectionVisit | null) => void;
  readonly apply: (draft: ShapeSelectionDraft) => void;
}

const FIELD_CLASS = TEXT_FIELD_CLASS.dialog + FIELD_FIGURE_CLASS;
const APPLY_REFUSED_CLASS = ' aria-disabled:cursor-not-allowed aria-disabled:opacity-dim aria-disabled:hover:bg-action aria-disabled:hover:ring-0 aria-disabled:active:scale-100';

const CARD_CLASS = 'relative [&_input]:sr-only !flex rounded-floating px-2 py-1.5 ';
const cardTone = choiceCardLabel;

/** A 40 x 28 diagram: the shape, or how a new shape combines with the existing selection (accent = new, grey = existing). */
function ShapeDiagram({ kind }: { kind: 'rectangle' | 'ellipse' | ShapeSelectionDraft['mode'] }) {
  const neu = 'var(--accent)';
  const old = 'var(--text-muted)';
  const line = { strokeLinejoin: 'round', strokeWidth: 1, vectorEffect: 'non-scaling-stroke' } as const;
  const svg = (children: ReactNode) => <svg aria-hidden="true" className="h-7 w-10 shrink-0" viewBox="0 0 40 28">{children}</svg>;
  if (kind === 'rectangle') return svg(<rect {...line} fill={neu} fillOpacity=".22" height="20" rx="2" stroke={neu} width="32" x="4" y="4" />);
  if (kind === 'ellipse') return svg(<ellipse {...line} cx="20" cy="14" fill={neu} fillOpacity=".22" rx="16" ry="10" stroke={neu} />);
  return svg(<>
    <rect {...line} fill={kind === 'replace' ? 'none' : old} fillOpacity={kind === 'replace' ? undefined : .22} height="16" rx="2" stroke={old} strokeDasharray={kind === 'replace' ? '2 2' : undefined} width="20" x="5" y="5" />
    <rect {...line} fill={kind === 'subtract' ? 'var(--bg-elevated)' : kind === 'intersect' ? 'none' : neu} fillOpacity={kind === 'add' || kind === 'replace' ? .3 : undefined} height="16" rx="2" stroke={neu} width="20" x="15" y="7" />
  </>);
}
const NUMERIC_FIELDS = ['x', 'y', 'w', 'h', 'feather'] as const;

/**
 * Text drafts retain browser text Undo. Apply, or Enter in a number field (not composing, not repeating), is the one
 * explicit gesture that consumes the native selection visit; both go through `applyDraft`, which refuses retired,
 * consumed, busy and invalid visits.
 */
export function ShapeSelectionDialog({ visit, source, message, present, close, apply }: Props) {
  const id = useId();
  const xRef = useRef<HTMLInputElement>(null);
  const composingRef = useRef(false);
  const [draft, setDraft] = useState<ShapeSelectionDraft>(source.draft);
  const draftRef = useRef(draft);
  const updateDraft = (next: ShapeSelectionDraft) => { draftRef.current = next; setDraft(next); };
  const editable = !visit.retired && !visit.consumed && !visit.busy;
  const geometry = parseShapeDraft(draft, source.width, source.height);
  const fieldKey = (event: KeyboardEvent<HTMLInputElement>, field: ShapeNumericField) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || composingRef.current) return;
    if ((event.metaKey || event.ctrlKey) && (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y')) {
      event.stopPropagation(); return;
    }
    if (event.key === 'Enter') {
      event.preventDefault(); event.stopPropagation();
      if (!event.repeat) applyDraft();
      return;
    }
    const delta = editable ? arrowStepDelta(event, 1, composingRef.current) : null;
    if (delta !== null) {
      event.preventDefault();
      updateDraft(stepShapeSelectionField(draftRef.current, source.draft, field, delta, source.width, source.height));
      return;
    }
    if (editable && event.key === 'Escape' && event.currentTarget.getAttribute('data-draft-active') === 'true') {
      event.preventDefault(); event.stopPropagation();
      updateDraft({ ...draftRef.current, [field]: source.draft[field] });
    }
  };
  const applyDraft = () => {
    if (visit.retired || visit.consumed || visit.busy || composingRef.current) return;
    const submitted = draftRef.current;
    if (parseShapeDraft(submitted, source.width, source.height)) apply(submitted);
  };

  return <DialogPrimitive.Root open onOpenChange={open => { if (!open && !composingRef.current) close(visit); }}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={DIALOG_OVERLAY_CLASS} />
      <DialogPrimitive.Content id={visit.token} data-gimpshop-focus-layer="true"
        className={dialogSurfaceClass({ widthClass: 'w-[min(460px,calc(100vw-24px))]', className: 'data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out' })}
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
          const surface = globalThis.document.getElementById(visit.token);
          const claimed = active instanceof HTMLElement && active.isConnected && active !== globalThis.document.body
            && active !== globalThis.document.documentElement && !surface?.contains(active)
            && !active.closest('[data-gimpshop-focus-layer="true"][data-state="closed"]');
          if (!claimed && globalThis.document.visibilityState === 'visible' && !state.hubOpen && !state.zenMode
            && state.document === visit.document.deref() && state.documentReplacementEpoch === visit.epoch
            && useDocumentTabsStore.getState().activeTabId === visit.tabId
            && !globalThis.document.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)) {
            const opener = visit.opener.deref();
            if (opener?.isConnected) opener.focus({ preventScroll: true });
          }
        }}
        onEscapeKeyDown={event => {
          if (event.isComposing || event.keyCode === 229 || composingRef.current || escapeBelongsToActiveDraft(event.target)) event.preventDefault();
        }}>
        <div className={DIALOG_HEADER_RICH_CLASS}>
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <DialogIconTile icon={Shapes} />
            <div className="flex min-w-0 flex-1 flex-col">
              <DialogPrimitive.Title className={DIALOG_RICH_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
              <DialogPrimitive.Description className={'numeric truncate ' + DIALOG_SUBTITLE_CLASS} title={source.name}>
                {COPY.source(source.name, source.width, source.height)}
              </DialogPrimitive.Description>
            </div>
          </div>
        </div>
        <div className={DIALOG_BODY_CLASS}>
        <fieldset disabled={!editable}>
          <legend className={DIALOG_SECTION_LABEL_CLASS + ' mb-2'}>{COPY.shape}</legend>
          <div className="grid grid-cols-2 gap-2">
            {(['rectangle', 'ellipse'] as const).map(shape => <ChoiceControl key={shape} type="radio" name={id + '-shape'} checked={draft.shape === shape} value={shape}
              disabled={!editable} className={CARD_CLASS + cardTone(draft.shape === shape)} rowClassName="min-h-8 w-full items-start [@media(pointer:coarse)]:min-h-11"
              label={<span className="flex min-w-0 flex-col items-start gap-1"><ShapeDiagram kind={shape} /><span>{COPY[shape]}</span></span>}
              onChange={() => { if (editable && !composingRef.current) updateDraft({ ...draftRef.current, shape }); }} />)}
          </div>
        </fieldset>
        <fieldset className="mt-3" disabled={!editable}>
          <legend className={DIALOG_SECTION_LABEL_CLASS + ' mb-2'}>{COPY.mode}</legend>
          <div className="grid grid-cols-4 gap-2">
            {selectionModeToggleItems().map(item => { const mode = item.value as ShapeSelectionDraft['mode']; return <label key={mode}
              className={CARD_CLASS + 'relative min-h-8 w-full cursor-pointer items-start gap-2 text-[12px] text-primary [&_input]:sr-only [&:has(:disabled)]:cursor-not-allowed [&:has(:disabled)]:opacity-dim ' + cardTone(draft.mode === mode)}>
              <input type="radio" name={id + '-mode'} checked={draft.mode === mode} value={mode} disabled={!editable}
                onChange={() => { if (editable && !composingRef.current) updateDraft({ ...draftRef.current, mode }); }} />
              <span className="flex min-w-0 flex-col items-start gap-1"><ShapeDiagram kind={mode} /><span>{item.label}</span></span>
            </label>; })}
          </div>
        </fieldset>
        <fieldset className="mt-3 grid grid-cols-2 gap-3" disabled={!editable}>
          {NUMERIC_FIELDS.map(field => <label key={field} className="min-w-0 space-y-1 text-[12px] text-secondary">
            <span>{COPY[field]}</span>
            <input ref={field === 'x' ? xRef : undefined} type="text" inputMode="decimal" autoComplete="off" spellCheck={false} maxLength={32}
              aria-describedby={geometry ? undefined : id + '-limits'} aria-invalid={parseShapeNumber(draft[field]) === null || !geometry}
              data-draft-active={draft[field] !== source.draft[field] ? 'true' : undefined} className={FIELD_CLASS} value={draft[field]}
              onCompositionStart={() => { composingRef.current = true; }} onCompositionEnd={() => { composingRef.current = false; }}
              onKeyDown={event => fieldKey(event, field)} onChange={event => {
                if (!visit.retired && !visit.consumed && !visit.busy) updateDraft({ ...draftRef.current, [field]: event.currentTarget.value.slice(0, 32) });
              }} />
          </label>)}
        </fieldset>
        {geometry ? source.fromBounds ? <p className="mt-3 text-[11px] leading-4 text-secondary">{COPY.boundsSeed}</p> : null
          : <p id={id + '-limits'} className="mt-3 text-[11px] leading-4 text-primary">{COPY.invalid}</p>}
        {message ? <p className="mt-3 text-[12px] leading-5 text-secondary" role="status">{message}</p> : null}
        </div>
        <div className={DIALOG_PINNED_FOOTER_CLASS + ' flex-wrap'}>
          <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS}
            onClick={() => { if (!visit.busy && !composingRef.current) close(visit); }}>{visit.retired || visit.consumed ? COPY.dismiss : COPY.cancel}</button>
          {/* Invalid numbers keep Apply focusable with its reason; a finished or busy visit says why in the status line. */}
          <button type="button" className={DIALOG_SUBMIT_BUTTON_CLASS + APPLY_REFUSED_CLASS} disabled={!editable}
            aria-disabled={editable && !geometry ? 'true' : undefined} aria-describedby={editable && !geometry ? id + '-limits' : undefined}
            title={editable && !geometry ? COPY.invalid : undefined} onClick={applyDraft}>{COPY.apply}</button>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
