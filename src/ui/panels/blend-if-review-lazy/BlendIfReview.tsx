import { useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';

import { BLEND_IF_BANDS, BLEND_IF_CHANNEL_LABEL, blendIfTrackGradient, type BlendIfBand } from '@/lib/shell/blendIfMeta';
import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { BLEND_IF_CHANNELS, type BlendIf, type BlendIfChannel, type BlendIfRange } from '@/model/Layer';
import { BLEND_IF_RANGE_FIELDS, type BlendIfApplyResult, type BlendIfReviewOwner } from '@/ui/panels/properties/blendIfReviewOwner';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_BODY_CLASS, DIALOG_FOOTER_CLASS, DIALOG_HEADER_CLASS, DIALOG_TITLE_CLASS, dialogSurfaceClass } from '@/ui/primitives/dialogLayout';
import { escapeBelongsToActiveDraft } from '@/ui/primitives/draftInput';
import { IconButton } from '@/ui/primitives/IconButton';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { BLEND_IF_EDITOR_COPY as COPY } from './blendIfReviewCopy';
import { blendIfDraft, blendIfFieldName, boundedBlendIfText, resetBlendIfBand, reviewedBlendIf, reviewedBlendIfBand, type BlendIfDraft } from './blendIfReviewModel';

export interface BlendIfReviewProps {
  readonly owner: BlendIfReviewOwner;
  readonly original: BlendIf;
  readonly available: boolean;
  readonly message: string;
  readonly onClose: () => void;
  readonly onPresent: (owner: BlendIfReviewOwner) => boolean;
  readonly opener: WeakRef<HTMLElement>;
  readonly dispatch: (owner: BlendIfReviewOwner, candidate: BlendIf) => BlendIfApplyResult;
}

const BUTTON = 'focus-ring ' + DIALOG_ACTION_HEIGHT_CLASS + ' rounded border border-border bg-input px-3 py-1.5 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:opacity-50';

function RangeStrip({ range, channel, label }: { readonly range: BlendIfRange | null; readonly channel: BlendIfChannel; readonly label: string }) {
  const percent = (value: number) => (value * 100 / 255).toString() + '%';
  return <div className="space-y-1">
    <p className="text-[11px] text-secondary">{label} · {BLEND_IF_CHANNEL_LABEL[channel]}</p>
    {range ? <>
      <div aria-hidden="true" className="h-5 overflow-hidden rounded border border-border bg-input">
        <div className="h-full" style={{ backgroundImage: blendIfTrackGradient(channel),
          maskImage: `linear-gradient(to right, transparent ${percent(range.blackFull)}, black ${percent(range.blackFade)}, black ${percent(range.whiteFade)}, transparent ${percent(range.whiteFull)})` }} />
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-secondary">
        {BLEND_IF_RANGE_FIELDS.map((field) => <div className="flex justify-between gap-2" key={field}>
          <dt>{COPY.endpoints[field]}</dt><dd className="tabular-nums text-primary">{range[field]}</dd>
        </div>)}
      </dl>
    </> : <p className="text-[11px] text-secondary">{COPY.invalidBand}</p>}
  </div>;
}

/** Native text inputs retain their own Undo and composition; only explicit draft replacements write their values. */
export function BlendIfReview({ owner, original, available, message, onClose, onPresent, opener, dispatch }: BlendIfReviewProps) {
  const [draft, setDraft] = useState<BlendIfDraft>(() => blendIfDraft(original));
  const [feedback, setFeedback] = useState('');
  const formRef = useRef<HTMLFormElement | null>(null);
  const interactionRef = useRef<{ presented: boolean; finished: boolean; composing: boolean; focus: { name: string; text: string } | null }>({
    presented: false, finished: false, composing: false, focus: null,
  });
  const enabled = available && !interactionRef.current.finished;
  const closeMeta = dialogCloseMeta(COPY.title);
  const composing = () => interactionRef.current.composing || Boolean(formRef.current?.querySelector('[data-blend-if-composing="true"]'));
  const canReplace = () => {
    if (!enabled || interactionRef.current.finished) return false;
    if (composing()) { setFeedback(COPY.composing); return false; }
    return true;
  };
  const replaceDraft = (next: BlendIfDraft, band?: BlendIfBand) => {
    if (!canReplace()) return;
    const form = formRef.current;
    if (!form) return;
    for (const currentBand of band ? [band] : BLEND_IF_BANDS) {
      for (const field of BLEND_IF_RANGE_FIELDS) {
        const input = form.elements.namedItem(blendIfFieldName(currentBand, field));
        if (input instanceof HTMLInputElement) {
          input.value = next[currentBand][field];
          input.removeAttribute('data-draft-active');
        }
      }
    }
    const channel = form.elements.namedItem('channel');
    if (channel instanceof HTMLSelectElement) channel.value = next.channel;
    interactionRef.current.focus = null;
    setDraft(next);
    setFeedback('');
  };
  const readDraft = (): BlendIfDraft | null => {
    const form = formRef.current;
    if (!form || !canReplace()) return null;
    const fields = new FormData(form);
    const readBand = (band: BlendIfBand) => ({
      blackFull: boundedBlendIfText(String(fields.get(blendIfFieldName(band, 'blackFull')) ?? '')),
      blackFade: boundedBlendIfText(String(fields.get(blendIfFieldName(band, 'blackFade')) ?? '')),
      whiteFade: boundedBlendIfText(String(fields.get(blendIfFieldName(band, 'whiteFade')) ?? '')),
      whiteFull: boundedBlendIfText(String(fields.get(blendIfFieldName(band, 'whiteFull')) ?? '')),
    });
    const channel = fields.get('channel');
    if (!BLEND_IF_CHANNELS.some((entry) => entry === channel)) { setFeedback(COPY.invalid); return null; }
    return { channel: channel as BlendIfChannel, thisLayer: readBand('thisLayer'), underlying: readBand('underlying') };
  };
  return <DialogPrimitive.Root onOpenChange={(open) => { if (!open) onClose(); }} open>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: 'w-[min(620px,calc(100vw-24px))]' })}
        data-blend-if-review={owner.token} data-gimpshop-focus-layer="true"
        onOpenAutoFocus={(event) => {
          if (!onPresent(owner)) { event.preventDefault(); return; }
          interactionRef.current.presented = true;
        }} onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!interactionRef.current.presented) return;
          const active = globalThis.document.activeElement;
          const claimed = active instanceof HTMLElement && active.isConnected && active !== globalThis.document.body
            && active !== globalThis.document.documentElement
            && active.closest('[data-gimpshop-focus-layer="true"][data-state="closed"]') === null;
          if (claimed) return;
          const target = opener.deref();
          if (target?.isConnected) target.focus({ preventScroll: true });
          else globalThis.document.getElementById('canvas-workspace')?.focus({ preventScroll: true });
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
          <p className="text-[12px] leading-5 text-secondary">{COPY.stripHelp}</p>
          <form className="space-y-4" onSubmit={(event) => event.preventDefault()} ref={formRef}>
            <label className="flex items-center gap-3 text-[12px] text-secondary">{COPY.channel}
              <select className="focus-ring min-h-9 rounded border border-control bg-input px-2 text-primary [@media(pointer:coarse)]:min-h-11" defaultValue={original.channel}
                disabled={!enabled} name="channel" onChange={(event) => {
                  const channel = event.currentTarget.value;
                  if (!enabled || interactionRef.current.finished || !BLEND_IF_CHANNELS.some((entry) => entry === channel)) return;
                  setDraft((previous) => ({ ...previous, channel: channel as BlendIfChannel })); setFeedback('');
                }}>
                {BLEND_IF_CHANNELS.map((channel) => <option key={channel} value={channel}>{BLEND_IF_CHANNEL_LABEL[channel]}</option>)}
              </select>
            </label>
            {BLEND_IF_BANDS.map((band) => <fieldset className="space-y-3 rounded border border-border p-3" disabled={!enabled} key={band}>
              <legend className="px-1 text-[12px] font-medium text-primary">{COPY.bands[band]}</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                <RangeStrip channel={original.channel} label={COPY.original} range={original[band]} />
                <RangeStrip channel={draft.channel} label={COPY.candidate} range={reviewedBlendIfBand(draft[band])} />
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {BLEND_IF_RANGE_FIELDS.map((field) => <label className="space-y-1 text-[11px] text-secondary" key={field}>{COPY.endpoints[field]}
                  <input aria-label={COPY.fieldLabel(COPY.bands[band], COPY.endpoints[field])}
                    aria-invalid={!/^\d{1,3}$/.test(draft[band][field]) || Number(draft[band][field]) > 255 || undefined}
                    autoComplete="off" className="focus-ring block min-h-9 w-full rounded border border-control bg-input px-2 text-[12px] text-primary tabular-nums [@media(pointer:coarse)]:min-h-11"
                    defaultValue={String(original[band][field])} inputMode="numeric" maxLength={4} name={blendIfFieldName(band, field)}
                    onBlur={(event) => { event.currentTarget.removeAttribute('data-draft-active'); }}
                    onFocus={(event) => {
                      interactionRef.current.focus = { name: event.currentTarget.name, text: boundedBlendIfText(event.currentTarget.value) };
                      event.currentTarget.removeAttribute('data-draft-active');
                    }} onCompositionStart={(event) => {
                      interactionRef.current.composing = true;
                      event.currentTarget.setAttribute('data-blend-if-composing', 'true');
                      event.currentTarget.setAttribute('data-draft-active', 'true');
                    }} onCompositionEnd={(event) => {
                      interactionRef.current.composing = false;
                      event.currentTarget.removeAttribute('data-blend-if-composing');
                      const text = boundedBlendIfText(event.currentTarget.value);
                      const focus = interactionRef.current.focus;
                      if (focus?.name === event.currentTarget.name && event.currentTarget.value !== focus.text) event.currentTarget.setAttribute('data-draft-active', 'true');
                      else event.currentTarget.removeAttribute('data-draft-active');
                      if (enabled && !interactionRef.current.finished) setDraft((previous) => ({ ...previous, [band]: { ...previous[band], [field]: text } }));
                    }} onInput={(event) => {
                      const input = event.currentTarget;
                      if (!enabled || interactionRef.current.finished) return;
                      const focus = interactionRef.current.focus;
                      if (focus?.name === input.name && input.value !== focus.text) input.setAttribute('data-draft-active', 'true');
                      else input.removeAttribute('data-draft-active');
                      const text = boundedBlendIfText(input.value);
                      setDraft((previous) => ({ ...previous, [band]: { ...previous[band], [field]: text } })); setFeedback('');
                    }} onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composing()) return;
                      if (event.key === 'Escape' && escapeBelongsToActiveDraft(event.currentTarget)) {
                        event.preventDefault(); event.stopPropagation();
                        const focus = interactionRef.current.focus;
                        if (!focus || focus.name !== event.currentTarget.name) return;
                        event.currentTarget.value = focus.text;
                        event.currentTarget.removeAttribute('data-draft-active');
                        setDraft((previous) => ({ ...previous, [band]: { ...previous[band], [field]: focus.text } })); setFeedback('');
                      } else if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); event.currentTarget.blur(); }
                    }} type="text" />
                </label>)}
              </div>
              <button aria-label={COPY.resetLabel(COPY.bands[band])} className={BUTTON} disabled={!enabled}
                onClick={() => replaceDraft(resetBlendIfBand(draft, band), band)} type="button">{COPY.resetBand}</button>
            </fieldset>)}
            <p className="text-[12px] leading-5 text-secondary">{COPY.orderHelp}</p>
            <p className="text-[12px] leading-5 text-secondary">{COPY.defaultHelp}</p>
            <button className={BUTTON} disabled={!enabled} onClick={() => replaceDraft(blendIfDraft(original))} type="button">{COPY.restore}</button>
          </form>
          {message || feedback || !enabled ? <p className="text-[12px] text-primary" role="status">{message || feedback || COPY.unavailable}</p> : null}
          <div className={DIALOG_FOOTER_CLASS + ' flex justify-end gap-2'}>
            <button className={BUTTON} onClick={onClose} type="button">{COPY.close}</button>
            <button className={'focus-ring ' + DIALOG_ACTION_HEIGHT_CLASS + ' rounded border border-action-border bg-action px-3 py-1.5 text-[12px] text-white transition-colors duration-150 ease-pro hover:bg-action-hover disabled:opacity-50'}
              disabled={!enabled} onClick={() => {
                const nextDraft = readDraft();
                if (!nextDraft) return;
                setDraft(nextDraft);
                const candidate = reviewedBlendIf(nextDraft);
                if (!candidate) { setFeedback(COPY.invalid); return; }
                interactionRef.current.finished = true;
                dispatch(owner, candidate);
              }} type="button">{COPY.apply}</button>
          </div>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
