import { toolHasFamily, type ToolId } from '@/model/toolRegistry';

/**
 * Every cursor the canvas shows, drawn as one family: a near-black shape in a white casing, so it reads on any photo.
 *
 * The interaction code says what a press would do with a class name (`cursor-crop-ns`, `cursor-select-add`); this file
 * says what that looks like for the tool in hand. The drawings are SVG, which the browser rasterises at the screen's
 * own scale. A cursor over 32 px is dropped by Chrome near the window's edge, so the box stays at 32.
 */

const INK = '#111113';
const PAPER = '#ffffff';
/** White on each side of every line, in px. */
const CASING = 1.25;

interface Part {
  readonly d: string;
  /** Stroke width; 0 draws the fill alone. */
  readonly w: number;
  readonly fill?: typeof INK | typeof PAPER;
  /** Straight lines that must land on whole pixels keep square ends; everything else is round. */
  readonly square?: boolean;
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

// ── Badges, at the lower right ────────────────────────────────────────────

const BADGES = {
  add: [line('M22 25h6M25 22v6', 2)],
  subtract: [line('M22 25h6', 2)],
  intersect: [curve('M22.2 22.2l5.6 5.6M27.8 22.2l-5.6 5.6', 2)],
  constrain: [line('M21.5 21.5h6v6h-6z')],
  center: [line('M21.5 21.5h6v6h-6z'), { d: 'M23.5 23.5h2v2h-2z', w: 0, fill: INK }],
  close: [curve('M21.5 24.5a3 3 0 1 0 6 0a3 3 0 1 0-6 0z')],
  anchor: [{ d: 'M22 22h5v5h-5z', w: 1, fill: INK, square: true }],
} satisfies Record<string, readonly Part[]>;

export type CursorBadge = keyof typeof BADGES;

// ── Glyphs ────────────────────────────────────────────────────────────────

/** Arms round an open center, so the pixel being picked shows. */
const CROSSHAIR: CursorGlyph = {
  parts: [line('M16.5 6.5v6M16.5 20.5v6M6.5 16.5h6M20.5 16.5h6')], hotspot: [16, 16], fallback: 'crosshair',
};
/** Inside a brush ring, which already says how big the dab is. */
const BRUSH_CENTER: CursorGlyph = { parts: [line('M16.5 13.5v6M13.5 16.5h6')], hotspot: [16, 16], fallback: 'crosshair' };
const LASSO: CursorGlyph = {
  parts: [
    curve('M10.5 14.2C8.3 13.1 7 11.4 7 9.5 7 6.2 11.5 3.5 17 3.5s10 2.7 10 6-4.5 6-10 6c-1.3 0-2.5-.15-3.6-.43'),
    curve('M9.5 15.5a2 1.8 0 1 0 4 0a2 1.8 0 1 0-4 0z', 1.5, PAPER),
    curve('M10.2 17c.6 2.2-1.7 2.5-2.7 4-.4.6-.5 1.2-.5 2'),
  ],
  hotspot: [7, 23], fallback: 'crosshair',
};
const MAGNET: CursorGlyph = {
  parts: [
    line('M8.5 3.5v2M8.5 11.5v2M3.5 8.5h2M11.5 8.5h2'),
    { d: 'M-4-4.5v4a4 4 0 0 0 8 0v-4', w: 3.5, transform: 'translate(17 17)rotate(-45)', square: true },
    { d: 'M-4.75-5.5h1.5v1.5h-1.5zM3.25-5.5h1.5v1.5h-1.5z', w: 0, fill: PAPER, transform: 'translate(17 17)rotate(-45)' },
  ],
  hotspot: [8, 8], fallback: 'crosshair',
};
const WAND: CursorGlyph = {
  parts: [
    line('M8.5 2.5v3M8.5 11.5v3M2.5 8.5h3M11.5 8.5h3'),
    curve('M13.5 13.5l7 7', 3),
  ],
  hotspot: [8, 8], fallback: 'crosshair',
};
/** The two corner marks of a crop, crossing at the corner a drag starts from. */
const CROP: CursorGlyph = {
  parts: [line('M10.5 4.5v3M10.5 13.5v9h9M4.5 10.5h3M13.5 10.5h9v9M22.5 25.5v2M25.5 22.5h2')],
  hotspot: [10, 10], fallback: 'crosshair',
};
const BUCKET: CursorGlyph = {
  parts: [
    curve('m21 14-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0z', 1.5, PAPER),
    { d: 'M4.3 16h14.7l-6.6 6.6c-.8.8-2 .8-2.8 0l-5.2-5.2a2 2 0 0 1-.1-1.4z', w: 0, fill: INK },
    curve('m7 5 5 5'),
    curve('M26 23a2 2 0 1 1-4 0c0-1.6 1.7-2.4 2-4 .3 1.6 2 2.4 2 4z', 1.5, INK),
  ],
  hotspot: [24, 25], fallback: 'crosshair',
};
const PEN_AT = 'translate(5 5)rotate(-45)';
const PEN: CursorGlyph = {
  parts: [
    { d: 'M0 0 4.8 8.5 3.2 14.5h-6.4L-4.8 8.5z', w: 1.5, fill: PAPER, transform: PEN_AT },
    { d: 'M0 1v6.5', w: 1, transform: PEN_AT },
    { d: 'M-1.3 9a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0-2.6 0z', w: 0, fill: INK, transform: PEN_AT },
    { d: 'M-2.8 17.3h5.6', w: 2.5, transform: PEN_AT },
  ],
  hotspot: [5, 5], fallback: 'crosshair',
};
const PIPETTE_AT = 'translate(5 27)rotate(45)';
const PIPETTE: CursorGlyph = {
  parts: [
    { d: 'M-2-14v9.5L0-.5 2-4.5V-14z', w: 1.5, fill: PAPER, transform: PIPETTE_AT },
    { d: 'M-2.6-16v-4.5a2.6 2.6 0 0 1 5.2 0v4.5z', w: 1.5, fill: INK, transform: PIPETTE_AT },
    { d: 'M-4.3-15h8.6', w: 2.5, transform: PIPETTE_AT },
  ],
  hotspot: [5, 26], fallback: 'crosshair',
};
const ARROW: CursorGlyph = {
  parts: [curve('M5.5 4v16.5l4.4-4 2.9 6.5 3.2-1.4-2.9-6.4h6z', 1.5, PAPER)], hotspot: [5, 4], fallback: 'default',
};
const TEXT: CursorGlyph = {
  parts: [line('M16.5 8.5v15M14.5 20.5h4'), curve('M12.5 5.5h1c1.8 0 3 1 3 3 0-2 1.2-3 3-3h1M12.5 26.5h1c1.8 0 3-1 3-3 0 2 1.2 3 3 3h1', 1)],
  hotspot: [16, 16], fallback: 'text',
};
const lens = (sign: string, fallback: string): CursorGlyph => ({
  parts: [curve('M19.5 19.5l6 6', 3.5), curve('M6 14a8 8 0 1 0 16 0a8 8 0 1 0-16 0z', 1.5, PAPER), { d: sign, w: 2 }],
  hotspot: [14, 14], fallback,
});
const ZOOM_IN = lens('M10.5 14h7M14 10.5v7', 'zoom-in');
const ZOOM_OUT = lens('M10.5 14h7', 'zoom-out');
const HAND_AT = 'translate(4 4)';
const hand = (palm: string, fingers: string, fallback: string): CursorGlyph => ({
  parts: [
    { d: palm, w: 1.5, fill: PAPER, transform: HAND_AT },
    { d: fingers, w: 1.5, fill: PAPER, transform: HAND_AT },
    // The web between the fingers, which neither outline closes.
    { d: 'M7 11h10v5H7z', w: 0, fill: PAPER, transform: HAND_AT },
  ],
  hotspot: [16, 16], fallback,
});
const HAND_OPEN = hand(
  'M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15',
  'M10 10.5V6a2 2 0 0 0-4 0v8M14 10V4a2 2 0 0 0-4 0v2M18 11V6a2 2 0 0 0-4 0',
  'grab',
);
const HAND_CLOSED = hand(
  'M18 11a2 2 0 1 1 4 0v3a8 8 0 0 1-8 8h-4a8 8 0 0 1-8-8 2 2 0 1 1 4 0',
  'M10 9.9V9a2 2 0 0 0-4 0v5M14 10V8a2 2 0 0 0-4 0v2M18 11.5V9a2 2 0 0 0-4 0v1.4',
  'grabbing',
);
const head = (d: string): Part => curve(d, 0.75, INK);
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

// ── From a class to a drawing ─────────────────────────────────────────────

/** What a tool holds over the photo when it could act there. */
function heldGlyph(tool: ToolId | null): CursorGlyph {
  switch (tool) {
    case 'lasso': return LASSO;
    case 'magneticLasso': return MAGNET;
    case 'wand': return WAND;
    case 'crop': return CROP;
    case 'bucket': return BUCKET;
    case 'pen': return PEN;
    default: return tool && toolHasFamily(tool, 'brush-cursor') ? BRUSH_CENTER : CROSSHAIR;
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
};

/** What the class cannot say: whose hand it is in, and what the Pen is about to do. */
export interface CursorSetting {
  readonly tool: ToolId | null;
  readonly pen?: 'closing' | 'bending' | null;
}

function badged(glyph: CursorGlyph, badge: CursorBadge): CursorGlyph {
  return { ...glyph, parts: [...glyph.parts, ...BADGES[badge]] };
}

/** The drawing for a cursor class, or null where the system's own cursor says it best (`not-allowed`, the plain arrow). */
export function cursorGlyph(cursorClass: string, { tool, pen = null }: CursorSetting): CursorGlyph | null {
  if (tool === 'directSelect') {
    if (cursorClass === 'cursor-default') return ARROW;
    if (cursorClass === 'cursor-move') return badged(ARROW, 'anchor');
  }
  const held = heldGlyph(tool);
  if (cursorClass === 'cursor-crosshair') {
    if (tool === 'pen' && pen) return pen === 'closing' ? badged(PEN, 'close') : CROSSHAIR;
    return held;
  }
  const badge = BADGE_CLASSES[cursorClass];
  if (badge) return badged(held, badge);
  const turned = /^cursor-(resize|rotate)-(\d+)$/u.exec(cursorClass);
  if (turned) return { ...(turned[1] === 'resize' ? RESIZE : TURN), turn: Number(turned[2]) };
  return CLASS_GLYPHS[cursorClass] ?? null;
}

function partMarkup({ d, w, fill, square, transform }: Part, casing: boolean): string {
  const width = w + (casing ? CASING * 2 : 0);
  return '<path d="' + d + '"'
    + (transform ? ' transform="' + transform + '"' : '')
    + (fill ? ' fill="' + (casing ? PAPER : fill) + '"' : '')
    + (width > 0 && (casing || w > 0) ? ' stroke-width="' + width.toString() + '"' : ' stroke="none"')
    + (square ? ' stroke-linecap="square" stroke-linejoin="miter"' : '')
    + '/>';
}

export function cursorSvg({ parts, turn }: CursorGlyph): string {
  // A fill-only part sits on a shape that already has its casing.
  const layer = (stroke: string, casing: boolean) => '<g fill="none" stroke="' + stroke + '" stroke-linecap="round" stroke-linejoin="round">'
    + parts.filter((part) => !casing || part.w > 0).map((part) => partMarkup(part, casing)).join('') + '</g>';
  return '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">'
    + '<g' + (turn ? ' transform="rotate(' + turn.toString() + ' 16 16)"' : '') + '>'
    + layer(PAPER, true) + layer(INK, false) + '</g></svg>';
}

const cache = new Map<string, string | undefined>();

/** The CSS `cursor` for a cursor class, or undefined to leave the class to say it. The same input returns the same string. */
export function canvasCursor(cursorClass: string, setting: CursorSetting): string | undefined {
  const key = cursorClass + '|' + (setting.tool ?? '') + '|' + (setting.pen ?? '');
  if (!cache.has(key)) {
    const glyph = cursorGlyph(cursorClass, setting);
    cache.set(key, glyph
      ? 'url("data:image/svg+xml,' + encodeURIComponent(cursorSvg(glyph)) + '") ' + glyph.hotspot.join(' ') + ', ' + glyph.fallback
      : undefined);
  }
  return cache.get(key);
}
