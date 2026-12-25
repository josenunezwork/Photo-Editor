import { useEffect, useMemo, useRef, useState, type Ref } from 'react';
import { createPortal } from 'react-dom';

import { chosenBadgeColors, photoBadgeColors, type BadgeColors } from '@/lib/badge/badgeColors';
import { BADGE_DESIGNS, badgeMeasure, badgePlaces, seatBadge, type BadgeDesign, type BadgePlace } from '@/lib/badge/badgeDesigns';
import { badgeWords } from '@/lib/badge/badgeWords';
import { calmestPlace, colorUnder, type SmallPicture } from '@/lib/badge/calmCorner';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import { colorName } from '@/lib/shell/colorName';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { pictureMainColors } from '@/ui/canvas/hooks/documentColors';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from '@/ui/dialogs/photoSheet';
import { Badge } from '@/ui/icons/glyphs/badge';
import { Dialog } from '@/ui/primitives/Dialog';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { Tooltip } from '@/ui/primitives/Tooltip';

import { BadgeDrawing } from './BadgeDrawing';
import { useBadgePanelStore } from './badgePanelStore';
import { badgeForWords, badgeHolds, layOutBadge, makeBadge, ownBadgeWords, type BadgeRequest, type LaidOutBadge } from './makeBadge';

/** Drawn at four times the tile's size: type sizes are whole numbers, and small ones would crowd the badge's ends. */
const TILE = { w: 416, h: 336 };
/** The badge measure on a tile, where a badge is drawn as large as its tile allows. */
const TILE_MEASURE = 216;
/** A label's least size on a tile, as a share of the design's usual one: longer words run out at the tile's edge. */
const LEAST_ON_TILE = 0.75;
const TILE_EDGE = 24;
const PICTURE_EDGE = 256;
/** Room kept between a label and the photo's edge, as a share of its short side. */
const EDGE_SHARE = 0.04;
const CHOSEN = 'chosen';

const COPY = {
  title: 'Badges',
  hint: 'Press one, then type your own words',
  ownTitle: 'On a label',
  ownHint: 'Press one to put your words on it',
  colors: 'Badge colors',
  chosen: 'The two current colors',
  fromPhoto: (fill: string, ink: string) => `${fill} and ${ink.toLowerCase()}, from the photo`,
};

/** The lit edge lies over the drawing, which covers the button's own. */
const TILE_CLASS = 'focus-ring mo-press relative block overflow-hidden rounded bg-control-fill after:pointer-events-none after:absolute after:inset-0 after:rounded after:shadow-[inset_0_0_0_1px_var(--hairline)] after:transition-shadow after:duration-[var(--mo-hover)] after:ease-pro hover:after:shadow-[inset_0_0_0_2px_var(--accent)]';

/** One badge as it will look: in its colors, on the color the photo has where it goes. */
function BadgeTile({ buttonRef, onPlace, onShow, request }: {
  buttonRef?: Ref<HTMLButtonElement>; onPlace: () => void; onShow: (shown: boolean) => void; request: Omit<BadgeRequest, 'frame' | 'measure'>;
}) {
  const { design } = request;
  const fitting = ({ w }: BadgeDesign) => Math.min(TILE_MEASURE, TILE.w * 0.88 / w);
  const usual = BADGE_DESIGNS.find(({ id }) => id === design.id) ?? design;
  const measure = Math.max(fitting(design), fitting(usual) * LEAST_ON_TILE);
  const badge = layOutBadge({ ...request, place: { corner: design.seat === 'corner' ? 'top-right' : 'top-left' }, frame: TILE, measure });
  const { h, w, x, y } = badge.seat.box;
  // Free ones stand in the middle of the tile; one that belongs to an edge stands against the tile's.
  const shift = { x: design.seat === 'inset' || design.seat === 'top' ? Math.max(TILE_EDGE, (TILE.w - w) / 2) - x : 0, y: design.seat === 'inset' || design.seat === 'side' ? (TILE.h - h) / 2 - y : 0 };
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
  const toolFont = useEditorStore((state) => state.toolOptions.textFontFamily);
  const textLayerId = useBadgePanelStore((state) => state.textLayerId);
  const own = document?.layers.find(({ id }) => id === textLayerId) ?? null;
  const ownWords = own?.text && ownBadgeWords(own.text);
  const fontFamily = own?.text?.fontFamily ?? toolFont;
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
    try { sampled = readSource?.()?.renderer.captureCompositeSample?.(textLayerId
      ? { ...document, layers: document.layers.filter(({ id }) => id !== textLayerId), revision: nextTransientRenderRevision(0) } : document, PICTURE_EDGE); } catch { sampled = undefined; }
    if (!sampled) { setReading(null); return undefined; }
    const picture = { width: sampled.width, height: sampled.height, data: Uint8ClampedArray.from(sampled.data) };
    void pictureMainColors(picture).catch(() => []).then((colors) => { if (live) setReading({ document, picture, colors }); });
    return () => { live = false; };
  }, [document, open, readSource, textLayerId]);

  const read = reading?.document === document ? reading : null;
  const places = useMemo(() => {
    const found = new Map<string, { design?: BadgeDesign; measure?: number; place: BadgePlace; under: string | null }>();
    if (!document) return found;
    const frame = { w: document.width, h: document.height }, measure = badgeMeasure(frame);
    const taken = document.layers.filter((layer) => layer !== own && (layer.text || layer.vector) && layerHasVisibleAncestry(document, layer)).map(layerContentBounds);
    for (const design of BADGE_DESIGNS) {
      const sized = own?.text && badgeForWords(design, own.text, frame);
      if (own && sized) {
        // Where the words stand, moved in where the badge would hang over the photo's edge.
        const words = layerContentBounds(own), { box } = seatBadge(sized.design, frame, { corner: 'top-left' }, sized.measure);
        const edge = Math.min(frame.w, frame.h) * EDGE_SHARE;
        const within = (middle: number, size: number, whole: number) => Math.round(Math.max(Math.min(edge, (whole - size) / 2), Math.min(whole - size - edge, middle - size / 2)));
        const x = within(words.x + words.w / 2, box.w, frame.w), y = within(words.y + words.h / 2, box.h, frame.h);
        found.set(design.id, { ...sized, place: { corner: 'top-left', slide: { x: x - box.x, y: y - box.y } }, under: read ? colorUnder(read.picture, document.width, { ...box, x, y }) : null });
        continue;
      }
      const kinds = badgePlaces(design, frame, measure).map((kind) => kind.map((place) => ({ place, box: seatBadge(design, frame, place, measure).box })));
      if (!read) { found.set(design.id, { place: kinds[0]![0]!.place, under: null }); continue; }
      const { box, place } = calmestPlace(read.picture, frame, kinds, taken, measure * 0.14);
      found.set(design.id, { place, under: colorUnder(read.picture, document.width, box) });
    }
    return found;
  }, [document, own, read]);

  const pairs = useMemo(() => photoBadgeColors(read?.colors ?? [], places.get('circle')?.under ?? null), [places, read]);
  const chosen = chosenBadgeColors(foreground, background);
  const choice = colorChoice ?? (pairs.length > 0 ? '0' : CHOSEN);
  const colors = choice === CHOSEN ? chosen : pairs[Number(choice)] ?? pairs[0] ?? chosen;

  // A round badge only holds a few words: one that would make these tiny is not on offer.
  const designs = useMemo(() => (own?.text && document ? BADGE_DESIGNS.filter((design) => badgeHolds(design, own.text!, { w: document.width, h: document.height })) : BADGE_DESIGNS), [document, own]);
  const requestFor = (design: BadgeDesign): Omit<BadgeRequest, 'frame'> => ({ design, colors, fontFamily, words: ownWords || words[design.words], place: { corner: 'top-left' }, under: null, ...places.get(design.id) });
  const place = (design: BadgeDesign) => {
    const state = useEditorStore.getState();
    if (!document || state.document !== document) return;
    const made = makeBadge(document, requestFor(design), state.resourceBridge?.maxTextureSize ?? Infinity);
    const step = made && (own && ownWords
      ? state.addShapeWithWords(made, 'Put on a label', made.group.id, own.id) : state.addShapeWithWords(made, 'Add badge', made.text.id));
    // A refusal has said why, and the sheet stays for another try.
    if (!made || !step) return;
    setPlaced(true);
    onOpenChange(false);
    // Once its words are done a badge is a thing to move.
    state.setActiveTool('move');
    if (!ownWords) actions?.editActiveTextOnCanvas?.(document.id, made.text.id, step);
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
        subtitle={ownWords ? COPY.ownHint : COPY.hint}
        surfaceStyle={sheetStyle}
        surfaceWidthClass="w-[min(380px,calc(100vw-24px))]"
        title={ownWords ? COPY.ownTitle : COPY.title}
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
          <div className={designs.length > 6 ? 'grid grid-cols-3 gap-2' : 'grid grid-cols-2 gap-2'}>
            {designs.map((design, index) => (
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
