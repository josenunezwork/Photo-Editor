import { memo, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';

import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { AdjustmentPictureFrame } from '@/ui/panels/adjust/useAdjustmentPictures';
import { useSmallPicture, type SmallPictureShelf } from '@/ui/panels/adjust/useSmallPhotoPictures';
import { Dialog, Tooltip } from '@/ui/primitives';
import { choiceCard } from '@/ui/primitives/choiceCard';
import type { DropdownItem } from '@/ui/primitives/Dropdown';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';

import { filterGalleryGroups, useFilterGalleryPictures, type FilterGalleryTile } from './filterGalleryPictures';

type Menus = Parameters<typeof filterGalleryGroups>[0];
type Arrow = 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'ArrowUp';
const TILE_SELECTOR = '[data-filter-tile]';

/** The tile an arrow reaches: the next one along, or the nearest in the row above or below, whatever its group. */
function tileToward(tiles: readonly HTMLElement[], from: HTMLElement, key: Arrow): HTMLElement | undefined {
  const at = tiles.indexOf(from);
  if (key === 'ArrowLeft' || key === 'ArrowRight') return tiles[at + (key === 'ArrowRight' ? 1 : -1)];
  const here = from.getBoundingClientRect();
  const boxes = tiles.map((tile) => ({ box: tile.getBoundingClientRect(), tile }));
  const beyond = boxes.filter(({ box }) => (key === 'ArrowDown' ? box.top > here.top + 1 : box.top < here.top - 1));
  const row = key === 'ArrowDown' ? Math.min(...beyond.map(({ box }) => box.top)) : Math.max(...beyond.map(({ box }) => box.top));
  return beyond.filter(({ box }) => Math.abs(box.top - row) <= 1)
    .sort((a, b) => Math.abs(a.box.left - here.left) - Math.abs(b.box.left - here.left))[0]?.tile;
}

const Tile = memo(function Tile({ current, documentWidth, frame, index, onPick, shelf, tile }: {
  readonly current: boolean;
  readonly documentWidth: number;
  readonly frame: AdjustmentPictureFrame | null;
  readonly index: number;
  readonly onPick: (item: DropdownItem) => void;
  readonly shelf: SmallPictureShelf;
  readonly tile: FilterGalleryTile;
}) {
  const picture = useSmallPicture(shelf, tile.key);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const context = picture ? canvas?.getContext('2d') : null;
    if (!canvas || !context || !picture || !frame) return;
    const scale = picture.width / documentWidth;
    canvas.width = Math.max(1, Math.round(frame.w * scale));
    canvas.height = Math.max(1, Math.round(frame.h * scale));
    const image = context.createImageData(picture.width, picture.height);
    image.data.set(picture.data);
    context.putImageData(image, -Math.round(frame.x * scale), -Math.round(frame.y * scale));
  }, [documentWidth, frame, picture]);

  const button = (
    <button
      aria-disabled={tile.disabled || undefined}
      className={`${choiceCard(false)} block w-full min-w-0 rounded p-1 pb-0.5 ${tile.disabled ? 'cursor-not-allowed opacity-dim' : ''}`}
      data-filter-tile={tile.key}
      onClick={() => { if (!tile.disabled) onPick(tile.item); }}
      tabIndex={current ? 0 : -1}
      type="button"
    >
      <span aria-hidden="true" className="relative block aspect-[5/3] overflow-hidden rounded-[3px] bg-inset">
        {picture ? <canvas className="block h-full w-full object-cover" ref={canvasRef} style={{ animation: 'wait-arrive var(--mo-swap) var(--ease-out) backwards' }} />
          : picture === undefined ? <SkeletonSheen index={index % 5} /> : null}
      </span>
      <span className="block truncate px-0.5 pt-1 text-center text-[11px] leading-4 text-primary">{tile.name}</span>
    </button>
  );
  return tile.disabled && tile.reason ? <Tooltip content={tile.reason}>{button}</Tooltip> : button;
});

function Gallery({ menus, onPick }: { readonly menus: Menus; readonly onPick: (item: DropdownItem) => void }) {
  const document = useEditorStore((state) => state.document);
  const groups = useMemo(() => filterGalleryGroups(menus), [menus]);
  const { frame, live, worked } = useFilterGalleryPictures(useOptionalCanvasActions(), document, groups);
  const [current, setCurrent] = useState<string | null>(null);
  const reached = current ?? groups[0]?.tiles[0]?.key;

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const from = (event.target as HTMLElement).closest<HTMLElement>(TILE_SELECTOR);
    if (!from || !/^Arrow/u.test(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    tileToward([...event.currentTarget.querySelectorAll<HTMLElement>(TILE_SELECTOR)], from, event.key as Arrow)?.focus();
  };

  return (
    <div
      className="space-y-4"
      onFocus={(event) => { const key = (event.target as HTMLElement).dataset.filterTile; if (key) setCurrent(key); }}
      onKeyDown={move}
    >
      {groups.map(({ label, tiles }) => (
        <section aria-label={label} key={label}>
          <h3 className="pb-1.5 text-[12px] font-medium text-secondary">{label}</h3>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-2">
            {tiles.map((tile, index) => (
              <Tile
                current={tile.key === reached} documentWidth={document?.width ?? 1} frame={frame} index={index} key={tile.key}
                onPick={onPick} shelf={tile.type ? live : worked} tile={tile}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** Every filter of the menus as a small picture of the open photo; a press does what the menu row does. */
export function FilterGallery({ menus, onOpenChange, open }: {
  readonly menus: Menus;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
}) {
  const layerName = useEditorStore((state) => activeLayerOf(state.document)?.name);
  const surface = useRef<HTMLDivElement | null>(null);
  const firstTile = useMemo(() => ({ get current() { return surface.current?.querySelector<HTMLElement>(TILE_SELECTOR) ?? null; } }), []);
  // The picked filter opens its own settings and puts the keyboard there.
  const [picked, setPicked] = useState(false);
  return (
    <Dialog
      bindContent={(node) => { surface.current = node; }}
      initialFocusRef={firstTile}
      onOpenChange={onOpenChange}
      onPresent={() => setPicked(false)}
      open={open}
      restoreFocusToOpener={!picked}
      scrollHint
      subtitle={layerName ? 'On ' + layerName : undefined}
      surfaceWidthClass="w-[min(820px,calc(100vw-24px))]"
      title="All Filters"
    >
      {open ? <Gallery menus={menus} onPick={(item) => { setPicked(true); onOpenChange(false); void item.onSelect?.(); }} /> : null}
    </Dialog>
  );
}
