import { useId, useLayoutEffect, useRef, useState } from 'react';

import { ArrowLeftRight, MoreHorizontal } from 'lucide-react';
import { Pipette } from '@/ui/icons/toolIcons';

import { colorContrastSummary } from '@/lib/color/colorContrast';
import type { ColorSamplerTarget } from '@/lib/color/colorSamplers';
import { useEditorStore } from '@/state/editorStore';
import { Dropdown, type DropdownItem } from '@/ui/primitives/Dropdown';
import { IconButton } from '@/ui/primitives/IconButton';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails } from '@/ui/primitives/dialogParts';

import {
  CAPTURED_COLOR_COMPARISON_COPY as COPY,
  capturedComparisonReport,
  comparisonCaptureContext,
  comparisonCaptureIdentity,
} from './capturedColorComparisonCopy';
import {
  capturedComparisonOptions,
  copyComparisonCapture,
  type CapturedComparisonColor,
  type CapturedComparisonPair,
  type ComparisonRole,
} from './capturedColorComparisonModel';

/** Copy Comparison is the one primary; until both roles hold a capture it stays focusable and reads as unavailable. */
const PRIMARY_UNAVAILABLE_CLASS = 'aria-disabled:hover:ring-0';
const EMPTY_PAIR: CapturedComparisonPair = { text: null, background: null };

/** One caption line: the pick's name when it says more than its kind ("Saved pick 1"), else the kind. */
function slotCaption(color: CapturedComparisonColor): string {
  const origin = color.origin === 'pinned' ? COPY.pinned : COPY.latest;
  if (color.name.startsWith(origin)) return color.name;
  return color.name === color.hex.toUpperCase() ? origin : `“${color.name}” · ${origin}`;
}

function CaptureDetails({ color }: { color: CapturedComparisonColor }) {
  return <div className="min-w-0 space-y-1">
    <div className="flex min-w-0 items-start gap-2">
      <span aria-hidden="true" className="h-6 w-6 shrink-0 rounded shadow-[inset_0_0_0_1px_var(--control-edge)]" style={{ backgroundColor: color.hex }} />
      <p className="min-w-0 break-words text-[12px] text-primary">{COPY.captureLabel(color)}</p>
    </div>
    <p className="text-[11px] text-secondary">{color.origin === 'pinned' ? COPY.pinned : COPY.latest}</p>
    <p className="break-words text-[11px] leading-5 text-secondary">{comparisonCaptureContext(color)}</p>
    <p className="break-words text-[11px] leading-4 text-muted">{comparisonCaptureIdentity(color)}</p>
  </div>;
}

/** One visit retains scalar captures only; generation changes retire feedback, not admitted native work. */
export function CapturedColorComparison() {
  const [pair, setPair] = useState<CapturedComparisonPair>(EMPTY_PAIR);
  const [chooser, setChooser] = useState<{ role: ComparisonRole; options: readonly CapturedComparisonColor[] } | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; failed: boolean } | null>(null);
  const [copyBusy, setCopyBusy] = useState(false);
  const operationRef = useRef({ alive: false, generation: 0, copyPending: false, reusePending: false });
  const roleButtons = useRef<Record<ComparisonRole, HTMLButtonElement | null>>({ text: null, background: null });
  const dismissChoicesRef = useRef<HTMLButtonElement>(null);
  const choosingRole = chooser?.role ?? null;
  const needPairId = useId();
  const summary = pair.text && pair.background ? colorContrastSummary(pair.text.hex, pair.background.hex) : null;

  useLayoutEffect(() => {
    const operation = operationRef.current;
    operation.alive = true;
    return () => { operation.alive = false; operation.generation++; };
  }, []);

  useLayoutEffect(() => {
    if (choosingRole && globalThis.document.activeElement === roleButtons.current[choosingRole]) {
      dismissChoicesRef.current?.focus({ preventScroll: true });
    }
  }, [choosingRole]);

  const retireFeedback = () => {
    operationRef.current.generation++;
    setFeedback(null);
  };

  const showChoices = (role: ComparisonRole) => {
    if (!operationRef.current.alive || operationRef.current.reusePending) return;
    const current = useEditorStore.getState();
    const options = capturedComparisonOptions(current.lastPickedColor, current.lastPickedColorContext, current.pinnedColorSamplers, COPY.latest);
    retireFeedback();
    setChooser({ role, options });
  };

  const dismissChoices = () => {
    if (!chooser || operationRef.current.reusePending) return;
    roleButtons.current[chooser.role]?.focus({ preventScroll: true });
    setChooser(null);
    retireFeedback();
  };

  const chooseCapture = (color: CapturedComparisonColor) => {
    if (!chooser || !operationRef.current.alive || operationRef.current.reusePending) return;
    const captured = copyComparisonCapture(color);
    const role = chooser.role;
    retireFeedback();
    setPair({ ...pair, [role]: captured });
    roleButtons.current[role]?.focus({ preventScroll: true });
    setChooser(null);
    setFeedback({ text: COPY.chosen(role, captured), failed: false });
  };

  const clearCapture = (role: ComparisonRole) => {
    if (!operationRef.current.alive || operationRef.current.reusePending) return;
    retireFeedback();
    setPair({ ...pair, [role]: null });
  };

  const swap = () => {
    if (!operationRef.current.alive || operationRef.current.reusePending || (!pair.text && !pair.background)) return;
    retireFeedback();
    setChooser(null);
    setPair({ text: pair.background, background: pair.text });
  };

  const clear = () => {
    if (!operationRef.current.alive || operationRef.current.reusePending) return;
    retireFeedback();
    setChooser(null);
    setPair(EMPTY_PAIR);
  };

  const reuse = (color: CapturedComparisonColor, target: ColorSamplerTarget) => {
    const operation = operationRef.current;
    if (!operation.alive || operation.reusePending) return;
    operation.reusePending = true;
    const generation = ++operation.generation;
    setFeedback(null);
    let unconfirmed = false;
    try {
      const native = useEditorStore.getState();
      if (target === 'foreground') native.setForegroundColor(color.hex);
      else native.setBackgroundColor(color.hex);
    } catch {
      unconfirmed = true;
    } finally {
      operation.reusePending = false;
    }
    if (!operation.alive || operation.generation !== generation) return;
    const published = useEditorStore.getState();
    const actual = target === 'foreground' ? published.foregroundColor : published.backgroundColor;
    const confirmed = !unconfirmed && actual === color.hex && published.recentColors[0] === color.hex;
    setFeedback({ text: confirmed ? COPY.reused(color.hex, target) : COPY.unconfirmed, failed: !confirmed });
  };

  const copy = async () => {
    const operation = operationRef.current;
    if (!operation.alive || operation.copyPending || operation.reusePending || !pair.text || !pair.background || !summary) return;
    operation.copyPending = true;
    const generation = ++operation.generation;
    const report = capturedComparisonReport(pair.text, pair.background, summary);
    setCopyBusy(true);
    setFeedback(null);
    let failed = false;
    try {
      // The shared helper retries through DOM focus; a retired comparison must never launch that fallback.
      if (typeof navigator === 'undefined' || typeof navigator.clipboard?.writeText !== 'function') failed = true;
      else await navigator.clipboard.writeText(report);
    } catch {
      failed = true;
    } finally {
      operation.copyPending = false;
      if (operation.alive) setCopyBusy(false);
    }
    if (!operation.alive || operation.generation !== generation) return;
    setFeedback({ text: failed ? COPY.copyFailed : COPY.copied, failed });
  };

  const slotMenu = (role: ComparisonRole, color: CapturedComparisonColor): DropdownItem[] => [
    { label: COPY.useForeground, onSelect: () => reuse(color, 'foreground') },
    { label: COPY.useBackground, onSelect: () => reuse(color, 'background') },
    { label: '-' },
    { label: COPY.swap, onSelect: swap },
    { label: COPY.clearSlot, onSelect: () => clearCapture(role) },
    { label: COPY.clear, onSelect: clear },
  ];

  const slot = (role: ComparisonRole) => {
    const color = pair[role];
    return <section aria-label={COPY.roles[role]} className="flex min-w-0 flex-col items-center gap-2 rounded-floating bg-control-fill p-3 text-center">
      <div className="flex w-full items-center justify-between gap-1">
        <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.roles[role]}</h3>
        {color ? <Dropdown align="end" items={slotMenu(role, color)} trigger={
          <IconButton className="-my-1" label={COPY.slotMenuLabel(role)} size="sm"><MoreHorizontal aria-hidden="true" className="h-4 w-4" /></IconButton>
        } /> : <span aria-hidden="true" className="h-7 w-7" />}
      </div>
      {/* The swatch is the role's button: it opens the capture choices, and focus comes back to it. */}
      <button aria-label={color ? COPY.replaceLabel(role) : COPY.chooseLabel(role)}
        className={'focus-ring flex h-16 w-16 shrink-0 flex-col items-center justify-center gap-0.5 rounded-floating transition-transform duration-[var(--motion-fast)] ease-pro active:scale-[.96] '
          + (color ? 'shadow-[inset_0_0_0_1px_var(--hairline)]' : 'border-[1.5px] border-dashed border-control-track text-secondary hover:bg-control-fill-hover hover:text-primary')}
        data-comparison-swatch={color ? 'filled' : 'empty'}
        onClick={() => showChoices(role)} ref={(element) => { roleButtons.current[role] = element; }}
        style={color ? { backgroundColor: color.hex } : undefined} type="button">
        {color ? null : <><Pipette aria-hidden="true" className="h-4 w-4" /><span className="text-[11px] font-medium">{COPY.pick}</span></>}
      </button>
      {color ? <div className="w-full min-w-0 space-y-0.5">
        <p className="text-[13px] font-medium tabular-nums text-primary">{color.hex.toUpperCase()}</p>
        <p className="truncate text-[11px] text-secondary">{slotCaption(color)}</p>
        <div className="pt-1 text-left"><DialogDetails summary={COPY.captureDetails}>
          <p className="break-words text-[11px] leading-5 text-secondary">{comparisonCaptureContext(color)}</p>
          <p className="break-words text-[11px] leading-4 text-muted">{comparisonCaptureIdentity(color)}</p>
        </DialogDetails></div>
      </div> : <p className="text-[11px] leading-4 text-muted">{COPY.emptySlot}</p>}
    </section>;
  };

  const passes = summary ? summary.rating !== 'Low' : false;

  return <div className="mt-3 space-y-4">
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
      {slot('text')}
      <div aria-label={COPY.contrastStat} className="flex w-24 flex-col items-center gap-1 text-center" role="group">
        <span className="text-[11px] text-muted">{COPY.contrastStat}</span>
        <span className="text-[20px] font-semibold leading-6 tabular-nums text-primary" data-comparison-ratio="">{summary ? summary.ratioText : '—'}</span>
        {summary ? <span className={'rounded-full px-2 py-0.5 text-[11px] font-medium ' + (passes ? 'bg-success-surface text-success' : 'bg-warn-surface text-warn')}>{summary.rating}</span> : null}
        <IconButton aria-disabled={(!pair.text && !pair.background) || undefined} className="btn btn-ghost mt-1" label={COPY.swap}
          onClick={swap} size="sm"><ArrowLeftRight aria-hidden="true" className="h-4 w-4" /></IconButton>
      </div>
      {slot('background')}
    </div>
    {chooser ? <section aria-label={COPY.chooserTitle(chooser.role, chooser.options.length)} className="space-y-3 rounded-floating bg-control-fill p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[13px] font-medium text-primary">{COPY.chooserTitle(chooser.role, chooser.options.length)}</h3>
        <div className="flex gap-1">
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => showChoices(chooser.role)} type="button">{COPY.refreshChoices}</button>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={dismissChoices} ref={dismissChoicesRef} type="button">{COPY.cancelChooser}</button>
        </div>
      </div>
      <p className="text-[11px] leading-4 text-muted">{COPY.choicesNote}</p>
      {chooser.options.length === 0 ? <p className="p-6 text-center text-[12px] leading-5 text-secondary">{COPY.emptyChoices}</p> : <ul className="max-h-64 space-y-1.5 overflow-y-auto pb-2">
        {chooser.options.map((color, index) => <li key={index}>
          <button className="focus-ring w-full rounded bg-elevated p-2.5 text-left shadow-[inset_0_0_0_1px_var(--hairline)] transition-colors duration-150 ease-pro hover:bg-control-fill-hover"
            onClick={() => chooseCapture(color)} type="button">
            <CaptureDetails color={color} />
          </button>
        </li>)}
      </ul>}
    </section> : null}
    {pair.text && pair.background && summary ? <section aria-label={COPY.previewLabel} className="space-y-2">
      <div className="break-words rounded-floating p-4 text-[16px] shadow-[inset_0_0_0_1px_var(--hairline)]" style={{ color: pair.text.hex, backgroundColor: pair.background.hex }}>
        {COPY.preview}
      </div>
      <p className="text-[12px] leading-5 text-secondary">{COPY.contrast(summary)}</p>
    </section> : <p className="text-[12px] leading-5 text-secondary" id={needPairId}>{COPY.needPair}</p>}
    <DialogDetails summary={COPY.about}>
      <div className="space-y-1 text-[12px] leading-5 text-secondary">
        <p>{COPY.frozen}</p>
        <p>{COPY.limitation}</p>
      </div>
    </DialogDetails>
    <p aria-atomic="true" aria-live="polite" className={'min-h-5 text-[12px] leading-5 text-secondary ' + (feedback?.failed ? 'border-l-2 border-warn pl-2' : '')}>
      {feedback?.text}
    </p>
    <div className={DIALOG_FOOTER_CLASS}>
      <button aria-describedby={summary ? undefined : needPairId} aria-disabled={!summary || copyBusy || undefined}
        className={`${DIALOG_SUBMIT_BUTTON_CLASS} ${PRIMARY_UNAVAILABLE_CLASS}`} onClick={() => void copy()} type="button">
        <SteadyLabel busy={copyBusy} rest={COPY.copy} working={COPY.copying} />
      </button>
    </div>
  </div>;
}
