import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { MOTION_EASE, MOTION_MS, motionStill } from '@/ui/primitives/motion';
import { AskSelectedCheck } from '@/ui/primitives/askStatusGlyphs';
import { DoorMark } from '@/ui/primitives/DoorMark';
import { GLIDE_TARGET_ATTRIBUTE, useGlidingMark } from '@/ui/primitives/useGlidingMark';
import { ASK_VERSIONS_COPY as COPY } from './askVersionsCopy';
import { ASK_VERSION_ORIGINAL_ID, askVersionsVisibleIds } from './askVersionsSelection';

/** What a tile shows: the caller's own picture node (a pixel preview), or a URL; neither leaves the frame empty. */
type AskVersionPicture = Readonly<{ thumbnail?: ReactNode; thumbnailUrl?: string | null }>;

/**
 * One version that already exists. `label` is shown only when the caller passes one ("On device", "Enhanced · $0.13",
 * "Crisp edge"): a price in it is the caller's settled wording, passed through and never computed here.
 */
export type AskVersion = AskVersionPicture & Readonly<{ id: string; label?: string; improving?: boolean }>;

export type AskVersionsStripProps = Readonly<{
  original: AskVersionPicture;
  /** Oldest first. With fewer than two there is nothing to choose between and the strip renders nothing. */
  versions: readonly AskVersion[];
  /** A version's id, or `ASK_VERSION_ORIGINAL_ID`. */
  selectedId: string | null;
  /** Versions that arrived while another tile was selected (`askVersionsReducer`'s `newIds`). */
  newIds?: readonly string[];
  /** The tile previewed from outside the strip (a `[` / `]` binding elsewhere), drawn as previewed here. */
  previewId?: string | null;
  busy?: boolean;
  /** Show this tile on the photo without selecting it; `null` goes back to the selected one. */
  onPreview: (id: string | null) => void;
  onSelect: (id: string) => void;
  className?: string;
}>;

const THUMB_IMAGE = 'h-full w-full object-cover checkerboard';

/** Selected is shape as well as colour: the gliding Ask ring and this small check in the corner. */
function SelectedCheck() {
  return <AskSelectedCheck className="absolute right-0.5 top-0.5" dataAttribute="data-ask-version-check" />;
}

/** A try that is still improving: a clock in the corner, so the tile is keepable now and visibly not final. */
function ImprovingClock() {
  return <svg aria-hidden="true" data-ask-version-clock="true" viewBox="0 0 16 16" className="absolute bottom-0.5 left-0.5 h-3.5 w-3.5">
    <circle cx="8" cy="8" r="7" fill="var(--bg-panel)" stroke="var(--text-primary)" strokeWidth="1.25" />
    <path d="M8 4.5V8l2.4 1.6" fill="none" stroke="var(--text-primary)" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

type TileProps = AskVersionPicture & Readonly<{
  id: string; name: string; caption: string | undefined; selected: boolean; previewed: boolean; arrived: boolean; improving: boolean; busy: boolean;
  onPreview: (id: string) => void; onSelect: (id: string) => void;
}>;

function Tile({ id, name, caption, thumbnail, thumbnailUrl, selected, previewed, arrived, improving, busy, onPreview, onSelect }: TileProps) {
  const button = useRef<HTMLButtonElement>(null);
  // One Ask ring flash when the tile is marked new; reduced motion gets the mark without the pulse. The preference is
  // read here, at the moment of arrival: a hook that learns it in its own effect would let the first pulse through.
  useEffect(() => {
    const node = button.current;
    if (!arrived || motionStill() || !node || typeof node.animate !== 'function') return undefined;
    const pulse = node.animate([{ boxShadow: '0 0 0 3px var(--ask)' }, { boxShadow: '0 0 0 0 transparent' }], { duration: MOTION_MS.arrive, easing: MOTION_EASE.settle });
    return () => pulse.cancel();
  }, [arrived]);
  const spoken = [name, improving ? COPY.improving : null, arrived ? COPY.arrived : null].filter(Boolean).join(', ');
  return <div className="grid shrink-0 justify-items-center gap-0.5" data-ask-version={id} data-new={arrived ? 'true' : undefined} data-previewing={previewed ? 'true' : undefined}>
    <button ref={button} type="button" {...{ [GLIDE_TARGET_ATTRIBUTE]: id }} aria-label={spoken} title={spoken} aria-pressed={selected} aria-disabled={busy ? 'true' : undefined}
      className={`focus-ring relative h-12 w-12 overflow-hidden rounded border bg-panel-raised transition-transform duration-150 hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:hover:translate-y-0 ${previewed && !selected ? 'border-ask' : 'border-border'}`}
      onPointerEnter={() => onPreview(id)} onFocus={() => onPreview(id)} onClick={() => { if (!busy) onSelect(id); }}>
      {thumbnail ?? (thumbnailUrl ? <img src={thumbnailUrl} alt="" className={THUMB_IMAGE} /> : null)}
      {selected ? <SelectedCheck /> : null}
      {improving ? <ImprovingClock /> : null}
      {arrived ? <DoorMark onPhoto width={9} height={10.4} data-ask-version-dot="true" className="absolute left-0.5 top-0.5" /> : null}
    </button>
    <Caption caption={caption} selected={selected} />
  </div>;
}

/**
 * The tile's words under it. The name truncates to the 48 px tile; whatever follows the caller's " · " (a price such
 * as "$0.13") gets its own line that never truncates, so a price never leaves view. Do not fold it back into the
 * truncating line: at 11 px "Enhanced · $0.13" cuts to "Enhan…" and the price disappears.
 */
function Caption({ caption, selected }: Readonly<{ caption: string | undefined; selected: boolean }>) {
  const tone = selected ? 'text-primary' : 'text-secondary';
  const split = caption ? caption.indexOf(CAPTION_SEPARATOR) : -1;
  if (caption === undefined || split < 0) return <span aria-hidden="true" className={`h-4 max-w-12 truncate text-[11px] leading-4 ${tone}`}>{caption ?? ''}</span>;
  return <span aria-hidden="true" className="grid justify-items-center">
    <span className={`h-4 max-w-12 truncate text-[11px] leading-4 ${tone}`}>{caption.slice(0, split)}</span>
    <span data-ask-version-price="true" className={`h-4 whitespace-nowrap text-[11px] leading-4 tabular-nums ${tone}`}>{caption.slice(split + CAPTION_SEPARATOR.length)}</span>
  </span>;
}

const CAPTION_SEPARATOR = ' · ';

/**
 * The versions of the result on the photo: Original first, then one tile per version that exists. Hover, focus or
 * `[` / `]` previews a tile, a click selects it. This strip never makes a version: a try that would cost money keeps
 * its price and consent with whoever offers it, so do not add a "make another" tile here.
 */
export function AskVersionsStrip(props: AskVersionsStripProps) {
  if (props.versions.length < 2) return null;
  return <StripBody {...props} />;
}

/** The strip's own padding, kept beside the chosen tile so its ring is whole as well. */
const TILE_AIR_PX = 6;

/**
 * Beside a wide bar the strip can be narrower than its tiles, and then scrolls: the chosen tile is brought into view
 * whole, when it is chosen, when tiles arrive and when the strip gets narrower. Only the strip itself moves.
 */
function useChosenInView(strip: RefObject<HTMLElement | null>, selectedId: string | null, tiles: string) {
  useLayoutEffect(() => {
    const host = strip.current;
    const tile = Array.from(host?.querySelectorAll<HTMLElement>('[data-ask-version]') ?? []).find(node => node.dataset.askVersion === selectedId);
    if (!host || !tile) return undefined;
    const bringIn = () => {
      const start = tile.offsetLeft - TILE_AIR_PX;
      const end = tile.offsetLeft + tile.offsetWidth + TILE_AIR_PX;
      if (start < host.scrollLeft) host.scrollLeft = start;
      else if (end > host.scrollLeft + host.clientWidth) host.scrollLeft = end - host.clientWidth;
    };
    bringIn();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(bringIn);
    observer.observe(host);
    observer.observe(tile);
    return () => observer.disconnect();
  }, [strip, selectedId, tiles]);
}

function StripBody({ original, versions, selectedId, newIds = [], previewId = null, busy = false, onPreview, onSelect, className = '' }: AskVersionsStripProps) {
  const strip = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLSpanElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);
  const ids = versions.map(version => version.id);
  const shownIds = expanded ? ids : askVersionsVisibleIds(ids, [selectedId, previewId]);
  const hidden = ids.length - shownIds.length;
  const previewed = hovered ?? previewId;
  const tiles = `${shownIds.join('|')}:${String(hidden)}`;
  useGlidingMark(strip, ring, selectedId, tiles);
  useChosenInView(strip, selectedId, tiles);

  const preview = (id: string | null) => { setHovered(id); onPreview(id); };
  return <div ref={strip} role="group" aria-label={COPY.group} data-ask-versions-strip="true" data-ask-versions-count={String(ids.length)}
    className={`pointer-events-auto relative flex w-max max-w-full items-start gap-1.5 overflow-x-auto rounded-floating border border-border floating-material px-1.5 py-1.5 shadow-xl shadow-black/30 ${className}`}
    onPointerLeave={() => preview(null)}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) preview(null); }}
    onKeyDown={event => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const step = event.key === '[' || event.key === 'ArrowLeft' ? -1 : event.key === ']' || event.key === 'ArrowRight' ? 1 : 0;
      if (step === 0) return;
      // Handled here so the editor's own `[` / `]` (brush size) never fires while the person is flicking versions.
      event.preventDefault(); event.stopPropagation();
      const tiles = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(`button[${GLIDE_TARGET_ATTRIBUTE}]`));
      const at = tiles.findIndex(tile => tile === document.activeElement);
      const from = at >= 0 ? at : tiles.findIndex(tile => tile.getAttribute(GLIDE_TARGET_ATTRIBUTE) === (previewed ?? selectedId));
      tiles[(Math.max(from, 0) + step + tiles.length) % tiles.length]?.focus();
    }}>
    <span ref={ring} aria-hidden="true" data-ask-versions-ring="true" className="pointer-events-none absolute left-0 top-0 opacity-0 transition-[transform,width,height] duration-[var(--motion-glide)] ease-pro motion-reduce:transition-none">
      <span className="absolute -inset-0.5 rounded border-2" style={{ borderColor: 'var(--ask)' }} />
    </span>
    <Tile id={ASK_VERSION_ORIGINAL_ID} name={COPY.original} caption={COPY.original} thumbnail={original.thumbnail} thumbnailUrl={original.thumbnailUrl}
      selected={selectedId === ASK_VERSION_ORIGINAL_ID} previewed={previewed === ASK_VERSION_ORIGINAL_ID} arrived={false} improving={false} busy={busy} onPreview={preview} onSelect={onSelect} />
    {versions.filter(version => shownIds.includes(version.id)).map(version => <Tile key={version.id} id={version.id}
      name={COPY.version(String(ids.indexOf(version.id) + 1), version.label)} caption={version.label} thumbnail={version.thumbnail} thumbnailUrl={version.thumbnailUrl}
      selected={selectedId === version.id} previewed={previewed === version.id} arrived={newIds.includes(version.id)} improving={version.improving === true} busy={busy} onPreview={preview} onSelect={onSelect} />)}
    {hidden > 0 ? <button type="button" data-ask-versions-more="true" aria-label={COPY.showMore(String(hidden))} title={COPY.showMore(String(hidden))}
      className="btn btn-quiet focus-ring mo-press numeric grid h-12 min-w-8 shrink-0 place-items-center rounded border border-transparent bg-button-fill px-1 text-[11px] font-medium leading-4 text-primary hover:bg-button-fill-hover"
      onClick={() => setExpanded(true)}>{COPY.more(String(hidden))}</button> : null}
  </div>;
}
