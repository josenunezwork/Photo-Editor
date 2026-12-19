import { useId, useLayoutEffect, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ArrowRight, Palette, X } from 'lucide-react';

import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { storedEffectColor, type EffectColorApplyResult, type EffectColorReviewOwner, type EffectColorSource } from '@/ui/panels/properties/effectColorReviewOwner';
import { DIALOG_BODY_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_HEADER_RICH_CLASS, DIALOG_PINNED_FOOTER_CLASS, DIALOG_RICH_TITLE_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBTITLE_CLASS, dialogSurfaceClass } from '@/ui/primitives/dialogLayout';
import { useQuietCloseTooltip } from '@/ui/primitives/Dialog';
import { DIALOG_SECTION_LABEL_CLASS, DialogIconTile } from '@/ui/primitives/dialogParts';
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

const INPUT = 'focus-ring block h-8 w-full min-w-0 rounded border-0 bg-control-fill px-2.5 font-mono text-[13px] text-primary transition-colors duration-150 ease-pro placeholder:text-muted hover:bg-control-fill-hover disabled:cursor-default disabled:text-muted disabled:hover:bg-control-fill [@media(pointer:coarse)]:h-11';
const CHOICE = 'btn btn-quiet focus-ring mo-press flex min-h-10 min-w-0 items-center gap-2.5 rounded bg-control-fill px-2.5 py-1.5 text-left text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover';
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
  const closeTooltip = useQuietCloseTooltip(true);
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
          closeTooltip.wake();
          if ((interactionRef.current.composing || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
            && event.target instanceof Element && event.target.closest('[data-effect-color-action]')) {
            event.preventDefault(); event.stopPropagation();
          }
        }} onPointerMove={closeTooltip.wake} onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (!onPresent(owner)) return;
          interactionRef.current.presented = true;
          (inputRef.current?.disabled === false ? inputRef.current : closeRef.current)?.focus({ preventScroll: true });
          inputRef.current?.select();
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
        <div className={DIALOG_HEADER_RICH_CLASS}>
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <DialogIconTile icon={Palette} tone="tool" />
            <div className="flex min-w-0 flex-1 flex-col">
              <DialogPrimitive.Title className={DIALOG_RICH_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
              <p className={DIALOG_SUBTITLE_CLASS}>{COPY.target(owner.effectLabel, owner.label)}</p>
            </div>
          </div>
          <Tooltip content={closeMeta.tooltip} {...closeTooltip.tooltip} side="bottom"><DialogPrimitive.Close asChild>
            <IconButton label={closeMeta.ariaLabel} size="lg"><X aria-hidden="true" className="h-4 w-4" /></IconButton>
          </DialogPrimitive.Close></Tooltip>
        </div>
        <div className={DIALOG_BODY_CLASS + ' space-y-4'}>
          <DialogPrimitive.Description className="text-[12px] leading-5 text-secondary">{COPY.description}</DialogPrimitive.Description>
          <form className="space-y-1.5" onSubmit={(event) => event.preventDefault()}>
            <label className={'block space-y-1.5 ' + DIALOG_SECTION_LABEL_CLASS}>{COPY.hex}
              <input aria-describedby={helpId} aria-invalid={candidate === null || undefined} autoComplete="off" spellCheck={false}
                className={INPUT}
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
            <p className="text-[11px] leading-4 text-muted" id={helpId}>{COPY.help}</p>
          </form>
          <div className="flex items-center gap-3 rounded-floating bg-control-fill p-3">
            {([{ label: COPY.original, hex: originalHex }, { label: COPY.candidate, hex: candidate }]).map(({ label, hex }, index) => <div className="flex min-w-0 flex-1 items-center gap-2.5" key={label}>
              {index === 1 ? <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted" /> : null}
              {hex ? <span aria-hidden="true" className="h-8 w-8 shrink-0 rounded shadow-[inset_0_0_0_1px_rgba(128,128,128,0.35)]" style={{ backgroundColor: hex }} /> : null}
              <div className="min-w-0">
                <p className={DIALOG_SECTION_LABEL_CLASS}>{label}</p>
                <p className="break-words font-mono text-[12px] text-primary">{hex?.toUpperCase() ?? COPY.invalid}</p>
              </div>
            </div>)}
            {candidate ? <p className="shrink-0 text-[11px] text-secondary">{candidate === originalHex ? COPY.unchanged : COPY.changed}</p> : null}
          </div>
          <section aria-label={COPY.sources} className="space-y-3">
            <div className="space-y-0.5">
              <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.sources}</h3>
              <p className="text-[11px] leading-4 text-muted">{COPY.sourceHelp}</p>
            </div>
            {sources.length === 0 ? <p className="text-[12px] text-muted">{COPY.empty}</p> : null}
            {GROUPS.map((group) => {
              const choices = sources.filter((source) => source.group === group);
              if (choices.length === 0) return null;
              return <fieldset className="min-w-0 border-0 p-0" disabled={!enabled} key={group}>
                <legend className="mb-1.5 p-0 text-[11px] font-medium text-secondary">{COPY.groups[group]}</legend>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {choices.map((source) => <button aria-label={COPY.sourceChoiceLabel(source.label, source.hex)} className={CHOICE}
                    data-effect-color-action key={source.key}
                    onClick={() => replace(source.hex)} type="button">
                    <span aria-hidden="true" className="h-6 w-6 shrink-0 rounded shadow-[inset_0_0_0_1px_rgba(128,128,128,0.35)]" style={{ backgroundColor: source.hex }} />
                    <span className="min-w-0"><span className="block break-words">{source.label}</span>
                      <span className="block font-mono text-[11px] text-secondary">{source.hex.toUpperCase()}</span>
                      {source.detail ? <span className="block break-words text-[11px] text-muted">{source.detail}</span> : null}
                    </span>
                  </button>)}
                </div>
              </fieldset>;
            })}
          </section>
          {message || feedback || !enabled ? <p className="text-[12px] text-primary" role="status">{message || feedback || COPY.unavailable}</p> : null}
        </div>
        <div className={DIALOG_PINNED_FOOTER_CLASS + ' justify-between'}>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} data-effect-color-action disabled={!enabled} onClick={() => { if (originalHex) replace(originalHex); }} type="button">{COPY.restore}</button>
          <div className="flex items-center gap-2">
            <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} ref={closeRef} type="button">{enabled ? COPY.cancel : COPY.close}</button>
            <button className={DIALOG_SUBMIT_BUTTON_CLASS}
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
