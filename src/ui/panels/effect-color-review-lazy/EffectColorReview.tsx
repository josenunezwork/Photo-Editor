import { useId, useLayoutEffect, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';

import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { storedEffectColor, type EffectColorApplyResult, type EffectColorReviewOwner, type EffectColorSource } from '@/ui/panels/properties/effectColorReviewOwner';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_BODY_CLASS, DIALOG_FOOTER_CLASS, DIALOG_HEADER_CLASS, DIALOG_TITLE_CLASS, dialogSurfaceClass } from '@/ui/primitives/dialogLayout';
import { escapeBelongsToActiveDraft } from '@/ui/primitives/draftInput';
import { IconButton } from '@/ui/primitives/IconButton';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { EFFECT_COLOR_EDITOR_COPY as COPY } from './effectColorReviewCopy';
import { boundedEffectColorText, EFFECT_COLOR_TEXT_LIMIT, reviewedEffectColor } from './effectColorReviewModel';

export interface EffectColorReviewProps {
  readonly owner: EffectColorReviewOwner;
  readonly original: string;
  readonly sources: readonly EffectColorSource[];
  readonly available: boolean;
  readonly message: string;
  readonly onClose: () => void;
  readonly onPresent: (owner: EffectColorReviewOwner) => boolean;
  readonly opener: WeakRef<HTMLElement>;
  readonly dispatch: (owner: EffectColorReviewOwner, candidate: string) => EffectColorApplyResult;
}

const BUTTON = 'focus-ring ' + DIALOG_ACTION_HEIGHT_CLASS + ' rounded border border-border bg-input px-3 py-1.5 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:opacity-50';
const GROUPS = ['working', 'saved', 'captured'] as const;

/** Keep the text field native and uncontrolled so ordinary typing and text Undo never replace its DOM owner. */
export function EffectColorReview({ owner, original, sources, available, message, onClose, onPresent, opener, dispatch }: EffectColorReviewProps) {
  const originalHex = storedEffectColor(original);
  const [draft, setDraft] = useState(originalHex ?? '');
  const [feedback, setFeedback] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const interactionRef = useRef({ presented: false, finished: false, composing: false, focusText: '' });
  const helpId = useId();
  const candidate = reviewedEffectColor(draft);
  const enabled = available && !interactionRef.current.finished;
  const closeMeta = dialogCloseMeta(COPY.title);
  const canReplace = () => {
    if (!enabled || interactionRef.current.finished) return false;
    if (interactionRef.current.composing) { setFeedback(COPY.composing); return false; }
    return true;
  };
  const replace = (hex: string) => {
    if (!canReplace() || !inputRef.current) return;
    inputRef.current.value = hex;
    inputRef.current.removeAttribute('data-draft-active');
    interactionRef.current.focusText = hex;
    setDraft(hex); setFeedback('');
  };
  useLayoutEffect(() => {
    if (enabled || !interactionRef.current.presented) return;
    const active = globalThis.document.activeElement;
    const dialog = closeRef.current?.closest('[data-effect-color-review]');
    if (active instanceof HTMLElement && dialog?.contains(active) && active.matches(':disabled')) closeRef.current?.focus({ preventScroll: true });
  }, [enabled]);

  return <DialogPrimitive.Root onOpenChange={(open) => { if (!open) onClose(); }} open>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: 'w-[min(560px,calc(100vw-24px))]' })}
        data-effect-color-review={owner.token} data-gimpshop-focus-layer="true"
        onPointerDownCapture={(event) => {
          if (interactionRef.current.composing && event.target instanceof Element && event.target.closest('[data-effect-color-action]')) {
            event.preventDefault(); event.stopPropagation();
          }
        }} onClickCapture={(event) => {
          if (interactionRef.current.composing && event.target instanceof Element && event.target.closest('[data-effect-color-action]')) {
            event.preventDefault(); event.stopPropagation();
          }
        }} onKeyDownCapture={(event) => {
          if ((interactionRef.current.composing || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
            && event.target instanceof Element && event.target.closest('[data-effect-color-action]')) {
            event.preventDefault(); event.stopPropagation();
          }
        }} onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (!onPresent(owner)) return;
          interactionRef.current.presented = true;
          closeRef.current?.focus({ preventScroll: true });
        }} onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!interactionRef.current.presented || globalThis.document.visibilityState !== 'visible' || !globalThis.document.hasFocus()) return;
          const active = globalThis.document.activeElement;
          if (active instanceof HTMLElement && active.isConnected && active !== globalThis.document.body
            && active !== globalThis.document.documentElement && !active.closest('[data-gimpshop-focus-layer="true"][data-state="closed"]')) return;
          const target = opener.deref();
          if (target?.isConnected && target.getClientRects().length > 0 && getComputedStyle(target).visibility === 'visible'
            && !target.closest('[hidden], [inert], [aria-hidden="true"]')) target.focus({ preventScroll: true });
        }} onEscapeKeyDown={(event) => {
          if (event.isComposing || event.keyCode === 229 || interactionRef.current.composing || escapeBelongsToActiveDraft(event.target)) event.preventDefault();
        }}>
        <div className={DIALOG_HEADER_CLASS}>
          <DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
          <Tooltip content={closeMeta.tooltip} side="bottom"><DialogPrimitive.Close asChild>
            <IconButton label={closeMeta.ariaLabel} size="lg"><X aria-hidden="true" className="h-4 w-4" /></IconButton>
          </DialogPrimitive.Close></Tooltip>
        </div>
        <div className={DIALOG_BODY_CLASS + ' space-y-4'}>
          <DialogPrimitive.Description className="text-[12px] leading-5 text-secondary">{COPY.description}</DialogPrimitive.Description>
          <p className="text-[12px] font-medium text-primary">{COPY.target(owner.effectLabel, owner.label)}</p>
          <form className="space-y-2" onSubmit={(event) => event.preventDefault()}>
            <label className="block space-y-1 text-[12px] text-secondary">{COPY.hex}
              <input aria-describedby={helpId} aria-invalid={candidate === null || undefined} autoComplete="off" spellCheck={false}
                className="focus-ring block min-h-9 w-full rounded border border-control bg-input px-2 font-mono text-[12px] text-primary [@media(pointer:coarse)]:min-h-11"
                defaultValue={originalHex ?? ''} disabled={!enabled} maxLength={EFFECT_COLOR_TEXT_LIMIT} placeholder={COPY.placeholder} ref={inputRef}
                onBlur={(event) => event.currentTarget.removeAttribute('data-draft-active')}
                onFocus={(event) => {
                  interactionRef.current.focusText = boundedEffectColorText(event.currentTarget.value);
                  event.currentTarget.removeAttribute('data-draft-active');
                }} onCompositionStart={(event) => {
                  interactionRef.current.composing = true;
                  event.currentTarget.setAttribute('data-draft-active', 'true');
                }} onCompositionEnd={(event) => {
                  interactionRef.current.composing = false;
                  if (enabled && !interactionRef.current.finished) setDraft(boundedEffectColorText(event.currentTarget.value));
                  if (event.currentTarget.value === interactionRef.current.focusText) event.currentTarget.removeAttribute('data-draft-active');
                }} onInput={(event) => {
                  if (!enabled || interactionRef.current.finished) return;
                  if (event.currentTarget.value !== interactionRef.current.focusText) event.currentTarget.setAttribute('data-draft-active', 'true');
                  else event.currentTarget.removeAttribute('data-draft-active');
                  setDraft(boundedEffectColorText(event.currentTarget.value)); setFeedback('');
                }} onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || interactionRef.current.composing) return;
                  if (event.key === 'Escape' && escapeBelongsToActiveDraft(event.currentTarget)) {
                    event.preventDefault(); event.stopPropagation();
                    event.currentTarget.value = interactionRef.current.focusText;
                    event.currentTarget.removeAttribute('data-draft-active');
                    setDraft(interactionRef.current.focusText); setFeedback('');
                  }
                }} />
            </label>
            <p className="text-[11px] leading-5 text-secondary" id={helpId}>{COPY.help}</p>
            <button className={BUTTON} data-effect-color-action disabled={!enabled} onClick={() => { if (originalHex) replace(originalHex); }} type="button">{COPY.restore}</button>
          </form>
          <dl className="grid grid-cols-2 gap-3 rounded border border-border bg-canvas p-3">
            {([{ label: COPY.original, hex: originalHex }, { label: COPY.candidate, hex: candidate }]).map(({ label, hex }) => <div className="min-w-0 space-y-2" key={label}>
              <dt className="text-[11px] text-secondary">{label}</dt>
              <dd className="flex items-center gap-2 font-mono text-[12px] text-primary">
                {hex ? <span aria-hidden="true" className="h-8 w-8 shrink-0 rounded border border-control" style={{ backgroundColor: hex }} /> : null}
                <span className="break-all">{hex?.toUpperCase() ?? COPY.invalid}</span>
              </dd>
            </div>)}
          </dl>
          {candidate ? <p className="text-[11px] text-secondary">{candidate === originalHex ? COPY.unchanged : COPY.changed}</p> : null}
          <section aria-label={COPY.sources} className="space-y-3">
            <h3 className="text-[12px] font-medium text-primary">{COPY.sources}</h3>
            <p className="text-[11px] leading-5 text-secondary">{COPY.sourceHelp}</p>
            {GROUPS.map((group) => {
              const choices = sources.filter((source) => source.group === group);
              return <fieldset className="space-y-2 rounded border border-border p-2" disabled={!enabled} key={group}>
                <legend className="px-1 text-[11px] font-medium text-secondary">{COPY.groups[group]}</legend>
                {choices.length === 0 ? <p className="text-[11px] text-muted">{COPY.empty}</p> : <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {choices.map((source) => <button aria-label={COPY.sourceChoiceLabel(source.label, source.hex)} className={BUTTON + ' flex min-w-0 items-center gap-2 text-left'}
                    data-effect-color-action key={source.key}
                    onClick={() => replace(source.hex)} type="button">
                    <span aria-hidden="true" className="h-6 w-6 shrink-0 rounded border border-control" style={{ backgroundColor: source.hex }} />
                    <span className="min-w-0"><span className="block break-words">{source.label}</span>
                      <span className="block font-mono text-[10px] text-secondary">{source.hex.toUpperCase()}</span>
                      {source.detail ? <span className="block break-words text-[10px] text-muted">{source.detail}</span> : null}
                    </span>
                  </button>)}
                </div>}
              </fieldset>;
            })}
          </section>
          {message || feedback || !enabled ? <p className="text-[12px] text-primary" role="status">{message || feedback || COPY.unavailable}</p> : null}
          <div className={DIALOG_FOOTER_CLASS + ' flex flex-wrap justify-end gap-2'}>
            <button className={BUTTON} onClick={onClose} ref={closeRef} type="button">{enabled ? COPY.cancel : COPY.close}</button>
            <button className={'focus-ring ' + DIALOG_ACTION_HEIGHT_CLASS + ' rounded border border-action-border bg-action px-3 py-1.5 text-[12px] text-white transition-colors duration-150 ease-pro hover:bg-action-hover disabled:opacity-50'}
              data-effect-color-action disabled={!enabled} onClick={(event) => {
                if (!canReplace() || !inputRef.current) return;
                const text = boundedEffectColorText(inputRef.current.value);
                setDraft(text);
                const next = reviewedEffectColor(inputRef.current.value);
                if (!next) { setFeedback(COPY.invalid); return; }
                interactionRef.current.finished = true;
                dispatch(owner, next);
                if (globalThis.document.activeElement === event.currentTarget && globalThis.document.hasFocus()) closeRef.current?.focus({ preventScroll: true });
              }} type="button">{COPY.apply}</button>
          </div>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
