import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { clsx } from 'clsx';
import { Plus, X } from 'lucide-react';
import { ColorSwatch } from '@/ui/primitives';
import { ListMotion } from '@/ui/primitives/layoutMotion';
import { BRAND_KITS_COPY as COPY } from './brandKitsCopy';

/** Where the picker starts when the kit has no color yet. */
const FIRST_PICK = '#808080';
/** The edge is drawn over the fill, so white shows on a white dialog. */
const TILE = 'group relative h-8 w-8 rounded after:pointer-events-none after:absolute after:inset-0 after:rounded after:shadow-[inset_0_0_0_1px_var(--control-edge)]';
const FILL = '[&_button]:rounded';

interface Tile { readonly id: number; readonly color: string }

/**
 * A color keeps its tile when it moves, and a tile keeps its place when its color changes, so the picker's button (and
 * the focus on it) outlives the edit it made.
 */
function reconcileTiles(before: readonly Tile[], colors: readonly string[]): readonly Tile[] {
  const free = new Set(before);
  const take = (tile: Tile | undefined): number | null => (tile && free.delete(tile) ? tile.id : null);
  const kept = colors.map(color => take(before.find(tile => tile.color === color)));
  let next = Math.max(0, ...before.map(tile => tile.id)) + 1;
  return colors.map((color, index) => ({ color, id: kept[index] ?? take(before[index]) ?? next++ }));
}

export function movedColor(colors: readonly string[], from: number, to: number): readonly string[] {
  const left = colors.filter((_, index) => index !== from);
  return [...left.slice(0, to), colors[from]!, ...left.slice(to)];
}

/**
 * A kit's colors as tiles: click one to change it, drag it (or Shift with an arrow key) to move it, × or Delete to
 * take it out, and + for one more. The keys and the drag are the Palette's (ColorPanel.tsx).
 */
export function BrandKitColors({ colors, max, disabled, onChange }: {
  readonly colors: readonly string[];
  readonly max: number;
  readonly disabled: boolean;
  readonly onChange: (colors: readonly string[]) => void;
}): ReactNode {
  const [tiles, setTiles] = useState<readonly Tile[]>(() => reconcileTiles([], colors));
  if (tiles.length !== colors.length || tiles.some((tile, index) => tile.color !== colors[index])) setTiles(reconcileTiles(tiles, colors));
  /** The picker reports every tick; the kit takes the color once, when the picker closes. */
  const [picked, setPicked] = useState<{ readonly at: number | 'new'; readonly color: string } | null>(null);
  const [dragged, setDragged] = useState<number | null>(null);
  const [dropOn, setDropOn] = useState<number | null>(null);
  const [moved, setMoved] = useState('');
  const list = useRef<HTMLUListElement>(null);
  const add = useRef<HTMLDivElement>(null);
  const focusAfter = useRef<number | null>(null);

  // A removed tile takes its focused button with it; the one that slid into its place, or +, has it next.
  useEffect(() => {
    const at = focusAfter.current;
    if (at === null) return;
    focusAfter.current = null;
    const buttons = [...(list.current?.querySelectorAll<HTMLElement>('[data-color-swatch]') ?? [])];
    (buttons[Math.min(at, buttons.length - 1)] ?? add.current?.querySelector<HTMLElement>('[data-color-swatch]'))?.focus();
  }, [colors]);

  const move = (from: number, to: number) => {
    if (disabled || from === to || to < 0 || to >= colors.length) return;
    onChange(movedColor(colors, from, to));
    setMoved(COPY.colorMoved(colors[from]!, to + 1, colors.length));
  };
  const remove = (index: number) => {
    if (disabled) return;
    focusAfter.current = index;
    onChange(colors.filter((_, other) => other !== index));
  };
  const commit = (at: number | 'new', color: string) => {
    setPicked(null);
    if (colors.includes(color)) return;
    onChange(at === 'new' ? [...colors, color] : colors.map((old, index) => (index === at ? color : old)));
  };
  const onKeyDown = (index: number, event: KeyboardEvent<HTMLElement>) => {
    // The open picker is a React child of the tile, so its own keys pass through here too.
    if (!(event.target instanceof Element) || !event.currentTarget.contains(event.target)) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (!event.shiftKey && (event.key === 'Delete' || event.key === 'Backspace')) { event.preventDefault(); remove(index); }
    if (event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      move(index, index + (event.key === 'ArrowLeft' ? -1 : 1));
    }
  };
  const endDrag = () => { setDragged(null); setDropOn(null); };

  return <div className="flex flex-wrap items-center gap-2" data-brand-kit-colors="true">
    {tiles.length ? <ul aria-label={COPY.swatchesLabel} className="contents" ref={list}>
      <ListMotion of={list} order={tiles.map(tile => String(tile.id))} />
      {tiles.map(({ id, color }, index) => <li
        className={clsx(TILE, dragged === index && 'opacity-40', dropOn === index && dragged !== index && 'shadow-[0_0_0_2px_var(--accent)]')}
        data-brand-kit-color={color}
        draggable={tiles.length > 1 && !disabled}
        key={id}
        onDragEnd={endDrag}
        onDragOver={event => {
          if (dragged === null) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          setDropOn(index);
        }}
        onDragStart={event => {
          event.dataTransfer.effectAllowed = 'move';
          // A private type: nothing else in the window may take a swatch for a file.
          event.dataTransfer.setData('application/x-gimpshop-swatch', color);
          setDragged(index);
        }}
        onDrop={event => {
          if (dragged === null) return;
          event.preventDefault();
          move(dragged, index);
          endDrag();
        }}
        onKeyDown={event => onKeyDown(index, event)}
      >
        <ColorSwatch className={FILL} description={tiles.length > 1 ? COPY.moveColorHint : undefined} disabled={disabled} fill hideLabel label={COPY.changeColor(color)} onChange={next => setPicked({ at: index, color: next })}
          onClose={next => commit(index, next)} value={picked?.at === index ? picked.color : color} />
        <button aria-label={COPY.removeColor(color)}
          className="focus-ring absolute -right-1.5 -top-1.5 grid h-4 w-4 place-items-center rounded-full border border-strong bg-panel-raised text-secondary opacity-0 transition-[opacity,color,background] duration-150 ease-pro hover:bg-danger-action hover:text-white focus:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 [@media(pointer:coarse)]:h-6 [@media(pointer:coarse)]:w-6 [@media(pointer:coarse)]:opacity-100"
          disabled={disabled} onClick={() => remove(index)} type="button"><X aria-hidden="true" className="h-2.5 w-2.5" /></button>
      </li>)}
    </ul> : null}
    <div className={clsx(TILE, colors.length >= max && 'opacity-dim')} ref={add}>
      <ColorSwatch className={FILL} disabled={disabled || colors.length >= max} disabledReason={disabled ? undefined : COPY.errors.tooManySwatches} fill hideLabel
        label={COPY.addColor} onChange={color => setPicked({ at: 'new', color })} onClose={color => commit('new', color)}
        value={picked?.at === 'new' ? picked.color : colors.at(-1) ?? FIRST_PICK} />
      {/* Over the picker's own fill until a color is being picked, so + never reads as one more color of the kit. */}
      {picked?.at === 'new' ? null : <span aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded bg-elevated">
        <span className="grid h-full w-full place-items-center rounded bg-button-fill text-secondary transition-colors duration-150 ease-pro group-hover:bg-button-fill-hover group-hover:text-primary"><Plus className="h-3.5 w-3.5" /></span>
      </span>}
    </div>
    {tiles.length ? null : <span className="text-[12px] text-secondary">{COPY.addColor}</span>}
    <span aria-live="polite" className="sr-only">{moved}</span>
  </div>;
}
