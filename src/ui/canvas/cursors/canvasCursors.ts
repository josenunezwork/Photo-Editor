import { toolHasFamily, type ToolId } from '@/model/toolRegistry';

/**
 * Every cursor the canvas shows, drawn as one family: a light shape in a dark halo, the brush ring's own two inks, so
 * it reads on any photo.
 *
 * The interaction code says what a press would do with a class name (`cursor-crop-ns`, `cursor-select-add`); this file
 * says what that looks like for the tool in hand. The drawings are SVG, which the browser rasterises at the screen's
 * own scale. A cursor over 32 px is dropped by Chrome near the window's edge, so the box stays at 32.
 *
 * To stay sharp at 1x, a straight line sits on the pixel grid: an odd width is centred on a half (16.5), an even one
 * on a whole number.
 */

const LIGHT = '#ffffff';
const DARK = '#111113';
/** Dark on each side of a shape, in px. Whole beside a straight line, or its edge blurs at 1x; a slope is soft anyway, so it gets more. */
const HALO = { straight: 1, round: 1.25 };

interface Part {
  readonly d: string;
  /** Stroke width; 0 draws the fill alone. */
  readonly w: number;
  readonly fill?: typeof LIGHT | typeof DARK;
  /** Straight lines that must land on whole pixels keep square ends; everything else is round. */
  readonly square?: boolean;
  /** A dark line on a light body: no halo, drawn last. */
  readonly detail?: boolean;
  readonly transform?: string;
}

export interface CursorGlyph {
  readonly parts: readonly Part[];
  /** The pixel a press lands on. */
  readonly hotspot: readonly [number, number];
  /** The system cursor to show if the drawing cannot be. */
  readonly fallback: string;
  /** Degrees clockwise round the middle of the box. */
  readonly turn?: number;
}

const line = (d: string, w = 1): Part => ({ d, w, square: true });
const curve = (d: string, w = 1.5, fill?: Part['fill']): Part => ({ d, w, ...(fill ? { fill } : {}) });
const solid = (d: string): Part => ({ d, w: 0, fill: LIGHT, square: true });
const detail = (d: string, w = 1): Part => ({ d, w, detail: true });
const at = (transform: string, parts: readonly Part[]): readonly Part[] => parts.map((part) => ({ ...part, transform }));

// ── Badges and tool marks, at the lower right: x and y 20 to 30, which every glyph that takes one leaves free ──

const BADGES = {
  add: [line('M22 25h6M25 22v6', 2)],
  subtract: [line('M22 25h6', 2)],
  intersect: [curve('M22.2 22.2l5.6 5.6M27.8 22.2l-5.6 5.6', 2)],
  constrain: [line('M21.5 21.5h7v7h-7z')],
  center: [line('M21.5 21.5h7v7h-7z'), solid('M24 24h2v2h-2z')],
  close: [curve('M21.75 25a3.25 3.25 0 1 0 6.5 0a3.25 3.25 0 1 0-6.5 0z')],
  anchor: [solid('M22 22h6v6h-6z')],
} satisfies Record<string, readonly Part[]>;

export type CursorBadge = keyof typeof BADGES;

// ── Glyphs ────────────────────────────────────────────────────────────────

/** Arms round an open center, so the pixel being picked shows. */
const CROSSHAIR: CursorGlyph = {
  parts: [line('M16.5 6.5v6M16.5 20.5v6M6.5 16.5h6M20.5 16.5h6')], hotspot: [16, 16], fallback: 'crosshair',
};
/** Caps Lock: longer arms that close in on the one pixel a press lands on. */
const PRECISE: CursorGlyph = {
  parts: [line('M16.5 3.5v10M16.5 19.5v10M3.5 16.5h10M19.5 16.5h10')], hotspot: [16, 16], fallback: 'crosshair',
};
const GRADIENT: CursorGlyph = {
  ...CROSSHAIR,
  parts: [...CROSSHAIR.parts, { d: 'M21.5 21.5h7v7h-7z', w: 1, fill: DARK, square: true }, solid('M21.5 21.5l7 7h-7z')],
};
const SHAPE: CursorGlyph = {
  ...CROSSHAIR,
  parts: [...CROSSHAIR.parts, solid('M25 21l4.5 8h-9z')],
};
/** Inside a brush ring, which already says which tool it is and how big the dab. */
const BRUSH_CENTER: CursorGlyph = { parts: [line('M16.5 13.5v6M13.5 16.5h6')], hotspot: [16, 16], fallback: 'crosshair' };
const LASSO: CursorGlyph = {
  parts: [
    curve('M10.5 14.2C8.3 13.1 7 11.4 7 9.5 7 6.2 11.5 3.5 17 3.5s10 2.7 10 6-4.5 6-10 6c-1.3 0-2.5-.15-3.6-.43'),
    curve('M9.5 15.5a2 1.8 0 1 0 4 0a2 1.8 0 1 0-4 0z', 1.5, DARK),
    curve('M10.2 17c.6 2.2-1.7 2.5-2.7 4-.4.6-.5 1.2-.5 2'),
  ],
  hotspot: [7, 23], fallback: 'crosshair',
};
const SPARK = line('M8.5 2.5v3M8.5 11.5v3M2.5 8.5h3M11.5 8.5h3');
const MAGNET: CursorGlyph = {
  parts: [
    SPARK,
    ...at('translate(16.5 16.5)rotate(-45)', [
      { d: 'M-3.5-4v3.5a3.5 3.5 0 0 0 7 0v-3.5', w: 3, square: true },
      detail('M-5-2.5h3M2-2.5h3'),
    ]),
  ],
  hotspot: [8, 8], fallback: 'crosshair',
};
const WAND: CursorGlyph = { parts: [SPARK, curve('M13.5 13.5l5 5', 3)], hotspot: [8, 8], fallback: 'crosshair' };
/** The two corner marks of a crop, crossing at the corner a drag starts from. */
const CROP: CursorGlyph = {
  parts: [line('M10.5 4.5v3M10.5 13.5v9h9M4.5 10.5h3M13.5 10.5h9v9M22.5 25.5v2M25.5 22.5h2')],
  hotspot: [10, 10], fallback: 'crosshair',
};
const BUCKET: CursorGlyph = {
  parts: [
    curve('m21 14-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0z', 1.5, DARK),
    { d: 'M4.3 16h14.7l-6.6 6.6c-.8.8-2 .8-2.8 0l-5.2-5.2a2 2 0 0 1-.1-1.4z', w: 0, fill: LIGHT },
    curve('m7 5 5 5'),
    curve('M26 23a2 2 0 1 1-4 0c0-1.6 1.7-2.4 2-4 .3 1.6 2 2.4 2 4z', 1.5, LIGHT),
  ],
  hotspot: [24, 25], fallback: 'crosshair',
};
const PEN: CursorGlyph = {
  parts: at('translate(5 5)rotate(-45)', [
    { d: 'M0 0 4.8 8.5 3.2 14h-6.4L-4.8 8.5z', w: 1.5, fill: LIGHT },
    detail('M0 2v6.5'),
    { d: 'M-1.5 9a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0z', w: 0, fill: DARK, detail: true },
    curve('M-2.8 17.4h5.6', 2),
  ]),
  hotspot: [5, 5], fallback: 'crosshair',
};
const PIPETTE: CursorGlyph = {
  parts: at('translate(5 27)rotate(45)', [
    curve('M-2-14v9.5L0-.5 2-4.5V-14z', 1.5, DARK),
    curve('M-2.6-16v-4.5a2.6 2.6 0 0 1 5.2 0v4.5z', 1.5, LIGHT),
    curve('M-4.3-15h8.6', 2),
  ]),
  hotspot: [5, 26], fallback: 'crosshair',
};
const ARROW = 'M5.5 4v16.5l4.4-4 2.9 6.5 3.2-1.4-2.9-6.4h6z';
/** The tip picks the layer; the four arrows say it will move. */
const MOVE_LAYER: CursorGlyph = {
  parts: [curve(ARROW, 1, LIGHT), line('M25.5 22.5v6M22.5 25.5h6'), curve('M25.5 20.5l1.5 2h-3zM25.5 30.5l1.5-2h-3zM20.5 25.5l2-1.5v3zM30.5 25.5l-2-1.5v3z', 0.5, LIGHT)],
  hotspot: [5, 4], fallback: 'move',
};
/** Hollow, so it is never taken for the Move arrow. */
const POINT_ARROW: CursorGlyph = { parts: [curve(ARROW, 1, DARK)], hotspot: [5, 4], fallback: 'default' };
const TEXT: CursorGlyph = {
  parts: [line('M16.5 6.5v20M13.5 5.5h2M17.5 5.5h2M13.5 27.5h2M17.5 27.5h2M14.5 21.5h4')],
  hotspot: [16, 16], fallback: 'text',
};
/** The glass is clear: what is about to be magnified shows through it. */
const lens = (sign: string, fallback: string): CursorGlyph => ({
  parts: [curve('M20.5 20.5l5.5 5.5', 3), curve('M6 14a8 8 0 1 0 16 0a8 8 0 1 0-16 0z'), line(sign, 2)],
  hotspot: [14, 14], fallback,
});
const ZOOM_IN = lens('M11 14h6M14 11v6', 'zoom-in');
const ZOOM_OUT = lens('M11 14h6', 'zoom-out');
const hand = (palm: string, fingers: string, web: string, gaps: string, fallback: string): CursorGlyph => ({
  parts: at('translate(4.5 4.5)', [
    curve(palm, 1, LIGHT),
    curve(fingers, 1, LIGHT),
    // The web between the fingers, which neither outline closes.
    solid(web),
    detail(gaps),
  ]),
  hotspot: [16, 16], fallback,
});
const HAND_OPEN = hand(
  'M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15',
  'M10 10.5V6a2 2 0 0 0-4 0v8M14 10V4a2 2 0 0 0-4 0v2M18 11V6a2 2 0 0 0-4 0',
  'M6 6h12v10H6z',
  'M6 11v4M10 6v5M14 6v5M18 8v4',
  'grab',
);
const HAND_CLOSED = hand(
  'M18 11a2 2 0 1 1 4 0v3a8 8 0 0 1-8 8h-4a8 8 0 0 1-8-8 2 2 0 1 1 4 0',
  'M10 9.9V9a2 2 0 0 0-4 0v5M14 10V8a2 2 0 0 0-4 0v2M18 11.5V9a2 2 0 0 0-4 0v1.4',
  'M6 9h12v7H6z',
  'M6 11.5v3M10 9v3.5M14 9v3.5M18 10.5v2.5',
  'grabbing',
);
const head = (d: string): Part => curve(d, 0.75, LIGHT);
const MOVE: CursorGlyph = {
  parts: [line('M16 8v16M8 16h16', 2), head('M16 3l4 5h-8zM16 29l4-5h-8zM3 16l5-4v8zM29 16l-5-4v8z')],
  hotspot: [16, 16], fallback: 'move',
};
/** Along the x axis at turn 0. */
const RESIZE: CursorGlyph = {
  parts: [line('M10 16h12', 2), head('M4 16l6-4.5v9zM28 16l-6-4.5v9z')], hotspot: [16, 16], fallback: 'ew-resize',
};
/** A guide between two arrows: the line itself moves. */
const GUIDE: CursorGlyph = {
  parts: [line('M16 7v18M10 16h1.5M20.5 16h1.5', 2), head('M4.5 16l5-4v8zM27.5 16l-5-4v8z')], hotspot: [16, 16], fallback: 'ew-resize',
};
/** Wraps a corner that points along +x at turn 0. */
const TURN: CursorGlyph = {
  parts: [curve('M15 8.3A11.5 11.5 0 0 1 15 23.7', 2), head('M11.7 4.6l6.3 1-5.9 5.4zM11.7 27.4l6.3-1-5.9-5.4z')],
  hotspot: [16, 16], fallback: 'alias',
};
const SOURCE: CursorGlyph = {
  parts: [curve('M10 16.5a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0-13 0z'), line('M16.5 4.5v7M16.5 21.5v7M4.5 16.5h7M21.5 16.5h7')],
  hotspot: [16, 16], fallback: 'crosshair',
};
const REFUSED: CursorGlyph = {
  parts: [curve('M8 16a8 8 0 1 0 16 0a8 8 0 1 0-16 0zM10.35 10.35l11.3 11.3', 2)], hotspot: [16, 16], fallback: 'not-allowed',
};

// ── From a class to a drawing ─────────────────────────────────────────────

/** What a tool holds over the photo when it could act there. */
function heldGlyph(tool: ToolId | null): CursorGlyph {
  if (tool === null) return CROSSHAIR;
  if (toolHasFamily(tool, 'brush-cursor')) return BRUSH_CENTER;
  switch (tool) {
    case 'lasso': return LASSO;
    case 'magneticLasso': return MAGNET;
    case 'wand': return WAND;
    case 'crop': return CROP;
    case 'bucket': return BUCKET;
    case 'pen': return PEN;
    case 'gradient': return GRADIENT;
    case 'shape': return SHAPE;
    case 'move': case 'transform': case 'marquee': case 'text': case 'directSelect': case 'picker': case 'measure': case 'zoom': case 'hand':
      return CROSSHAIR;
    default: return tool satisfies never;
  }
}

const CLASS_GLYPHS: Readonly<Record<string, CursorGlyph>> = {
  'cursor-move': MOVE,
  'cursor-crop-move': MOVE,
  'cursor-grab': HAND_OPEN,
  'cursor-grabbing': HAND_CLOSED,
  'cursor-zoom-tool': ZOOM_IN,
  'cursor-zoom-tool-out': ZOOM_OUT,
  'cursor-picker-tool': PIPETTE,
  'cursor-text': TEXT,
  'cursor-not-allowed': REFUSED,
  'cursor-clone-source': SOURCE,
  /** A brush too small on screen for its ring: the open center shows the pixel it paints. */
  'cursor-brush-precise': CROSSHAIR,
  'cursor-ew-resize': GUIDE,
  'cursor-ns-resize': { ...GUIDE, turn: 90, fallback: 'ns-resize' },
  'cursor-crop-ew': RESIZE,
  'cursor-crop-ns': { ...RESIZE, turn: 90, fallback: 'ns-resize' },
  'cursor-crop-nwse': { ...RESIZE, turn: 45, fallback: 'nwse-resize' },
  'cursor-crop-nesw': { ...RESIZE, turn: 135, fallback: 'nesw-resize' },
  /** A turn with no corner to wrap. */
  'cursor-transform-rotate': { ...TURN, turn: -45 },
};

const BADGE_CLASSES: Readonly<Record<string, CursorBadge>> = {
  'cursor-select-add': 'add',
  'cursor-select-subtract': 'subtract',
  'cursor-select-intersect': 'intersect',
  'cursor-select-constrain': 'constrain',
  'cursor-select-center': 'center',
  /** The Pen at the open end of a path: a press goes on with it. */
  'cursor-path-end': 'anchor',
};

/** What the class cannot say: whose hand it is in, and what the Pen is about to do. */
export interface CursorSetting {
  readonly tool: ToolId | null;
  readonly pen?: 'closing' | 'bending' | null;
  /** Caps Lock: a crosshair for every tool whose picture or ring stands on the pixels it acts on. */
  readonly precise?: boolean;
}

function badged(glyph: CursorGlyph, badge: CursorBadge): CursorGlyph {
  return { ...glyph, parts: [...glyph.parts, ...BADGES[badge]] };
}

/** The drawing for a cursor class, or null where the system's own cursor says it best (the plain arrow). */
export function cursorGlyph(cursorClass: string, { tool, pen = null, precise = false }: CursorSetting): CursorGlyph | null {
  if (tool === 'directSelect') {
    if (cursorClass === 'cursor-default') return POINT_ARROW;
    if (cursorClass === 'cursor-move') return badged(POINT_ARROW, 'anchor');
  }
  if (tool === 'move' && cursorClass === 'cursor-move') return MOVE_LAYER;
  if (cursorClass === 'cursor-copy') return badged(MOVE_LAYER, 'add');
  if (precise && (cursorClass === 'cursor-picker-tool' || cursorClass === 'cursor-brush-precise')) return PRECISE;
  const held = precise ? PRECISE : heldGlyph(tool);
  if (cursorClass === 'cursor-crosshair') {
    if (tool === 'pen' && pen) return pen === 'closing' ? badged(held, 'close') : CROSSHAIR;
    return held;
  }
  const badge = BADGE_CLASSES[cursorClass];
  // A brush ring carries its own sign; a second one at the pointer would sit on the photo inside it.
  if (badge) return held === BRUSH_CENTER ? held : badged(held, badge);
  const turned = /^cursor-(resize|rotate)-(\d+)$/u.exec(cursorClass);
  if (turned) return { ...(turned[1] === 'resize' ? RESIZE : TURN), turn: Number(turned[2]) };
  return CLASS_GLYPHS[cursorClass] ?? null;
}

function partMarkup({ d, w, fill, square, transform, detail: dark }: Part, halo: boolean): string {
  const width = w + (halo ? (square ? HALO.straight : HALO.round) * 2 : 0);
  return '<path d="' + d + '"'
    + (transform ? ' transform="' + transform + '"' : '')
    + (fill ? ' fill="' + (halo ? DARK : fill) + '"' : '')
    + (width > 0 ? ' stroke-width="' + width.toString() + '"' : ' stroke="none"')
    + (dark && w > 0 ? ' stroke="' + DARK + '"' : '')
    + (square ? ' stroke-linecap="square" stroke-linejoin="miter"' : '')
    + '/>';
}

export function cursorSvg({ parts, turn }: CursorGlyph): string {
  const layer = (stroke: string, drawn: readonly Part[], halo = false) => '<g fill="none" stroke="' + stroke + '" stroke-linecap="round" stroke-linejoin="round">'
    + drawn.map((part) => partMarkup(part, halo)).join('') + '</g>';
  const shapes = parts.filter((part) => !part.detail);
  // Every halo lies under every shape, so parts that touch read as one.
  return '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">'
    + '<g' + (turn ? ' transform="rotate(' + turn.toString() + ' 16 16)"' : '') + '>'
    + layer(DARK, shapes, true) + layer(LIGHT, shapes) + layer(DARK, parts.filter((part) => part.detail)) + '</g></svg>';
}

const cache = new Map<string, string | undefined>();

/** The CSS `cursor` for a cursor class, or undefined to leave the class to say it. The same input returns the same string. */
export function canvasCursor(cursorClass: string, setting: CursorSetting): string | undefined {
  const key = cursorClass + '|' + (setting.tool ?? '') + '|' + (setting.pen ?? '') + (setting.precise ? '|precise' : '');
  if (!cache.has(key)) {
    const glyph = cursorGlyph(cursorClass, setting);
    cache.set(key, glyph
      ? 'url("data:image/svg+xml,' + encodeURIComponent(cursorSvg(glyph)) + '") ' + glyph.hotspot.join(' ') + ', ' + glyph.fallback
      : undefined);
  }
  return cache.get(key);
}
