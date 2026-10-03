import { useLayoutEffect, useRef, useState } from 'react';

import { colorContrastSummary } from '@/lib/color/colorContrast';
import type { ColorSamplerTarget } from '@/lib/color/colorSamplers';
import { useEditorStore } from '@/state/editorStore';
import { DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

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

const BUTTON_CLASS = DIALOG_CANCEL_BUTTON_CLASS + ' py-1.5 aria-disabled:cursor-not-allowed aria-disabled:opacity-50';
const EMPTY_PAIR: CapturedComparisonPair = { text: null, background: null };

function CaptureDetails({ color }: { color: CapturedComparisonColor }) {
  return <div className="min-w-0 space-y-1">
    <div className="flex min-w-0 items-start gap-2">
      <span aria-hidden="true" className="h-6 w-6 shrink-0 rounded border border-border" style={{ backgroundColor: color.hex }} />
      <p className="min-w-0 break-words text-[12px] text-primary">{COPY.captureLabel(color)}</p>
    </div>
    <p className="text-[11px] text-secondary">{color.origin === 'pinned' ? COPY.pinned : COPY.latest}</p>
    <p className="break-words text-[11px] leading-5 text-secondary">{comparisonCaptureContext(color)}</p>
    <p className="break-words text-[10px] leading-4 text-muted">{comparisonCaptureIdentity(color)}</p>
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

  return <div className="mt-3 space-y-4 pb-4">
    <p className="text-[11px] leading-5 text-secondary">{COPY.frozen}</p>
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      {(['text', 'background'] as const).map((role) => {
        const color = pair[role];
        return <section aria-label={COPY.roles[role]} className="min-w-0 space-y-3 rounded border border-border bg-panel-raised p-3" key={role}>
          <h3 className="text-[12px] font-medium text-primary">{COPY.roles[role]}</h3>
          {color ? <CaptureDetails color={color} /> : <p className="text-[11px] leading-5 text-secondary">{COPY.emptySlot}</p>}
          <div className="flex flex-wrap gap-2">
            <button aria-label={color ? COPY.replaceLabel(role) : COPY.chooseLabel(role)} className={BUTTON_CLASS}
              onClick={() => showChoices(role)} ref={(element) => { roleButtons.current[role] = element; }} type="button">
              {color ? COPY.replace : COPY.choose}
            </button>
            <button aria-disabled={!color} aria-label={COPY.clearLabel(role)} className={BUTTON_CLASS}
              onClick={() => { if (color) clearCapture(role); }} type="button">{COPY.clearSlot}</button>
          </div>
          {color ? <div className="flex flex-wrap gap-2">
            <button aria-label={COPY.reuseLabel(role, color, 'foreground')} className={BUTTON_CLASS}
              onClick={() => reuse(color, 'foreground')} type="button">{COPY.useForeground}</button>
            <button aria-label={COPY.reuseLabel(role, color, 'background')} className={BUTTON_CLASS}
              onClick={() => reuse(color, 'background')} type="button">{COPY.useBackground}</button>
          </div> : null}
        </section>;
      })}
    </div>
    {chooser ? <section aria-label={COPY.chooserTitle(chooser.role, chooser.options.length)} className="space-y-3 rounded border border-border bg-input p-3">
      <h3 className="text-[12px] font-medium text-primary">{COPY.chooserTitle(chooser.role, chooser.options.length)}</h3>
      <div className="flex flex-wrap gap-2">
        <button className={BUTTON_CLASS} onClick={dismissChoices} ref={dismissChoicesRef} type="button">{COPY.cancelChooser}</button>
        <button className={BUTTON_CLASS} onClick={() => showChoices(chooser.role)} type="button">{COPY.refreshChoices}</button>
      </div>
      <p className="text-[11px] leading-5 text-secondary">{COPY.choicesNote}</p>
      {chooser.options.length === 0 ? <p className="text-[11px] leading-5 text-secondary">{COPY.emptyChoices}</p> : <ul className="max-h-64 space-y-2 overflow-y-auto">
        {chooser.options.map((color, index) => <li key={index}>
          <button className="focus-ring w-full rounded border border-border bg-panel p-3 text-left transition-colors duration-150 ease-pro hover:bg-hover"
            onClick={() => chooseCapture(color)} type="button">
            <CaptureDetails color={color} />
          </button>
        </li>)}
      </ul>}
    </section> : null}
    <div className="flex flex-wrap gap-2">
      <button aria-disabled={!pair.text && !pair.background} className={BUTTON_CLASS} onClick={swap} type="button">{COPY.swap}</button>
      <button aria-disabled={!pair.text && !pair.background && !chooser} className={BUTTON_CLASS}
        onClick={() => { if (pair.text || pair.background || chooser) clear(); }} type="button">{COPY.clear}</button>
      <button aria-disabled={!summary || copyBusy} className={BUTTON_CLASS} onClick={() => void copy()} type="button">
        {copyBusy ? COPY.copying : COPY.copy}
      </button>
    </div>
    {pair.text && pair.background && summary ? <section aria-label={COPY.previewLabel} className="space-y-2">
      <div className="break-words rounded border border-border p-4 text-[16px]" style={{ color: pair.text.hex, backgroundColor: pair.background.hex }}>
        {COPY.preview}
      </div>
      <p className="text-[12px] leading-5 text-primary">{COPY.contrast(summary)}</p>
    </section> : <p className="text-[11px] leading-5 text-secondary">{COPY.needPair}</p>}
    <p className="text-[11px] leading-5 text-secondary">{COPY.limitation}</p>
    <p aria-atomic="true" aria-live="polite" className={'min-h-5 text-[12px] leading-5 text-secondary ' + (feedback?.failed ? 'border-l-2 border-warn pl-2' : '')}>
      {feedback?.text}
    </p>
  </div>;
}
