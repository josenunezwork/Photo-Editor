import { Tooltip } from '@/ui/primitives';
import { COLOR_ENTRY_TEXT_LIMIT, colorEntryMaximum, parseColorEntry, type ColorEntryChannel, type ColorEntryTarget } from './colorEntryModel';
import type { ColorEntryController, useColorEntryWorkflow } from './useColorEntryWorkflow';

export function ColorChannelField({ ariaLabel, label, tooltip, channel, target, value, controller, snapshot }: {
  ariaLabel: string; label: string; tooltip: string; channel: ColorEntryChannel; target: ColorEntryTarget; value: number;
  controller: ColorEntryController; snapshot: ReturnType<typeof useColorEntryWorkflow>['snapshot'];
}) {
  const draft = snapshot.draft?.channel === channel && snapshot.draft.target === target ? snapshot.draft : null;
  const text = draft?.text ?? String(value);
  const parsed = draft?.composing ? null : parseColorEntry(text, channel);
  const invalid = draft !== null && snapshot.message !== null;
  return (
    <Tooltip content={tooltip} side="bottom">
      <label className="flex min-w-0 items-center gap-2 text-[11px] text-secondary">
        <span className="min-w-[24px] shrink-0 whitespace-nowrap text-secondary">{label}</span>
        <input
          aria-describedby={invalid ? 'color-panel-entry-status' : undefined}
          aria-invalid={invalid || undefined}
          aria-label={ariaLabel}
          aria-valuemax={colorEntryMaximum(channel)}
          aria-valuemin={0}
          aria-valuenow={parsed ?? undefined}
          aria-valuetext={text}
          className={'control-field focus-ring numeric h-7 min-w-0 w-full rounded bg-control-fill px-2 text-right text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover '
            + (invalid ? 'border border-danger' : 'border-0')}
          inputMode="decimal"
          maxLength={COLOR_ENTRY_TEXT_LIMIT}
          onBlur={(event) => controller.settle(event.currentTarget, true)}
          onChange={(event) => controller.change(channel, event.currentTarget,
            'isComposing' in event.nativeEvent ? event.nativeEvent.isComposing === true : undefined)}
          onCompositionStart={(event) => controller.compose(channel, event.currentTarget)}
          onCompositionEnd={(event) => controller.change(channel, event.currentTarget, false)}
          onFocus={(event) => controller.begin(channel, event.currentTarget)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || draft?.composing) {
              if (event.key === 'Escape') event.stopPropagation();
              return;
            }
            if (event.key === 'Enter') {
              event.preventDefault();
              if (controller.settle(event.currentTarget, false)) event.currentTarget.blur();
            } else if (event.key === 'Escape') {
              event.preventDefault(); event.stopPropagation(); controller.cancel(event.currentTarget);
            } else if (!event.ctrlKey && !event.metaKey && !event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
              event.preventDefault();
              const next = Math.min(colorEntryMaximum(channel), Math.max(0, (parsed ?? value) + (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 10 : 1)));
              event.currentTarget.value = String(next);
              controller.change(channel, event.currentTarget, false);
            }
          }}
          role="spinbutton"
          spellCheck={false}
          type="text"
          value={text}
        />
      </label>
    </Tooltip>
  );
}
