import { useId, useLayoutEffect, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';

import { CHANNEL_LABELS, LEVELS_CHANNELS } from '@/engine/ops/registry';
import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import type { LevelsChannel, LevelsMap } from '@/model/AdjustmentNode';
import { LEVELS_CLAMP_FIELDS, LEVELS_NUMBER_FIELDS, type LevelsApplyResult, type LevelsReviewOwner } from '@/ui/panels/properties/levelsReviewOwner';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_BODY_CLASS, DIALOG_FOOTER_CLASS, DIALOG_HEADER_CLASS, DIALOG_TITLE_CLASS, dialogSurfaceClass } from '@/ui/primitives/dialogLayout';
import { escapeBelongsToActiveDraft } from '@/ui/primitives/draftInput';
import { IconButton } from '@/ui/primitives/IconButton';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { LEVELS_EDITOR_COPY as COPY } from './levelsReviewCopy';
import { boundedLevelsText, levelsDraft, levelsFieldName, levelsNumber, readLevelsDraft, resetLevelsChannel, reviewedLevels, reviewedLevelsChannel, type LevelsDraft } from './levelsReviewModel';

export interface LevelsReviewProps {
  readonly owner: LevelsReviewOwner;
  readonly original: LevelsMap;
  readonly available: boolean;
  readonly message: string;
  readonly onClose: () => void;
  readonly onPresent: (owner: LevelsReviewOwner) => boolean;
  readonly opener: WeakRef<HTMLElement>;
  readonly dispatch: (owner: LevelsReviewOwner, candidate: LevelsMap) => LevelsApplyResult;
}

const BUTTON = 'focus-ring ' + DIALOG_ACTION_HEIGHT_CLASS + ' rounded border border-border bg-input px-3 py-1.5 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:opacity-50';

/** Hidden channels stay mounted so their native text Undo and unfinished drafts survive channel changes. */
export function LevelsReview({ owner, original, available, message, onClose, onPresent, opener, dispatch }: LevelsReviewProps) {
  const [draft, setDraft] = useState<LevelsDraft>(() => levelsDraft(original));
  const [channel, setChannel] = useState<LevelsChannel>('value');
  const [feedback, setFeedback] = useState('');
  const formRef = useRef<HTMLFormElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const interactionRef = useRef<{ presented: boolean; finished: boolean; composing: boolean; focus: { name: string; text: string | null } | null }>({
    presented: false, finished: false, composing: false, focus: null,
  });
  const helpId = useId();
  const enabled = available && !interactionRef.current.finished;
  const closeMeta = dialogCloseMeta(COPY.title);
  const composing = () => interactionRef.current.composing || Boolean(formRef.current?.querySelector('[data-levels-composing="true"]'));
  const canReplace = () => {
    if (!enabled || interactionRef.current.finished) return false;
    if (composing()) { setFeedback(COPY.composing); return false; }
    return true;
  };
  const replaceDraft = (next: LevelsDraft, onlyChannel?: LevelsChannel) => {
    if (!canReplace()) return;
    const form = formRef.current;
    if (!form) return;
    for (const currentChannel of onlyChannel ? [onlyChannel] : LEVELS_CHANNELS) {
      for (const field of LEVELS_NUMBER_FIELDS) {
        const input = form.elements.namedItem(levelsFieldName(currentChannel, field));
        if (input instanceof HTMLInputElement) {
          input.value = next[currentChannel][field];
          input.removeAttribute('data-draft-active');
        }
      }
      for (const field of LEVELS_CLAMP_FIELDS) {
        const input = form.elements.namedItem(levelsFieldName(currentChannel, field));
        if (input instanceof HTMLInputElement) input.checked = next[currentChannel][field];
      }
    }
    interactionRef.current.focus = null;
    setDraft(next);
    setFeedback('');
  };
  useLayoutEffect(() => {
    if (enabled || !interactionRef.current.presented) return;
    const active = globalThis.document.activeElement;
    const dialog = closeRef.current?.closest('[data-levels-review]');
    if (active instanceof HTMLElement && dialog?.contains(active) && active.matches(':disabled')) closeRef.current?.focus({ preventScroll: true });
  }, [enabled]);

  return <DialogPrimitive.Root onOpenChange={(open) => { if (!open) onClose(); }} open>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: 'w-[min(720px,calc(100vw-24px))]' })}
        data-levels-review={owner.token} data-gimpshop-focus-layer="true"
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
          <p className="text-[12px] leading-5 text-secondary">{COPY.alphaHelp}</p>
          <form className="space-y-4" onSubmit={(event) => event.preventDefault()} ref={formRef}>
            <label className="flex items-center gap-3 text-[12px] text-secondary">{COPY.channel}
              <select className="focus-ring min-h-9 rounded border border-control bg-input px-2 text-primary [@media(pointer:coarse)]:min-h-11"
                disabled={!enabled} value={channel} onChange={(event) => {
                  if (!canReplace()) return;
                  const next = event.currentTarget.value;
                  if (!LEVELS_CHANNELS.some((entry) => entry === next)) return;
                  const current = formRef.current && readLevelsDraft(formRef.current);
                  if (!current) return;
                  setDraft(current); setChannel(next as LevelsChannel); setFeedback('');
                }}>
                {LEVELS_CHANNELS.map((entry) => <option key={entry} value={entry}>{CHANNEL_LABELS[entry]}</option>)}
              </select>
            </label>
            {LEVELS_CHANNELS.map((entry) => <fieldset className="space-y-3 rounded border border-border p-3" disabled={!enabled}
              hidden={entry !== channel} key={entry}>
              <legend className="px-1 text-[12px] font-medium text-primary">{CHANNEL_LABELS[entry]}</legend>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {LEVELS_NUMBER_FIELDS.map((field) => {
                  const value = levelsNumber(draft[entry][field], field);
                  const pairInvalid = field === 'gamma' ? false : field === 'lowInput' || field === 'highInput'
                    ? Number(draft[entry].lowInput) > Number(draft[entry].highInput)
                    : Number(draft[entry].lowOutput) > Number(draft[entry].highOutput);
                  return <label className="min-w-0 space-y-1 text-[11px] text-secondary" key={field}>{COPY.fields[field]}
                    <input aria-describedby={helpId} aria-label={COPY.fieldLabel(CHANNEL_LABELS[entry], COPY.fields[field])}
                      aria-invalid={value === null || pairInvalid || undefined} autoComplete="off"
                      className="focus-ring block min-h-9 w-full rounded border border-control bg-input px-2 text-[12px] text-primary tabular-nums [@media(pointer:coarse)]:min-h-11"
                      defaultValue={String(original[entry][field])} inputMode="decimal" maxLength={32} name={levelsFieldName(entry, field)}
                      onBlur={(event) => { event.currentTarget.removeAttribute('data-draft-active'); }}
                      onFocus={(event) => {
                        interactionRef.current.focus = { name: event.currentTarget.name, text: event.currentTarget.value.length <= 32 ? event.currentTarget.value : null };
                        event.currentTarget.removeAttribute('data-draft-active');
                      }} onCompositionStart={(event) => {
                        interactionRef.current.composing = true;
                        event.currentTarget.setAttribute('data-levels-composing', 'true');
                        event.currentTarget.setAttribute('data-draft-active', 'true');
                      }} onCompositionEnd={(event) => {
                        interactionRef.current.composing = false;
                        event.currentTarget.removeAttribute('data-levels-composing');
                        const focus = interactionRef.current.focus;
                        if (focus?.name === event.currentTarget.name && event.currentTarget.value !== focus.text) event.currentTarget.setAttribute('data-draft-active', 'true');
                        else event.currentTarget.removeAttribute('data-draft-active');
                        const text = boundedLevelsText(event.currentTarget.value);
                        if (enabled && !interactionRef.current.finished) setDraft((previous) => ({ ...previous, [entry]: { ...previous[entry], [field]: text } }));
                      }} onInput={(event) => {
                        if (!enabled || interactionRef.current.finished) return;
                        const input = event.currentTarget;
                        const focus = interactionRef.current.focus;
                        if (focus?.name === input.name && input.value !== focus.text) input.setAttribute('data-draft-active', 'true');
                        else input.removeAttribute('data-draft-active');
                        const text = boundedLevelsText(input.value);
                        setDraft((previous) => ({ ...previous, [entry]: { ...previous[entry], [field]: text } })); setFeedback('');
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
                          setDraft((previous) => ({ ...previous, [entry]: { ...previous[entry], [field]: text } })); setFeedback('');
                        } else if (event.key === 'Enter') {
                          event.preventDefault(); event.stopPropagation();
                          event.currentTarget.blur();
                        }
                      }} type="text" />
                  </label>;
                })}
              </div>
              <div className="flex flex-wrap gap-4">
                {LEVELS_CLAMP_FIELDS.map((field) => <label className="flex min-h-9 items-center gap-2 text-[12px] text-primary" key={field}>
                  <input aria-label={COPY.fieldLabel(CHANNEL_LABELS[entry], COPY.clamps[field])} className="focus-ring h-4 w-4 accent-accent"
                    defaultChecked={original[entry][field]} name={levelsFieldName(entry, field)} onChange={(event) => {
                      if (!canReplace()) { event.currentTarget.checked = draft[entry][field]; return; }
                      const checked = event.currentTarget.checked;
                      setDraft((previous) => ({ ...previous, [entry]: { ...previous[entry], [field]: checked } })); setFeedback('');
                    }} type="checkbox" />{COPY.clamps[field]}
                </label>)}
              </div>
            </fieldset>)}
            <p className="text-[12px] leading-5 text-secondary" id={helpId}>{COPY.orderHelp}</p>
            <div className="flex flex-wrap gap-2">
              <button aria-label={COPY.resetLabel(CHANNEL_LABELS[channel])} className={BUTTON} disabled={!enabled} onClick={() => {
                const current = formRef.current && readLevelsDraft(formRef.current);
                if (current) replaceDraft(resetLevelsChannel(current, channel), channel);
              }} type="button">{COPY.reset}</button>
              <button className={BUTTON} disabled={!enabled} onClick={() => replaceDraft(levelsDraft(original))} type="button">{COPY.restore}</button>
            </div>
          </form>
          <section aria-label={COPY.summary} className="space-y-2">
            <h3 className="text-[12px] font-medium text-primary">{COPY.summary}</h3>
            {LEVELS_CHANNELS.map((entry) => {
              const candidate = reviewedLevelsChannel(draft[entry]);
              const unchanged = candidate && [...LEVELS_NUMBER_FIELDS, ...LEVELS_CLAMP_FIELDS].every((field) => candidate[field] === original[entry][field]);
              return <div className="rounded border border-border p-2" key={entry}>
                <h4 className="text-[12px] font-medium text-primary">{CHANNEL_LABELS[entry]} · {candidate ? unchanged ? COPY.unchanged : COPY.changed : COPY.invalidChannel}</h4>
                <dl className="mt-1 grid gap-2 text-[11px] leading-5 sm:grid-cols-2">
                  <div className="min-w-0"><dt className="text-secondary">{COPY.original}</dt><dd className="break-words text-primary tabular-nums">{COPY.summaryValues(original[entry])}</dd></div>
                  <div className="min-w-0"><dt className="text-secondary">{COPY.candidate}</dt><dd className="break-words text-primary tabular-nums">{candidate ? COPY.summaryValues(candidate) : COPY.invalidChannel}</dd></div>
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
                const nextDraft = readLevelsDraft(formRef.current);
                if (!nextDraft) { setFeedback(COPY.invalid); return; }
                setDraft(nextDraft);
                const candidate = reviewedLevels(nextDraft);
                if (!candidate) { setFeedback(COPY.invalid); return; }
                interactionRef.current.finished = true;
                dispatch(owner, candidate);
                if (globalThis.document.activeElement === event.currentTarget && globalThis.document.hasFocus()) closeRef.current?.focus({ preventScroll: true });
              }} type="button">{COPY.apply}</button>
          </div>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
