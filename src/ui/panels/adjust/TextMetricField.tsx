import { useCallback, useRef } from 'react';

import { useLabelScrub } from '@/ui/primitives/labelScrub';

import { InspectorMetricCell, type MetricGlyphName } from './InspectorMetricCell';
import { parseTextMetricEntry, type TextMetric } from './textMetricEntryModel';
import type { useTextMetricEntry } from './useTextMetricEntry';

/** The Inspector's one Enter/Escape line; every metric field names it as its description. */
export const textMetricHintId = (statusId: string): string => statusId + '-hint';

export function TextMetricField({ caption, field, glyph, label, value, min, max, step, disabled, entry }: {
  /** The word shown in the cell when `label` is longer; it must be part of `label`. */
  caption?: string; field: TextMetric; glyph?: MetricGlyphName; label: string; value: number; min: number; max: number; step: number; disabled: boolean;
  entry: ReturnType<typeof useTextMetricEntry>;
}) {
  const { controller, snapshot } = entry;
  const drafting = snapshot.field === field && snapshot.drafting;
  const invalid = snapshot.field === field && snapshot.invalid;
  const inputRef = useRef<HTMLInputElement | null>(null);
  // The field is a text input (the draft owner keeps the typed text), so the label scrub reads its figure through
  // the same parser Enter uses; an unfinished draft is not a number and the scrub then declines to start.
  const bindInput = useCallback((input: HTMLInputElement | null) => {
    inputRef.current = input;
    if (input) Object.defineProperty(input, 'valueAsNumber', { configurable: true, get: () => parseTextMetricEntry(input.value) ?? Number.NaN });
    controller.bind(field, input, value);
  }, [controller, field, value]);
  const labelScrub = useLabelScrub(inputRef, !disabled);
  return (
    <InspectorMetricCell disabled={disabled} glyph={glyph}>
    <label className="flex h-full min-w-0 items-center text-[11px] text-secondary">
      <span
        className={'shrink-0 whitespace-nowrap text-secondary' + (labelScrub ? ' cursor-ew-resize touch-none select-none' : '')}
        data-scrub-label={labelScrub ? '' : undefined}
        {...labelScrub}
      >{caption ?? label}</span>
      <input
        aria-describedby={textMetricHintId(entry.statusId) + ' ' + entry.statusId}
        aria-invalid={invalid || undefined}
        aria-label={label}
        aria-valuemax={max}
        aria-valuemin={min}
        className="numeric h-full w-0 min-w-0 flex-1 bg-transparent pl-1 pr-2 text-right text-[12px] tabular-nums text-primary outline-none disabled:text-[var(--button-disabled-text)]"
        data-draft-active={drafting ? 'true' : undefined}
        defaultValue={value}
        disabled={disabled}
        inputMode="decimal"
        max={max}
        min={min}
        onBlur={event => controller.settle(event.currentTarget, true)}
        onChange={event => controller.change(event.currentTarget)}
        onCompositionStart={event => controller.compose(event.currentTarget, true)}
        onCompositionEnd={event => controller.compose(event.currentTarget, false)}
        onFocus={event => controller.begin(field, label, { min, max, step }, event.currentTarget)}
        onKeyDown={event => {
          const bare = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
          if (!bare && (event.key === 'Enter' || event.key === 'Escape')) return;
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || (snapshot.field === field && snapshot.composing)) {
            if (event.key === 'Escape') event.stopPropagation();
            return;
          }
          if (event.key === 'Enter') {
            event.preventDefault(); controller.settle(event.currentTarget, false);
            // Set, the keyboard goes back to the photo; a refused entry keeps the caret beside its reason.
            if (parseTextMetricEntry(event.currentTarget.value) !== null) event.currentTarget.blur();
          } else if (event.key === 'Escape') {
            event.preventDefault(); event.stopPropagation(); controller.cancel(event.currentTarget);
          } else if (!event.ctrlKey && !event.metaKey && !event.altKey
            && (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'PageUp' || event.key === 'PageDown')) {
            event.preventDefault();
            const direction = event.key === 'ArrowUp' || event.key === 'PageUp' ? 1 : -1;
            controller.step(event.currentTarget, direction * (event.shiftKey || event.key.startsWith('Page') ? 10 : 1));
          }
        }}
        ref={bindInput}
        role="spinbutton"
        spellCheck={false}
        step={step}
        type="text"
      />
    </label>
    </InspectorMetricCell>
  );
}
