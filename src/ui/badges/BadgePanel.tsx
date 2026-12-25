import { useEffect, useId, useMemo, useRef, useState, type Ref } from 'react';
import { createPortal } from 'react-dom';

import { chosenBadgeColors, photoBadgeColors, type BadgeColors } from '@/lib/badge/badgeColors';
import { BADGE_DESIGNS, badgeCorners, badgeMeasure, seatBadge, type BadgeDesign, type PhotoCorner } from '@/lib/badge/badgeDesigns';
import { badgeWords } from '@/lib/badge/badgeWords';
import { calmestCorner, colorUnder, type SmallPicture } from '@/lib/badge/calmCorner';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import { colorName } from '@/lib/shell/colorName';
import type { Document } from '@/model/Document';
import type { VectorPath } from '@/model/VectorContent';
import { useEditorStore } from '@/state/editorStore';
import { wordsBaseline } from '@/state/textInShape';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { pictureMainColors } from '@/ui/canvas/hooks/documentColors';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from '@/ui/dialogs/photoSheet';
import { Badge } from '@/ui/icons/glyphs/badge';
import { Dialog } from '@/ui/primitives/Dialog';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { Tooltip } from '@/ui/primitives/Tooltip';

import { layOutBadge, makeBadge, type BadgeRequest, type LaidOutBadge } from './makeBadge';

const TILE = { w: 104, h: 84 };
/** The badge measure on a tile, where a badge is drawn as large as its tile allows. */
const TILE_MEASURE = 54;
const PICTURE_EDGE = 256;
const CHOSEN = 'chosen';

const COPY = {
  title: 'Badges',
  hint: 'Press one, then type your own words',
  colors: 'Badge colors',
  chosen: 'The two current colors',
  fromPhoto: (fill: string, ink: string) => `${fill} and ${ink.toLowerCase()}, from the photo`,
};

function pathData({ subpaths }: VectorPath): string {
  const at = (x: number, y: number) => `${x.toFixed(2)} ${y.toFixed(2)}`;
  return subpaths.map(({ anchors }) => anchors.map((anchor, index) => {
    const before = anchors[(index + anchors.length - 1) % anchors.length]!;
    const curve = before.hOut || anchor.hIn;
    const from = before.hOut ?? before, to = anchor.hIn ?? anchor;
    return index === 0 ? `M${at(anchor.x, anchor.y)}` : `${curve ? `C${at(from.x, from.y)} ${at(to.x, to.y)} ` : 'L'}${at(anchor.x, anchor.y)}`;
  }).join('') + (() => {
    const last = anchors.at(-1)!, first = anchors[0]!;
    const from = last.hOut ?? last, to = first.hIn ?? first;
    return last.hOut || first.hIn ? `C${at(from.x, from.y)} ${at(to.x, to.y)} ${at(first.x, first.y)}Z` : 'Z';
  })()).join('');
}

/** A laid-out badge in SVG, as the photo will show it. */
function BadgeDrawing({ badge: { seat, shape, text } }: { badge: LaidOutBadge }) {
  const clip = useId();
  const d = pathData(shape.path);
  return (
    <>
      {shape.stroke.enabled ? (
        // An outline lies inside its shape, which SVG only has as a clipped line of twice the width.
        <>
          <clipPath id={clip}><path d={d} /></clipPath>
          <path clipPath={`url(#${clip})`} d={d} fill="none" stroke={shape.stroke.color} strokeWidth={shape.stroke.width * 2} />
        </>
      ) : <path d={d} fill={shape.fill.color} />}
      <text
        fill={text.color} fontFamily={text.fontFamily} fontSize={text.fontSize} fontWeight={text.fontWeight} textAnchor="middle"
        transform={`rotate(${(seat.angle * 180 / Math.PI).toString()} ${seat.center.x.toString()} ${seat.center.y.toString()})`}
        x={text.x} y={wordsBaseline(text)}
      >
        {text.content}
      </text>
    </>
  );
}

const TILE_CORNER: Readonly<Record<BadgeDesign['seat'], PhotoCorner>> = { inset: 'top-left', side: 'top-left', top: 'top-left', corner: 'top-right' };

/** The lit edge lies over the drawing, which covers the button's own. */
const TILE_CLASS = 'focus-ring mo-press relative block overflow-hidden rounded bg-control-fill after:pointer-events-none after:absolute after:inset-0 after:rounded after:shadow-[inset_0_0_0_1px_var(--hairline)] after:transition-shadow after:duration-[var(--mo-hover)] after:ease-pro hover:after:shadow-[inset_0_0_0_2px_var(--accent)]';

/** One badge as it will look: in its colors, on the color the photo has where it goes. */
function BadgeTile({ buttonRef, onPlace, onShow, request }: {
  buttonRef?: Ref<HTMLButtonElement>; onPlace: () => void; onShow: (shown: boolean) => void; request: Omit<BadgeRequest, 'frame' | 'measure'>;
}) {
  const { design } = request;
  const badge = layOutBadge({ ...request, corner: TILE_CORNER[design.seat], frame: TILE, measure: TILE_MEASURE });
  const { h, w, x, y } = badge.seat.box;
  // Free ones stand in the middle of the tile; one that belongs to an edge stands against the tile's.
  const shift = { x: design.seat === 'inset' || design.seat === 'top' ? (TILE.w - w) / 2 - x : 0, y: design.seat === 'inset' || design.seat === 'side' ? (TILE.h - h) / 2 - y : 0 };
  return (
    <Tooltip content={design.name} side="bottom">
      <button
        aria-label={`${design.name}, ${request.words}`}
        className={TILE_CLASS}
        onBlur={() => onShow(false)} onClick={onPlace} onFocus={(event) => { if (event.currentTarget.matches(':focus-visible')) onShow(true); }}
        onPointerEnter={() => onShow(true)} onPointerLeave={() => onShow(false)}
        ref={buttonRef}
        style={request.under ? { background: request.under } : undefined}
        type="button"
      >
        <svg aria-hidden="true" className="block h-auto w-full" viewBox={`${(-shift.x).toString()} ${(-shift.y).toString()} ${TILE.w.toString()} ${TILE.h.toString()}`}>
          <BadgeDrawing badge={badge} />
        </svg>
      </button>
    </Tooltip>
  );
}

/** The badge under the pointer on the photo itself, drawn over it: the document does not change. */
function BadgeOnPhoto({ badge, document }: { badge: LaidOutBadge; document: Document }) {
  const viewport = useEditorStore((state) => state.viewport);
  const workspace = globalThis.document.getElementById('canvas-workspace');
  if (!workspace) return null;
  const { panX, panY, zoom } = viewport;
  return createPortal(
    <svg
      aria-hidden="true" className="pointer-events-none absolute left-0 top-0 z-10" data-badge-preview="" height={document.height * zoom}
      style={{ transform: `translate(${panX.toString()}px, ${panY.toString()}px)` }} viewBox={`0 0 ${document.width.toString()} ${document.height.toString()}`} width={document.width * zoom}
    >
      <BadgeDrawing badge={badge} />
    </svg>, workspace);
}

function ColorPair({ fill, ink }: BadgeColors) {
  return (
    <span aria-hidden="true" className="grid h-4 w-4 place-items-center rounded-full ring-1 ring-inset ring-border" style={{ background: fill }}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: ink }} />
    </span>
  );
}

interface PhotoReading { readonly document: Document; readonly picture: SmallPicture; readonly colors: readonly string[] }

/** A dozen drawn badges in the photo's own colors; a press puts one on the photo and opens its words. */
export function BadgePanel({ onOpenChange, open }: { onOpenChange: (open: boolean) => void; open: boolean }) {
  const actions = useCanvasActions();
  const document = useEditorStore((state) => state.document);
  const foreground = useEditorStore((state) => state.foregroundColor);
  const background = useEditorStore((state) => state.backgroundColor);
  const fontFamily = useEditorStore((state) => state.toolOptions.textFontFamily);
  const sheetStyle = usePhotoSheetOverPanels(open);
  const [reading, setReading] = useState<PhotoReading | null>(null);
  const [colorChoice, setColorChoice] = useState<string | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [placed, setPlaced] = useState(false);
  const firstTile = useRef<HTMLButtonElement>(null);
  const words = useMemo(() => badgeWords(navigator.languages), []);
  const readSource = actions?.smallPhotoSource;

  useEffect(() => {
    if (!open || !document) return undefined;
    let live = true;
    setPlaced(false);
    setShown(null);
    let sampled: SmallPicture | undefined;
    // A photo that cannot be read still takes a badge, in the current colors.
    try { sampled = readSource?.()?.renderer.captureCompositeSample?.(document, PICTURE_EDGE); } catch { sampled = undefined; }
    if (!sampled) { setReading(null); return undefined; }
    const picture = { width: sampled.width, height: sampled.height, data: Uint8ClampedArray.from(sampled.data) };
    void pictureMainColors(picture).catch(() => []).then((colors) => { if (live) setReading({ document, picture, colors }); });
    return () => { live = false; };
  }, [document, open, readSource]);

  const read = reading?.document === document ? reading : null;
  const corners = useMemo(() => {
    const found = new Map<string, { corner: PhotoCorner; under: string | null }>();
    if (!document) return found;
    const frame = { w: document.width, h: document.height }, measure = badgeMeasure(frame);
    const taken = document.layers.filter((layer) => (layer.text || layer.vector) && layerHasVisibleAncestry(document, layer)).map(layerContentBounds);
    for (const design of BADGE_DESIGNS) {
      const seats = badgeCorners(design).map((corner) => ({ corner, box: seatBadge(design, frame, corner, measure).box }));
      const corner = read ? calmestCorner(read.picture, document.width, seats, taken) : seats[0]!.corner;
      found.set(design.id, { corner, under: read ? colorUnder(read.picture, document.width, seats.find((seat) => seat.corner === corner)!.box) : null });
    }
    return found;
  }, [document, read]);

  const pairs = useMemo(() => photoBadgeColors(read?.colors ?? [], corners.get('circle')?.under ?? null), [corners, read]);
  const chosen = chosenBadgeColors(foreground, background);
  const choice = colorChoice ?? (pairs.length > 0 ? '0' : CHOSEN);
  const colors = choice === CHOSEN ? chosen : pairs[Number(choice)] ?? pairs[0] ?? chosen;

  const requestFor = (design: BadgeDesign): Omit<BadgeRequest, 'frame'> => ({ design, colors, fontFamily, words: words[design.words], corner: 'top-left', under: null, ...corners.get(design.id) });
  const place = (design: BadgeDesign) => {
    const state = useEditorStore.getState();
    if (!document || state.document !== document) return;
    const made = makeBadge(document, requestFor(design), state.resourceBridge?.maxTextureSize ?? Infinity);
    const step = made && state.addShapeWithWords(made, 'Add badge', made.text.id);
    // A refusal has said why, and the sheet stays for another try.
    if (!made || !step) return;
    setPlaced(true);
    onOpenChange(false);
    // Once its words are done a badge is a thing to move.
    state.setActiveTool('move');
    actions?.editActiveTextOnCanvas?.(document.id, made.text.id, step);
  };

  const shownDesign = open && document ? BADGE_DESIGNS.find(({ id }) => id === shown) : undefined;
  return (
    <>
      {shownDesign && document ? <BadgeOnPhoto badge={layOutBadge({ ...requestFor(shownDesign), frame: { w: document.width, h: document.height } })} document={document} /> : null}
      {/* Gone at once after a press: while it faded it would still hold the keys, and a space would press the tile again. */}
      {placed ? null : <Dialog
        icon={Badge}
        initialFocusRef={firstTile}
        onOpenChange={onOpenChange}
        open={open}
        overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
        subtitle={COPY.hint}
        surfaceStyle={sheetStyle}
        surfaceWidthClass="w-[min(380px,calc(100vw-24px))]"
        title={COPY.title}
        tone="tool"
      >
        <div className="space-y-3">
          <ToggleGroup
            items={[
              ...pairs.map((pair, index) => ({ value: index.toString(), label: COPY.fromPhoto(colorName(pair.fill), colorName(pair.ink)), icon: <ColorPair {...pair} />, iconOnly: true })),
              { value: CHOSEN, label: COPY.chosen, icon: <ColorPair {...chosen} />, iconOnly: true },
            ]}
            label={COPY.colors}
            onValueChange={setColorChoice}
            value={choice}
          />
          <div className="grid grid-cols-3 gap-2">
            {BADGE_DESIGNS.map((design, index) => (
              <BadgeTile
                buttonRef={index === 0 ? firstTile : undefined}
                key={design.id}
                onPlace={() => place(design)}
                onShow={(next) => setShown((current) => (next ? design.id : current === design.id ? null : current))}
                request={requestFor(design)}
              />
            ))}
          </div>
        </div>
      </Dialog>}
    </>
  );
}
