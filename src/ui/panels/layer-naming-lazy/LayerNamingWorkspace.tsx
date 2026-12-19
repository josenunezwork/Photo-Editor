import { useId, useRef, useState } from 'react';
import { Pencil, TriangleAlert } from 'lucide-react';

import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails } from '@/ui/primitives/dialogParts';
import type { LayerNamingPhase } from '@/ui/panels/useLayerNamingWorkflow';
import type { LayerNamingReview } from './layerNamingModel';
import { LAYER_NAMING_COPY as COPY } from './layerNamingCopy';

export { buildLayerNamingReview, layerNamingMembers, layerNamingSuccessorMatches } from './layerNamingModel';

export interface LayerNamingWorkspaceProps {
  readonly review: LayerNamingReview;
  readonly documentName: string;
  readonly phase: LayerNamingPhase;
  readonly message: string;
  readonly bindContent: (node: HTMLElement | null) => void;
  readonly onPresent: () => boolean;
  readonly onApply: (names: readonly string[]) => void;
  readonly onClose: () => void;
}

const INLINE_CONTROL_BUTTON_CLASS =
  'focus-ring inline-flex h-8 shrink-0 items-center justify-center rounded bg-control-fill px-2.5 text-[12px] font-medium text-primary transition-[color,background-color,transform] duration-[var(--motion-fast)] ease-pro hover:bg-control-fill-hover active:scale-[.98] aria-disabled:cursor-not-allowed aria-disabled:opacity-50 [@media(pointer:coarse)]:min-h-11';
const INPUT = 'focus-ring h-8 w-full min-w-0 rounded border-0 bg-control-fill px-2.5 text-[13px] text-primary transition-colors duration-150 ease-pro placeholder:text-muted hover:bg-control-fill-hover read-only:opacity-70 aria-[invalid=true]:shadow-[inset_0_0_0_1.5px_var(--warn)] [@media(pointer:coarse)]:min-h-11';
const NOTE = 'text-[11px] leading-4 text-secondary';

/** Inert names remain mounted on retirement; only a fresh visit replaces the review. */
export function LayerNamingWorkspace({ review, documentName, phase, message, bindContent, onPresent, onApply, onClose }: LayerNamingWorkspaceProps) {
  const [draft, setDraft] = useState(() => ({ names: review.members.map((member) => member.originalName), base: '', notice: '' }));
  const firstInputRef = useRef<HTMLInputElement>(null);
  const composingRef = useRef(false);
  const fieldId = useId();
  const enabled = phase === 'ready' && !review.reason;
  const invalid = draft.names.some((name) => !name.trim());
  const apply = () => {
    if (!enabled || composingRef.current) return;
    if (invalid) { setDraft((old) => ({ ...old, notice: COPY.blank })); return; }
    onApply(draft.names);
  };
  const number = () => {
    if (!enabled || composingRef.current) return;
    const base = draft.base.trim();
    if (!base) { setDraft((old) => ({ ...old, notice: COPY.blankBase })); return; }
    setDraft((old) => ({ ...old, names: review.members.map((_, index) => COPY.numbered(base, index)), notice: '' }));
  };
  const status = message || review.reason || draft.notice || (invalid ? COPY.blank : '');
  const closeLabel = phase === 'ready' ? COPY.close : COPY.done;
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const initialFocusRef = enabled ? firstInputRef : surfaceRef;
  const present = (surface: HTMLDivElement) => {
    surface.setAttribute('data-layer-naming-dialog', 'true');
    onPresent();
  };
  return <Dialog
    bindContent={(node) => { surfaceRef.current = node; bindContent(node); }}
    description={COPY.description}
    descriptionClassName="mb-4 text-[12px] leading-5 text-secondary"
    footer={<>
      <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{closeLabel}</button>
      <button aria-disabled={!enabled} className={DIALOG_SUBMIT_BUTTON_CLASS + ' aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-action aria-disabled:hover:ring-0 aria-disabled:active:scale-100'}
        onClick={apply} type="button">{COPY.apply}</button>
    </>}
    icon={Pencil}
    initialFocusRef={initialFocusRef}
    onOpenChange={(open) => { if (!open && !composingRef.current) onClose(); }}
    onPresent={present}
    open
    restoreFocusToOpener={false}
    subtitle={COPY.subtitle(documentName, review.members.length)}
    subtitleTitle={COPY.subtitle(documentName, review.members.length)}
    surfaceWidthClass="w-[min(640px,calc(100vw-24px))]"
    title={COPY.title}>
    <div className="space-y-4"
      onCompositionEnd={() => { composingRef.current = false; }}
      onCompositionStart={() => { composingRef.current = true; }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (composingRef.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault();
      }}>
          <DialogDetails summary={COPY.rules}>
            <div className="space-y-1.5 pl-1 text-[12px] leading-5">
              <p>{COPY.behavior}</p>
              <p id={fieldId + '-hint'}>{COPY.nameHint}</p>
            </div>
          </DialogDetails>
          <section className="space-y-1.5">
            <label className={DIALOG_SECTION_LABEL_CLASS + ' block'} htmlFor={fieldId + '-base'}>{COPY.baseName}</label>
            <div className="flex gap-2">
              <input aria-describedby={fieldId + '-number-hint'} className={INPUT + ' flex-1'} form="" id={fieldId + '-base'}
                onChange={(event) => { const base = event.currentTarget.value; setDraft((old) => ({ ...old, base, notice: '' })); }}
                placeholder={COPY.basePlaceholder} readOnly={!enabled} type="text" value={draft.base} />
              <button aria-disabled={!enabled} className={INLINE_CONTROL_BUTTON_CLASS} onClick={number} type="button">{COPY.number}</button>
            </div>
            <p className={NOTE} id={fieldId + '-number-hint'}>{COPY.numberHint}</p>
          </section>
          <section className="space-y-2">
            <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.selection(review.members.length)}</h3>
            <ol className="space-y-3">
              {review.members.map((member, index) => {
                const changed = (draft.names[index] ?? '') !== member.originalName;
                const originalId = fieldId + '-original-' + index.toString();
                return <li className="min-w-0 space-y-1 text-[12px]" key={member.id}>
                <p className="break-words text-[13px] font-medium text-primary" title={COPY.identity(member.id)}>{member.path}</p>
                <label className="sr-only" htmlFor={fieldId + '-name-' + index.toString()}>{COPY.proposed}</label>
                <input aria-describedby={changed ? fieldId + '-hint ' + originalId : fieldId + '-hint'}
                  aria-invalid={!draft.names[index]?.trim() || undefined} aria-label={COPY.field(member.path, member.id)}
                  className={INPUT} form="" id={fieldId + '-name-' + index.toString()}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setDraft((old) => ({ ...old, names: old.names.map((name, position) => position === index ? value : name), notice: '' }));
                  }} placeholder={COPY.proposed} readOnly={!enabled} ref={index === 0 ? firstInputRef : undefined} type="text" value={draft.names[index] ?? ''} />
                {member.group ? <p className={NOTE}>{COPY.group}</p> : null}
                {member.hidden ? <p className={NOTE}>{COPY.hidden}</p> : null}
                {member.collapsed ? <p className={NOTE}>{COPY.collapsed}</p> : null}
                {member.locked ? <p className={NOTE}>{COPY.locked}</p> : null}
                {changed ? <p className={NOTE + ' whitespace-pre-wrap break-words'} id={originalId}>
                  {COPY.original}: {member.originalName || COPY.emptyOriginal}
                </p> : null}
              </li>;
              })}
            </ol>
          </section>
          <div aria-atomic="true" role="status"
            className={status ? 'flex items-start gap-2 rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-4 text-primary' : 'sr-only'}>
            {status ? <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} /> : null}
            <span className="min-w-0 break-words">{status}</span>
          </div>
    </div>
  </Dialog>;
}
