import type { TextAlign, TextCaps, TextContent } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import { createVectorFill, createVectorStroke, shapePathFromRect, type VectorPath, type VectorShape } from '@/model/VectorContent';
import type { CuratedDesignColorSetId, DesignPalette } from './designColorSets';
import type { DesignColorRole } from './designLayerRoles';

export type DesignGroupId = 'birthday' | 'wedding-thanks' | 'party-season' | 'food' | 'shop-sale' | 'stories-posts';
export type DesignSamplePhotoKey = 'dog' | 'lake' | 'bowl' | 'mug' | 'vase' | 'lamp' | 'backpack' | 'shoe';
export type DesignSizeId = 'card-5x7' | 'postcard-7x5' | 'square' | 'post-4x5' | 'story-9x16' | 'poster' | 'flyer-a4' | 'letter';
export type DesignLayoutKind = 'museum-mat' | 'split-editorial' | 'arch-window' | 'letterpress-center' | 'diptych-pair' | 'swiss-poster' | 'panoramic-band' | 'circle-medallion' | 'bistro-menu' | 'bold-typo-sign';
export interface DesignSizePreset { readonly id: DesignSizeId; readonly label: string; readonly w: number; readonly h: number; readonly dpi: number }
export interface DesignCopySpec { readonly title: string; readonly body: string; readonly meta?: string; readonly kicker?: string }
export interface DesignSpec {
  readonly id: string; readonly group: DesignGroupId; readonly name: string; readonly layout: DesignLayoutKind; readonly defaultColorSet: CuratedDesignColorSetId;
  readonly sizes: readonly [DesignSizeId, DesignSizeId] | readonly [DesignSizeId, DesignSizeId, DesignSizeId]; readonly photos: readonly DesignSamplePhotoKey[];
  readonly titleFont: DesignFontKey; readonly bodyFont: DesignFontKey; readonly copy: DesignCopySpec;
  readonly titleItalic?: boolean; readonly titleBold?: boolean; readonly titleCaps?: TextCaps; readonly titleAccent?: boolean;
}
export interface LaidOutDesignFrame { readonly index: number; readonly name: string; readonly sampleKey: DesignSamplePhotoKey; readonly box: RectShape; readonly path: VectorPath }
export interface LaidOutDesignText { readonly name: string; readonly role: DesignColorRole; readonly text: TextContent }
export interface LaidOutDesign {
  readonly width: number; readonly height: number; readonly dpi: number;
  readonly shapes: readonly { readonly name: string; readonly role: DesignColorRole; readonly shape: Omit<VectorShape, 'id'> }[];
  readonly frames: readonly LaidOutDesignFrame[]; readonly texts: readonly LaidOutDesignText[];
}

export const DESIGN_GROUPS: readonly { readonly id: DesignGroupId; readonly label: string }[] = [
  { id: 'birthday', label: 'Birthday' }, { id: 'wedding-thanks', label: 'Wedding & Thanks' }, { id: 'party-season', label: 'Party & Season' },
  { id: 'food', label: 'Food' }, { id: 'shop-sale', label: 'Shop & Sale' }, { id: 'stories-posts', label: 'Stories & Posts' },
];
export const DESIGN_SIZES: Readonly<Record<DesignSizeId, DesignSizePreset>> = {
  'card-5x7': { id: 'card-5x7', label: 'Card 5×7', w: 1500, h: 2100, dpi: 300 }, 'postcard-7x5': { id: 'postcard-7x5', label: 'Postcard 7×5', w: 2100, h: 1500, dpi: 300 },
  square: { id: 'square', label: 'Square', w: 1800, h: 1800, dpi: 150 }, 'post-4x5': { id: 'post-4x5', label: 'Post 4:5', w: 1440, h: 1800, dpi: 72 },
  'story-9x16': { id: 'story-9x16', label: 'Story 9:16', w: 1080, h: 1920, dpi: 72 }, poster: { id: 'poster', label: 'Poster 3:4', w: 1800, h: 2400, dpi: 300 },
  'flyer-a4': { id: 'flyer-a4', label: 'A4', w: 1754, h: 2480, dpi: 210 }, letter: { id: 'letter', label: 'Letter', w: 1700, h: 2200, dpi: 200 },
};
/** Built-in font stacks from `FALLBACK_FONT_CATALOG` (no downloads, always present). */
const FONT = {
  sans: 'Inter, system-ui, sans-serif', swiss: '"Helvetica Neue", Helvetica, Arial, sans-serif', serif: 'Georgia, "Times New Roman", serif',
  palatino: 'Palatino, "Palatino Linotype", "Book Antiqua", serif', garamond: 'Garamond, Baskerville, serif',
  condensed: '"Arial Narrow", "Avenir Next Condensed", "Roboto Condensed", sans-serif', mono: '"JetBrains Mono", ui-monospace, monospace',
} as const;
type DesignFontKey = keyof typeof FONT;

const d = (
  id: string, group: DesignGroupId, name: string, layout: DesignLayoutKind, defaultColorSet: CuratedDesignColorSetId,
  sizes: DesignSpec['sizes'], photos: readonly DesignSamplePhotoKey[], titleFont: DesignFontKey, bodyFont: DesignFontKey,
  copy: DesignCopySpec, flags: Pick<DesignSpec, 'titleAccent' | 'titleBold' | 'titleCaps' | 'titleItalic'> = {},
): DesignSpec => ({ id, group, name, layout, defaultColorSet, sizes, photos, titleFont, bodyFont, copy, ...flags });

/** Eighteen print-ready starting designs (three per group) laid out geometrically for each size. */
export const DESIGN_CATALOG: readonly DesignSpec[] = [
  d('birthday-warm-card', 'birthday', 'Warm Birthday Card', 'museum-mat', 'warm-paper', ['card-5x7', 'square', 'story-9x16'], ['dog'], 'serif', 'sans', { title: 'Happy Birthday, Maya', body: 'Wishing you a slow morning, good company, and a bright year ahead.' }, { titleItalic: true }),
  d('birthday-milestone', 'birthday', 'Milestone Split', 'split-editorial', 'gallery-white', ['postcard-7x5', 'square', 'post-4x5'], ['lake'], 'garamond', 'sans', { kicker: 'TURNING THIRTY', title: 'Here is to thirty', body: 'Dinner at ours on Saturday\nOctober 14 · Seven o’clock' }),
  d('birthday-arch', 'birthday', 'Arch Keepsake', 'arch-window', 'sage-linen', ['card-5x7', 'post-4x5', 'story-9x16'], ['mug'], 'palatino', 'sans', { title: 'Another good year', body: 'Warmest birthday wishes\nFrom all of us' }),
  d('wedding-invitation', 'wedding-thanks', 'Classic Invitation', 'letterpress-center', 'warm-paper', ['card-5x7', 'post-4x5', 'story-9x16'], ['vase'], 'garamond', 'sans', { kicker: 'TOGETHER WITH THEIR FAMILIES', title: 'Clara & Jonas', body: 'Saturday, September 18 · Four in the afternoon\nThe Conservatory · Dinner to follow' }),
  d('wedding-save-date', 'wedding-thanks', 'Save the Date', 'split-editorial', 'espresso', ['postcard-7x5', 'card-5x7', 'square'], ['lake'], 'serif', 'sans', { kicker: 'SAVE THE DATE', title: 'Nora & Liam', body: 'June 12, 2027\nLake Como · Formal invitation to follow' }, { titleItalic: true }),
  d('thanks-diptych', 'wedding-thanks', 'Photo Thank You', 'diptych-pair', 'gallery-white', ['postcard-7x5', 'card-5x7', 'square'], ['vase', 'bowl'], 'serif', 'sans', { title: 'Thank you so much', body: 'For sharing the day with us and for your kind generosity.' }, { titleItalic: true }),
  d('party-evening', 'party-season', 'Evening Gathering', 'split-editorial', 'espresso', ['card-5x7', 'post-4x5', 'story-9x16'], ['lamp'], 'serif', 'sans', { kicker: 'COCKTAILS & DINNER', title: 'An Autumn Evening', body: 'Friday, November 6 · 7:30 pm\n42 Mercer Street · RSVP by Nov 1' }),
  d('season-retreat', 'party-season', 'Seasonal Poster', 'panoramic-band', 'warm-paper', ['poster', 'postcard-7x5', 'story-9x16'], ['lake'], 'swiss', 'sans', { title: 'Autumn Retreat', meta: 'OCT 24–26\nNORTH RIDGE', body: 'Three quiet days by the water · Morning walks, shared meals, open fires.' }, { titleBold: true }),
  d('party-open-studio', 'party-season', 'Open Studio', 'swiss-poster', 'gallery-white', ['poster', 'flyer-a4', 'post-4x5'], ['vase'], 'swiss', 'mono', { title: 'Open Studio Weekend', body: 'SATURDAY & SUNDAY\n11:00 — 18:00\n\nCERAMICS & PRINT\nNORTH COURTYARD\nFREE ENTRY' }, { titleBold: true }),
  d('food-tasting-menu', 'food', 'Bistro Menu', 'bistro-menu', 'warm-paper', ['card-5x7', 'letter', 'flyer-a4'], [], 'garamond', 'sans', { kicker: 'DINNER MENU · AUTUMN', title: 'Osteria Sorella', meta: 'Served nightly from five o’clock', body: 'Burrata & Blood Orange — olive oil, sea salt\n\nCharred Leeks & Hazelnut — brown butter, thyme\n\nHand-Cut Tagliolini — wild mushrooms, aged pecorino\n\nRoasted Sea Bass — fennel pollen, braised greens\n\nWarm Almond Tart — roasted figs, crème fraîche' }),
  d('food-morning-cafe', 'food', 'Morning Café', 'museum-mat', 'gallery-white', ['card-5x7', 'post-4x5', 'story-9x16'], ['mug'], 'swiss', 'mono', { title: 'Single Origin Pour-Over', body: 'WEEKDAYS 07:30–15:00 · FRESH PASTRIES DAILY' }, { titleBold: true }),
  d('food-supper-club', 'food', 'Supper Club', 'circle-medallion', 'terracotta-sand', ['card-5x7', 'square', 'post-4x5'], ['bowl'], 'serif', 'sans', { kicker: 'TABLE FOR TWELVE', title: 'Sunday Supper', body: 'Four seasonal courses around one long table\nSunday, October 19 · 6:00 pm' }, { titleItalic: true }),
  d('shop-sale-sign', 'shop-sale', 'Window Sale Sign', 'bold-typo-sign', 'espresso', ['poster', 'flyer-a4', 'square'], [], 'swiss', 'sans', { kicker: 'END OF SEASON', title: '30% Off', body: 'Selected knitwear, ceramics, and everyday bags.\nIn store and online through Sunday.' }, { titleBold: true, titleAccent: true }),
  d('shop-new-arrival', 'shop-sale', 'New Arrival', 'museum-mat', 'gallery-white', ['post-4x5', 'square', 'story-9x16'], ['backpack'], 'swiss', 'mono', { title: 'The Everyday Pack', body: 'WAXED CANVAS · AVAILABLE NOW · $148' }, { titleBold: true }),
  d('shop-lookbook', 'shop-sale', 'Studio Lookbook', 'diptych-pair', 'warm-paper', ['poster', 'post-4x5', 'postcard-7x5'], ['lamp', 'vase'], 'garamond', 'sans', { kicker: 'HOME COLLECTION', title: 'Quiet Objects', body: 'Hand-thrown stoneware and linen shades · Small batch autumn edit' }),
  d('story-editorial', 'stories-posts', 'Editorial Frame', 'panoramic-band', 'warm-paper', ['story-9x16', 'post-4x5', 'square'], ['lamp'], 'serif', 'sans', { title: 'Warm light at dusk', meta: 'ISSUE 04', body: 'New linen table lamps restocked in the studio shop today.' }),
  d('story-dark-feature', 'stories-posts', 'Evening Story', 'arch-window', 'espresso', ['story-9x16', 'square', 'post-4x5'], ['lake'], 'serif', 'sans', { title: 'Quiet hours', body: 'Autumn journal · New prints from the coast' }, { titleItalic: true }),
  d('post-quiet-note', 'stories-posts', 'Editorial Note', 'bold-typo-sign', 'terracotta-sand', ['square', 'post-4x5', 'story-9x16'], [], 'serif', 'sans', { kicker: 'STUDIO HOURS', title: 'Good things take time', body: 'Closed Monday for kiln unloading.\nOpen Tuesday through Sunday, 10 am to 6 pm.' }, { titleItalic: true }),
];

export const designById = (id: string): DesignSpec => DESIGN_CATALOG.find((e) => e.id === id) ?? DESIGN_CATALOG[0]!;
export const designSizePreset = (sizeId: DesignSizeId): DesignSizePreset => DESIGN_SIZES[sizeId];
const px = (v: number) => Math.round(v), clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function archPath({ h, w, x: l, y: t }: RectShape): VectorPath {
  const rx = w / 2, ry = Math.min(rx, h * 0.46), kx = rx * 0.5523, ky = ry * 0.5523, r = l + w, b = t + h, sy = t + ry, mx = l + rx;
  return { subpaths: [{ closed: true, anchors: [{ x: l, y: sy, hOut: { x: l, y: sy - ky } }, { x: mx, y: t, hIn: { x: mx - kx, y: t }, hOut: { x: mx + kx, y: t } }, { x: r, y: sy, hIn: { x: r, y: sy - ky } }, { x: r, y: b }, { x: l, y: b }] }] };
}

/** Shrinks `fontSize` only when a single unbreakable word would overflow `boxWidth` (e.g. long German compounds). */
function fitFontSizeToWords(content: string, boxWidth: number, fontSize: number, letterSpacing = 0, caps?: TextCaps): number {
  const words = content.split(/\s+/u).filter(Boolean), longest = words.length && boxWidth > 0 ? Math.max(...words.map((w) => Array.from(w).length)) : 0;
  return longest <= 1 ? fontSize : Math.max(12, Math.min(fontSize, Math.floor(Math.max(12, boxWidth - longest * Math.max(0, letterSpacing)) / (longest * (caps === 'all' ? 0.66 : 0.61)))));
}

function tightTextHeight(content: string, boxWidth: number, fontSize: number, lineHeight: number, maxHeight: number, letterSpacing = 0, caps?: TextCaps): number {
  const safe = fitFontSizeToWords(content, boxWidth, fontSize, letterSpacing, caps), charW = safe * (caps === 'all' ? 0.62 : 0.56) + Math.max(0, letterSpacing), spaceW = safe * 0.28;
  let total = 0;
  for (const para of content.split('\n')) {
    total += 1;
    for (let lineW = 0, i = 0, words = para.trim().split(/\s+/u).filter(Boolean); i < words.length; i += 1) {
      const w = Array.from(words[i]!).length * charW;
      if (lineW > 0 && lineW + spaceW + w > boxWidth) { total += 1; lineW = w; } else lineW += (lineW > 0 ? spaceW : 0) + w;
    }
  }
  const floor = px(fontSize * (lineHeight + 0.14));
  return px(clamp(px(fontSize * (Math.min(3, Math.max(1, total)) * lineHeight + 0.16)), floor, Math.max(floor, maxHeight)));
}

/** Pure geometric layout of one design at one size in one palette (at most two type sizes, auto-fit boxes). */
export function layOutDesign(design: DesignSpec, size: DesignSizePreset, palette: DesignPalette, copyOverride?: Partial<DesignCopySpec>): LaidOutDesign {
  const { dpi, h, w } = size, u = Math.min(w, h), isWide = w / h > 1.15, isTall = w / h < 0.72;
  const copy: DesignCopySpec = { ...design.copy, ...copyOverride }, tFont = FONT[design.titleFont], bFont = FONT[design.bodyFont];
  const tRole: DesignColorRole = design.titleAccent ? 'accent' : 'ink', rulePx = Math.max(2, px(u * 0.0018));
  const shapes: LaidOutDesign['shapes'][number][] = [], frames: LaidOutDesignFrame[] = [], texts: LaidOutDesignText[] = [];

  const rect = (name: string, role: DesignColorRole, box: RectShape, strokeWidth = 0) => shapes.push({
    name, role, shape: { path: shapePathFromRect('rect', box), fill: createVectorFill({ color: palette[role], enabled: strokeWidth === 0 }), stroke: createVectorStroke(strokeWidth > 0 ? { color: palette[role], enabled: true, width: strokeWidth, align: 'inside', join: 'miter' } : { enabled: false }) },
  });
  const frame = (index: number, box: RectShape, kind: 'rect' | 'arch' | 'circle' = 'rect') => {
    const clean = { x: px(box.x), y: px(box.y), w: Math.max(20, px(box.w)), h: Math.max(20, px(box.h)) };
    frames.push({ index, name: design.photos.length > 1 ? `Photo Frame ${index + 1}` : 'Photo Frame', sampleKey: design.photos[index] ?? design.photos[0] ?? 'bowl', box: clean, path: kind === 'arch' ? archPath(clean) : shapePathFromRect(kind === 'circle' ? 'ellipse' : 'rect', clean) });
  };
  const addText = (name: string, role: DesignColorRole, content: string, fontFamily: string, fontSize: number, align: TextAlign, box: RectShape, o: { bold?: boolean; fontWeight?: number; italic?: boolean; letterSpacing?: number; lineHeight?: number; caps?: TextCaps } = {}) => texts.push({
    name, role, text: { content, fontFamily, fontSize: Math.max(12, px(fontSize)), color: palette[role], align, bold: o.bold ?? false, fontWeight: o.fontWeight ?? (o.bold ? 700 : 400), italic: o.italic ?? false, letterSpacing: o.letterSpacing ?? 0, lineHeight: o.lineHeight ?? 1.2, ...(o.caps && o.caps !== 'none' ? { caps: o.caps } : {}), x: px(box.x), y: px(box.y), boxWidth: Math.max(40, px(box.w)), boxHeight: Math.max(24, px(box.h)), overflow: 'auto-fit' },
  });
  const addTitle = (box: RectShape, align: TextAlign, fontSize: number, lineHeight: number, letterSpacing = 0) => addText('Title', tRole, copy.title, tFont, fontSize, align, box, { bold: design.titleBold, italic: design.titleItalic, caps: design.titleCaps, letterSpacing, lineHeight });
  const addKicker = (box: RectShape, align: TextAlign, fontSize: number, role: DesignColorRole = 'accent', tf = 0.14) => {
    if (!copy.kicker) return 0;
    const tr = px(fontSize * tf), kh = tightTextHeight(copy.kicker, box.w, fontSize, 1.22, box.h, tr, 'all');
    addText('Eyebrow', role, copy.kicker, bFont, fontSize, align, { ...box, h: kh }, { fontWeight: role === 'accent' ? 600 : 400, caps: 'all', letterSpacing: tr, lineHeight: 1.22 });
    return kh;
  };
  const addBody = (box: RectShape, align: TextAlign, fontSize: number, lineHeight = 1.48, tf = 0) => addText('Details', 'muted', copy.body, bFont, fontSize, align, box, { letterSpacing: tf ? px(fontSize * tf) : 0, lineHeight });

  rect('Paper', 'ground', { x: 0, y: 0, w, h });

  switch (design.layout) {
    case 'museum-mat': case 'arch-window': case 'circle-medallion': case 'letterpress-center': {
      const mat = design.layout === 'museum-mat', arch = design.layout === 'arch-window', circle = design.layout === 'circle-medallion', lp = design.layout === 'letterpress-center';
      const side = px(u * (mat ? 0.08 : lp ? 0.1 : 0.09)), tw = w - 2 * side, ts = px(clamp(u * (lp ? 0.074 : 0.06), 46, lp ? 120 : 102)), bs = px(clamp(u * (lp ? 0.023 : 0.024), 21, 40));
      let top = side;
      if (circle && copy.kicker) top += addKicker({ x: side, y: top, w: tw, h: bs * 2.4 }, 'center', bs, 'accent', 0.16) + px(u * 0.028);
      const pw = arch ? px(Math.min(tw, h * 0.6)) : circle ? px(Math.min(tw * 0.76, h * 0.48)) : lp ? px(Math.min(w * 0.46, h * 0.36)) : tw;
      const ph = mat ? px((h - 2 * side) * (isTall ? 0.655 : 0.705)) : arch ? px(Math.min(h * 0.62, pw * 1.3)) : circle ? pw : px(Math.min(h * 0.45, pw * 1.4));
      frame(0, { x: mat ? side : px((w - pw) / 2), y: top, w: pw, h: ph }, arch ? 'arch' : circle ? 'circle' : 'rect');
      let y = top + ph + px(u * (lp ? 0.06 : circle ? 0.056 : arch ? 0.048 : 0.042));
      if (mat) rect('Accent Bar', 'accent', { x: side, y: y - px(u * 0.02), w: px(u * 0.065), h: Math.max(3, rulePx * 2) });
      if (arch) { const rw = px(u * 0.11); rect('Rule', 'accent', { x: px((w - rw) / 2), y, w: rw, h: rulePx }); y += px(u * 0.03); }
      if (lp && copy.kicker) y += addKicker({ x: side, y, w: tw, h: bs * 2.6 }, 'center', bs, 'muted', 0.16) + px(u * 0.018);
      const tr = mat ? (design.titleCaps === 'all' ? px(ts * 0.04) : -px(ts * 0.015)) : 0, th = tightTextHeight(copy.title, tw, ts, 1.15, (h - side - y) * (mat ? 0.56 : 0.44), tr, design.titleCaps);
      addTitle({ x: side, y, w: tw, h: th }, mat ? 'left' : 'center', ts, 1.15, tr);
      y += th;
      if (circle || lp) { const rw = px(u * 0.095); rect('Rule', 'rule', { x: px((w - rw) / 2), y: y + px(u * 0.022), w: rw, h: rulePx }); y += px(u * 0.048); } else y += px(u * 0.013);
      addBody({ x: side, y, w: tw, h: Math.max(bs * 2, h - side - y) }, mat ? 'left' : 'center', bs, 1.48, design.bodyFont === 'mono' ? 0.06 : 0);
      break;
    }
    case 'split-editorial': {
      const m = px(u * 0.072), ts = px(clamp(u * (isWide ? 0.068 : 0.064), 48, 110)), bs = px(clamp(u * 0.025, 22, 42)), tr = -px(ts * 0.015);
      const colW = px(w * 0.45), photoH = px(h * 0.57), tw = (isWide ? colW : w) - 2 * m;
      rect('Panel', 'surface', isWide ? { x: 0, y: 0, w: colW, h } : { x: 0, y: photoH, w, h: h - photoH });
      frame(0, isWide ? { x: colW, y: 0, w: w - colW, h } : { x: 0, y: 0, w, h: photoH });
      let y = isWide ? m : photoH + px(u * 0.064);
      const kh = addKicker({ x: m, y, w: tw, h: bs * 2.8 }, 'left', bs, 'accent', 0.12);
      if (kh) y += kh + px(u * (isWide ? 0.05 : 0.016));
      const th = tightTextHeight(copy.title, tw, ts, 1.14, isWide ? h * 0.28 : (h - m - y) * 0.44, tr, design.titleCaps), bh = isWide ? px(Math.max(bs * 4.4, h * 0.24)) : 0;
      const ruleY = isWide ? h - m - bh - px(u * 0.028) : y + th + px(u * 0.022), bodyY = isWide ? h - m - bh : ruleY + px(u * 0.026);
      rect('Rule', 'rule', { x: m, y: ruleY, w: px(tw * (isWide ? 0.32 : 0.2)), h: rulePx });
      addTitle({ x: m, y: isWide ? Math.max(y, ruleY - px(u * 0.022) - th) : y, w: tw, h: th }, 'left', ts, 1.14, tr);
      addBody({ x: m, y: bodyY, w: tw, h: isWide ? bh : Math.max(bs * 2.5, h - m - bodyY) }, 'left', bs, 1.48);
      break;
    }
    case 'diptych-pair': {
      const m = px(u * 0.08), gap = px(u * 0.026), tw = w - 2 * m, ts = px(clamp(u * 0.056, 44, 96)), bs = px(clamp(u * 0.023, 22, 38));
      let top = m;
      const kh = addKicker({ x: m, y: top, w: tw, h: bs * 2.4 }, 'left', bs);
      if (kh) top += kh + px(u * 0.018);
      const th = tightTextHeight(copy.title, tw, ts, 1.12, ts * 2.4), gh = Math.max(200, h - top - m - px(Math.max(h * 0.175, th + bs * 3.2)));
      if (isTall) { const eh = px((gh - gap) / 2); frame(0, { x: m, y: top, w: tw, h: eh }); frame(1, { x: m, y: top + eh + gap, w: tw, h: gh - eh - gap }); }
      else { const ew = px((tw - gap) / 2); frame(0, { x: m, y: top, w: ew, h: gh }); frame(1, { x: m + ew + gap, y: top, w: tw - ew - gap, h: gh }); }
      const fy = top + gh + px(u * 0.04), by = fy + th + px(u * 0.012);
      addTitle({ x: m, y: fy, w: tw, h: th }, 'left', ts, 1.12);
      addBody({ x: m, y: by, w: tw, h: Math.max(bs * 2, h - m - by) }, 'left', bs, 1.45);
      break;
    }
    case 'swiss-poster': {
      const m = px(u * 0.075), tw = w - 2 * m, gap = px(u * 0.042), ts = px(clamp(u * 0.07, 52, 128)), bs = px(clamp(u * 0.021, 21, 36));
      const tr = -px(ts * 0.025), th = tightTextHeight(copy.title, tw, ts, 1.06, h * 0.22, tr), ry = m + th + px(u * 0.028), rowY = ry + px(u * 0.042), rowH = h - m - rowY, lw = px(tw * 0.43);
      addTitle({ x: m, y: m, w: tw, h: th }, 'left', ts, 1.06, tr);
      rect('Rule', 'ink', { x: m, y: ry, w: tw, h: Math.max(3, rulePx * 1.5) });
      addBody({ x: m, y: rowY, w: lw, h: rowH }, 'left', bs, 1.55, design.bodyFont === 'mono' ? 0.025 : 0);
      frame(0, { x: m + lw + gap, y: rowY, w: tw - lw - gap, h: rowH });
      break;
    }
    case 'panoramic-band': {
      const m = px(u * 0.08), tw = w - 2 * m, ts = px(clamp(u * 0.06, 46, 102)), bs = px(clamp(u * 0.023, 21, 38)), tr = -px(ts * 0.015), mt = px(bs * 0.12);
      const mw = copy.meta && !isTall ? px(tw * 0.28) : 0, titleW = mw ? tw - mw - px(u * 0.03) : tw;
      const mh = copy.meta ? tightTextHeight(copy.meta, mw || tw, bs, isTall ? 1.25 : 1.35, isTall ? bs * 2.4 : h * 0.14, mt, 'all') : 0;
      const th = tightTextHeight(copy.title, titleW, ts, 1.12, h * 0.14, tr), hh = copy.meta && isTall ? mh + px(u * 0.014) + th : Math.max(th, mh);
      if (copy.meta) addText('Meta', 'accent', copy.meta, bFont, bs, isTall ? 'left' : 'right', isTall ? { x: m, y: m, w: tw, h: mh } : { x: m + tw - mw, y: m + px(u * 0.006), w: mw, h: hh }, { fontWeight: 600, caps: 'all', letterSpacing: mt, lineHeight: isTall ? 1.25 : 1.35 });
      addTitle({ x: m, y: copy.meta && isTall ? m + mh + px(u * 0.014) : m, w: titleW, h: copy.meta && isTall ? th : hh }, 'left', ts, 1.12, copy.meta ? tr : 0);
      const py = m + hh + px(u * 0.028), ph = Math.max(200, h - m - px(Math.max(h * 0.095, bs * 3.1)) - px(u * 0.034) - py), fy = py + ph + px(u * 0.034);
      frame(0, { x: m, y: py, w: tw, h: ph });
      rect('Rule', 'rule', { x: m, y: fy - px(u * 0.017), w: tw, h: rulePx });
      addBody({ x: m, y: fy, w: tw, h: Math.max(bs * 2, h - m - fy) }, 'left', bs, 1.45);
      break;
    }
    case 'bistro-menu': {
      const outer = px(u * 0.065), m = px(u * 0.12), tw = w - 2 * m, ts = px(clamp(u * 0.068, 48, 114)), bs = px(clamp(u * 0.026, 22, 44));
      rect('Border', 'rule', { x: outer, y: outer, w: w - 2 * outer, h: h - 2 * outer }, rulePx);
      let y = m;
      const kh = addKicker({ x: m, y, w: tw, h: bs * 2.4 }, 'center', bs);
      if (kh) y += kh + px(u * 0.02);
      const th = tightTextHeight(copy.title, tw, ts, 1.12, ts * 2.4), rw = px(tw * 0.24);
      addTitle({ x: m, y, w: tw, h: th }, 'center', ts, 1.12);
      y += th + px(u * 0.026);
      rect('Rule', 'rule', { x: px((w - rw) / 2), y, w: rw, h: rulePx });
      y += px(u * 0.064);
      addText('Courses', 'ink', copy.body, bFont, bs, 'center', { x: m, y, w: tw, h: Math.max(bs * 6, h - m - (copy.meta ? px(bs * 2.6) : 0) - y) }, { lineHeight: 1.8 });
      if (copy.meta) addText('Footer', 'muted', copy.meta, bFont, bs, 'center', { x: m, y: h - m - px(bs * 2), w: tw, h: px(bs * 2) }, { italic: true, lineHeight: 1.35 });
      break;
    }
    case 'bold-typo-sign': {
      const m = px(u * 0.095), tw = w - 2 * m, ts = px(clamp(u * (design.titleAccent ? 0.175 : 0.086), 54, 290)), bs = px(clamp(u * 0.026, 22, 44));
      rect('Accent Bar', 'accent', { x: m, y: m, w: Math.max(5, px(u * 0.006)), h: px(u * 0.11) });
      addKicker({ x: m + px(u * 0.032), y: m + px(u * 0.025), w: tw - px(u * 0.032), h: px(bs * 2.2) }, 'left', bs, 'muted');
      const ry = h - m - px(bs * 5.2), by = ry + px(u * 0.035);
      rect('Rule', 'rule', { x: m, y: ry, w: tw, h: rulePx });
      addTitle({ x: m, y: px(h * 0.33), w: tw, h: px(h * 0.34) }, 'left', ts, 1.06, -px(ts * 0.025));
      addBody({ x: m, y: by, w: tw, h: Math.max(bs * 3, h - m - by) }, 'left', bs, 1.5);
      break;
    }
  }

  const fitted = new Map<number, number>();
  for (const { text } of texts) {
    const safe = fitFontSizeToWords(text.content, text.boxWidth ?? w, text.fontSize, text.letterSpacing, text.caps);
    fitted.set(text.fontSize, Math.min(fitted.get(text.fontSize) ?? safe, safe));
  }
  return { width: w, height: h, dpi, shapes, frames, texts: texts.map((e) => { const n = fitted.get(e.text.fontSize); return n === undefined || n === e.text.fontSize ? e : { ...e, text: { ...e.text, fontSize: n, letterSpacing: Math.round(e.text.letterSpacing * (n / e.text.fontSize)) } }; }) };
}
