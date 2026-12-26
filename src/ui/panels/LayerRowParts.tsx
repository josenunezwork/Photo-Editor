import { type DragEvent, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';

import { clsx } from 'clsx';
import { Eye, Link2, Link2Off, ScanEye, SquareDashed, X } from 'lucide-react';

import { layerMaskActionMeta } from '@/lib/layer/layerPanelMeta';
import { useMaskViewStore } from '@/lib/layer/maskViewStore';
import { countNoun } from '@/lib/shell/copyFormat';
import type { Layer } from '@/model/Layer';
import { Trash2 } from '@/ui/icons/startupIcons';
import { Tooltip } from '@/ui/primitives';
import { BUTTON_ICON_SMALL } from '@/ui/primitives/buttonStyles';
import { LayerHideUndoButton } from './LayerHideUndoButton';
import type { LayerRowCell } from './layerRowKeys';
import { LayerRowLock } from './LayerRowLock';

/** The whole picture in its own proportions: a cropped one hides the edges, where a cut-out or a caption often is. */
export const ROW_PICTURE_CLASS = 'block max-h-full max-w-full rounded-sm outline outline-1 -outline-offset-1 outline-[var(--tile-edge)]';
/** Mid-gray squares behind the picture alone, so both a white card and dark dots show against them, and only real transparency is checkered. */
export const ROW_CHECKER_CLASS = '[background:repeating-conic-gradient(color-mix(in_srgb,var(--text-primary)_24%,var(--bg-panel))_0_25%,color-mix(in_srgb,var(--text-primary)_31%,var(--bg-panel))_0_50%)_0_0/8px_8px]';
/** A row's quick action: there under the pointer or the keyboard, and never where a finger could press it unseen. */
const ROW_ACTION_HIDDEN_CLASS = 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 [@media(pointer:coarse)]:hidden';
/** Delete is for the keyboard only: collapsed out of pointer layout so it never crowds a masked layer's name. */
const ROW_KEYBOARD_ACTION_CLASS = 'pointer-events-none !w-0 !border-0 overflow-hidden opacity-0 focus-visible:pointer-events-auto focus-visible:!w-6 focus-visible:!border focus-visible:overflow-visible focus-visible:opacity-100';
export const ROW_ACTION_PX = 24;
/** The edge is painted over the picture; a ring on the button itself sits under an opaque thumbnail. */
export const ROW_TILE_CLASS = 'focus-ring relative grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded transition-shadow duration-150 ease-pro after:pointer-events-none after:absolute after:inset-0 after:rounded after:shadow-[inset_0_0_0_1px_var(--tile-edge)] after:content-[\'\'] hover:after:shadow-[inset_0_0_0_1px_var(--accent)] motion-reduce:transition-none';
/** Which of a masked layer's two pictures strokes land on. Outside the picture with a gap, so a white mask shows it too. */
export const ROW_TILE_TARGET_CLASS = 'shadow-[0_0_0_1.5px_var(--bg-panel),0_0_0_3px_var(--accent)]';

/** Row handlers, one identity for the panel's life; each receives the row's layer. */
export interface LayerRowHandlers {
  onContextAction: (layer: Layer, action: string) => void;
  onContextMenuCloseAutoFocus: () => boolean;
  onContextOpen: (layer: Layer) => void;
  onDragEnd: () => void;
  onDragOver: (layer: Layer, event: DragEvent<HTMLElement>) => void;
  onDragStart: (layer: Layer, event: DragEvent<HTMLElement>) => void;
  onDrop: (layer: Layer, event: DragEvent<HTMLElement>) => void;
  onKeyDown: (layer: Layer, event: KeyboardEvent<HTMLDivElement>) => void;
  onRenameCommit: (layerId: string) => void;
  onRenameKeyDown: (layer: Layer, event: KeyboardEvent<HTMLInputElement>) => void;
  onDeleteRequest: (layer: Layer) => void;
  onRenameStart: (layer: Layer) => void;
  onNamePointerDown: (layer: Layer, event: MouseEvent<HTMLButtonElement>) => void;
  onThumbnailPointerDown: (layer: Layer, event: MouseEvent<HTMLButtonElement>) => void;
  onThumbnailDoubleClick: (layer: Layer, event: MouseEvent<HTMLButtonElement>) => void;
  onRenameValueChange: (value: string) => void;
  onSelect: (layer: Layer, event: MouseEvent<HTMLElement>) => void;
  onSelectPixels: (layer: Layer, event: MouseEvent<HTMLButtonElement>) => void;
  onSelectMask: (layer: Layer, event: MouseEvent<HTMLButtonElement>) => void;
  onToggleMaskEnabled: (layer: Layer, button: HTMLButtonElement) => void;
  /** Takes away the lock the row shows, or locks this row's layer only: the row's label stays true inside a multi-selection. */
  onToggleLock: (layer: Layer, button: HTMLButtonElement) => void;
  onToggleMaskLinked: (layer: Layer) => void;
  onToggleCollapse: (layer: Layer, all: boolean) => void;
  onHideUndo: (layer: Layer) => void;
  onHideUndoHold: (held: boolean) => void;
  onLockPointerDown: (layer: Layer, event: ReactPointerEvent<HTMLButtonElement>) => void;
  onEyePointerDown: (layer: Layer, event: ReactPointerEvent<HTMLButtonElement>) => void;
  onToggleVisibility: (layer: Layer, solo: boolean, button: HTMLButtonElement) => void;
}

/** The mask beside its layer's picture, with the link between them. */
export function LayerRowMask({ handlers, layer, maskActive, thumbnail }: {
  handlers: LayerRowHandlers;
  layer: Layer;
  maskActive: boolean;
  thumbnail: string | undefined;
}) {
  const maskMeta = layerMaskActionMeta(layer, maskActive);
  const maskViewed = useMaskViewStore((state) => state.mode !== null && state.layerId === layer.id);
  return (
    <span className="flex items-center" role="gridcell">
      {layer.hasMask ? (
        <>
        <Tooltip content={layer.maskLinked ? 'Mask moves with the layer. Click to unlink' : 'Mask stays put when the layer moves. Click to link'} side="left">
          <button
            aria-label={(layer.maskLinked ? 'Unlink' : 'Link') + ' mask of ' + layer.name}
            className={clsx('focus-ring mo-press grid h-8 w-4 place-items-center rounded hover:text-primary', layer.maskLinked ? 'text-muted' : 'text-accent')}
            data-layer-cell={'link' satisfies LayerRowCell}
            onClick={(event) => {
              event.stopPropagation();
              handlers.onToggleMaskLinked(layer);
            }}
            tabIndex={-1}
            type="button"
          >
            {layer.maskLinked ? <Link2 aria-hidden="true" className="h-3 w-3" /> : <Link2Off aria-hidden="true" className="h-3 w-3" data-mask-unlinked="" />}
          </button>
        </Tooltip>
        <Tooltip content={maskMeta.tooltip} side="left">
          <button
            aria-label={maskMeta.ariaLabel}
            data-layer-cell={'mask' satisfies LayerRowCell}
            className={clsx(
              ROW_TILE_CLASS,
              thumbnail ? 'after:hidden' : 'bg-control-fill',
              maskActive && ROW_TILE_TARGET_CLASS,
            )}
            aria-pressed={maskActive}
            draggable
            onDragStart={event => {
              event.stopPropagation();
              if (!event.altKey) { event.preventDefault(); return; }
              event.dataTransfer.effectAllowed = 'copy';
              event.dataTransfer.setData('application/x-gimpshop-mask', layer.id);
            }}
            onClick={(event) => {
              event.stopPropagation();
              if (event.shiftKey && !event.ctrlKey && !event.metaKey) {
                handlers.onToggleMaskEnabled(layer, event.currentTarget);
                return;
              }
              handlers.onSelectMask(layer, event);
            }}
            tabIndex={-1}
            type="button"
          >
            {!layer.maskEnabled ? <X aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 h-full w-full text-danger" strokeWidth={1.75} /> : null}
            {/* Off fades the picture only: the ring still says whether strokes land here, and the cross stays crisp. */}
            <span className={clsx('grid h-full w-full place-items-center', !layer.maskEnabled && 'opacity-40')}>
              {thumbnail ? <img alt="" className={ROW_PICTURE_CLASS} draggable={false} src={thumbnail} /> : <SquareDashed aria-hidden="true" className="h-4 w-4 text-secondary" />}
            </span>
            {maskViewed ? (
              <span aria-hidden="true" className="pointer-events-none absolute bottom-0 right-0 z-10 grid h-3.5 w-3.5 place-items-center rounded-tl bg-elevated text-accent" data-mask-viewed="">
                <Eye className="h-2.5 w-2.5" />
              </span>
            ) : null}
          </button>
        </Tooltip>
        </>
      ) : null}
    </span>
  );
}

/** Solo and lock, and Delete for the keyboard, over the end of the row; for a moment after a hide, the way back instead. A lock or solo that is on stays shown, in the place it is pressed. */
export function LayerRowActions({ deleteLabel, dragging, handlers, hideUndoCount, layer, lockedGroupName, lockPreview, onEditStyles, showsLock, soloed }: {
  deleteLabel: string;
  dragging: boolean;
  handlers: LayerRowHandlers;
  /** Layers the row's Undo would show again; 0 while nothing is offered. */
  hideUndoCount: number;
  layer: Layer;
  /** The nearest locked group the layer is in, else null. */
  lockedGroupName: string | null;
  /** The lock a swipe across this row will give it, else null. */
  lockPreview: boolean | null;
  onEditStyles: () => void;
  showsLock: boolean;
  soloed: boolean;
}) {
  const offered = hideUndoCount > 0;
  return (
    <span className={clsx('pointer-events-none absolute inset-y-0 right-2 flex items-center', dragging && 'invisible')} data-layer-row-actions="">
      {offered ? (
        <span className="pointer-events-auto inline-flex items-center">
          <LayerHideUndoButton count={hideUndoCount} layerName={layer.name} onHold={handlers.onHideUndoHold} onUndo={() => handlers.onHideUndo(layer)} />
        </span>
      ) : null}
      {offered ? null : <Tooltip content={deleteLabel} side="left">
        <button
          aria-label={deleteLabel}
          className={clsx(BUTTON_ICON_SMALL, ROW_KEYBOARD_ACTION_CLASS)}
          data-layer-cell={'delete' satisfies LayerRowCell}
          onClick={(event) => {
            event.stopPropagation();
            handlers.onDeleteRequest(layer);
          }}
          tabIndex={-1}
          type="button"
        >
          <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      </Tooltip>}
      {offered && !soloed ? null : <Tooltip content={soloed ? 'Show the other layers again' : 'Show only this layer'} side="left">
        <button
          aria-label={'Show only ' + layer.name}
          aria-pressed={soloed}
          className={clsx(BUTTON_ICON_SMALL, soloed ? 'pointer-events-auto bg-accent-surface-strong text-primary' : ROW_ACTION_HIDDEN_CLASS)}
          data-layer-cell={'solo' satisfies LayerRowCell}
          onClick={(event) => {
            event.stopPropagation();
            handlers.onToggleVisibility(layer, true, event.currentTarget);
          }}
          tabIndex={-1}
          type="button"
        >
          <ScanEye aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      </Tooltip>}
      {offered && !showsLock && !soloed ? null
        : <LayerRowLock handlers={handlers} hiddenClass={ROW_ACTION_HIDDEN_CLASS} layer={layer} lockedGroupName={lockedGroupName} lockPreview={lockPreview} />}
      {layer.styles.length > 0 ? (() => {
        const allStylesHidden = layer.styles.every((style) => !style.enabled);
        return (
          <Tooltip content={allStylesHidden ? 'Layer styles hidden · Edit layer styles' : 'Edit layer styles'} side="left">
            <button
              aria-label={'Edit ' + countNoun(layer.styles.length, 'layer style') + (allStylesHidden ? ' (hidden)' : '') + ' on ' + layer.name}
              className={clsx(
                BUTTON_ICON_SMALL,
                'pointer-events-auto text-[11px] font-medium tracking-tight text-secondary hover:bg-button-fill hover:text-primary',
                allStylesHidden && 'opacity-dim',
              )}
              data-layer-cell={'styles' satisfies LayerRowCell}
              data-layer-fx-trigger=""
              onClick={(event) => {
                event.stopPropagation();
                onEditStyles();
              }}
              tabIndex={-1}
              type="button"
            >
              fx
            </button>
          </Tooltip>
        );
      })() : null}
    </span>
  );
}
