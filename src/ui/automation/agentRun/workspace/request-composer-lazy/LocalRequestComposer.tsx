import { useId, useLayoutEffect, useRef, useState } from 'react';
import {
  admitLocalRequest,
  LOCAL_REQUEST_MAX_EDITS,
  LOCAL_REQUEST_NUMBER_CHAR_CAP,
  LOCAL_REQUEST_OPERATIONS,
  localRequestNumber,
  newLocalRequestDraft,
  type LocalRequestDraft,
} from './localRequestComposerModel';
import {
  LOCAL_REQUEST_DRAFT_COPY as copy,
  localRequestAddedCopy,
  localRequestCountCopy,
  localRequestMoveCopy,
  localRequestMovedCopy,
  localRequestPositionCopy,
  localRequestRangeCopy,
  localRequestRemoveCopy,
  localRequestRemovedCopy,
} from './localRequestComposerCopy';

export interface LocalRequestComposerProps {
  readonly originalGoal: string;
  readonly retired: boolean;
  readonly onUse: (text: string) => boolean;
}

const buttonClass = 'focus-ring min-h-11 rounded border border-border px-3 py-2 text-[12px] text-primary hover:bg-hover aria-disabled:opacity-45';

export function LocalRequestComposer({ originalGoal, retired, onUse }: LocalRequestComposerProps) {
  const [draft, setDraft] = useState<{
    edits: readonly LocalRequestDraft[];
    announcement: string;
    composing: boolean;
  }>({ edits: [], announcement: '', composing: false });
  const rootRef = useRef<HTMLDivElement>(null);
  const chooserRef = useRef<HTMLSelectElement>(null);
  const interactionRef = useRef<{ composing: boolean; focusId: string | null }>({ composing: false, focusId: null });
  const id = useId();
  const admission = admitLocalRequest(draft.edits);
  const reason = draft.composing ? 'composing' : admission.reason;
  const available = LOCAL_REQUEST_OPERATIONS.filter((operation) => !draft.edits.some((edit) => edit.id === operation.intent.id));

  useLayoutEffect(() => {
    const target = interactionRef.current.focusId;
    if (target === null) return;
    interactionRef.current.focusId = null;
    const field = rootRef.current?.querySelector<HTMLElement>(`[data-local-request-edit="${target}"] input, [data-local-request-edit="${target}"] button`);
    (field ?? chooserRef.current)?.focus({ preventScroll: true });
  }, [draft.edits]);

  const move = (index: number, offset: -1 | 1) => {
    if (interactionRef.current.composing || retired) return;
    const other = index + offset;
    if (other < 0 || other >= draft.edits.length) return;
    const edits = [...draft.edits];
    const moving = edits[index]!;
    edits[index] = edits[other]!;
    edits[other] = moving;
    const label = LOCAL_REQUEST_OPERATIONS.find((operation) => operation.intent.id === moving.id)!.label;
    setDraft({ ...draft, edits, announcement: localRequestMovedCopy(label, other) });
  };

  return (
    <div className="mt-3 min-w-0 space-y-3" ref={rootRef}>
      <p className="text-[12px] text-secondary">{localRequestCountCopy(draft.edits.length)}</p>
      <label className="block text-[12px] text-primary">
        <span className="mb-1 block">{copy.choose}</span>
        <select
          className="focus-ring min-h-11 w-full rounded border border-border-control bg-input px-2 text-[12px] text-primary aria-disabled:opacity-45"
          aria-disabled={retired || draft.edits.length >= LOCAL_REQUEST_MAX_EDITS || draft.composing}
          onChange={(event) => {
            if (retired || interactionRef.current.composing || draft.edits.length >= LOCAL_REQUEST_MAX_EDITS) return;
            const next = newLocalRequestDraft(event.currentTarget.value);
            if (!next || draft.edits.some((edit) => edit.id === next.id)) return;
            const label = LOCAL_REQUEST_OPERATIONS.find((operation) => operation.intent.id === next.id)!.label;
            interactionRef.current.focusId = next.id;
            setDraft({ ...draft, edits: [...draft.edits, next], announcement: localRequestAddedCopy(label) });
          }}
          ref={chooserRef}
          value=""
        >
          <option value="">{copy.choosePlaceholder}</option>
          {available.map((operation) => <option key={operation.intent.id} value={operation.intent.id}>{operation.label}</option>)}
        </select>
      </label>
      {!draft.edits.length ? <p className="text-[12px] text-secondary">{copy.empty}</p> : null}
      {draft.edits.length === LOCAL_REQUEST_MAX_EDITS ? <p className="text-[12px] text-secondary">{copy.limit}</p> : null}
      <ol className="space-y-3">
        {draft.edits.map((edit, index) => {
          const operation = LOCAL_REQUEST_OPERATIONS.find((entry) => entry.intent.id === edit.id)!;
          return (
            <li className="min-w-0 rounded border border-border bg-panel p-3" data-local-request-edit={edit.id} key={edit.id}>
              <fieldset aria-disabled={retired}>
                <legend className="text-[13px] font-medium text-primary">{localRequestPositionCopy(operation.label, index)}</legend>
                <div className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-2">
                  {operation.fields.map((field) => {
                    const rangeId = `${id}-${edit.id}-${field.name}-range`;
                    return (
                      <label className="block min-w-0 text-[12px] text-primary" key={field.name}>
                        <span className="mb-1 block">{field.label}</span>
                        <input
                          aria-describedby={rangeId}
                          aria-invalid={localRequestNumber(edit.values[field.name], field) === null}
                          autoComplete="off"
                          className="focus-ring min-h-11 w-full rounded border border-border-control bg-input px-2 tabular-nums text-primary"
                          inputMode="decimal"
                          maxLength={LOCAL_REQUEST_NUMBER_CHAR_CAP}
                          onChange={(event) => {
                            if (retired) return;
                            const value = event.currentTarget.value;
                            setDraft((current) => ({ ...current, edits: current.edits.map((entry) => entry.id === edit.id
                              ? { ...entry, values: { ...entry.values, [field.name]: value } } : entry) }));
                          }}
                          onCompositionStart={() => {
                            interactionRef.current.composing = true;
                            setDraft((current) => ({ ...current, composing: true }));
                          }}
                          onCompositionEnd={(event) => {
                            interactionRef.current.composing = false;
                            const value = event.currentTarget.value;
                            setDraft((current) => ({ ...current, composing: false, edits: current.edits.map((entry) => entry.id === edit.id
                              ? { ...entry, values: { ...entry.values, [field.name]: value } } : entry) }));
                          }}
                          readOnly={retired}
                          onKeyDown={(event) => {
                            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || interactionRef.current.composing) {
                              event.stopPropagation();
                            }
                          }}
                          type="text"
                          value={edit.values[field.name] ?? ''}
                        />
                        <span className="mt-1 block text-[11px] text-secondary" id={rangeId}>{localRequestRangeCopy(field.min, field.max, field.suffix)}</span>
                      </label>
                    );
                  })}
                </div>
                {!operation.fields.length ? <p className="mt-2 text-[12px] text-secondary">{copy.noFields}</p> : null}
                {edit.id === 'adjust-sharpen' ? <p className="mt-2 text-[12px] text-secondary">{copy.sharpen}</p> : null}
                <div className="mt-2 flex flex-wrap gap-2">
                  <button aria-disabled={retired || index === 0 || draft.composing} aria-label={localRequestMoveCopy(operation.label, 'up')} className={buttonClass} onClick={() => move(index, -1)} type="button">{copy.up}</button>
                  <button aria-disabled={retired || index === draft.edits.length - 1 || draft.composing} aria-label={localRequestMoveCopy(operation.label, 'down')} className={buttonClass} onClick={() => move(index, 1)} type="button">{copy.down}</button>
                  <button
                    aria-disabled={retired || draft.composing}
                    aria-label={localRequestRemoveCopy(operation.label)}
                    className={buttonClass}
                    onClick={() => {
                      if (interactionRef.current.composing || retired) return;
                      const edits = draft.edits.filter((entry) => entry.id !== edit.id);
                      interactionRef.current.focusId = edits[Math.min(index, edits.length - 1)]?.id ?? '';
                      setDraft({ ...draft, edits, announcement: localRequestRemovedCopy(operation.label) });
                    }}
                    type="button"
                  >{copy.remove}</button>
                </div>
              </fieldset>
            </li>
          );
        })}
      </ol>
      <p aria-atomic="true" className="text-[12px] text-secondary" role="status">{draft.announcement}</p>
      {originalGoal.trim() ? (
        <details className="rounded border border-border p-2">
          <summary className="focus-ring min-h-11 cursor-pointer content-center text-[12px] text-secondary">{copy.original}</summary>
          <p className="whitespace-pre-wrap text-[12px] text-secondary [overflow-wrap:anywhere]">{originalGoal}</p>
        </details>
      ) : null}
      <div>
        <h3 className="text-[13px] font-medium text-primary">{copy.preview}</h3>
        <p className="mt-1 whitespace-pre-wrap rounded border border-border bg-input p-2 text-[12px] text-primary [overflow-wrap:anywhere]">{admission.text ?? copy.previewUnavailable}</p>
      </div>
      <p className="text-[12px] text-secondary" id={`${id}-reason`}>{reason ? copy[reason] : null}</p>
      <button
        aria-describedby={`${id}-reason`}
        className="focus-ring min-h-11 rounded border border-action-border bg-action px-3 py-2 text-[12px] text-white hover:bg-action-hover aria-disabled:opacity-45"
        aria-disabled={retired || Boolean(reason)}
        onClick={() => {
          if (retired || interactionRef.current.composing) return;
          const current = admitLocalRequest(draft.edits);
          if (current.text && !current.reason) onUse(current.text);
        }}
        type="button"
      >{originalGoal.trim() ? copy.replace : copy.use}</button>
    </div>
  );
}
