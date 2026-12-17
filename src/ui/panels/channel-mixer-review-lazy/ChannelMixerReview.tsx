import { useId, useLayoutEffect, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { SlidersHorizontal, X } from 'lucide-react';

import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { ChannelMixerMatrix, type ChannelMixerCell } from '@/ui/panels/properties/custom/ChannelMixerMatrix';
import { CHANNEL_MIXER_EDITOR_COPY as COPY } from '@/ui/panels/properties/channelMixerReviewCopy';
import { CHANNEL_MIXER_WEIGHTS, type ChannelMixerApplyResult, type ChannelMixerRecipe, type ChannelMixerReviewOwner, type ChannelMixerWeight } from '@/ui/panels/properties/channelMixerReviewOwner';
import { ChoiceControl } from '@/ui/primitives/Checkbox';
import { useQuietCloseTooltip } from '@/ui/primitives/Dialog';
import {
  DIALOG_BODY_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_HEADER_RICH_CLASS,
  DIALOG_RICH_TITLE_CLASS,
  DIALOG_SCROLL_HINT_STYLE,
  DIALOG_SPLIT_FOOTER_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
  dialogSurfaceClass,
} from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails, DialogIconTile } from '@/ui/primitives/dialogParts';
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

const CHANNEL_DOT_CLASS: Record<ChannelMixerOutput, string> = {
  red: 'bg-[#ef4444]',
  green: 'bg-[#22c55e]',
  blue: 'bg-[#3b82f6]',
};

const FIELD_CLASS =
  'focus-ring h-8 w-full rounded bg-elevated px-2 text-right text-[12px] text-primary tabular-nums shadow-[inset_0_0_0_1px_var(--hairline)] transition-colors duration-150 ease-pro hover:bg-control-fill-hover disabled:cursor-not-allowed disabled:opacity-40 aria-[invalid=true]:shadow-[inset_0_0_0_1.5px_var(--danger)] [@media(pointer:coarse)]:min-h-11';

/** The row's weights as one percent figure, so float noise such as 1.0999999999999999 never reaches the screen. */
const rowTotalText = (values: readonly number[]): string =>
  `Row total: ${Number((values.reduce((sum, value) => sum + value, 0) * 100).toFixed(1))}%`;

const MATRIX_RANGE = { min: -2, max: 2, step: 0.01 } as const;

const QUIET_ROW_BUTTON =
  'focus-ring rounded px-2 py-1 text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 [@media(pointer:coarse)]:min-h-11';

/** Uncontrolled, always-mounted weight fields retain native text Undo through mode and summary changes. */
export function ChannelMixerReview({ owner, original, available, message, onClose, onPresent, opener, dispatch }: ChannelMixerReviewProps) {
  const [draft, setDraft] = useState<ChannelMixerDraft>(() => channelMixerDraft(original));
  const [feedback, setFeedback] = useState('');
  const formRef = useRef<HTMLFormElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const interactionRef = useRef<{ presented: boolean; finished: boolean; composing: boolean; focus: { name: string; text: string | null } | null }>({
    presented: false, finished: false, composing: false, focus: null,
  });
  const baseId = useId();
  const helpId = `${baseId}-help`;
  const enabled = available && !interactionRef.current.finished;
  const closeMeta = dialogCloseMeta(COPY.title);
  const closeTooltip = useQuietCloseTooltip(true);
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
  const updateFieldFromSlider = (field: ChannelMixerWeight, nextValue: number) => {
    if (!canReplace()) return;
    const form = formRef.current;
    if (!form) return;
    const text = Object.is(nextValue, -0) || nextValue === 0 ? '0' : String(Number(nextValue.toFixed(6)));
    const input = form.elements.namedItem(field);
    if (input instanceof HTMLInputElement) {
      input.value = text;
      input.removeAttribute('data-draft-active');
    }
    interactionRef.current.focus = null;
    setDraft((previous) => ({ ...previous, [field]: text }));
    setFeedback('');
  };
  useLayoutEffect(() => {
    if (enabled || !interactionRef.current.presented) return;
    const active = globalThis.document.activeElement;
    const dialog = closeRef.current?.closest('[data-channel-mixer-review]');
    if (active instanceof HTMLElement && dialog?.contains(active) && active.matches(':disabled')) closeRef.current?.focus({ preventScroll: true });
  }, [enabled]);

  const matrixValues = {} as Record<ChannelMixerWeight, number>;
  const matrixDefaults = {} as Record<ChannelMixerWeight, number>;
  for (const field of CHANNEL_MIXER_WEIGHTS) {
    matrixValues[field] = channelMixerNumber(draft[field], field, original[field]) ?? 0;
    matrixDefaults[field] = field[0] === field[1] ? 1 : 0;
  }

  return <DialogPrimitive.Root onOpenChange={(open) => { if (!open) onClose(); }} open>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: 'w-[min(680px,calc(100vw-24px))]' }) + ' data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out'}
        data-channel-mixer-review={owner.token} data-gimpshop-focus-layer="true"
        onKeyDownCapture={closeTooltip.wake}
        onPointerMove={closeTooltip.wake}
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
        <div className={DIALOG_HEADER_RICH_CLASS}>
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <DialogIconTile icon={SlidersHorizontal} tone="tool" />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <DialogPrimitive.Title className={DIALOG_RICH_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="text-[12px] leading-4 text-secondary">{COPY.description}</DialogPrimitive.Description>
            </div>
          </div>
          <Tooltip content={closeMeta.tooltip} {...closeTooltip.tooltip} side="bottom"><DialogPrimitive.Close asChild>
            <IconButton label={closeMeta.ariaLabel} size="lg"><X aria-hidden="true" className="h-4 w-4" /></IconButton>
          </DialogPrimitive.Close></Tooltip>
        </div>
        <div className={DIALOG_BODY_CLASS + ' dialog-scroll-hint space-y-3 pt-1'} style={DIALOG_SCROLL_HINT_STYLE}>
          <span className="sr-only" id={helpId}>{COPY.boundsHelp}</span>
          <form className="space-y-3" onSubmit={(event) => event.preventDefault()} ref={formRef}>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-floating bg-control-fill px-3 py-2">
              <ChoiceControl defaultChecked={original.monochrome} disabled={!enabled}
                label={COPY.monochrome}
                name="monochrome" onChange={(event) => {
                  if (!canReplace()) { event.currentTarget.checked = draft.monochrome; return; }
                  const checked = event.currentTarget.checked;
                  setDraft((previous) => ({ ...previous, monochrome: checked })); setFeedback('');
                }} rowClassName="min-h-8 [@media(pointer:coarse)]:min-h-11" type="checkbox" />
              <span className="text-[11px] text-muted">{COPY.modeOriginal(original.monochrome)}</span>
            </div>

            <div className="rounded-floating bg-control-fill p-3" data-channel-mixer-matrix=""
              {...(enabled ? {} : { inert: '' })}>
              <div className={DIALOG_SECTION_LABEL_CLASS + ' mb-2'}>Weights at a glance</div>
              <ChannelMixerMatrix defaultValues={matrixDefaults} label="Channel mixer weights" onChange={(cell: ChannelMixerCell, next) => updateFieldFromSlider(cell, next)}
                values={matrixValues} {...MATRIX_RANGE} />
            </div>

            {CHANNEL_MIXER_ROWS.map((row) => {
              const parsed = row.fields.map((field) => channelMixerNumber(draft[field], field, original[field]));
              const candidateValues = parsed.every((value): value is number => value !== null) ? parsed : null;
              const inactiveInMono = draft.monochrome && row.name !== 'red';
              return <fieldset className={'space-y-2 rounded-floating bg-control-fill p-3 transition-opacity duration-150' + (inactiveInMono ? ' opacity-70' : '')} disabled={!enabled} key={row.name}>
                <legend className="sr-only">{COPY.outputs[row.name]}</legend>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${CHANNEL_DOT_CLASS[row.name]}`} />
                    <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.outputs[row.name]}</span>
                    {draft.monochrome ? (
                      <span className={row.name === 'red'
                        ? 'rounded-full bg-accent-surface px-2 py-0.5 text-[10px] font-medium text-accent'
                        : 'rounded-full bg-control-fill-hover px-2 py-0.5 text-[10px] font-medium text-muted'}>
                        {row.name === 'red' ? COPY.grayscale : COPY.retained}
                      </span>
                    ) : null}
                    <span className={'text-[11px] tabular-nums ' + (candidateValues ? 'text-muted' : 'font-medium text-danger')}>
                      {candidateValues ? rowTotalText(candidateValues) : COPY.invalidRow}
                    </span>
                  </div>
                  <button aria-label={COPY.resetLabel(COPY.outputs[row.name])} className={QUIET_ROW_BUTTON} disabled={!enabled} onClick={() => {
                    const current = formRef.current && readChannelMixerDraft(formRef.current);
                    if (current) replaceDraft(resetChannelMixerRow(current, row.name), row.name);
                  }} type="button">{COPY.reset}</button>
                </div>
                <DialogDetails summary="Exact values">
                <div className="space-y-1.5">
                  {row.fields.map((field, index) => {
                    const inputId = `${baseId}-${field}`;
                    const fieldValue = parsed[index];
                    const invalid = fieldValue === null;
                    return <div className="grid grid-cols-[76px_minmax(0,1fr)_76px] items-center gap-2.5" key={field}>
                      <label className="truncate text-[12px] text-secondary" htmlFor={inputId}>{COPY.inputs[index]}</label>
                      <input aria-describedby={helpId} aria-label={COPY.fieldLabel(COPY.outputs[row.name], COPY.inputs[index])}
                        aria-invalid={invalid || undefined} autoComplete="off"
                        className={FIELD_CLASS}
                        defaultValue={Object.is(original[field], -0) ? '-0' : String(original[field])} id={inputId} inputMode="decimal" maxLength={64} name={field}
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
                      <span className="truncate text-right text-[11px] text-muted tabular-nums">{COPY.originalValue(original[field])}</span>
                    </div>;
                  })}
                </div>
                </DialogDetails>
              </fieldset>;
            })}
          </form>

          <DialogDetails summary={COPY.rowSummary}>
            <section aria-label={COPY.rowSummary} className="space-y-2.5">
              <div className="divide-y divide-hairline overflow-hidden rounded-floating bg-control-fill">
                {CHANNEL_MIXER_ROWS.map((row) => {
                  const originalValues = row.fields.map((field) => original[field]);
                  const parsed = row.fields.map((field) => channelMixerNumber(draft[field], field, original[field]));
                  const candidateValues = parsed.every((value): value is number => value !== null) ? parsed : null;
                  return <div className="px-3 py-2" key={row.name}>
                    <div className="flex items-center gap-2">
                      <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${CHANNEL_DOT_CLASS[row.name]}`} />
                      <h4 className="text-[12px] font-medium text-primary">{COPY.outputs[row.name]}</h4>
                    </div>
                    <dl className="mt-1 grid gap-2 text-[11px] leading-4 sm:grid-cols-2">
                      <div className="min-w-0"><dt className="text-muted">{COPY.original}</dt><dd className="break-words text-secondary tabular-nums">{COPY.rowValues(originalValues)} · {rowTotalText(originalValues)}</dd></div>
                      <div className="min-w-0"><dt className="text-muted">{COPY.candidate}</dt><dd className="break-words text-primary tabular-nums">{candidateValues ? `${COPY.rowValues(candidateValues)} · ${rowTotalText(candidateValues)}` : COPY.invalidRow}</dd></div>
                    </dl>
                  </div>;
                })}
              </div>
              <div className="space-y-1 text-[11px] leading-4 text-muted">
                <p>{COPY.boundsHelp}</p>
                <p>{COPY.settingsHelp}</p>
                <p>{COPY.monochromeHelp}</p>
                <p>{COPY.totalsHelp}</p>
              </div>
            </section>
          </DialogDetails>

          {message || feedback || !enabled ? (
            <p className="rounded-floating bg-warn-surface px-3 py-2 text-[12px] text-primary" role="status">
              {message || feedback || COPY.unavailable}
            </p>
          ) : null}

          <div className={DIALOG_SPLIT_FOOTER_CLASS + ' flex-wrap items-center'}>
            <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={!enabled} onClick={() => replaceDraft(channelMixerDraft(original))} type="button">{COPY.restore}</button>
            <div className="flex flex-wrap items-center gap-2">
              <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} ref={closeRef} type="button">{enabled ? COPY.cancel : COPY.close}</button>
              <button className={DIALOG_SUBMIT_BUTTON_CLASS}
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
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
