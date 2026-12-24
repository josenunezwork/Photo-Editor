import type { CSSProperties } from 'react';

import { clsx } from 'clsx';
import { X } from 'lucide-react';

import { textStylePresetButtonMeta, type TextStylePreset } from '@/lib/text/textStylePresets';
import { textPlacementCopy } from '@/ui/canvas/textEditCopy';
import { Tooltip } from '@/ui/primitives';

/** The preset's face without its size or color: a tile is one height, and a style made for a dark photo must stay readable on a light panel. */
function sampleStyle({ patch }: TextStylePreset): CSSProperties {
  return {
    fontFamily: patch.fontFamily,
    fontStyle: patch.italic ? 'italic' : undefined,
    fontWeight: patch.fontWeight ?? (patch.bold ? 700 : 400),
    letterSpacing: (patch.letterSpacing / Math.max(1, patch.fontSize)).toFixed(3) + 'em',
  };
}

/** Every type style as letters set in it. A saved style also carries its delete button. */
export function TextStylePresetTiles({ builtIn, custom, locked, onApply, onDelete }: {
  builtIn: readonly TextStylePreset[];
  custom: readonly TextStylePreset[];
  locked: boolean;
  onApply: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const tile = (preset: TextStylePreset, saved: boolean) => {
    const meta = textStylePresetButtonMeta(preset);
    return (
      <div className="group/preset relative min-w-0" data-type-preset-id={saved ? preset.id : undefined} key={preset.id}>
        <Tooltip content={locked ? textPlacementCopy.unlockToStyle : meta.tooltip} side="bottom">
          <button
            aria-disabled={locked || undefined}
            aria-label={meta.ariaLabel}
            className={clsx('focus-ring mo-press block w-full min-w-0 rounded text-secondary', locked ? 'cursor-not-allowed opacity-dim' : 'hover:text-primary')}
            onClick={() => { if (!locked) onApply(preset.id); }}
            type="button"
          >
            <span aria-hidden="true" className="grid h-9 place-items-center overflow-hidden rounded bg-button-fill text-primary transition-colors duration-150 ease-pro group-hover/preset:bg-button-fill-hover">
              <span className="px-1 text-[20px] leading-none" style={sampleStyle(preset)}>Aa</span>
            </span>
            <span className="mt-0.5 block truncate text-[11px] leading-4 transition-colors duration-150 ease-pro">{preset.label}</span>
          </button>
        </Tooltip>
        {saved ? (
          <Tooltip content={'Delete ' + preset.label} side="bottom">
            <button
              aria-label={'Delete ' + preset.label}
              className="focus-ring absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-inner bg-elevated text-secondary opacity-0 transition-[color,opacity] duration-150 ease-pro hover:text-danger focus-visible:opacity-100 group-hover/preset:opacity-100 [@media(pointer:coarse)]:opacity-100"
              onClick={() => onDelete(preset.id)}
              type="button"
            >
              <X aria-hidden="true" className="h-3 w-3" />
            </button>
          </Tooltip>
        ) : null}
      </div>
    );
  };
  return (
    <div aria-label="Type styles" className="grid grid-cols-3 gap-1.5" role="group">
      {builtIn.map((preset) => tile(preset, false))}
      {custom.map((preset) => tile(preset, true))}
    </div>
  );
}
