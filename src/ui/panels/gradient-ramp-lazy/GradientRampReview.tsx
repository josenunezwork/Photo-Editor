import { useId, useLayoutEffect, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Palette, X } from 'lucide-react';

import type { GradientRamp } from '@/model/AdjustmentNode';
import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { ColorSwatch } from '@/ui/primitives/ColorSwatch';
import { useQuietCloseTooltip } from '@/ui/primitives/Dialog';
import {
  DIALOG_BODY_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_HEADER_RICH_CLASS, DIALOG_PINNED_FOOTER_CLASS, DIALOG_RICH_TITLE_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBTITLE_CLASS, dialogSurfaceClass,
} from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails, DialogIconTile } from '@/ui/primitives/dialogParts';
import { escapeBelongsToActiveDraft } from '@/ui/primitives/draftInput';
import { IconButton } from '@/ui/primitives/IconButton';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { copyGradientRamp, type GradientRampApplyResult, type GradientRampReviewOwner } from '@/ui/panels/properties/gradientRampReviewOwner';
import { RAMP_EDITOR_COPY as COPY } from './gradientRampReviewCopy';
import { rampNumber, rampPreview, replaceRampStop, reviewedStop, type RampFields } from './gradientRampReviewModel';

export interface GradientRampReviewProps {
  readonly owner: GradientRampReviewOwner;
  readonly original: GradientRamp;
  readonly available: boolean;
  readonly message: string;
  readonly onClose: () => void;
  readonly onPresent: (owner: GradientRampReviewOwner) => boolean;
  readonly opener: WeakRef<HTMLElement>;
  readonly dispatch: (owner: GradientRampReviewOwner, candidate: GradientRamp, presented: () => boolean) => GradientRampApplyResult;
}

const QUIET_BUTTON = 'focus-ring h-8 shrink-0 rounded bg-control-fill px-3 text-[12px] font-medium text-primary hover:bg-control-fill-hover disabled:opacity-50';
const STOP_PILL = 'focus-ring inline-flex h-8 items-center gap-1.5 rounded bg-control-fill px-2.5 text-[12px] text-primary hover:bg-control-fill-hover disabled:opacity-50 '
  + 'aria-pressed:bg-accent-surface aria-pressed:font-medium aria-pressed:shadow-[inset_0_0_0_1.5px_var(--accent)]';

/** Uncontrolled text preserves native text Undo; only valid blur/Enter values settle into the detached ramp. */
function RampField({ name, label, value, valid, disabled, onCommit }: {
  readonly name: string;
  readonly label: string;
  readonly value: string;
  readonly valid: (text: string) => boolean;
  readonly disabled: boolean;
  readonly onCommit: (text: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const composingRef = useRef(false);
  const [dirty, setDirty] = useState(false);
  const [invalid, setInvalid] = useState(false);
  useLayoutEffect(() => {
    if (!dirty && !composingRef.current && inputRef.current && inputRef.current.value !== value) inputRef.current.value = value;
  }, [dirty, value]);
  const settle = () => {
    const input = inputRef.current;
    if (!input || composingRef.current || disabled) return;
    if (!valid(input.value)) { setInvalid(true); return; }
    onCommit(input.value);
    setDirty(false);
    setInvalid(false);
  };
  return <label className="block space-y-1 text-[12px] text-secondary">{label}
    <input aria-invalid={invalid || undefined} autoComplete="off" className="focus-ring block h-8 w-full min-w-0 rounded border-0 bg-control-fill px-2.5 text-[13px] text-primary tabular-nums hover:bg-control-fill-hover"
      data-draft-active={dirty ? 'true' : undefined} defaultValue={value} disabled={disabled} maxLength={name === 'color' ? 7 : 64} name={name}
      onBlur={settle} onCompositionEnd={(event) => {
        composingRef.current = false;
        event.currentTarget.removeAttribute('data-ramp-composing');
        if (event.currentTarget.value !== value) event.currentTarget.setAttribute('data-draft-active', 'true');
        else event.currentTarget.removeAttribute('data-draft-active');
        setDirty(event.currentTarget.value !== value);
        setInvalid(!valid(event.currentTarget.value));
      }} onCompositionStart={(event) => {
        composingRef.current = true;
        event.currentTarget.setAttribute('data-ramp-composing', 'true');
        event.currentTarget.setAttribute('data-draft-active', 'true');
      }} onInput={(event) => {
        const changed = event.currentTarget.value !== value;
        if (changed) event.currentTarget.setAttribute('data-draft-active', 'true');
        else event.currentTarget.removeAttribute('data-draft-active');
        setDirty(changed);
        if (!composingRef.current) setInvalid(!valid(event.currentTarget.value));
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composingRef.current) return;
        if (event.key === 'Escape' && event.currentTarget.getAttribute('data-draft-active') === 'true') {
          event.preventDefault(); event.stopPropagation();
          event.currentTarget.value = value;
          event.currentTarget.removeAttribute('data-draft-active');
          setDirty(false); setInvalid(false);
        } else if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
      }} ref={inputRef} type="text" />
  </label>;
}

export function GradientRampReview({ owner, original, available, message, onClose, onPresent, opener, dispatch }: GradientRampReviewProps) {
  const [candidate, setCandidate] = useState(() => copyGradientRamp(original));
  const candidateRef = useRef(candidate);
  const [selectedId, setSelectedId] = useState(original.stops[0]!.id);
  const [localMessage, setLocalMessage] = useState('');
  const [finished, setFinished] = useState(false);
  const [addPosition, setAddPosition] = useState('0.5');
  const formRef = useRef<HTMLFormElement | null>(null);
  const presentedRef = useRef(false);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const wasEnabledRef = useRef(false);
  const limitsId = useId();
  const closeMeta = dialogCloseMeta(COPY.title);
  const closeTooltip = useQuietCloseTooltip(true);
  const firstStopRef = useRef<HTMLButtonElement | null>(null);
  const selected = candidate.stops.find((stop) => stop.id === selectedId)!;
  const enabled = available && !finished;
  const atMost = candidate.stops.length >= 32;
  const atLeast = candidate.stops.length <= 2;
  // Apply, or the ramp changing elsewhere, disables every control at once; give the keyboard Cancel instead of body.
  useLayoutEffect(() => {
    const was = wasEnabledRef.current;
    wasEnabledRef.current = enabled;
    if (enabled || !was || !presentedRef.current) return;
    const active = globalThis.document.activeElement;
    const stranded = active === null || active === globalThis.document.body
      || (active instanceof HTMLElement && contentRef.current?.contains(active) === true && active.matches(':disabled'));
    if (stranded && cancelRef.current?.isConnected) cancelRef.current.focus({ preventScroll: true });
  }, [enabled]);
  const publishDraft = (next: GradientRamp) => { candidateRef.current = next; setCandidate(next); setLocalMessage(''); };
  const settleFields = (): GradientRamp | null => {
    const form = formRef.current;
    if (!enabled || !form || form.querySelector('[data-ramp-composing="true"]')) return null;
    const fields = new FormData(form);
    const stop = candidateRef.current.stops.find((entry) => entry.id === selectedId);
    const draft: RampFields = { offset: String(fields.get('offset') ?? ''), opacity: String(fields.get('opacity') ?? ''), color: String(fields.get('color') ?? '') };
    const nextStop = stop ? reviewedStop(stop, draft) : null;
    if (!nextStop) { setLocalMessage(COPY.invalid); return null; }
    const next = replaceRampStop(candidateRef.current, nextStop);
    publishDraft(next);
    return next;
  };
  const commitField = (name: keyof RampFields, text: string) => {
    if (!enabled) return;
    const stop = candidateRef.current.stops.find((entry) => entry.id === selectedId);
    if (!stop) return;
    publishDraft(replaceRampStop(candidateRef.current, { ...stop, [name]: name === 'color' ? text : Number(text) }));
  };
  return <DialogPrimitive.Root onOpenChange={(open) => { if (!open) onClose(); }} open>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: 'w-[min(560px,calc(100vw-24px))]' }) + ' data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out'}
        data-gimpshop-focus-layer="true" ref={contentRef} onOpenAutoFocus={(event) => {
          // Loading grants no focus: the live visit must still own its opener at first presentation.
          if (!onPresent(owner)) { event.preventDefault(); return; }
          presentedRef.current = true;
          // The close button would otherwise take focus (and its tooltip); start on the first stop instead.
          if (enabled && firstStopRef.current) { event.preventDefault(); firstStopRef.current.focus({ preventScroll: true }); }
        }} onKeyDownCapture={closeTooltip.wake} onPointerMove={closeTooltip.wake} onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!presentedRef.current) return;
          const active = globalThis.document.activeElement;
          const claimed = active instanceof HTMLElement && active.isConnected
            && active !== globalThis.document.body && active !== globalThis.document.documentElement
            && active.closest('[data-gimpshop-focus-layer="true"][data-state="closed"]') === null;
          if (claimed) return;
          const target = opener.deref();
          if (target?.isConnected) target.focus({ preventScroll: true });
          else globalThis.document.getElementById('canvas-workspace')?.focus({ preventScroll: true });
        }} onEscapeKeyDown={(event) => {
          if (event.isComposing || event.keyCode === 229 || escapeBelongsToActiveDraft(event.target)) event.preventDefault();
        }}>
        <div className={DIALOG_HEADER_RICH_CLASS}>
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <DialogIconTile icon={Palette} tone="tool" />
            <div className="flex min-w-0 flex-1 flex-col">
              <DialogPrimitive.Title className={DIALOG_RICH_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
              <DialogPrimitive.Description className={DIALOG_SUBTITLE_CLASS}>{COPY.subtitle}</DialogPrimitive.Description>
            </div>
          </div>
          <Tooltip content={closeMeta.tooltip} {...closeTooltip.tooltip} side="bottom"><DialogPrimitive.Close asChild>
            <IconButton label={closeMeta.ariaLabel} size="lg"><X aria-hidden="true" className="h-4 w-4" /></IconButton>
          </DialogPrimitive.Close></Tooltip>
        </div>
        <div className={DIALOG_BODY_CLASS}>
          <div className="space-y-4" data-gradient-ramp-review={owner.token}>
            <div className="space-y-3">
              {[{ label: COPY.original, ramp: original }, { label: COPY.candidate, ramp: candidate }].map(({ label, ramp }) => <div className="space-y-1.5" key={label}>
                <p className={DIALOG_SECTION_LABEL_CLASS}>{label}</p>
                <div aria-hidden="true" className="h-9 rounded-floating shadow-[inset_0_0_0_1px_rgba(0,0,0,0.1)]" style={{ backgroundImage: rampPreview(ramp), backgroundSize: 'auto, 12px 12px' }} />
              </div>)}
            </div>
            <div className="space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <p className={DIALOG_SECTION_LABEL_CLASS}>{COPY.stops}</p>
                <p className="text-[12px] text-secondary">{COPY.stopCount(candidate.stops.length)}</p>
              </div>
              <div aria-label={COPY.stopChooser} className="flex flex-wrap gap-1.5" role="group">
                {candidate.stops.map((stop, index) => <button aria-pressed={stop.id === selectedId} className={STOP_PILL}
                  disabled={!enabled} key={stop.id} onClick={() => { if (settleFields()) setSelectedId(stop.id); }}
                  ref={index === 0 ? firstStopRef : undefined} type="button">
                  <span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-full shadow-[inset_0_0_0_1px_rgba(0,0,0,0.2)]" style={{ backgroundColor: stop.color }} />
                  {COPY.stopLabel(index)}
                </button>)}
              </div>
            </div>
            <form className="space-y-3" onSubmit={(event) => event.preventDefault()} ref={formRef}>
              <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.stopLabel(candidate.stops.findIndex((stop) => stop.id === selectedId))}</h3>
              <div className="grid grid-cols-3 gap-3" key={selectedId}>
                <RampField disabled={!enabled} label={COPY.position} name="offset" onCommit={(text) => commitField('offset', text)} valid={(text) => rampNumber(text) !== null} value={String(selected.offset)} />
                <RampField disabled={!enabled} label={COPY.opacity} name="opacity" onCommit={(text) => commitField('opacity', text)} valid={(text) => rampNumber(text) !== null} value={String(selected.opacity)} />
                <div className="flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <RampField disabled={!enabled} label={COPY.hex} name="color" onCommit={(text) => commitField('color', text)} valid={(text) => /^#[0-9a-f]{6}$/i.test(text)} value={selected.color} />
                  </div>
                  <div className="flex h-8 shrink-0 items-center">
                    <ColorSwatch disabled={!enabled} hideLabel label={COPY.color} onChange={(color) => {
                      if (!enabled || formRef.current?.querySelector('[data-ramp-composing="true"]')) return;
                      const input = formRef.current?.elements.namedItem('color');
                      if (input instanceof HTMLInputElement) { input.value = color; input.dispatchEvent(new Event('input', { bubbles: true })); }
                      commitField('color', color);
                    }} value={selected.color} />
                  </div>
                </div>
              </div>
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <RampField disabled={!enabled} label={COPY.addPosition} name="addPosition" onCommit={setAddPosition} valid={(text) => rampNumber(text) !== null} value={addPosition} />
                </div>
                {/* At a limit Add and Remove are aria-disabled, not disabled: a disabled button drops the caret to body. */}
                <button aria-describedby={atMost ? limitsId : undefined} aria-disabled={atMost || undefined} className={QUIET_BUTTON + (atMost ? ' cursor-not-allowed opacity-50' : '')}
                  disabled={!enabled} onClick={() => {
                  if (atMost) { setLocalMessage(COPY.limits); return; }
                  const next = settleFields();
                  if (!next || !formRef.current) return;
                  const position = rampNumber(String(new FormData(formRef.current).get('addPosition') ?? ''));
                  if (position === null) { setLocalMessage(COPY.invalid); return; }
                  const stop = next.stops.find((entry) => entry.id === selectedId)!;
                  const added = { ...stop, id: crypto.randomUUID(), offset: position };
                  publishDraft({ stops: [...next.stops, added].sort((left, right) => left.offset - right.offset) });
                  setSelectedId(added.id);
                }} type="button">{COPY.add}</button>
                <button aria-describedby={atLeast ? limitsId : undefined} aria-disabled={atLeast || undefined} className={QUIET_BUTTON + (atLeast ? ' cursor-not-allowed opacity-50' : '')}
                  disabled={!enabled} onClick={() => {
                  if (atLeast) { setLocalMessage(COPY.limits); return; }
                  const next = settleFields();
                  if (!next) return;
                  const index = next.stops.findIndex((entry) => entry.id === selectedId);
                  const stops = next.stops.filter((entry) => entry.id !== selectedId);
                  publishDraft({ stops }); setSelectedId(stops[Math.min(index, stops.length - 1)]!.id);
                }} type="button">{COPY.remove}</button>
              </div>
            </form>
            <DialogDetails summary={COPY.rules}>
              <div className="space-y-1.5">
                <p id={limitsId}>{COPY.limits}</p>
                <p>{COPY.addHelp}</p>
              </div>
            </DialogDetails>
            {message || localMessage || !enabled ? <p className="text-[12px] text-primary" role="status">{message || localMessage || COPY.unavailable}</p> : null}
          </div>
        </div>
        <div className={DIALOG_PINNED_FOOTER_CLASS}>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} ref={cancelRef} type="button">{COPY.cancel}</button>
          <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={!enabled} onClick={() => {
            const next = settleFields();
            if (!next) return;
            setFinished(true);
            dispatch(owner, next, () => enabled);
          }} type="button">{COPY.apply}</button>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
