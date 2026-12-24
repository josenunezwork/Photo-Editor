import type { CSSProperties, FocusEventHandler, PointerEventHandler } from 'react';

import { clsx } from 'clsx';
import { X } from 'lucide-react';

import { Tooltip } from '@/ui/primitives';

export const STYLE_PRESET_GRID_CLASS = 'grid grid-cols-3 gap-1.5';

interface TilePreviewProps {
  onBlur: () => void;
  onFocus: FocusEventHandler<HTMLElement>;
  onPointerEnter: PointerEventHandler<HTMLElement>;
  onPointerLeave: () => void;
}

/** A preset as letters wearing it. Its name rises under them when the tile is pointed at or reached by key. */
export function StylePresetTile({ ariaLabel, label, lockedReason, onApply, onDelete, previewProps, sample, sampleClassName, wellClassName }: {
  ariaLabel: string;
  label: string;
  /** Why it cannot be applied now; the tile then dims and says so. */
  lockedReason?: string;
  onApply: () => void;
  /** Saved presets only. */
  onDelete?: () => void;
  previewProps: TilePreviewProps;
  sample: CSSProperties;
  sampleClassName?: string;
  wellClassName: string;
}) {
  const locked = lockedReason !== undefined;
  const tile = (
    <button
      aria-disabled={locked || undefined}
      aria-label={ariaLabel}
      className={clsx('focus-ring group/tile mo-press relative block h-[52px] w-full min-w-0 overflow-hidden rounded text-primary', wellClassName, locked && 'cursor-not-allowed opacity-dim')}
      onClick={() => { if (!locked) onApply(); }}
      type="button"
      {...previewProps}
    >
      <span
        aria-hidden="true"
        className="absolute inset-0 grid place-items-center transition-transform duration-150 ease-pro group-focus-visible/tile:-translate-y-2 group-hover/preset:-translate-y-2 [@media(pointer:coarse)]:-translate-y-2"
      >
        <span className={clsx('px-1 text-[24px] leading-none', sampleClassName)} style={sample}>Aa</span>
      </span>
      <span
        aria-hidden="true"
        className="absolute inset-x-1 bottom-0.5 truncate text-center text-[11px] leading-4 opacity-0 transition-opacity duration-150 ease-pro group-focus-visible/tile:opacity-100 group-hover/preset:opacity-100 [@media(pointer:coarse)]:opacity-100"
      >
        {label}
      </span>
    </button>
  );
  return (
    <>
      {locked ? <Tooltip content={lockedReason} side="bottom">{tile}</Tooltip> : tile}
      {onDelete ? (
        <Tooltip content={'Delete ' + label} side="bottom">
          <button
            aria-label={'Delete ' + label}
            className="focus-ring absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-inner bg-elevated text-secondary opacity-0 transition-[color,opacity] duration-150 ease-pro hover:text-danger focus-visible:opacity-100 group-hover/preset:opacity-100 [@media(pointer:coarse)]:opacity-100"
            onClick={onDelete}
            type="button"
          >
            <X aria-hidden="true" className="h-3 w-3" />
          </button>
        </Tooltip>
      ) : null}
    </>
  );
}
