import { useRef, useState } from 'react';

import { clsx } from 'clsx';

import { nextGridIndex } from '@/lib/shell/gridRoving';

import { Tooltip } from './Tooltip';

/** Twelve 19px swatches with 4px gaps fill the picker's 272px. */
const COLUMNS = 12;

export interface PickerSwatchColor {
  hex: string;
  /** Where the color comes from, shown before its hex in the tooltip. */
  source?: string;
}

const SWATCHES_COPY = {
  pick: ({ hex, source }: PickerSwatchColor) => (source ? `Use ${hex} from ${source}` : `Use ${hex}`),
} as const;

/** A named row of colors in the picker: one Tab stop, arrow keys move inside it. */
export function ColorPickerSwatches({ colors, columns = COLUMNS, current, label, name, onPick }: {
  colors: readonly PickerSwatchColor[];
  columns?: 8 | 12;
  /** The picker's color as `#rrggbb`; its swatch is ringed. */
  current: string;
  label: string;
  name: string;
  onPick: (hex: string) => void;
}) {
  const [stop, setStop] = useState(0);
  const row = useRef<HTMLDivElement>(null);
  if (colors.length === 0) return null;
  const tabStop = Math.min(stop, colors.length - 1);
  return (
    <div aria-label={label} className="grid gap-1.5" data-color-picker-swatches={name} role="group">
      <span aria-hidden="true" className="text-[11px] text-secondary">{label}</span>
      <div className={clsx('grid gap-1', columns === 8 ? 'grid-cols-8' : 'grid-cols-12')} ref={row}>
        {colors.map((color, index) => (
          <Tooltip content={<>{color.source ? `${color.source} ` : null}<span className="numeric font-mono uppercase">{color.hex}</span></>} key={color.hex} side="top">
            <button
              aria-label={SWATCHES_COPY.pick(color)}
              aria-pressed={color.hex === current}
              className={clsx(
                'focus-ring h-[19px] w-full rounded-sm transition-transform duration-[var(--motion-fast)] hover:scale-110 motion-reduce:transition-none',
                color.hex === current ? 'shadow-[inset_0_0_0_1px_var(--control-edge),0_0_0_2px_var(--accent)]' : 'shadow-[inset_0_0_0_1px_var(--control-edge)]',
              )}
              onClick={() => onPick(color.hex)}
              onFocus={() => setStop(index)}
              onKeyDown={(event) => {
                if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                const next = nextGridIndex(event.key, index, colors.length, columns);
                if (next === null) return;
                event.preventDefault();
                row.current?.querySelectorAll<HTMLElement>('button')[next]?.focus();
              }}
              style={{ backgroundColor: color.hex }}
              tabIndex={index === tabStop ? 0 : -1}
              type="button"
            />
          </Tooltip>
        ))}
      </div>
    </div>
  );
}
