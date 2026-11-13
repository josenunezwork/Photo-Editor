import type { TextMetric } from './textMetricEntryModel';
import type { useTextMetricEntry } from './useTextMetricEntry';

/** The Inspector's one Enter/Escape line; every metric field names it as its description. */
export const textMetricHintId = (statusId: string): string => statusId + '-hint';

export function TextMetricField({ field, label, value, min, max, step, disabled, entry }: {
  field: TextMetric; label: string; value: number; min: number; max: number; step: number; disabled: boolean;
  entry: ReturnType<typeof useTextMetricEntry>;
}) {
  const { controller, snapshot } = entry;
  const drafting = snapshot.field === field && snapshot.drafting;
  const invalid = snapshot.field === field && snapshot.invalid;
  return (
    <label className="flex min-w-0 items-center gap-2 text-[11px] text-secondary">
      <span className="min-w-[24px] shrink-0 whitespace-nowrap text-secondary">{label}</span>
      <input
        aria-describedby={textMetricHintId(entry.statusId) + ' ' + entry.statusId}
        aria-invalid={invalid || undefined}
        aria-valuemax={max}
        aria-valuemin={min}
        className={'focus-ring numeric h-7 min-w-0 w-full rounded border bg-input px-2 text-right text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40 '
          + (invalid ? 'border-danger' : 'border-control')}
        data-draft-active={drafting ? 'true' : undefined}
        defaultValue={value}
        disabled={disabled}
        inputMode="decimal"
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
          } else if (event.key === 'Escape') {
            event.preventDefault(); event.stopPropagation(); controller.cancel(event.currentTarget);
          } else if (!event.ctrlKey && !event.metaKey && !event.altKey
            && (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'PageUp' || event.key === 'PageDown')) {
            event.preventDefault();
            const direction = event.key === 'ArrowUp' || event.key === 'PageUp' ? 1 : -1;
            controller.step(event.currentTarget, direction * (event.key.startsWith('Page') ? 10 : 1));
          }
        }}
        ref={input => controller.bind(field, input, value)}
        role="spinbutton"
        spellCheck={false}
        type="text"
      />
    </label>
  );
}
