import { memo, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';

import { effectivelyVisibleLayers } from '@/lib/stampVisible';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { AdjustmentPictureFrame } from '@/ui/panels/adjust/useAdjustmentPictures';
import { useSmallPicture, type SmallPictureShelf } from '@/ui/panels/adjust/useSmallPhotoPictures';
import { Dialog, Tooltip } from '@/ui/primitives';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { choiceCard } from '@/ui/primitives/choiceCard';
import type { DropdownItem } from '@/ui/primitives/Dropdown';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';

import { filterGalleryGroups, filterWallOrder, useFilterGalleryPictures, type FilterGalleryTile } from './filterGalleryPictures';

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

const ALL = 'all';
/** Pixelize is a menu row of its own; here it stands with the filters it looks like. */
const groupOf = (label: string) => (label === 'Pixelize' ? 'Stylize' : label);

function Gallery({ menus, onPick }: { readonly menus: Menus; readonly onPick: (item: DropdownItem) => void }) {
  const document = useEditorStore((state) => state.document);
  const groups = useMemo(() => filterGalleryGroups(menus), [menus]);
  const wall = useMemo(() => filterWallOrder(groups), [groups]);
  const { frame, live, worked } = useFilterGalleryPictures(useOptionalCanvasActions(), document, wall);
  const [group, setGroup] = useState(ALL);
  const [current, setCurrent] = useState<string | null>(null);
  const names = useMemo(() => [...new Set(groups.map(({ label }) => groupOf(label)))], [groups]);
  const tiles = useMemo(() => (group === ALL ? wall
    : groups.filter(({ label }) => groupOf(label) === group).flatMap((entry) => entry.tiles)), [group, groups, wall]);
  const reached = tiles.find(({ key }) => key === current)?.key ?? tiles[0]?.key;

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!/^Arrow/u.test(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
    const all = [...event.currentTarget.querySelectorAll<HTMLElement>(TILE_SELECTOR)];
    const from = (event.target as HTMLElement).closest<HTMLElement>(TILE_SELECTOR);
    // The group buttons walk with the arrows themselves.
    if (!from && event.target !== event.currentTarget) return;
    event.preventDefault();
    // The window opens with the keyboard on the wall and no tile ringed; the first arrow rings one.
    (from ? tileToward(all, from, event.key as Arrow) : all.find((tile) => tile.dataset.filterTile === reached))?.focus();
  };

  return (
    <div className="scroll-mt-6 space-y-3 outline-none" data-filter-wall onKeyDown={move} tabIndex={-1}>
      <div className="-mx-0.5 overflow-x-auto px-0.5 py-0.5">
        <ToggleGroup
          items={[{ label: 'All', value: ALL }, ...names.map((name) => ({ ariaLabel: name, label: name.split(' ')[0]!, value: name }))]}
          label="Kind of filter" onValueChange={setGroup} value={group}
        />
      </div>
      <div
        aria-label={group === ALL ? 'All filters' : group}
        className="grid min-h-[calc(100dvh-148px)] grid-cols-[repeat(auto-fill,minmax(132px,1fr))] content-start gap-2"
        onFocus={(event) => { const key = (event.target as HTMLElement).dataset.filterTile; if (key) setCurrent(key); }}
        role="group"
      >
        {tiles.map((tile, index) => (
          <Tile
            current={tile.key === reached} documentWidth={document?.width ?? 1} frame={frame} index={index} key={tile.key}
            onPick={onPick} shelf={tile.type ? live : worked} tile={tile}
          />
        ))}
      </div>
    </div>
  );
}

/** Every filter of the menus as a small picture of the open photo; a press does what the menu row does. */
export function FilterGallery({ menus, onOpenChange, open }: {
  readonly menus: Menus;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
}) {
  const subtitle = useEditorStore((state) => {
    const layer = activeLayerOf(state.document);
    if (!layer) return undefined;
    const hidden = Boolean(state.document && !effectivelyVisibleLayers(state.document).some((item) => item.id === layer.id));
    return `On ${layer.name}${hidden ? ' (hidden)' : ''}`;
  });
  const surface = useRef<HTMLDivElement | null>(null);
  const wall = useMemo(() => ({ get current() { return surface.current?.querySelector<HTMLElement>('[data-filter-wall]') ?? null; } }), []);
  // The picked filter opens its own settings and puts the keyboard there.
  const [picked, setPicked] = useState(false);
  return (
    <Dialog
      bindContent={(node) => { surface.current = node; }}
      initialFocusRef={wall}
      onOpenChange={onOpenChange}
      onPresent={() => setPicked(false)}
      open={open}
      restoreFocusToOpener={!picked}
      scrollHint
      subtitle={subtitle}
      surfaceWidthClass="w-[min(820px,calc(100vw-24px))]"
      title="All Filters"
    >
      {open ? <Gallery menus={menus} onPick={(item) => { setPicked(true); onOpenChange(false); void item.onSelect?.(); }} /> : null}
    </Dialog>
  );
}
