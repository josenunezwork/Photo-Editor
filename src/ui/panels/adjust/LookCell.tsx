import { useLayoutEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

import { clsx } from 'clsx';
import { Check, Star } from 'lucide-react';

import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { lookFavoriteLabel } from './lookListCopy';
import { useSmallPicture, type SmallPictureShelf } from './useSmallPhotoPictures';

export const LOOK_PRESET_AUDITION_HELP_ID = 'look-preset-audition-help';

/** The box a look's picture covers, in CSS pixels: three across at the dock's usual width. */
export const LOOK_TILE = { width: 96, height: 64 } as const;

export const LOOK_GRID_CLASS = 'grid grid-cols-[repeat(auto-fill,minmax(76px,1fr))] gap-x-1.5 gap-y-1.5';

/** The action sits on the picture's corner, on its own plate, so it reads over any photo. */
export const LOOK_CELL_ACTION_CLASS =
  'focus-ring absolute right-1 top-1 grid h-5 w-5 place-items-center rounded bg-panel text-secondary transition-[color,opacity] duration-150 ease-pro hover:text-primary focus-visible:opacity-100 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 [@media(pointer:coarse)]:opacity-100';

/** At rest a cell is only its picture and name; its action appears with the pointer or the keyboard. */
export const LOOK_CELL_ACTION_HIDDEN_CLASS = 'opacity-0 group-hover/look:opacity-100 group-focus-within/look:opacity-100';

export function LookCell({ children }: { readonly children: ReactNode }) {
  return <div className="group/look relative min-w-0" data-look-cell="true">{children}</div>;
}

/** The open photo wearing this look; a sheen until it lands, and the look's initial when it cannot be drawn. */
function LookPicture({ index, label, on, presetId, previewing, shelf }: {
  readonly index: number;
  readonly label: string;
  readonly on: boolean;
  readonly presetId: string;
  readonly previewing: boolean;
  readonly shelf: SmallPictureShelf;
}) {
  const picture = useSmallPicture(shelf, presetId);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const context = picture ? canvas?.getContext('2d') : null;
    if (!canvas || !context || !picture) return;
    canvas.width = picture.width;
    canvas.height = picture.height;
    const image = context.createImageData(picture.width, picture.height);
    image.data.set(picture.data);
    context.putImageData(image, 0, 0);
  }, [picture]);

  return (
    <span className={clsx(
      'relative grid aspect-[3/2] w-full place-items-center overflow-hidden rounded bg-button-fill',
      'after:pointer-events-none after:absolute after:inset-0 after:rounded after:border',
      'group-focus-visible/face:after:border-2 group-focus-visible/face:after:border-accent',
      on ? 'after:border-2 after:border-accent' : previewing ? 'after:border-2 after:border-control' : 'after:border-hairline group-hover/look:after:border-control',
    )} data-look-picture={picture ? 'drawn' : picture === null ? 'none' : 'waiting'}>
      {picture ? <canvas aria-hidden="true" className="absolute inset-0 h-full w-full object-cover" ref={canvasRef}
        style={{ animation: 'wait-arrive var(--mo-swap) var(--ease-out) backwards' }} /> : null}
      {picture === undefined ? <SkeletonSheen index={index} /> : null}
      {picture === null ? <span aria-hidden="true" className="text-[15px] font-medium text-muted">{label.trim().charAt(0)}</span> : null}
      {on ? <span aria-hidden="true" className="absolute bottom-1 left-1 grid h-4 w-4 place-items-center rounded-full bg-accent text-on-accent"><Check className="h-3 w-3" strokeWidth={2.5} /></span> : null}
    </span>
  );
}

interface LookPresetButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'className' | 'onKeyDown' | 'type'> {
  readonly ariaLabel: string;
  readonly index: number;
  readonly label: string;
  readonly onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void;
  /** This is the look on the photo; pressing it takes it off. */
  readonly on: boolean;
  readonly presetId: string;
  readonly previewing: boolean;
  /** Why this look cannot be used now; null when it can. */
  readonly refusal: string | null;
  readonly shelf: SmallPictureShelf;
}

export function LookPresetButton({ ariaLabel, index, label, on, onKeyDown, presetId, previewing, refusal, shelf, tabIndex, ...events }: LookPresetButtonProps) {
  const className = clsx('group/face mo-press block w-full min-w-0 text-left outline-none', refusal !== null && 'cursor-default opacity-dim');
  const face = <>
    <LookPicture index={index} label={label} on={on} presetId={presetId} previewing={previewing} shelf={shelf} />
    <span className={clsx('block truncate pt-1 text-[11px] leading-4 transition-colors duration-150 ease-pro',
      on || previewing ? 'font-medium text-primary' : 'text-secondary group-hover/look:text-primary')}>{label}</span>
  </>;

  if (refusal !== null) {
    return (
      <Tooltip content={refusal} side="bottom">
        <span aria-disabled="true" aria-label={ariaLabel} className={className} data-look-preset-id={presetId}
          data-look-previewing="false" onKeyDown={onKeyDown} role="button" tabIndex={tabIndex}>{face}</span>
      </Tooltip>
    );
  }
  // No tooltip on a look that works: the photo itself is the answer, and a bubble would cover the looks below.
  return (
    <button {...events} aria-describedby={LOOK_PRESET_AUDITION_HELP_ID} aria-label={ariaLabel} aria-pressed={on} className={className}
      data-look-preset-id={presetId} data-look-previewing={previewing ? 'true' : 'false'} onKeyDown={onKeyDown}
      tabIndex={tabIndex} type="button">{face}</button>
  );
}

interface LookFavoriteButtonProps {
  readonly favorite: boolean;
  readonly label: string;
  readonly onToggle: () => void;
  readonly tabbable: boolean;
}

export function LookFavoriteButton({ favorite, label, onToggle, tabbable }: LookFavoriteButtonProps) {
  const name = lookFavoriteLabel(label, favorite);
  return (
    <Tooltip content={name} side="bottom">
      <button aria-label={name} className={clsx(LOOK_CELL_ACTION_CLASS, !favorite && LOOK_CELL_ACTION_HIDDEN_CLASS)}
        data-look-favorite="true" onClick={onToggle} tabIndex={tabbable ? 0 : -1} type="button">
        <Star aria-hidden="true" className={clsx('h-3 w-3', favorite && 'fill-current')} />
      </button>
    </Tooltip>
  );
}
