import { useId, useRef, useState, type KeyboardEvent } from 'react';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { selectionModeToggleItems } from '@/lib/shell/toolStatus';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { SHAPE_SELECTION_COPY as COPY } from '@/ui/layout/shapeSelectionCopy';
import type { ShapeSelectionSource, ShapeSelectionVisit } from '@/ui/layout/useShapeSelectionWorkflow';
import { escapeBelongsToActiveDraft } from '@/ui/primitives/draftInput';

import { parseShapeDraft, parseShapeNumber, type ShapeSelectionDraft } from './shapeSelectionModel';

export { shapeSelectionModel } from './shapeSelectionModel';

interface Props {
  readonly visit: ShapeSelectionVisit;
  readonly source: ShapeSelectionSource;
  readonly message: string;
  readonly present: (visit: ShapeSelectionVisit) => boolean;
  readonly close: (visit: ShapeSelectionVisit | null) => void;
  readonly apply: (draft: ShapeSelectionDraft) => void;
}

const FIELD_CLASS = 'focus-ring numeric h-8 w-full min-w-0 rounded border border-control bg-input px-2 text-[12px] text-primary disabled:opacity-40 [@media(pointer:coarse)]:h-11';
const BUTTON_CLASS = 'focus-ring min-h-8 rounded border border-control bg-input px-3 py-1.5 text-[12px] text-primary hover:bg-hover disabled:opacity-40 [@media(pointer:coarse)]:min-h-11';
const APPLY_REFUSED_CLASS = ' aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-action';
const NUMERIC_FIELDS = ['x', 'y', 'w', 'h', 'feather'] as const;
type NumericField = typeof NUMERIC_FIELDS[number];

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
  const fieldKey = (event: KeyboardEvent<HTMLInputElement>, field: NumericField) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || composingRef.current) return;
    if ((event.metaKey || event.ctrlKey) && (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y')) {
      event.stopPropagation(); return;
    }
    if (event.key === 'Enter') {
      event.preventDefault(); event.stopPropagation();
      if (!event.repeat) applyDraft();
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
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55" />
      <DialogPrimitive.Content id={visit.token} data-gimpshop-focus-layer="true"
        className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-24px)] w-[min(460px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded border border-border bg-panel p-4 text-primary shadow-2xl shadow-black/50"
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
        <DialogPrimitive.Title className="text-[14px] font-semibold">{COPY.title}</DialogPrimitive.Title>
        <DialogPrimitive.Description className="mt-2 text-[12px] leading-5 text-secondary">{COPY.explanation}</DialogPrimitive.Description>
        <p className="mt-3 break-words text-[12px] text-primary">{COPY.source(source.name, source.width, source.height)}</p>
        <p className="mt-1 text-[11px] text-secondary">{source.fromBounds ? COPY.boundsSeed : COPY.originSeed}</p>
        <fieldset className="mt-4" disabled={!editable}>
          <legend className="mb-2 text-[12px] text-secondary">{COPY.shape}</legend>
          <div className="flex flex-wrap gap-4">
            {(['rectangle', 'ellipse'] as const).map(shape => <label key={shape} className="flex min-h-8 items-center gap-2 text-[12px] text-primary [@media(pointer:coarse)]:min-h-11">
              <input type="radio" name={id + '-shape'} checked={draft.shape === shape} value={shape} className="focus-ring accent-[var(--accent)]"
                onChange={() => { if (editable && !composingRef.current) updateDraft({ ...draftRef.current, shape }); }} />{COPY[shape]}
            </label>)}
          </div>
        </fieldset>
        <fieldset className="mt-3" disabled={!editable}>
          <legend className="mb-2 text-[12px] text-secondary">{COPY.mode}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {selectionModeToggleItems().map(item => { const mode = item.value as ShapeSelectionDraft['mode']; return <label key={mode} title={item.tooltip} className="flex min-h-8 items-center gap-2 text-[12px] text-primary [@media(pointer:coarse)]:min-h-11">
              <input type="radio" name={id + '-mode'} checked={draft.mode === mode} value={mode} className="focus-ring accent-[var(--accent)]"
                onChange={() => { if (editable && !composingRef.current) updateDraft({ ...draftRef.current, mode }); }} />{item.label}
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
        <div className="mt-4 rounded border border-border bg-input p-3">
          <p className="text-[12px] font-medium">{COPY.summaryLabel}</p>
          {geometry ? <p className="mt-1 text-[12px] leading-5 text-secondary">{COPY.summary(COPY[geometry.shape], geometry.rect.x, geometry.rect.y,
            geometry.rect.w, geometry.rect.h, geometry.feather, COPY[geometry.mode])}</p>
            : <p id={id + '-limits'} className="mt-1 text-[12px] leading-5 text-secondary">{COPY.invalid}</p>}
          <p className="mt-1 text-[11px] leading-4 text-secondary">{COPY.noPreview}</p>
        </div>
        {message ? <p className="mt-3 text-[12px] leading-5 text-secondary" role="status">{message}</p> : null}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button type="button" className={BUTTON_CLASS}
            onClick={() => { if (!visit.busy && !composingRef.current) close(visit); }}>{visit.retired || visit.consumed ? COPY.dismiss : COPY.cancel}</button>
          {/* Invalid numbers keep Apply focusable with its reason; a finished or busy visit says why in the status line. */}
          <button type="button" className={BUTTON_CLASS + ' border-action-border bg-action hover:bg-action-hover' + APPLY_REFUSED_CLASS} disabled={!editable}
            aria-disabled={editable && !geometry ? 'true' : undefined} aria-describedby={editable && !geometry ? id + '-limits' : undefined}
            title={editable && !geometry ? COPY.invalid : undefined} onClick={applyDraft}>{COPY.apply}</button>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
