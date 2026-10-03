import { useId, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';

import { DIALOG_BODY_CLASS, DIALOG_HEADER_CLASS, DIALOG_TITLE_CLASS, dialogSurfaceClass } from '@/ui/primitives/dialogLayout';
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

const BUTTON = 'focus-ring min-h-11 rounded border border-control bg-input px-3 text-[12px] text-primary hover:bg-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50 md:min-h-9 [@media(pointer:coarse)]:min-h-11';
const INPUT = 'focus-ring min-h-11 w-full rounded border border-control bg-input px-3 text-[13px] text-primary read-only:opacity-70';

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
  return <DialogPrimitive.Root onOpenChange={(open) => { if (!open && !composingRef.current) onClose(); }} open>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55" />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: 'w-[min(760px,calc(100vw-24px))]' })}
        data-gimpshop-focus-layer="true" data-layer-naming-dialog="true" ref={bindContent}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (onPresent()) {
            if (enabled && firstInputRef.current) firstInputRef.current.focus({ preventScroll: true });
            else if (event.target instanceof HTMLElement) event.target.focus({ preventScroll: true });
          }
        }}
        onCompositionStart={() => { composingRef.current = true; }}
        onCompositionEnd={() => { composingRef.current = false; }}
        onEscapeKeyDown={(event) => {
          if (composingRef.current || event.isComposing || event.keyCode === 229) event.preventDefault();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (composingRef.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault();
        }}>
        <div className={DIALOG_HEADER_CLASS}>
          <DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
          <button className={BUTTON} onClick={onClose} type="button">{phase === 'ready' ? COPY.close : COPY.done}</button>
        </div>
        <div className={DIALOG_BODY_CLASS + ' space-y-4'}>
          <DialogPrimitive.Description className="text-[12px] leading-5 text-secondary">{COPY.description}</DialogPrimitive.Description>
          <p className="break-words text-[12px] text-primary">{documentName}</p>
          <p className="text-[12px] leading-5 text-secondary">{COPY.behavior}</p>
          <p className="text-[12px] leading-5 text-secondary" id={fieldId + '-hint'}>{COPY.nameHint}</p>
          <section className="space-y-2 rounded border border-border bg-input p-3">
            <label className="block text-[12px] font-medium text-primary" htmlFor={fieldId + '-base'}>{COPY.baseName}</label>
            <div className="flex flex-wrap gap-2">
              <input aria-describedby={fieldId + '-number-hint'} className={INPUT + ' min-w-0 flex-1'} form="" id={fieldId + '-base'}
                onChange={(event) => { const base = event.currentTarget.value; setDraft((old) => ({ ...old, base, notice: '' })); }}
                placeholder={COPY.basePlaceholder} readOnly={!enabled} type="text" value={draft.base} />
              <button aria-disabled={!enabled} className={BUTTON} onClick={number} type="button">{COPY.number}</button>
            </div>
            <p className="text-[12px] leading-5 text-secondary" id={fieldId + '-number-hint'}>{COPY.numberHint}</p>
          </section>
          <section className="space-y-2">
            <h3 className="text-[12px] font-medium text-primary">{COPY.selection(review.members.length)}</h3>
            <ol className="space-y-3">
              {review.members.map((member, index) => <li className="min-w-0 space-y-2 rounded border border-border bg-input p-3 text-[12px]" key={member.id}>
                <p className="break-words font-medium text-primary">{member.path}</p>
                <p className="break-words text-secondary">{COPY.identity(member.id)}</p>
                <p className="whitespace-pre-wrap break-words text-secondary" id={fieldId + '-original-' + index.toString()}>
                  {COPY.original}: {member.originalName || COPY.emptyOriginal}
                </p>
                <label className="block font-medium text-primary" htmlFor={fieldId + '-name-' + index.toString()}>{COPY.proposed}</label>
                <input aria-describedby={fieldId + '-hint ' + fieldId + '-original-' + index.toString()}
                  aria-invalid={!draft.names[index]?.trim() || undefined} aria-label={COPY.field(member.path, member.id)}
                  className={INPUT} form="" id={fieldId + '-name-' + index.toString()}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setDraft((old) => ({ ...old, names: old.names.map((name, position) => position === index ? value : name), notice: '' }));
                  }} readOnly={!enabled} ref={index === 0 ? firstInputRef : undefined} type="text" value={draft.names[index] ?? ''} />
                {member.group ? <p className="text-secondary">{COPY.group}</p> : null}
                {member.hidden ? <p className="text-secondary">{COPY.hidden}</p> : null}
                {member.collapsed ? <p className="text-secondary">{COPY.collapsed}</p> : null}
                {member.locked ? <p className="text-secondary">{COPY.locked}</p> : null}
              </li>)}
            </ol>
          </section>
          <p aria-atomic="true" className="min-h-5 break-words text-[12px] leading-5 text-primary" role="status">
            {message || review.reason || draft.notice || (invalid ? COPY.blank : '')}
          </p>
          <div className="sticky bottom-0 -mx-4 -mb-4 flex flex-wrap justify-end gap-2 border-t border-border bg-panel px-4 py-3">
            <button className={BUTTON} onClick={onClose} type="button">{phase === 'ready' ? COPY.close : COPY.done}</button>
            <button aria-disabled={!enabled} className="focus-ring min-h-11 rounded border border-action-border bg-action px-3 text-[12px] text-white hover:bg-action-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50 md:min-h-9 [@media(pointer:coarse)]:min-h-11"
              onClick={apply} type="button">{COPY.apply}</button>
          </div>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
