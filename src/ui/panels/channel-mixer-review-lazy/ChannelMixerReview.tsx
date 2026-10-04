import { useId, useLayoutEffect, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';

import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { CHANNEL_MIXER_EDITOR_COPY as COPY } from '@/ui/panels/properties/channelMixerReviewCopy';
import { CHANNEL_MIXER_WEIGHTS, type ChannelMixerApplyResult, type ChannelMixerRecipe, type ChannelMixerReviewOwner } from '@/ui/panels/properties/channelMixerReviewOwner';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_BODY_CLASS, DIALOG_FOOTER_CLASS, DIALOG_HEADER_CLASS, DIALOG_TITLE_CLASS, dialogSurfaceClass } from '@/ui/primitives/dialogLayout';
import { escapeBelongsToActiveDraft } from '@/ui/primitives/draftInput';
import { IconButton } from '@/ui/primitives/IconButton';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { applyChannelMixerReview, type ChannelMixerApply } from './channelMixerReviewApply';
import { boundedChannelMixerText, channelMixerDraft, channelMixerNumber, CHANNEL_MIXER_ROWS, readChannelMixerDraft,
  resetChannelMixerRow, reviewedChannelMixer, type ChannelMixerDraft, type ChannelMixerOutput } from './channelMixerReviewModel';

export interface ChannelMixerReviewProps {
  readonly owner: ChannelMixerReviewOwner;
  readonly original: ChannelMixerRecipe;
  readonly available: boolean;
  readonly message: string;
  readonly onClose: () => void;
  readonly onPresent: (owner: ChannelMixerReviewOwner) => boolean;
  readonly opener: WeakRef<HTMLElement>;
  readonly dispatch: (owner: ChannelMixerReviewOwner, candidate: ChannelMixerRecipe, apply: ChannelMixerApply) => ChannelMixerApplyResult;
}

const BUTTON = 'focus-ring ' + DIALOG_ACTION_HEIGHT_CLASS + ' rounded border border-border bg-input px-3 py-1.5 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:opacity-50';

/** Uncontrolled, always-mounted weight fields retain native text Undo through mode and summary changes. */
export function ChannelMixerReview({ owner, original, available, message, onClose, onPresent, opener, dispatch }: ChannelMixerReviewProps) {
  const [draft, setDraft] = useState<ChannelMixerDraft>(() => channelMixerDraft(original));
  const [feedback, setFeedback] = useState('');
  const formRef = useRef<HTMLFormElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const interactionRef = useRef<{ presented: boolean; finished: boolean; composing: boolean; focus: { name: string; text: string | null } | null }>({
    presented: false, finished: false, composing: false, focus: null,
  });
  const helpId = useId();
  const enabled = available && !interactionRef.current.finished;
  const closeMeta = dialogCloseMeta(COPY.title);
  const composing = () => interactionRef.current.composing || Boolean(formRef.current?.querySelector('[data-channel-mixer-composing="true"]'));
  const canReplace = () => {
    if (!enabled || interactionRef.current.finished) return false;
    if (composing()) { setFeedback(COPY.composing); return false; }
    return true;
  };
  const replaceDraft = (next: ChannelMixerDraft, output?: ChannelMixerOutput) => {
    if (!canReplace()) return;
    const form = formRef.current;
    if (!form) return;
    const fields = output ? CHANNEL_MIXER_ROWS.find((row) => row.name === output)?.fields ?? [] : CHANNEL_MIXER_WEIGHTS;
    for (const field of fields) {
      const input = form.elements.namedItem(field);
      if (input instanceof HTMLInputElement) { input.value = next[field]; input.removeAttribute('data-draft-active'); }
    }
    if (!output) {
      const input = form.elements.namedItem('monochrome');
      if (input instanceof HTMLInputElement) input.checked = next.monochrome;
    }
    interactionRef.current.focus = null;
    setDraft(next); setFeedback('');
  };
  useLayoutEffect(() => {
    if (enabled || !interactionRef.current.presented) return;
    const active = globalThis.document.activeElement;
    const dialog = closeRef.current?.closest('[data-channel-mixer-review]');
    if (active instanceof HTMLElement && dialog?.contains(active) && active.matches(':disabled')) closeRef.current?.focus({ preventScroll: true });
  }, [enabled]);

  return <DialogPrimitive.Root onOpenChange={(open) => { if (!open) onClose(); }} open>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: 'w-[min(720px,calc(100vw-24px))]' })}
        data-channel-mixer-review={owner.token} data-gimpshop-focus-layer="true"
        onOpenAutoFocus={(event) => {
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
          if (event.isComposing || event.keyCode === 229 || composing() || escapeBelongsToActiveDraft(event.target)) event.preventDefault();
        }}>
        <div className={DIALOG_HEADER_CLASS}>
          <DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
          <Tooltip content={closeMeta.tooltip} side="bottom"><DialogPrimitive.Close asChild>
            <IconButton label={closeMeta.ariaLabel} size="lg"><X aria-hidden="true" className="h-4 w-4" /></IconButton>
          </DialogPrimitive.Close></Tooltip>
        </div>
        <div className={DIALOG_BODY_CLASS + ' space-y-4'}>
          <DialogPrimitive.Description className="text-[12px] leading-5 text-secondary">{COPY.description}</DialogPrimitive.Description>
          <p className="text-[12px] leading-5 text-secondary">{COPY.settingsHelp}</p>
          <p className="text-[12px] leading-5 text-secondary">{COPY.monochromeHelp}</p>
          <form className="space-y-4" onSubmit={(event) => event.preventDefault()} ref={formRef}>
            <label className="flex min-h-9 flex-wrap items-center gap-2 text-[12px] text-primary">
              <input className="focus-ring h-4 w-4 accent-accent" defaultChecked={original.monochrome} disabled={!enabled}
                name="monochrome" onChange={(event) => {
                  if (!canReplace()) { event.currentTarget.checked = draft.monochrome; return; }
                  const checked = event.currentTarget.checked;
                  setDraft((previous) => ({ ...previous, monochrome: checked })); setFeedback('');
                }} type="checkbox" />{COPY.monochrome}
              <span className="text-secondary">{COPY.modeOriginal(original.monochrome)}</span>
            </label>
            {CHANNEL_MIXER_ROWS.map((row) => <fieldset className="space-y-3 rounded border border-border p-3" disabled={!enabled} key={row.name}>
              <legend className="px-1 text-[12px] font-medium text-primary">{COPY.outputs[row.name]}</legend>
              {draft.monochrome ? <p className="text-[12px] text-secondary">{row.name === 'red' ? COPY.grayscale : COPY.retained}</p> : null}
              <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-3">
                {row.fields.map((field, index) => <label className="min-w-0 space-y-1 text-[11px] text-secondary" key={field}>{COPY.inputs[index]}
                  <input aria-describedby={helpId} aria-label={COPY.fieldLabel(COPY.outputs[row.name], COPY.inputs[index])}
                    aria-invalid={channelMixerNumber(draft[field], field, original[field]) === null || undefined} autoComplete="off"
                    className="focus-ring block min-h-9 w-full rounded border border-control bg-input px-2 text-[12px] text-primary tabular-nums [@media(pointer:coarse)]:min-h-11"
                    defaultValue={Object.is(original[field], -0) ? '-0' : String(original[field])} inputMode="decimal" maxLength={64} name={field}
                    onBlur={(event) => { event.currentTarget.removeAttribute('data-draft-active'); }}
                    onFocus={(event) => {
                      interactionRef.current.focus = { name: event.currentTarget.name, text: event.currentTarget.value.length <= 64 ? event.currentTarget.value : null };
                      event.currentTarget.removeAttribute('data-draft-active');
                    }} onCompositionStart={(event) => {
                      interactionRef.current.composing = true;
                      event.currentTarget.setAttribute('data-channel-mixer-composing', 'true');
                      event.currentTarget.setAttribute('data-draft-active', 'true');
                    }} onCompositionEnd={(event) => {
                      interactionRef.current.composing = false;
                      event.currentTarget.removeAttribute('data-channel-mixer-composing');
                      const focus = interactionRef.current.focus;
                      if (focus?.name === event.currentTarget.name && event.currentTarget.value !== focus.text) event.currentTarget.setAttribute('data-draft-active', 'true');
                      else event.currentTarget.removeAttribute('data-draft-active');
                      const text = boundedChannelMixerText(event.currentTarget.value);
                      if (enabled && !interactionRef.current.finished) setDraft((previous) => ({ ...previous, [field]: text }));
                    }} onInput={(event) => {
                      if (!enabled || interactionRef.current.finished) return;
                      const focus = interactionRef.current.focus;
                      if (focus?.name === event.currentTarget.name && event.currentTarget.value !== focus.text) event.currentTarget.setAttribute('data-draft-active', 'true');
                      else event.currentTarget.removeAttribute('data-draft-active');
                      const text = boundedChannelMixerText(event.currentTarget.value);
                      setDraft((previous) => ({ ...previous, [field]: text })); setFeedback('');
                    }} onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composing()) return;
                      if (event.key === 'Escape' && escapeBelongsToActiveDraft(event.currentTarget)) {
                        event.preventDefault(); event.stopPropagation();
                        const focus = interactionRef.current.focus;
                        if (!focus || focus.name !== event.currentTarget.name) return;
                        const text = focus.text;
                        if (text === null) { setFeedback(COPY.longDraft); return; }
                        event.currentTarget.value = text;
                        event.currentTarget.removeAttribute('data-draft-active');
                        setDraft((previous) => ({ ...previous, [field]: text })); setFeedback('');
                      } else if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); event.currentTarget.blur(); }
                    }} type="text" />
                  <span className="block break-words tabular-nums">{COPY.originalValue(original[field])}</span>
                </label>)}
              </div>
              <button aria-label={COPY.resetLabel(COPY.outputs[row.name])} className={BUTTON} disabled={!enabled} onClick={() => {
                const current = formRef.current && readChannelMixerDraft(formRef.current);
                if (current) replaceDraft(resetChannelMixerRow(current, row.name), row.name);
              }} type="button">{COPY.reset}</button>
            </fieldset>)}
            <p className="text-[12px] leading-5 text-secondary" id={helpId}>{COPY.boundsHelp}</p>
            <button className={BUTTON} disabled={!enabled} onClick={() => replaceDraft(channelMixerDraft(original))} type="button">{COPY.restore}</button>
          </form>
          <section aria-label={COPY.rowSummary} className="space-y-2">
            <h3 className="text-[12px] font-medium text-primary">{COPY.rowSummary}</h3>
            <p className="text-[12px] leading-5 text-secondary">{COPY.totalsHelp}</p>
            {CHANNEL_MIXER_ROWS.map((row) => {
              const originalValues = row.fields.map((field) => original[field]);
              const parsed = row.fields.map((field) => channelMixerNumber(draft[field], field, original[field]));
              const candidateValues = parsed.every((value): value is number => value !== null) ? parsed : null;
              return <div className="rounded border border-border p-2" key={row.name}>
                <h4 className="text-[12px] font-medium text-primary">{COPY.outputs[row.name]}</h4>
                <dl className="mt-1 grid gap-2 text-[11px] leading-5 sm:grid-cols-2">
                  <div className="min-w-0"><dt className="text-secondary">{COPY.original}</dt><dd className="break-words text-primary tabular-nums">{COPY.rowValues(originalValues)}<br />{COPY.rowTotal(originalValues)}</dd></div>
                  <div className="min-w-0"><dt className="text-secondary">{COPY.candidate}</dt><dd className="break-words text-primary tabular-nums">{candidateValues ? <>{COPY.rowValues(candidateValues)}<br />{COPY.rowTotal(candidateValues)}</> : COPY.invalidRow}</dd></div>
                </dl>
              </div>;
            })}
          </section>
          {message || feedback || !enabled ? <p className="text-[12px] text-primary" role="status">{message || feedback || COPY.unavailable}</p> : null}
          <div className={DIALOG_FOOTER_CLASS + ' flex flex-wrap justify-end gap-2'}>
            <button className={BUTTON} onClick={onClose} ref={closeRef} type="button">{enabled ? COPY.cancel : COPY.close}</button>
            <button className={'focus-ring ' + DIALOG_ACTION_HEIGHT_CLASS + ' rounded border border-action-border bg-action px-3 py-1.5 text-[12px] text-white transition-colors duration-150 ease-pro hover:bg-action-hover disabled:opacity-50'}
              disabled={!enabled} onClick={(event) => {
                if (!canReplace() || !formRef.current) return;
                const next = readChannelMixerDraft(formRef.current);
                if (!next) { setFeedback(COPY.invalid); return; }
                setDraft(next);
                const candidate = reviewedChannelMixer(next, original);
                if (!candidate) { setFeedback(COPY.invalid); return; }
                interactionRef.current.finished = true;
                dispatch(owner, candidate, applyChannelMixerReview);
                if (globalThis.document.activeElement === event.currentTarget && globalThis.document.hasFocus()) closeRef.current?.focus({ preventScroll: true });
              }} type="button">{COPY.apply}</button>
          </div>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
