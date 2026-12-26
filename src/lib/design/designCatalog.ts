import type { TextAlign, TextCaps, TextContent } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import { createVectorFill, createVectorStroke, shapePathFromRect, type VectorPath, type VectorShape } from '@/model/VectorContent';

import type { CuratedDesignColorSetId, DesignPalette } from './designColorSets';
import type { DesignColorRole } from './designLayerRoles';

export type DesignGroupId =
  | 'birthday'
  | 'wedding-thanks'
  | 'party-season'
  | 'food'
  | 'shop-sale'
  | 'stories-posts';

export interface DesignGroup {
  readonly id: DesignGroupId;
  readonly label: string;
}

export const DESIGN_GROUPS: readonly DesignGroup[] = [
  { id: 'birthday', label: 'Birthday' },
  { id: 'wedding-thanks', label: 'Wedding & Thanks' },
  { id: 'party-season', label: 'Party & Season' },
  { id: 'food', label: 'Food' },
  { id: 'shop-sale', label: 'Shop & Sale' },
  { id: 'stories-posts', label: 'Stories & Posts' },
];

export type DesignSamplePhotoKey = 'dog' | 'lake' | 'bowl' | 'mug' | 'vase' | 'lamp' | 'backpack' | 'shoe';

export type DesignSizeId =
  | 'card-5x7'
  | 'postcard-7x5'
  | 'square'
  | 'post-4x5'
  | 'story-9x16'
  | 'poster'
  | 'flyer-a4'
  | 'letter';

export interface DesignSizePreset {
  readonly id: DesignSizeId;
  readonly label: string;
  readonly w: number;
  readonly h: number;
  readonly dpi: number;
}

export const DESIGN_SIZES: Readonly<Record<DesignSizeId, DesignSizePreset>> = {
  'card-5x7': { id: 'card-5x7', label: 'Card 5×7', w: 1500, h: 2100, dpi: 300 },
  'postcard-7x5': { id: 'postcard-7x5', label: 'Postcard 7×5', w: 2100, h: 1500, dpi: 300 },
  square: { id: 'square', label: 'Square', w: 1800, h: 1800, dpi: 150 },
  'post-4x5': { id: 'post-4x5', label: 'Post 4:5', w: 1440, h: 1800, dpi: 72 },
  'story-9x16': { id: 'story-9x16', label: 'Story 9:16', w: 1080, h: 1920, dpi: 72 },
  poster: { id: 'poster', label: 'Poster 3:4', w: 1800, h: 2400, dpi: 300 },
  'flyer-a4': { id: 'flyer-a4', label: 'A4', w: 1754, h: 2480, dpi: 210 },
  letter: { id: 'letter', label: 'Letter', w: 1700, h: 2200, dpi: 200 },
};

/** Built-in font stacks from `FALLBACK_FONT_CATALOG` (no downloads, always present). */
const FONT = {
  sans: 'Inter, system-ui, sans-serif',
  swiss: '"Helvetica Neue", Helvetica, Arial, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  palatino: 'Palatino, "Palatino Linotype", "Book Antiqua", serif',
  garamond: 'Garamond, Baskerville, serif',
  condensed: '"Arial Narrow", "Avenir Next Condensed", "Roboto Condensed", sans-serif',
  mono: '"JetBrains Mono", ui-monospace, monospace',
} as const;

type DesignFontKey = keyof typeof FONT;

export type DesignLayoutKind =
  | 'museum-mat'
  | 'split-editorial'
  | 'arch-window'
  | 'corner-vignette'
  | 'letterpress-center'
  | 'diptych-pair'
  | 'framed-darkroom'
  | 'swiss-poster'
  | 'panoramic-band'
  | 'circle-medallion'
  | 'bistro-menu'
  | 'bold-typo-sign';

export interface DesignCopySpec {
  readonly title: string;
  readonly body: string;
  readonly meta?: string;
  readonly kicker?: string;
}

export interface DesignSpec {
  readonly id: string;
  readonly group: DesignGroupId;
  readonly name: string;
  readonly layout: DesignLayoutKind;
  readonly defaultColorSet: CuratedDesignColorSetId;
  readonly sizes: readonly [DesignSizeId, DesignSizeId] | readonly [DesignSizeId, DesignSizeId, DesignSizeId];
  readonly photos: readonly DesignSamplePhotoKey[];
  readonly titleFont: DesignFontKey;
  readonly bodyFont: DesignFontKey;
  readonly titleItalic?: boolean;
  readonly titleBold?: boolean;
  readonly titleCaps?: TextCaps;
  readonly titleAccent?: boolean;
  readonly copy: DesignCopySpec;
}

/**
 * Twenty-four print- and screen-ready starting designs across six groups.
 * Compact declarative data: each design is a few hundred bytes, laid out geometrically for every size.
 */
export const DESIGN_CATALOG: readonly DesignSpec[] = [
  // ── 1. Birthday ─────────────────────────────────────────────────────────────
  {
    id: 'birthday-warm-card',
    group: 'birthday',
    name: 'Warm Birthday Card',
    layout: 'museum-mat',
    defaultColorSet: 'warm-paper',
    sizes: ['card-5x7', 'square', 'story-9x16'],
    photos: ['dog'],
    titleFont: 'serif',
    bodyFont: 'sans',
    titleItalic: true,
    copy: {
      title: 'Happy Birthday, Maya',
      body: 'Wishing you a slow morning, good company, and a bright year ahead.',
    },
  },
  {
    id: 'birthday-milestone',
    group: 'birthday',
    name: 'Milestone Split',
    layout: 'split-editorial',
    defaultColorSet: 'gallery-white',
    sizes: ['postcard-7x5', 'square', 'post-4x5'],
    photos: ['lake'],
    titleFont: 'garamond',
    bodyFont: 'sans',
    copy: {
      kicker: 'TURNING THIRTY',
      title: 'Here is to thirty',
      body: 'Dinner at ours on Saturday\nOctober 14 · Seven o’clock',
    },
  },
  {
    id: 'birthday-arch',
    group: 'birthday',
    name: 'Arch Keepsake',
    layout: 'arch-window',
    defaultColorSet: 'sage-linen',
    sizes: ['card-5x7', 'post-4x5', 'story-9x16'],
    photos: ['mug'],
    titleFont: 'palatino',
    bodyFont: 'sans',
    copy: {
      title: 'Another good year',
      body: 'Warmest birthday wishes\nFrom all of us',
    },
  },
  {
    id: 'birthday-stationery',
    group: 'birthday',
    name: 'Gallery Postcard',
    layout: 'corner-vignette',
    defaultColorSet: 'terracotta-sand',
    sizes: ['card-5x7', 'postcard-7x5'],
    photos: ['bowl'],
    titleFont: 'serif',
    bodyFont: 'sans',
    titleItalic: true,
    copy: {
      kicker: 'BIRTHDAY NOTE',
      title: 'To many more sunlit days',
      body: 'So grateful to celebrate you today and every day after.',
    },
  },

  // ── 2. Wedding & Thanks ─────────────────────────────────────────────────────
  {
    id: 'wedding-invitation',
    group: 'wedding-thanks',
    name: 'Classic Invitation',
    layout: 'letterpress-center',
    defaultColorSet: 'warm-paper',
    sizes: ['card-5x7', 'post-4x5', 'story-9x16'],
    photos: ['vase'],
    titleFont: 'garamond',
    bodyFont: 'sans',
    copy: {
      kicker: 'TOGETHER WITH THEIR FAMILIES',
      title: 'Clara & Jonas',
      body: 'Saturday, September 18 · Four in the afternoon\nThe Conservatory · Dinner to follow',
    },
  },
  {
    id: 'wedding-save-date',
    group: 'wedding-thanks',
    name: 'Save the Date',
    layout: 'split-editorial',
    defaultColorSet: 'espresso',
    sizes: ['postcard-7x5', 'card-5x7', 'square'],
    photos: ['lake'],
    titleFont: 'serif',
    bodyFont: 'sans',
    titleItalic: true,
    copy: {
      kicker: 'SAVE THE DATE',
      title: 'Nora & Liam',
      body: 'June 12, 2027\nLake Como · Formal invitation to follow',
    },
  },
  {
    id: 'thanks-diptych',
    group: 'wedding-thanks',
    name: 'Photo Thank You',
    layout: 'diptych-pair',
    defaultColorSet: 'gallery-white',
    sizes: ['postcard-7x5', 'card-5x7', 'square'],
    photos: ['vase', 'bowl'],
    titleFont: 'serif',
    bodyFont: 'sans',
    titleItalic: true,
    copy: {
      title: 'Thank you so much',
      body: 'For sharing the day with us and for your kind generosity.',
    },
  },
  {
    id: 'thanks-keepsake',
    group: 'wedding-thanks',
    name: 'Simple Gratitude',
    layout: 'circle-medallion',
    defaultColorSet: 'sage-linen',
    sizes: ['card-5x7', 'square'],
    photos: ['mug'],
    titleFont: 'palatino',
    bodyFont: 'sans',
    copy: {
      title: 'With warm thanks',
      body: 'Your thoughtfulness meant more than words can say.\n— Hannah & Theo',
    },
  },

  // ── 3. Party & Season ───────────────────────────────────────────────────────
  {
    id: 'party-evening',
    group: 'party-season',
    name: 'Evening Gathering',
    layout: 'split-editorial',
    defaultColorSet: 'espresso',
    sizes: ['card-5x7', 'post-4x5', 'story-9x16'],
    photos: ['lamp'],
    titleFont: 'serif',
    bodyFont: 'sans',
    copy: {
      kicker: 'COCKTAILS & DINNER',
      title: 'An Autumn Evening',
      body: 'Friday, November 6 · 7:30 pm\n42 Mercer Street · RSVP by Nov 1',
    },
  },
  {
    id: 'season-retreat',
    group: 'party-season',
    name: 'Seasonal Poster',
    layout: 'panoramic-band',
    defaultColorSet: 'warm-paper',
    sizes: ['poster', 'postcard-7x5', 'story-9x16'],
    photos: ['lake'],
    titleFont: 'swiss',
    bodyFont: 'sans',
    titleBold: true,
    copy: {
      title: 'Autumn Retreat',
      meta: 'OCT 24–26\nNORTH RIDGE',
      body: 'Three quiet days by the water · Morning walks, shared meals, open fires.',
    },
  },
  {
    id: 'party-open-studio',
    group: 'party-season',
    name: 'Open Studio',
    layout: 'swiss-poster',
    defaultColorSet: 'gallery-white',
    sizes: ['poster', 'flyer-a4', 'post-4x5'],
    photos: ['vase'],
    titleFont: 'swiss',
    bodyFont: 'mono',
    titleBold: true,
    copy: {
      title: 'Open Studio Weekend',
      body: 'SATURDAY & SUNDAY\n11:00 — 18:00\n\nCERAMICS & PRINT\nNORTH COURTYARD\nFREE ENTRY',
    },
  },
  {
    id: 'season-greetings',
    group: 'party-season',
    name: 'Season’s Greetings',
    layout: 'framed-darkroom',
    defaultColorSet: 'terracotta-sand',
    sizes: ['postcard-7x5', 'card-5x7', 'square'],
    photos: ['dog'],
    titleFont: 'serif',
    bodyFont: 'sans',
    titleItalic: true,
    copy: {
      title: 'Season’s Greetings',
      body: 'Peace, warmth, and bright days ahead · 2026',
    },
  },

  // ── 4. Food ─────────────────────────────────────────────────────────────────
  {
    id: 'food-tasting-menu',
    group: 'food',
    name: 'Bistro Menu',
    layout: 'bistro-menu',
    defaultColorSet: 'warm-paper',
    sizes: ['card-5x7', 'letter', 'flyer-a4'],
    photos: [],
    titleFont: 'garamond',
    bodyFont: 'sans',
    copy: {
      kicker: 'DINNER MENU · AUTUMN',
      title: 'Osteria Sorella',
      body: 'Burrata & Blood Orange — olive oil, sea salt\n\nCharred Leeks & Hazelnut — brown butter, thyme\n\nHand-Cut Tagliolini — wild mushrooms, aged pecorino\n\nRoasted Sea Bass — fennel pollen, braised greens\n\nWarm Almond Tart — roasted figs, crème fraîche',
      meta: 'Served nightly from five o’clock',
    },
  },
  {
    id: 'food-morning-cafe',
    group: 'food',
    name: 'Morning Café',
    layout: 'museum-mat',
    defaultColorSet: 'gallery-white',
    sizes: ['card-5x7', 'post-4x5', 'story-9x16'],
    photos: ['mug'],
    titleFont: 'swiss',
    bodyFont: 'mono',
    titleBold: true,
    copy: {
      title: 'Single Origin Pour-Over',
      body: 'WEEKDAYS 07:30–15:00 · FRESH PASTRIES DAILY',
    },
  },
  {
    id: 'food-supper-club',
    group: 'food',
    name: 'Supper Club',
    layout: 'circle-medallion',
    defaultColorSet: 'terracotta-sand',
    sizes: ['card-5x7', 'square', 'post-4x5'],
    photos: ['bowl'],
    titleFont: 'serif',
    bodyFont: 'sans',
    titleItalic: true,
    copy: {
      kicker: 'TABLE FOR TWELVE',
      title: 'Sunday Supper',
      body: 'Four seasonal courses around one long table\nSunday, October 19 · 6:00 pm',
    },
  },
  {
    id: 'food-seasonal-table',
    group: 'food',
    name: 'Café Specials',
    layout: 'split-editorial',
    defaultColorSet: 'sage-linen',
    sizes: ['postcard-7x5', 'card-5x7', 'poster'],
    photos: ['bowl'],
    titleFont: 'palatino',
    bodyFont: 'sans',
    copy: {
      kicker: 'THIS WEEK',
      title: 'Harvest Bowl',
      body: 'Roasted squash, farro, herb yogurt, toasted seeds.\n\nServed daily 11:30–15:00 · $16',
    },
  },

  // ── 5. Shop & Sale ──────────────────────────────────────────────────────────
  {
    id: 'shop-sale-sign',
    group: 'shop-sale',
    name: 'Window Sale Sign',
    layout: 'bold-typo-sign',
    defaultColorSet: 'espresso',
    sizes: ['poster', 'flyer-a4', 'square'],
    photos: [],
    titleFont: 'swiss',
    bodyFont: 'sans',
    titleBold: true,
    titleAccent: true,
    copy: {
      kicker: 'END OF SEASON',
      title: '30% Off',
      body: 'Selected knitwear, ceramics, and everyday bags.\nIn store and online through Sunday.',
    },
  },
  {
    id: 'shop-new-arrival',
    group: 'shop-sale',
    name: 'New Arrival',
    layout: 'framed-darkroom',
    defaultColorSet: 'gallery-white',
    sizes: ['post-4x5', 'square', 'story-9x16'],
    photos: ['backpack'],
    titleFont: 'swiss',
    bodyFont: 'mono',
    titleBold: true,
    copy: {
      title: 'The Everyday Pack',
      body: 'WAXED CANVAS · AVAILABLE NOW · $148',
    },
  },
  {
    id: 'shop-weekend-drop',
    group: 'shop-sale',
    name: 'Weekend Release',
    layout: 'museum-mat',
    defaultColorSet: 'sage-linen',
    sizes: ['post-4x5', 'story-9x16', 'square'],
    photos: ['shoe'],
    titleFont: 'condensed',
    bodyFont: 'sans',
    titleBold: true,
    titleCaps: 'all',
    copy: {
      title: 'Runner in Coral',
      body: 'Limited weekend release · Free shipping on orders over $90',
    },
  },
  {
    id: 'shop-lookbook',
    group: 'shop-sale',
    name: 'Studio Lookbook',
    layout: 'diptych-pair',
    defaultColorSet: 'warm-paper',
    sizes: ['poster', 'post-4x5', 'postcard-7x5'],
    photos: ['lamp', 'vase'],
    titleFont: 'garamond',
    bodyFont: 'sans',
    copy: {
      kicker: 'HOME COLLECTION',
      title: 'Quiet Objects',
      body: 'Hand-thrown stoneware and linen shades · Small batch autumn edit',
    },
  },

  // ── 6. Stories & Posts ──────────────────────────────────────────────────────
  {
    id: 'story-editorial',
    group: 'stories-posts',
    name: 'Editorial Frame',
    layout: 'panoramic-band',
    defaultColorSet: 'warm-paper',
    sizes: ['story-9x16', 'post-4x5', 'square'],
    photos: ['lamp'],
    titleFont: 'serif',
    bodyFont: 'sans',
    copy: {
      title: 'Warm light at dusk',
      meta: 'ISSUE 04',
      body: 'New linen table lamps restocked in the studio shop today.',
    },
  },
  {
    id: 'story-diptych',
    group: 'stories-posts',
    name: 'Two-Frame Story',
    layout: 'diptych-pair',
    defaultColorSet: 'gallery-white',
    sizes: ['story-9x16', 'post-4x5'],
    photos: ['mug', 'bowl'],
    titleFont: 'swiss',
    bodyFont: 'sans',
    titleBold: true,
    copy: {
      title: 'Fresh from the kiln',
      body: 'Small batch ceramics · Now in the shop',
    },
  },
  {
    id: 'story-dark-feature',
    group: 'stories-posts',
    name: 'Evening Story',
    layout: 'arch-window',
    defaultColorSet: 'espresso',
    sizes: ['story-9x16', 'square', 'post-4x5'],
    photos: ['lake'],
    titleFont: 'serif',
    bodyFont: 'sans',
    titleItalic: true,
    copy: {
      title: 'Quiet hours',
      body: 'Autumn journal · New prints from the coast',
    },
  },
  {
    id: 'post-quiet-note',
    group: 'stories-posts',
    name: 'Editorial Note',
    layout: 'bold-typo-sign',
    defaultColorSet: 'terracotta-sand',
    sizes: ['square', 'post-4x5', 'story-9x16'],
    photos: [],
    titleFont: 'serif',
    bodyFont: 'sans',
    titleItalic: true,
    copy: {
      kicker: 'STUDIO HOURS',
      title: 'Good things take time',
      body: 'Closed Monday for kiln unloading.\nOpen Tuesday through Sunday, 10 am to 6 pm.',
    },
  },
];

export interface LaidOutDesignShape {
  readonly name: string;
  readonly role: DesignColorRole;
  readonly shape: Omit<VectorShape, 'id'>;
}

export interface LaidOutDesignFrame {
  readonly index: number;
  readonly name: string;
  readonly sampleKey: DesignSamplePhotoKey;
  readonly box: RectShape;
  readonly path: VectorPath;
}

export interface LaidOutDesignText {
  readonly name: string;
  readonly role: DesignColorRole;
  readonly text: TextContent;
}

export interface LaidOutDesign {
  readonly width: number;
  readonly height: number;
  readonly dpi: number;
  readonly shapes: readonly LaidOutDesignShape[];
  readonly frames: readonly LaidOutDesignFrame[];
  readonly texts: readonly LaidOutDesignText[];
}

const px = (value: number) => Math.round(value);
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
/** Bezier quarter-circle handle factor. */
const ARC_K = 0.5523;

/** Smooth semicircular/elliptical arch frame: curved crown, straight sides and flat base. */
function archPath(box: RectShape): VectorPath {
  const rx = box.w / 2;
  const ry = Math.min(box.w / 2, box.h * 0.46);
  const kx = rx * ARC_K;
  const ky = ry * ARC_K;
  const left = box.x;
  const right = box.x + box.w;
  const top = box.y;
  const bottom = box.y + box.h;
  const springY = top + ry;
  const midX = left + rx;
  return {
    subpaths: [{
      closed: true,
      anchors: [
        { x: left, y: springY, hOut: { x: left, y: springY - ky } },
        { x: midX, y: top, hIn: { x: midX - kx, y: top }, hOut: { x: midX + kx, y: top } },
        { x: right, y: springY, hIn: { x: right, y: springY - ky } },
        { x: right, y: bottom },
        { x: left, y: bottom },
      ],
    }],
  };
}

function filledRectShape(name: string, role: DesignColorRole, box: RectShape, color: string, cornerRadius = 0): LaidOutDesignShape {
  return {
    name,
    role,
    shape: {
      path: shapePathFromRect('rect', box, undefined, cornerRadius > 0 ? { cornerRadius } : undefined),
      fill: createVectorFill({ color, enabled: true }),
      stroke: createVectorStroke({ enabled: false }),
    },
  };
}

function strokedRectShape(name: string, role: DesignColorRole, box: RectShape, color: string, width: number): LaidOutDesignShape {
  return {
    name,
    role,
    shape: {
      path: shapePathFromRect('rect', box),
      fill: createVectorFill({ color, enabled: false }),
      stroke: createVectorStroke({ color, enabled: true, width, align: 'inside', join: 'miter' }),
    },
  };
}

interface TextSpecInput {
  readonly name: string;
  readonly role: DesignColorRole;
  readonly content: string;
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly color: string;
  readonly align: TextAlign;
  readonly bold?: boolean;
  readonly fontWeight?: number;
  readonly italic?: boolean;
  readonly letterSpacing?: number;
  readonly lineHeight?: number;
  readonly caps?: TextCaps;
  readonly box: RectShape;
}

/** Shrinks `fontSize` only when a single unbreakable word would overflow `boxWidth` (e.g. long German compounds). */
function fitFontSizeToWords(
  content: string,
  boxWidth: number,
  fontSize: number,
  letterSpacing = 0,
  caps?: TextCaps,
): number {
  const words = content.split(/\s+/u).filter(Boolean);
  if (words.length === 0 || boxWidth <= 0) return fontSize;
  const longest = Math.max(...words.map((word) => Array.from(word).length));
  if (longest <= 1) return fontSize;
  // Upper-case tracking and wide glyphs need slightly more horizontal room per character.
  const emPerChar = caps === 'all' ? 0.66 : 0.61;
  const extraTrack = Math.max(0, letterSpacing);
  const available = Math.max(12, boxWidth - longest * extraTrack);
  const maxSafe = Math.floor(available / (longest * emPerChar));
  return Math.max(12, Math.min(fontSize, maxSafe));
}

/** Pure line-count estimate matching `fitFontSizeToWords`'s width model so 1-line titles sit snugly above rules and details. */
function estimateLines(
  content: string,
  boxWidth: number,
  fontSize: number,
  letterSpacing = 0,
  caps?: TextCaps,
): number {
  const safeSize = fitFontSizeToWords(content, boxWidth, fontSize, letterSpacing, caps);
  const charW = safeSize * (caps === 'all' ? 0.62 : 0.56) + Math.max(0, letterSpacing);
  const spaceW = safeSize * 0.28;
  let total = 0;
  for (const para of content.split('\n')) {
    const words = para.trim().split(/\s+/u).filter(Boolean);
    if (words.length === 0) {
      total += 1;
      continue;
    }
    let lineW = 0;
    total += 1;
    for (const word of words) {
      const w = Array.from(word).length * charW;
      if (lineW > 0 && lineW + spaceW + w > boxWidth) {
        total += 1;
        lineW = w;
      } else {
        lineW += (lineW > 0 ? spaceW : 0) + w;
      }
    }
  }
  return Math.max(1, total);
}

function tightTextHeight(
  content: string,
  boxWidth: number,
  fontSize: number,
  lineHeight: number,
  maxHeight: number,
  letterSpacing = 0,
  caps?: TextCaps,
): number {
  const lines = Math.min(3, estimateLines(content, boxWidth, fontSize, letterSpacing, caps));
  const floor = px(fontSize * (lineHeight + 0.14));
  const wanted = px(fontSize * (lines * lineHeight + 0.16));
  return px(clamp(wanted, floor, Math.max(floor, maxHeight)));
}

function makeText(input: TextSpecInput): LaidOutDesignText {
  const fontSize = Math.max(12, px(input.fontSize));
  const bold = input.bold ?? false;
  const fontWeight = input.fontWeight ?? (bold ? 700 : 400);
  return {
    name: input.name,
    role: input.role,
    text: {
      content: input.content,
      fontFamily: input.fontFamily,
      fontSize,
      color: input.color,
      align: input.align,
      bold,
      fontWeight,
      italic: input.italic ?? false,
      letterSpacing: input.letterSpacing ?? 0,
      lineHeight: input.lineHeight ?? 1.2,
      ...(input.caps && input.caps !== 'none' ? { caps: input.caps } : {}),
      x: px(input.box.x),
      y: px(input.box.y),
      boxWidth: Math.max(40, px(input.box.w)),
      boxHeight: Math.max(24, px(input.box.h)),
      overflow: 'auto-fit',
    },
  };
}

export function designById(id: string): DesignSpec {
  return DESIGN_CATALOG.find((entry) => entry.id === id) ?? DESIGN_CATALOG[0]!;
}

export function designSizePreset(sizeId: DesignSizeId): DesignSizePreset {
  return DESIGN_SIZES[sizeId];
}

/**
 * Pure geometric layout of one design at one size in one palette.
 * Every text box carries `overflow: 'auto-fit'` so long words never run over.
 * Strictly at most two type sizes (`titleSize` and `bodySize`) per design.
 */
export function layOutDesign(
  design: DesignSpec,
  size: DesignSizePreset,
  palette: DesignPalette,
  copyOverride?: Partial<DesignCopySpec>,
): LaidOutDesign {
  const w = size.w;
  const h = size.h;
  const unit = Math.min(w, h);
  const ratio = w / h;
  const isWide = ratio > 1.15;
  const isTall = ratio < 0.72;
  const copy: DesignCopySpec = { ...design.copy, ...copyOverride };
  const titleFamily = FONT[design.titleFont];
  const bodyFamily = FONT[design.bodyFont];
  const titleRole: DesignColorRole = design.titleAccent ? 'accent' : 'ink';
  const titleColor = palette[titleRole];
  const rulePx = Math.max(2, px(unit * 0.0018));

  const shapes: LaidOutDesignShape[] = [
    filledRectShape('Paper', 'ground', { x: 0, y: 0, w, h }, palette.ground),
  ];
  const frames: LaidOutDesignFrame[] = [];
  const texts: LaidOutDesignText[] = [];

  const pushFrame = (index: number, box: RectShape, kind: 'rect' | 'rounded' | 'arch' | 'circle' = 'rect') => {
    const sampleKey = design.photos[index] ?? design.photos[0] ?? 'bowl';
    const cleanBox = { x: px(box.x), y: px(box.y), w: Math.max(20, px(box.w)), h: Math.max(20, px(box.h)) };
    const path = kind === 'arch'
      ? archPath(cleanBox)
      : kind === 'circle'
        ? shapePathFromRect('ellipse', cleanBox)
        : kind === 'rounded'
          ? shapePathFromRect('rect', cleanBox, undefined, { cornerRadius: px(Math.min(cleanBox.w, cleanBox.h) * 0.05) })
          : shapePathFromRect('rect', cleanBox);
    frames.push({
      index,
      name: design.photos.length > 1 ? `Photo Frame ${index + 1}` : 'Photo Frame',
      sampleKey,
      box: cleanBox,
      path,
    });
  };

  switch (design.layout) {
    case 'museum-mat': {
      const m = px(unit * 0.08);
      const photoH = px((h - 2 * m) * (isTall ? 0.655 : 0.705));
      const photoBox: RectShape = { x: m, y: m, w: w - 2 * m, h: photoH };
      pushFrame(0, photoBox, 'rect');

      const footerTop = m + photoH + px(unit * 0.042);
      const footerH = h - m - footerTop;
      const titleSize = px(clamp(unit * 0.06, 46, 100));
      const bodySize = px(clamp(unit * 0.024, 22, 40));
      const titleTrack = design.titleCaps === 'all' ? px(titleSize * 0.04) : -px(titleSize * 0.015);
      const titleH = tightTextHeight(copy.title, w - 2 * m, titleSize, 1.16, footerH * 0.58, titleTrack, design.titleCaps);
      const bodyY = footerTop + titleH + px(unit * 0.012);
      const bodyH = Math.max(bodySize * 2.2, h - m - bodyY);

      shapes.push(filledRectShape('Accent Bar', 'accent', { x: m, y: footerTop - px(unit * 0.02), w: px(unit * 0.065), h: Math.max(3, rulePx * 2) }, palette.accent));
      texts.push(makeText({
        name: 'Title', role: titleRole, content: copy.title, fontFamily: titleFamily, fontSize: titleSize,
        color: titleColor, align: 'left', bold: design.titleBold, italic: design.titleItalic, caps: design.titleCaps,
        letterSpacing: titleTrack, lineHeight: 1.16,
        box: { x: m, y: footerTop, w: w - 2 * m, h: titleH },
      }));
      texts.push(makeText({
        name: 'Details', role: 'muted', content: copy.body, fontFamily: bodyFamily, fontSize: bodySize,
        color: palette.muted, align: 'left', letterSpacing: design.bodyFont === 'mono' ? px(bodySize * 0.06) : 0, lineHeight: 1.48,
        box: { x: m, y: bodyY, w: w - 2 * m, h: bodyH },
      }));
      break;
    }

    case 'split-editorial': {
      const m = px(unit * 0.072);
      const titleSize = px(clamp(unit * (isWide ? 0.068 : 0.064), 48, 110));
      const bodySize = px(clamp(unit * 0.025, 22, 42));
      const titleTrack = -px(titleSize * 0.015);

      if (isWide) {
        // Two-column editorial spread for landscape cards: calm left paper column + full-height right photo bleed.
        const colW = px(w * 0.45);
        shapes.push(filledRectShape('Panel', 'surface', { x: 0, y: 0, w: colW, h }, palette.surface));
        pushFrame(0, { x: colW, y: 0, w: w - colW, h }, 'rect');
        const textW = colW - 2 * m;
        const kickerTrack = px(bodySize * 0.12);
        const kickerH = copy.kicker ? tightTextHeight(copy.kicker, textW, bodySize, 1.25, bodySize * 2.8, kickerTrack, 'all') : 0;
        if (copy.kicker) {
          texts.push(makeText({
            name: 'Eyebrow', role: 'accent', content: copy.kicker, fontFamily: bodyFamily, fontSize: bodySize,
            color: palette.accent, align: 'left', fontWeight: 600, caps: 'all', letterSpacing: kickerTrack, lineHeight: 1.25,
            box: { x: m, y: m, w: textW, h: kickerH },
          }));
        }
        // Anchor the title, rule, and details tightly together in the lower half so wide cards feel weighted, not adrift.
        const bodyH = px(Math.max(bodySize * 4.4, h * 0.24));
        const bodyY = h - m - bodyH;
        const ruleY = bodyY - px(unit * 0.028);
        const titleH = tightTextHeight(copy.title, textW, titleSize, 1.14, h * 0.28, titleTrack, design.titleCaps);
        const titleY = Math.max(m + kickerH + px(unit * 0.05), ruleY - px(unit * 0.022) - titleH);
        shapes.push(filledRectShape('Rule', 'rule', { x: m, y: ruleY, w: px(textW * 0.32), h: rulePx }, palette.rule));
        texts.push(makeText({
          name: 'Title', role: titleRole, content: copy.title, fontFamily: titleFamily, fontSize: titleSize,
          color: titleColor, align: 'left', bold: design.titleBold, italic: design.titleItalic, caps: design.titleCaps,
          letterSpacing: titleTrack, lineHeight: 1.14,
          box: { x: m, y: titleY, w: textW, h: titleH },
        }));
        texts.push(makeText({
          name: 'Details', role: 'muted', content: copy.body, fontFamily: bodyFamily, fontSize: bodySize,
          color: palette.muted, align: 'left', lineHeight: 1.48,
          box: { x: m, y: bodyY, w: textW, h: bodyH },
        }));
      } else {
        // Vertical portrait/story adaptation: top photo bleed + lower tinted paper panel.
        const photoH = px(h * 0.57);
        pushFrame(0, { x: 0, y: 0, w, h: photoH }, 'rect');
        shapes.push(filledRectShape('Panel', 'surface', { x: 0, y: photoH, w, h: h - photoH }, palette.surface));
        const textW = w - 2 * m;
        let cursor = photoH + px(unit * 0.064);
        if (copy.kicker) {
          const kickerTrack = px(bodySize * 0.12);
          const kh = tightTextHeight(copy.kicker, textW, bodySize, 1.25, bodySize * 2.6, kickerTrack, 'all');
          texts.push(makeText({
            name: 'Eyebrow', role: 'accent', content: copy.kicker, fontFamily: bodyFamily, fontSize: bodySize,
            color: palette.accent, align: 'left', fontWeight: 600, caps: 'all', letterSpacing: kickerTrack, lineHeight: 1.25,
            box: { x: m, y: cursor, w: textW, h: kh },
          }));
          cursor += kh + px(unit * 0.016);
        }
        const remaining = h - m - cursor;
        const titleH = tightTextHeight(copy.title, textW, titleSize, 1.14, remaining * 0.44, titleTrack, design.titleCaps);
        const ruleY = cursor + titleH + px(unit * 0.022);
        const bodyY = ruleY + px(unit * 0.026);
        const bodyH = Math.max(bodySize * 2.5, h - m - bodyY);
        shapes.push(filledRectShape('Rule', 'rule', { x: m, y: ruleY, w: px(textW * 0.2), h: rulePx }, palette.rule));
        texts.push(makeText({
          name: 'Title', role: titleRole, content: copy.title, fontFamily: titleFamily, fontSize: titleSize,
          color: titleColor, align: 'left', bold: design.titleBold, italic: design.titleItalic, caps: design.titleCaps,
          letterSpacing: titleTrack, lineHeight: 1.14,
          box: { x: m, y: cursor, w: textW, h: titleH },
        }));
        texts.push(makeText({
          name: 'Details', role: 'muted', content: copy.body, fontFamily: bodyFamily, fontSize: bodySize,
          color: palette.muted, align: 'left', lineHeight: 1.48,
          box: { x: m, y: bodyY, w: textW, h: bodyH },
        }));
      }
      break;
    }

    case 'arch-window': {
      const m = px(unit * 0.09);
      const archW = px(Math.min(w - 2 * m, h * 0.6));
      const archH = px(Math.min(h * 0.62, archW * 1.3));
      const archX = px((w - archW) / 2);
      const archY = m;
      pushFrame(0, { x: archX, y: archY, w: archW, h: archH }, 'arch');

      const ruleW = px(unit * 0.11);
      const ruleY = archY + archH + px(unit * 0.048);
      shapes.push(filledRectShape('Rule', 'accent', { x: px((w - ruleW) / 2), y: ruleY, w: ruleW, h: Math.max(2, rulePx) }, palette.accent));

      const titleSize = px(clamp(unit * 0.06, 44, 98));
      const bodySize = px(clamp(unit * 0.024, 22, 40));
      const textW = w - 2 * m;
      const titleY = ruleY + px(unit * 0.03);
      const avail = h - m - titleY;
      const titleH = tightTextHeight(copy.title, textW, titleSize, 1.15, avail * 0.48, 0, design.titleCaps);
      const bodyY = titleY + titleH + px(unit * 0.014);
      const bodyH = Math.max(bodySize * 2, h - m - bodyY);

      texts.push(makeText({
        name: 'Title', role: titleRole, content: copy.title, fontFamily: titleFamily, fontSize: titleSize,
        color: titleColor, align: 'center', bold: design.titleBold, italic: design.titleItalic, caps: design.titleCaps,
        lineHeight: 1.15, box: { x: m, y: titleY, w: textW, h: titleH },
      }));
      texts.push(makeText({
        name: 'Details', role: 'muted', content: copy.body, fontFamily: bodyFamily, fontSize: bodySize,
        color: palette.muted, align: 'center', lineHeight: 1.48,
        box: { x: m, y: bodyY, w: textW, h: bodyH },
      }));
      break;
    }

    case 'corner-vignette': {
      const outer = px(unit * 0.06);
      const inner = px(unit * 0.115);
      shapes.push(strokedRectShape('Border', 'rule', { x: outer, y: outer, w: w - 2 * outer, h: h - 2 * outer }, palette.rule, rulePx));

      const titleSize = px(clamp(unit * 0.064, 48, 102));
      const bodySize = px(clamp(unit * 0.024, 22, 38));
      const innerW = w - 2 * inner;
      const innerH = h - 2 * inner;
      const kickerTrack = px(bodySize * 0.12);

      if (isWide) {
        const plateW = px(innerW * 0.47);
        pushFrame(0, { x: inner, y: inner, w: plateW, h: innerH }, 'rect');
        const colX = inner + plateW + px(unit * 0.065);
        const colW = w - inner - colX;
        const kickerH = copy.kicker ? tightTextHeight(copy.kicker, colW, bodySize, 1.2, bodySize * 2.5, kickerTrack, 'all') : 0;
        if (copy.kicker) {
          texts.push(makeText({
            name: 'Eyebrow', role: 'accent', content: copy.kicker, fontFamily: bodyFamily, fontSize: bodySize,
            color: palette.accent, align: 'left', fontWeight: 600, caps: 'all', letterSpacing: kickerTrack, lineHeight: 1.2,
            box: { x: colX, y: inner, w: colW, h: kickerH },
          }));
        }
        const bodyH = px(Math.max(bodySize * 3.8, innerH * 0.24));
        const bodyY = h - inner - bodyH;
        const ruleY = bodyY - px(unit * 0.028);
        const titleH = tightTextHeight(copy.title, colW, titleSize, 1.15, innerH * 0.38);
        const titleY = Math.max(inner + kickerH + px(unit * 0.05), ruleY - px(unit * 0.022) - titleH);
        shapes.push(filledRectShape('Rule', 'rule', { x: colX, y: ruleY, w: px(colW * 0.3), h: rulePx }, palette.rule));
        texts.push(makeText({
          name: 'Title', role: titleRole, content: copy.title, fontFamily: titleFamily, fontSize: titleSize,
          color: titleColor, align: 'left', bold: design.titleBold, italic: design.titleItalic, lineHeight: 1.15,
          box: { x: colX, y: titleY, w: colW, h: titleH },
        }));
        texts.push(makeText({
          name: 'Details', role: 'muted', content: copy.body, fontFamily: bodyFamily, fontSize: bodySize,
          color: palette.muted, align: 'left', lineHeight: 1.5,
          box: { x: colX, y: bodyY, w: colW, h: bodyH },
        }));
      } else {
        // Framed gallery plate occupying the upper 59% inside the hairline border so the lower card feels poised.
        const plateH = px(innerH * 0.59);
        pushFrame(0, { x: inner, y: inner, w: innerW, h: plateH }, 'rect');
        let y = inner + plateH + px(unit * 0.054);
        if (copy.kicker) {
          const kh = tightTextHeight(copy.kicker, innerW, bodySize, 1.2, bodySize * 2.5, kickerTrack, 'all');
          texts.push(makeText({
            name: 'Eyebrow', role: 'accent', content: copy.kicker, fontFamily: bodyFamily, fontSize: bodySize,
            color: palette.accent, align: 'left', fontWeight: 600, caps: 'all', letterSpacing: kickerTrack, lineHeight: 1.2,
            box: { x: inner, y, w: innerW, h: kh },
          }));
          y += kh + px(unit * 0.016);
        }
        const avail = h - inner - y;
        const titleH = tightTextHeight(copy.title, innerW, titleSize, 1.15, avail * 0.52);
        const ruleY = y + titleH + px(unit * 0.022);
        const bodyY = ruleY + px(unit * 0.024);
        shapes.push(filledRectShape('Rule', 'rule', { x: inner, y: ruleY, w: px(innerW * 0.16), h: rulePx }, palette.rule));
        texts.push(makeText({
          name: 'Title', role: titleRole, content: copy.title, fontFamily: titleFamily, fontSize: titleSize,
          color: titleColor, align: 'left', bold: design.titleBold, italic: design.titleItalic, lineHeight: 1.15,
          box: { x: inner, y, w: innerW, h: titleH },
        }));
        texts.push(makeText({
          name: 'Details', role: 'muted', content: copy.body, fontFamily: bodyFamily, fontSize: bodySize,
          color: palette.muted, align: 'left', lineHeight: 1.5,
          box: { x: inner, y: bodyY, w: innerW, h: Math.max(bodySize * 2.5, h - inner - bodyY) },
        }));
      }
      break;
    }

    case 'letterpress-center': {
      const m = px(unit * 0.1);
      const titleSize = px(clamp(unit * 0.074, 54, 120));
      const bodySize = px(clamp(unit * 0.023, 22, 38));
      const photoW = px(Math.min(w * 0.46, h * 0.36));
      const photoH = px(Math.min(h * 0.45, photoW * 1.4));
      const photoX = px((w - photoW) / 2);
      const photoY = m;
      pushFrame(0, { x: photoX, y: photoY, w: photoW, h: photoH }, 'rect');

      let cursor = photoY + photoH + px(unit * 0.06);
      const textW = w - 2 * m;
      if (copy.kicker) {
        const kickerTrack = px(bodySize * 0.16);
        const kh = tightTextHeight(copy.kicker, textW, bodySize, 1.25, bodySize * 2.6, kickerTrack, 'all');
        texts.push(makeText({
          name: 'Eyebrow', role: 'muted', content: copy.kicker, fontFamily: bodyFamily, fontSize: bodySize,
          color: palette.muted, align: 'center', caps: 'all', letterSpacing: kickerTrack, lineHeight: 1.25,
          box: { x: m, y: cursor, w: textW, h: kh },
        }));
        cursor += kh + px(unit * 0.018);
      }
      const remaining = h - m - cursor;
      const titleH = tightTextHeight(copy.title, textW, titleSize, 1.14, remaining * 0.4);
      const ruleY = cursor + titleH + px(unit * 0.024);
      const ruleW = px(unit * 0.1);
      const bodyY = ruleY + px(unit * 0.028);
      const bodyH = Math.max(bodySize * 2.5, h - m - bodyY);

      shapes.push(filledRectShape('Rule', 'rule', { x: px((w - ruleW) / 2), y: ruleY, w: ruleW, h: rulePx }, palette.rule));
      texts.push(makeText({
        name: 'Title', role: titleRole, content: copy.title, fontFamily: titleFamily, fontSize: titleSize,
        color: titleColor, align: 'center', bold: design.titleBold, italic: design.titleItalic, lineHeight: 1.14,
        box: { x: m, y: cursor, w: textW, h: titleH },
      }));
      texts.push(makeText({
        name: 'Details', role: 'muted', content: copy.body, fontFamily: bodyFamily, fontSize: bodySize,
        color: palette.muted, align: 'center', lineHeight: 1.52,
        box: { x: m, y: bodyY, w: textW, h: bodyH },
      }));
      break;
    }

    case 'diptych-pair': {
      const m = px(unit * 0.08);
      const gap = px(unit * 0.026);
      const titleSize = px(clamp(unit * 0.056, 44, 96));
      const bodySize = px(clamp(unit * 0.023, 22, 38));
      const textW = w - 2 * m;

      let top = m;
      if (copy.kicker) {
        const kickerTrack = px(bodySize * 0.14);
        const kh = tightTextHeight(copy.kicker, textW, bodySize, 1.2, bodySize * 2.4, kickerTrack, 'all');
        texts.push(makeText({
          name: 'Eyebrow', role: 'accent', content: copy.kicker, fontFamily: bodyFamily, fontSize: bodySize,
          color: palette.accent, align: 'left', fontWeight: 600, caps: 'all', letterSpacing: kickerTrack, lineHeight: 1.2,
          box: { x: m, y: top, w: textW, h: kh },
        }));
        top += kh + px(unit * 0.018);
      }

      const titleH = tightTextHeight(copy.title, textW, titleSize, 1.12, titleSize * 2.4);
      const footerReserve = px(Math.max(h * 0.175, titleH + bodySize * 3.2));
      const galleryH = Math.max(200, h - top - m - footerReserve);
      if (isTall) {
        // Stacked diptych for 9:16 stories.
        const eachH = px((galleryH - gap) / 2);
        pushFrame(0, { x: m, y: top, w: textW, h: eachH }, 'rect');
        pushFrame(1, { x: m, y: top + eachH + gap, w: textW, h: galleryH - eachH - gap }, 'rect');
      } else {
        const eachW = px((textW - gap) / 2);
        pushFrame(0, { x: m, y: top, w: eachW, h: galleryH }, 'rect');
        pushFrame(1, { x: m + eachW + gap, y: top, w: textW - eachW - gap, h: galleryH }, 'rect');
      }

      const footerY = top + galleryH + px(unit * 0.04);
      const bodyY = footerY + titleH + px(unit * 0.012);
      const bodyH = Math.max(bodySize * 2, h - m - bodyY);

      texts.push(makeText({
        name: 'Title', role: titleRole, content: copy.title, fontFamily: titleFamily, fontSize: titleSize,
        color: titleColor, align: 'left', bold: design.titleBold, italic: design.titleItalic, lineHeight: 1.12,
        box: { x: m, y: footerY, w: textW, h: titleH },
      }));
      texts.push(makeText({
        name: 'Details', role: 'muted', content: copy.body, fontFamily: bodyFamily, fontSize: bodySize,
        color: palette.muted, align: 'left', lineHeight: 1.45,
        box: { x: m, y: bodyY, w: textW, h: bodyH },
      }));
      break;
    }

    case 'framed-darkroom': {
      // Classic fine-art print mat: balanced margins and a weighted bottom gallery mat with room to breathe.
      const top = px(isWide ? h * 0.08 : unit * 0.095);
      const side = px(isWide ? w * 0.115 : unit * 0.095);
      const bottom = px(h * (isWide ? 0.28 : 0.235));
      const photoH = h - top - bottom;
      pushFrame(0, { x: side, y: top, w: w - 2 * side, h: photoH }, 'rect');

      const titleSize = px(clamp(unit * (isWide ? 0.056 : 0.056), 44, 94));
      const bodySize = px(clamp(unit * 0.023, 21, 38));
      const textW = w - 2 * side;
      const bottomPad = px(unit * 0.06);
      const titleY = top + photoH + px(unit * (isWide ? 0.044 : 0.042));
      const avail = h - bottomPad - titleY;
      const titleH = tightTextHeight(copy.title, textW, titleSize, 1.12, avail * 0.56);
      const bodyY = titleY + titleH + px(unit * 0.014);
      const bodyH = Math.max(bodySize * 1.9, h - bottomPad - bodyY);

      texts.push(makeText({
        name: 'Title', role: titleRole, content: copy.title, fontFamily: titleFamily, fontSize: titleSize,
        color: titleColor, align: 'center', bold: design.titleBold, italic: design.titleItalic, lineHeight: 1.12,
        box: { x: side, y: titleY, w: textW, h: titleH },
      }));
      texts.push(makeText({
        name: 'Details', role: 'muted', content: copy.body, fontFamily: bodyFamily, fontSize: bodySize,
        color: palette.muted, align: 'center', letterSpacing: design.bodyFont === 'mono' ? px(bodySize * 0.06) : 0, lineHeight: 1.42,
        box: { x: side, y: bodyY, w: textW, h: bodyH },
      }));
      break;
    }

    case 'swiss-poster': {
      const m = px(unit * 0.075);
      const innerW = w - 2 * m;
      const titleSize = px(clamp(unit * 0.07, 52, 128));
      const bodySize = px(clamp(unit * 0.021, 21, 36));
      const titleTrack = -px(titleSize * 0.025);
      const titleH = tightTextHeight(copy.title, innerW, titleSize, 1.06, h * 0.22, titleTrack);
      const ruleY = m + titleH + px(unit * 0.028);

      texts.push(makeText({
        name: 'Title', role: titleRole, content: copy.title, fontFamily: titleFamily, fontSize: titleSize,
        color: titleColor, align: 'left', bold: design.titleBold ?? true, letterSpacing: titleTrack, lineHeight: 1.06,
        box: { x: m, y: m, w: innerW, h: titleH },
      }));
      shapes.push(filledRectShape('Rule', 'ink', { x: m, y: ruleY, w: innerW, h: Math.max(3, rulePx * 1.5) }, palette.ink));

      const rowY = ruleY + px(unit * 0.042);
      const rowH = h - m - rowY;
      const gap = px(unit * 0.042);
      const leftW = px(innerW * 0.43);
      const rightX = m + leftW + gap;
      const rightW = innerW - leftW - gap;

      texts.push(makeText({
        name: 'Details', role: 'muted', content: copy.body, fontFamily: bodyFamily, fontSize: bodySize,
        color: palette.muted, align: 'left', letterSpacing: design.bodyFont === 'mono' ? px(bodySize * 0.025) : 0, lineHeight: 1.55,
        box: { x: m, y: rowY, w: leftW, h: rowH },
      }));
      pushFrame(0, { x: rightX, y: rowY, w: rightW, h: rowH }, 'rect');
      break;
    }

    case 'panoramic-band': {
      const m = px(unit * 0.08);
      const innerW = w - 2 * m;
      const titleSize = px(clamp(unit * 0.06, 46, 102));
      const bodySize = px(clamp(unit * 0.023, 21, 38));
      const titleTrack = -px(titleSize * 0.015);
      const metaTrack = px(bodySize * 0.12);
      let headerH = tightTextHeight(copy.title, innerW, titleSize, 1.12, h * 0.14, titleTrack);

      if (copy.meta && isTall) {
        // On narrow 9:16 stories, stack Meta above Title so the headline keeps the full width.
        const metaH = tightTextHeight(copy.meta, innerW, bodySize, 1.25, bodySize * 2.4, metaTrack, 'all');
        const titleY = m + metaH + px(unit * 0.014);
        const th = tightTextHeight(copy.title, innerW, titleSize, 1.12, h * 0.14, titleTrack);
        headerH = metaH + px(unit * 0.014) + th;
        texts.push(makeText({
          name: 'Meta', role: 'accent', content: copy.meta, fontFamily: bodyFamily, fontSize: bodySize,
          color: palette.accent, align: 'left', fontWeight: 600, caps: 'all', letterSpacing: metaTrack, lineHeight: 1.25,
          box: { x: m, y: m, w: innerW, h: metaH },
        }));
        texts.push(makeText({
          name: 'Title', role: titleRole, content: copy.title, fontFamily: titleFamily, fontSize: titleSize,
          color: titleColor, align: 'left', bold: design.titleBold, italic: design.titleItalic,
          letterSpacing: titleTrack, lineHeight: 1.12,
          box: { x: m, y: titleY, w: innerW, h: th },
        }));
      } else if (copy.meta) {
        const metaW = px(innerW * 0.28);
        const titleW = innerW - metaW - px(unit * 0.03);
        const th = tightTextHeight(copy.title, titleW, titleSize, 1.12, h * 0.14, titleTrack);
        const mh = tightTextHeight(copy.meta, metaW, bodySize, 1.35, h * 0.14, metaTrack, 'all');
        headerH = Math.max(th, mh);
        texts.push(makeText({
          name: 'Title', role: titleRole, content: copy.title, fontFamily: titleFamily, fontSize: titleSize,
          color: titleColor, align: 'left', bold: design.titleBold, italic: design.titleItalic,
          letterSpacing: titleTrack, lineHeight: 1.12,
          box: { x: m, y: m, w: titleW, h: headerH },
        }));
        texts.push(makeText({
          name: 'Meta', role: 'accent', content: copy.meta, fontFamily: bodyFamily, fontSize: bodySize,
          color: palette.accent, align: 'right', fontWeight: 600, caps: 'all', letterSpacing: metaTrack, lineHeight: 1.35,
          box: { x: m + innerW - metaW, y: m + px(unit * 0.006), w: metaW, h: headerH },
        }));
      } else {
        texts.push(makeText({
          name: 'Title', role: titleRole, content: copy.title, fontFamily: titleFamily, fontSize: titleSize,
          color: titleColor, align: 'left', bold: design.titleBold, italic: design.titleItalic, lineHeight: 1.12,
          box: { x: m, y: m, w: innerW, h: headerH },
        }));
      }

      const photoY = m + headerH + px(unit * 0.028);
      const footerH = px(Math.max(h * 0.095, bodySize * 3.1));
      const photoH = Math.max(200, h - m - footerH - px(unit * 0.034) - photoY);
      pushFrame(0, { x: m, y: photoY, w: innerW, h: photoH }, 'rect');

      const footerY = photoY + photoH + px(unit * 0.034);
      shapes.push(filledRectShape('Rule', 'rule', { x: m, y: footerY - px(unit * 0.017), w: innerW, h: rulePx }, palette.rule));
      texts.push(makeText({
        name: 'Details', role: 'muted', content: copy.body, fontFamily: bodyFamily, fontSize: bodySize,
        color: palette.muted, align: 'left', lineHeight: 1.45,
        box: { x: m, y: footerY, w: innerW, h: Math.max(bodySize * 2, h - m - footerY) },
      }));
      break;
    }

    case 'circle-medallion': {
      const m = px(unit * 0.09);
      const innerW = w - 2 * m;
      const titleSize = px(clamp(unit * 0.062, 46, 102));
      const bodySize = px(clamp(unit * 0.024, 22, 40));

      let top = m;
      if (copy.kicker) {
        const kickerTrack = px(bodySize * 0.16);
        const kh = tightTextHeight(copy.kicker, innerW, bodySize, 1.2, bodySize * 2.4, kickerTrack, 'all');
        texts.push(makeText({
          name: 'Eyebrow', role: 'accent', content: copy.kicker, fontFamily: bodyFamily, fontSize: bodySize,
          color: palette.accent, align: 'center', fontWeight: 600, caps: 'all', letterSpacing: kickerTrack, lineHeight: 1.2,
          box: { x: m, y: top, w: innerW, h: kh },
        }));
        top += kh + px(unit * 0.028);
      }

      const diameter = px(Math.min(innerW * 0.76, h * 0.48));
      const cx = px((w - diameter) / 2);
      pushFrame(0, { x: cx, y: top, w: diameter, h: diameter }, 'circle');

      const titleY = top + diameter + px(unit * 0.056);
      const avail = h - m - titleY;
      const titleH = tightTextHeight(copy.title, innerW, titleSize, 1.15, avail * 0.42);
      const ruleY = titleY + titleH + px(unit * 0.022);
      const ruleW = px(unit * 0.09);
      const bodyY = ruleY + px(unit * 0.026);
      const bodyH = Math.max(bodySize * 2.2, h - m - bodyY);

      shapes.push(filledRectShape('Rule', 'rule', { x: px((w - ruleW) / 2), y: ruleY, w: ruleW, h: rulePx }, palette.rule));
      texts.push(makeText({
        name: 'Title', role: titleRole, content: copy.title, fontFamily: titleFamily, fontSize: titleSize,
        color: titleColor, align: 'center', bold: design.titleBold, italic: design.titleItalic, lineHeight: 1.15,
        box: { x: m, y: titleY, w: innerW, h: titleH },
      }));
      texts.push(makeText({
        name: 'Details', role: 'muted', content: copy.body, fontFamily: bodyFamily, fontSize: bodySize,
        color: palette.muted, align: 'center', lineHeight: 1.5,
        box: { x: m, y: bodyY, w: innerW, h: bodyH },
      }));
      break;
    }

    case 'bistro-menu': {
      const outer = px(unit * 0.065);
      const m = px(unit * 0.12);
      const innerW = w - 2 * m;
      shapes.push(strokedRectShape('Border', 'rule', { x: outer, y: outer, w: w - 2 * outer, h: h - 2 * outer }, palette.rule, rulePx));

      const titleSize = px(clamp(unit * 0.068, 48, 114));
      const bodySize = px(clamp(unit * 0.026, 22, 44));

      let cursor = m;
      if (copy.kicker) {
        const kickerTrack = px(bodySize * 0.14);
        const kh = tightTextHeight(copy.kicker, innerW, bodySize, 1.2, bodySize * 2.4, kickerTrack, 'all');
        texts.push(makeText({
          name: 'Eyebrow', role: 'accent', content: copy.kicker, fontFamily: bodyFamily, fontSize: bodySize,
          color: palette.accent, align: 'center', fontWeight: 600, caps: 'all', letterSpacing: kickerTrack, lineHeight: 1.2,
          box: { x: m, y: cursor, w: innerW, h: kh },
        }));
        cursor += kh + px(unit * 0.02);
      }

      const titleH = tightTextHeight(copy.title, innerW, titleSize, 1.12, titleSize * 2.4);
      texts.push(makeText({
        name: 'Title', role: titleRole, content: copy.title, fontFamily: titleFamily, fontSize: titleSize,
        color: titleColor, align: 'center', bold: design.titleBold, italic: design.titleItalic, lineHeight: 1.12,
        box: { x: m, y: cursor, w: innerW, h: titleH },
      }));
      cursor += titleH + px(unit * 0.026);

      const ruleW = px(innerW * 0.24);
      shapes.push(filledRectShape('Rule', 'rule', { x: px((w - ruleW) / 2), y: cursor, w: ruleW, h: rulePx }, palette.rule));
      cursor += px(unit * 0.064);

      const metaReserve = copy.meta ? px(bodySize * 2.6) : 0;
      const bodyH = Math.max(bodySize * 6, h - m - metaReserve - cursor);
      texts.push(makeText({
        name: 'Courses', role: 'ink', content: copy.body, fontFamily: bodyFamily, fontSize: bodySize,
        color: palette.ink, align: 'center', lineHeight: 1.8,
        box: { x: m, y: cursor, w: innerW, h: bodyH },
      }));

      if (copy.meta) {
        texts.push(makeText({
          name: 'Footer', role: 'muted', content: copy.meta, fontFamily: bodyFamily, fontSize: bodySize,
          color: palette.muted, align: 'center', italic: true, lineHeight: 1.35,
          box: { x: m, y: h - m - px(bodySize * 2), w: innerW, h: px(bodySize * 2) },
        }));
      }
      break;
    }

    case 'bold-typo-sign': {
      const m = px(unit * 0.095);
      const innerW = w - 2 * m;
      // Preserve bold poster scale on sale signs and give editorial notes strong presence while auto-fitting German compounds.
      const titleSize = px(clamp(unit * (design.titleAccent ? 0.175 : 0.086), 54, 290));
      const bodySize = px(clamp(unit * 0.026, 22, 44));

      // Subtle vertical accent bar along the left margin gives quiet architectural structure.
      shapes.push(filledRectShape('Accent Bar', 'accent', { x: m, y: m, w: Math.max(5, px(unit * 0.006)), h: px(unit * 0.11) }, palette.accent));

      if (copy.kicker) {
        texts.push(makeText({
          name: 'Eyebrow', role: 'muted', content: copy.kicker, fontFamily: bodyFamily, fontSize: bodySize,
          color: palette.muted, align: 'left', fontWeight: 600, caps: 'all', letterSpacing: px(bodySize * 0.14), lineHeight: 1.25,
          box: { x: m + px(unit * 0.032), y: m + px(unit * 0.025), w: innerW - px(unit * 0.032), h: px(bodySize * 2.2) },
        }));
      }

      const titleY = px(h * 0.33);
      const titleH = px(h * 0.34);
      const ruleY = h - m - px(bodySize * 5.2);
      const bodyY = ruleY + px(unit * 0.035);
      const bodyH = Math.max(bodySize * 3, h - m - bodyY);

      shapes.push(filledRectShape('Rule', 'rule', { x: m, y: ruleY, w: innerW, h: rulePx }, palette.rule));
      texts.push(makeText({
        name: 'Title', role: titleRole, content: copy.title, fontFamily: titleFamily, fontSize: titleSize,
        color: titleColor, align: 'left', bold: design.titleBold, italic: design.titleItalic, caps: design.titleCaps,
        letterSpacing: -px(titleSize * 0.025), lineHeight: 1.06,
        box: { x: m, y: titleY, w: innerW, h: titleH },
      }));
      texts.push(makeText({
        name: 'Details', role: 'muted', content: copy.body, fontFamily: bodyFamily, fontSize: bodySize,
        color: palette.muted, align: 'left', lineHeight: 1.5,
        box: { x: m, y: bodyY, w: innerW, h: bodyH },
      }));
      break;
    }
  }

  // Preserve at most two type sizes while ensuring no single unbreakable word clips horizontally.
  const fittedBySize = new Map<number, number>();
  for (const entry of texts) {
    const raw = entry.text.fontSize;
    const safe = fitFontSizeToWords(
      entry.text.content,
      entry.text.boxWidth ?? w,
      raw,
      entry.text.letterSpacing,
      entry.text.caps,
    );
    const current = fittedBySize.get(raw);
    fittedBySize.set(raw, current === undefined ? safe : Math.min(current, safe));
  }
  const fittedTexts = texts.map((entry) => {
    const nextSize = fittedBySize.get(entry.text.fontSize);
    if (nextSize === undefined || nextSize === entry.text.fontSize) return entry;
    const scale = nextSize / entry.text.fontSize;
    return {
      ...entry,
      text: {
        ...entry.text,
        fontSize: nextSize,
        letterSpacing: Math.round(entry.text.letterSpacing * scale),
      },
    };
  });

  return { width: w, height: h, dpi: size.dpi, shapes, frames, texts: fittedTexts };
}
