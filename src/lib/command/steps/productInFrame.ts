import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';

/** Project tools' default product framing margin (`HAND_BUILT_DEFAULTS.margin`: 7.5% each side -> 85% fill). */
export const PRODUCT_IN_FRAME_DEFAULT_MARGIN = 0.075;
/** Project tools' tighter margin when asked for less space or when already near 85% fill (`HAND_BUILT_MIN_MARGIN`: 5% -> 90% fill). */
export const PRODUCT_IN_FRAME_TIGHT_MARGIN = 0.05;
/** Wider margin when asked for more breathing room without an explicit percentage (12% each side -> 76% fill). */
export const PRODUCT_IN_FRAME_WIDE_MARGIN = 0.12;
/** Allowed explicit framing margin bounds (2%..35%, matching product framing intents). */
export const PRODUCT_IN_FRAME_MIN_MARGIN = 0.02;
export const PRODUCT_IN_FRAME_MAX_MARGIN = 0.35;
export const PRODUCT_IN_FRAME_DEFAULT_FILL = 1 - 2 * PRODUCT_IN_FRAME_DEFAULT_MARGIN;

/** Plain one-sentence reply when no mask is on the page to locate the product. */
export const PRODUCT_IN_FRAME_MISSING_MASK_COPY =
  'There isn’t a mask showing where the product sits yet, so make the background white or remove it first.';

export interface ProductInFrameOptions {
  /** True when the page already carries a kept background or cutout mask (for example right after a white background). */
  readonly hasBackgroundMask?: boolean;
}

export interface ProductInFrameWish {
  readonly kind: 'product-in-frame';
  /** Target margin on each side of the limiting axis, in [0.02, 0.35]. */
  readonly margin: number;
  /** Margin in permille (20..350), matching the project tools and framing intents. */
  readonly marginPermille: number;
  /** Target fill along the limiting axis (`1 - 2 * margin`). */
  readonly targetFill: number;
  readonly square: boolean;
  readonly sizeCue: 'larger' | 'tighter' | 'smaller' | null;
  readonly explicitMargin: boolean;
}

export interface ProductFrameEffect {
  readonly enabled: boolean;
  readonly type: string;
  readonly params?: Readonly<Record<string, unknown>> | undefined;
}

export interface ProductFrameMaskProperties {
  readonly density?: number | undefined;
  readonly inverted?: boolean | undefined;
}

export interface ProductFrameLayer {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly visible: boolean;
  readonly hasMask: boolean;
  readonly maskEnabled?: boolean | undefined;
  readonly maskProperties?: ProductFrameMaskProperties | undefined;
  readonly offset?: Readonly<{ x: number; y: number }> | undefined;
  readonly size?: Readonly<{ w: number; h: number }> | undefined;
  readonly effects?: readonly ProductFrameEffect[] | undefined;
  readonly text?: unknown;
  readonly vector?: unknown;
}

export interface ProductFramePage {
  readonly width: number;
  readonly height: number;
  readonly layers: readonly ProductFrameLayer[];
}

export interface ProductMaskBackdrop {
  readonly transparent: boolean;
  readonly rgb: readonly [number, number, number] | null;
}

export interface ProductMaskSource {
  readonly kind: 'background-fill' | 'masked-photo';
  readonly layerId: string;
  readonly layerName: string;
  /** True when raw stored mask bytes (`readMaskPixelsSrgb`) have 255 on the background and 0 on the product. */
  readonly invertStoredMask: boolean;
  /** True when effective mask bytes (`readEffectiveMaskPixelsSrgbAsync`, after `maskProperties`) have 255 on the background. */
  readonly invertEffectiveMask: boolean;
  readonly offset: Readonly<{ x: number; y: number }>;
  readonly size: Readonly<{ w: number; h: number }>;
  readonly backdrop: ProductMaskBackdrop;
}

export interface ProductMaskSample {
  readonly width: number;
  readonly height: number;
  /** Either 1-byte alpha (`width * height`) or 4-byte RGBA readback (`width * height * 4`, mask in channel 0). */
  readonly data: ArrayLike<number>;
  /** Set true when `data` comes from `readEffectiveMaskPixelsSrgbAsync` / `captureEffectiveMaskSample` (already reflects `maskProperties.inverted`). */
  readonly effective?: boolean | undefined;
}

export interface ProductFrameRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ProductInFrameCrop {
  readonly kind: 'crop';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** True when the centered frame extends past an old edge of the page. */
  readonly pastEdges?: true;
}

export interface ProductInFrameLayout {
  readonly scale: number;
  readonly translateX: number;
  readonly translateY: number;
  readonly canvas: Readonly<{ width: number; height: number }>;
  readonly placedBox: Readonly<{ left: number; top: number; right: number; bottom: number }>;
  readonly mode: 'centre';
}

export interface ProductInFramePlan {
  readonly kind: 'planned';
  readonly maskSource: ProductMaskSource;
  readonly subject: ProductFrameRect;
  readonly margin: number;
  readonly marginPermille: number;
  readonly targetFill: number;
  readonly square: boolean;
  readonly crop: ProductInFrameCrop;
  readonly layout: ProductInFrameLayout;
}

export interface ProductInFrameMissingMask {
  readonly kind: 'missing-mask';
  readonly message: string;
}

export type ProductInFrameResult = ProductInFramePlan | ProductInFrameMissingMask;

const MAX_WISH_LENGTH = 500;
const RAW_INFO_QUESTION =
  /^\s*(?:is(?!\s+it\s+possible\b)|are|was|were|does|did|has|have\s+(?:you|we|i|they)\b|do\s+(?:i|we|they|you(?!\s+mind\b))\b|how|why|what|where|when|which)\b/iu;
const CHECK_QUESTION = /\b(?:tell|check|see|know|think)\s+(?:if|whether)\b/iu;
const NEGATED_WISH =
  /\b(?:don'?t|do not|never|stop|undo|revert|put\s+\S+\s+back|off[- ]?cent(?:er|re)|not\s+(?:in\s+the\s+)?(?:middle|cent(?:er|re)d?|bigger|larger|smaller|tighter|closer))\b/iu;

const PIXEL_OR_UNIT_SIZE =
  /\b\d+(?:\.\d+)?\s*(?:px|pixels?|cm|mm|inch(?:es)?|pt|points?|mb|kb)\b|\b\d+(?:\.\d+)?\s+(?:wide|high|tall|across)\b|\b\d{2,}\s*(?:x|×|by|:)\s*\d{2,}\b/u;
const NON_SQUARE_RATIO =
  /\b(?!1\s*(?::|by|x|×)\s*1\b)\d+(?:\.\d+)?\s*(?::|by|x|×)\s*\d+(?:\.\d+)?\b|\b(?:portrait|landscape|vertical|horizontal|widescreen|story|reel|thumbnail|wallpaper|avatar)\b/u;
const OFF_CENTER_DIRECTION =
  /\b(?:left|right|top|bottom|upper|lower|corner|corners|thirds|rule of thirds|upwards?|downwards?|sideways|to the side|near the edge|against the edge)\b/u;
const OTHER_EDIT =
  /\b(?:background|backdrop|bg|transparent|transparency|cut ?out|isolate|on (?:pure )?white|white plate|shadows?|reflection|bright(?:er|en)?|dark(?:er|en)?|warm(?:er)?|cool(?:er)?|sharp(?:er|en)?|blur(?:ry|red|ring)?|soft(?:er|en)?|saturat\w*|vibran\w*|contrast|exposure|highlights?|vignette|grain|sepia|monochrome|black and white|b&w|vintage|cinematic|matte|denoise|noise|rotate|straighten|tilt|level|flip|mirror|invert|feather|remove|erase|delete|heal|retouch|clean ?up|save|export|download|print|share|flatten|duplicate|copy|paste|hide|show|lock|unlock|rename|write|type|draw|paint|recolou?r|colou?r(?:ed|s)?|tint|hue|filter|effect|preset|style|resize)\b/u;
const NON_PRODUCT_NOUN =
  /\b(?:text|words?|wording|title|headline|heading|caption|label|watermark|logo|badge|sticker|icon|stamp|signature|font|letters?|lettering|typography|banner|ribbon|price|tag|overlay|layers?|masks?|selection|selected|area|region|outline|stroke|brush|eraser|cursor|grid|guides?|rulers?|window|panel|preview|viewport|spot|blemish|dust|stain|scratch|speck|mark|wire|cord|cable|wrinkle|crease|file|document|resolution|dimensions?|pixels?)\b/u;
const BORDER_COMMAND =
  /\b(?:add|put|make|give|draw)\s+(?:a\s+|the\s+|its\s+)?(?:thick\s+|thin\s+|black\s+|white\s+)?borders?\b|\bborders?\s+(?:bigger|larger|wider|thicker|smaller|thinner)\b/u;
const PHOTO_AS_TARGET =
  /\b(?:make|scale|size|enlarge|grow|expand|shrink|reduce|zoom|bump|boost|cent(?:er|re)|put|move|place|bring)\s+(?:the|this|that|my)\s+(?:photo|photograph|picture|pic|image|img|shot|snapshot|canvas|page)\b(?!\s+(?:around|round)\b)|\b(?:bigger|larger|smaller|wider|taller|higher)\s+(?:photo|photograph|picture|pic|image|img|shot|snapshot|canvas|page)\b|^(?:the\s+|this\s+|my\s+)?(?:photo|photograph|picture|pic|image|img|shot|snapshot|canvas|page)\s+(?:a\s+(?:bit|little)\s+)?(?:bigger|larger|smaller)\b/u;
const NON_FRAMING_LEAD =
  /^(?:add|insert|create|focus|highlight|select|mark|mask|cut out|chop|split|slice|divide)\b|\b(?:something|someone|anything|nothing)\b/u;

const FRAME_CONTAINERS = new Set(['frame', 'page', 'canvas', 'photo', 'photograph', 'picture', 'pic', 'image', 'img', 'shot', 'square', 'view']);
const MIDDLE_OF_NOUN = /\b(?:middle|cent(?:er|re))\s+of\s+(?:the\s+|this\s+|that\s+|my\s+|an?\s+)?([a-z][a-z0-9-]*)/gu;

const EXPLICIT_MARGIN_PCT =
  /(?:(\d+(?:\.\d+)?)\s*(?:%|percent)\s*(?:white\s+|even\s+|clean\s+)?(?:margins?|padding|space|room)|(?:margins?|padding)\s*(?:of|at|to)?\s*(\d+(?:\.\d+)?)\s*(?:%|percent))/u;
const EXPLICIT_FILL_PCT =
  /(?:fill|cover|take up|occupy|span)\s*(?:about\s+|around\s+|roughly\s+)?(\d+(?:\.\d+)?)\s*(?:%|percent)(?:\s*of\s*(?:the\s*)?(?:frame|page|canvas|photo|image|picture|shot|square))?/u;

const CENTER_CUE =
  /\b(?:re-?)?cent(?:er|re)(?:ed|ing|d)?\b|\b(?:in|into|to|at|towards?)\s+the\s+(?:dead\s+|exact\s+|very\s+)?(?:middle|cent(?:er|re))\b|\b(?:dead|right)\s+(?:middle|cent(?:er|re))\b|\b(?:even|equal|balanced|uniform|same|nice|clean|neat)\s+(?:white\s+)?(?:margins?|padding|spacing|space|room)\b|\bmargins?\s+(?:all\s+)?(?:around|round)\b|\b(?:fit|tighten|size|wrap|trim)\s+(?:the\s+)?(?:frame|page|canvas)\s+(?:around|round)\b|\bframe\s+(?:it|this|that|(?:the|my|this|that)\s+[a-z][a-z0-9-]*(?:\s+[a-z][a-z0-9-]*)?)\s+(?:nicely|cleanly|evenly|neatly|properly|better|well|tighter|tightly|closer|with\b|in\b)|\b(?:nicely|cleanly|evenly|properly)\s+framed\b|\beven(?:ly)?\s+(?:spaced|balanced|placed|positioned|aligned)\b/u;
const TIGHTER_CUE =
  /\b(?:tighter|tightly|closer(?:\s+(?:up|in))?|less\s+(?:empty\s+|white\s+)?(?:space|room|margin|margins|padding)|trim\s+(?:the\s+)?(?:empty|white|extra)\s+(?:space|room|margins?)|(?:much|way|a\s+lot)\s+(?:bigger|larger)|fill\s+(?:almost\s+all|most)\s+of)\b/u;
const LARGER_CUE =
  /\b(?:bigger|larger|enlarge|scale\s+up|size\s+up|bump\s+up|grow|fill(?:\s+more)?\s+(?:of\s+)?the\s+(?:frame|page|canvas|photo|image|picture|shot|square)|take\s+up\s+more(?:\s+of\s+the\s+(?:frame|page|canvas|photo|image|picture|shot|square)|\s+room|\s+space)?|occupy\s+more|(?:too|so)\s+small|not\s+(?:so|too)\s+small|zoom\s+in(?:\s+(?:a\s+bit|a\s+little|slightly|closer))?\s+on)\b/u;
const SMALLER_CUE =
  /\b(?:smaller|more\s+(?:white\s+|empty\s+|breathing\s+)?(?:space|room|margin|margins|padding)|breathing\s+room|extra\s+(?:space|room|margin|margins)|(?:pull|step|move)\s+(?:(?:it|this|that|the\s+[a-z][a-z0-9-]*)\s+)?back|(?:further|farther)\s+back|less\s+tight|looser)\b/u;
const MARGIN_OR_FRAME_CUE =
  /\b(?:frame|framing|page|margins?|padding|(?:white|empty|breathing)\s+(?:space|room)|fill(?:\s+more)?\s+(?:of\s+)?the|take\s+up\s+more|closer\s+(?:up|in))\b/u;
const EXPLICIT_SUBJECT_CUE =
  /\b(?:product|subject|item|object|piece|thing|goods)\b|\b(?:make|put|move|place|bring|get|set|have|enlarge|scale\s+up|size\s+up|zoom\s+in(?:\s+a\s+bit)?\s+on|around|round)\s+(?:the|my|this|that)\s+(?!frame\b|page\b|canvas\b|photo\b|photograph\b|picture\b|pic\b|image\b|img\b|shot\b|middle\b|cent(?:er|re)\b|margin\b|margins\b|space\b|room\b)[a-z][a-z0-9-]*/u;
const SQUARE_CUE = /\b(?:square|1\s*[:x×]\s*1|1\s+by\s+1)\b/u;
const BARE_CROP_LEAD = /^(?:square\s+)?crop\b/u;

const clampMargin = (value: number): number =>
  Math.max(PRODUCT_IN_FRAME_MIN_MARGIN, Math.min(PRODUCT_IN_FRAME_MAX_MARGIN, value));

function readExplicitMargin(text: string): number | null {
  const marginMatch = EXPLICIT_MARGIN_PCT.exec(text);
  if (marginMatch) {
    const pct = Number(marginMatch[1] ?? marginMatch[2]);
    if (Number.isFinite(pct) && pct > 0 && pct < 50) return clampMargin(pct / 100);
  }
  const fillMatch = EXPLICIT_FILL_PCT.exec(text);
  if (fillMatch) {
    const pct = Number(fillMatch[1]);
    if (Number.isFinite(pct) && pct > 10 && pct < 100) return clampMargin((1 - pct / 100) / 2);
  }
  return null;
}

function hasForeignMiddleContainer(text: string): boolean {
  MIDDLE_OF_NOUN.lastIndex = 0;
  for (let match = MIDDLE_OF_NOUN.exec(text); match !== null; match = MIDDLE_OF_NOUN.exec(text)) {
    if (!FRAME_CONTAINERS.has(match[1]!)) return true;
  }
  return false;
}

/**
 * Reads everyday ways to ask for the product centered and sized cleanly in its frame with an even margin.
 * Rejects whole-photo resizes, text/graphic/editor targets, sized export frames (handled by `productFramingIntent`),
 * off-center placement and compound edits.
 */
export function readProductInFrameWish(sentence: string, options?: ProductInFrameOptions): ProductInFrameWish | null {
  if (typeof sentence !== 'string' || sentence.length === 0 || sentence.length > MAX_WISH_LENGTH) return null;
  if (RAW_INFO_QUESTION.test(sentence) || CHECK_QUESTION.test(sentence) || NEGATED_WISH.test(sentence)) return null;
  const text = stripConversationalEdgesV1(sentence);
  if (!text || NEGATED_WISH.test(text)) return null;
  if (PIXEL_OR_UNIT_SIZE.test(text) || NON_SQUARE_RATIO.test(text) || OTHER_EDIT.test(text)
    || NON_PRODUCT_NOUN.test(text) || BORDER_COMMAND.test(text) || PHOTO_AS_TARGET.test(text)
    || NON_FRAMING_LEAD.test(text) || hasForeignMiddleContainer(text)) {
    return null;
  }
  // "right in the middle" means directly in the middle, not to the right side.
  const withoutRightInMiddle = text.replace(/\bright\s+(?:in|at|into|to)\s+the\s+(?:middle|cent(?:er|re))\b/gu, 'in the middle');
  if (OFF_CENTER_DIRECTION.test(withoutRightInMiddle)) return null;

  const explicitMargin = readExplicitMargin(text);
  const hasCenter = CENTER_CUE.test(text);
  const sizeCue: ProductInFrameWish['sizeCue'] =
    TIGHTER_CUE.test(text) ? 'tighter'
      : LARGER_CUE.test(text) ? 'larger'
        : SMALLER_CUE.test(text) ? 'smaller'
          : null;

  // Leave bare "crop to the product" / "square crop around the bottle" to the crop route unless centering or sizing is also asked.
  if (BARE_CROP_LEAD.test(text) && !hasCenter && explicitMargin === null && sizeCue !== 'larger') return null;

  if (explicitMargin === null && !hasCenter) {
    if (sizeCue === null) return null;
    const hasMarginOrFrame = MARGIN_OR_FRAME_CUE.test(text);
    const hasSubject = EXPLICIT_SUBJECT_CUE.test(text);
    if (sizeCue === 'smaller') {
      if (!hasMarginOrFrame) return null;
    } else if (!hasMarginOrFrame && !hasSubject && options?.hasBackgroundMask !== true) {
      return null;
    }
  }

  const margin = explicitMargin !== null
    ? explicitMargin
    : sizeCue === 'tighter'
      ? PRODUCT_IN_FRAME_TIGHT_MARGIN
      : sizeCue === 'smaller'
        ? PRODUCT_IN_FRAME_WIDE_MARGIN
        : PRODUCT_IN_FRAME_DEFAULT_MARGIN;
  const marginPermille = Math.round(margin * 1000);
  const normalizedMargin = marginPermille / 1000;
  return Object.freeze({
    kind: 'product-in-frame',
    margin: normalizedMargin,
    marginPermille,
    targetFill: Number((1 - 2 * normalizedMargin).toFixed(6)),
    square: SQUARE_CUE.test(text),
    sizeCue,
    explicitMargin: explicitMargin !== null,
  });
}

function parseBackdropColor(params: Readonly<Record<string, unknown>> | undefined): ProductMaskBackdrop {
  if (!params) return { transparent: false, rgb: null };
  if (params.transparent === true) return { transparent: true, rgb: null };
  if (typeof params.color === 'string') {
    const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/iu.exec(params.color.trim());
    if (hex) {
      return { transparent: false, rgb: [parseInt(hex[1]!, 16), parseInt(hex[2]!, 16), parseInt(hex[3]!, 16)] };
    }
  }
  const { r, g, b } = params;
  if (typeof r === 'number' && typeof g === 'number' && typeof b === 'number' && [r, g, b].every(Number.isFinite)) {
    const scale = Math.max(r, g, b) <= 1 ? 255 : 1;
    return { transparent: false, rgb: [Math.round(r * scale), Math.round(g * scale), Math.round(b * scale)] };
  }
  return { transparent: false, rgb: null };
}

function hasActiveMask(layer: ProductFrameLayer): boolean {
  return layer.visible && layer.hasMask && layer.maskEnabled !== false && (layer.maskProperties?.density ?? 1) > 0;
}

/**
 * Finds the mask already on the page that separates the product from its background, without drawing a new outline
 * or downloading anything. Prefers a kept background `color-fill` adjustment mask, then a masked photo raster layer.
 */
export function findProductMaskOnPage(page: ProductFramePage): ProductMaskSource | null {
  if (!(page.width > 0 && page.height > 0)) return null;
  let rasterFallback: ProductMaskSource | null = null;
  for (let index = page.layers.length - 1; index >= 0; index -= 1) {
    const layer = page.layers[index]!;
    if (!hasActiveMask(layer)) continue;
    const inverted = layer.maskProperties?.inverted === true;
    const backgroundFill = layer.type === 'adjustment'
      ? layer.effects?.find(effect => effect.enabled && effect.type === 'color-fill')
      : undefined;
    if (backgroundFill) {
      return Object.freeze({
        kind: 'background-fill',
        layerId: layer.id,
        layerName: layer.name,
        invertStoredMask: !inverted,
        invertEffectiveMask: true,
        offset: { x: 0, y: 0 },
        size: { w: page.width, h: page.height },
        backdrop: parseBackdropColor(backgroundFill.params),
      });
    }
    if (!rasterFallback && layer.type === 'raster' && !layer.text && !layer.vector) {
      rasterFallback = Object.freeze({
        kind: 'masked-photo',
        layerId: layer.id,
        layerName: layer.name,
        invertStoredMask: inverted,
        invertEffectiveMask: false,
        offset: { x: layer.offset?.x ?? 0, y: layer.offset?.y ?? 0 },
        size: { w: layer.size?.w ?? page.width, h: layer.size?.h ?? page.height },
        backdrop: { transparent: true, rgb: null },
      });
    }
  }
  return rasterFallback;
}

/** Converts 1-channel or 4-channel RGBA mask bytes from the page into normalized subject alpha in [0, 1]. */
export function subjectAlphaFromPageMask(sample: ProductMaskSample, invertForSubject: boolean): Float32Array | null {
  const count = sample.width * sample.height;
  if (!(sample.width > 0 && sample.height > 0) || !Number.isSafeInteger(count)) return null;
  const stride = sample.data.length === count ? 1 : sample.data.length === count * 4 ? 4 : 0;
  if (stride === 0) return null;
  const out = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const raw = sample.data[i * stride]!;
    const unit = raw > 1 ? raw / 255 : raw;
    const clamped = unit < 0 ? 0 : unit > 1 ? 1 : unit;
    out[i] = invertForSubject ? 1 - clamped : clamped;
  }
  return out;
}

/**
 * Continuous extent of the `alpha = 0.5` contour, matching `alphaExtent` in `src/lib/marketplace/layout.ts`
 * so product framing lands on the exact same sub-pixel coordinates as the project tools.
 */
export function subjectExtentFromAlpha(
  alpha: ArrayLike<number>,
  size: Readonly<{ width: number; height: number }>,
  threshold = 0.5,
): ProductFrameRect | null {
  const { width, height } = size;
  if (!(width > 0 && height > 0) || alpha.length < width * height) return null;
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= width || y >= height ? 0 : alpha[y * width + x]!);
  const crossing = (inside: number, outside: number): number => (inside === outside ? 0.5 : Math.min(0.5, (inside - threshold) / (inside - outside)));
  for (let y = 0; y < height; y += 1) {
    let first = -1, last = -1;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (alpha[row + x]! >= threshold) {
        if (first < 0) first = x;
        last = x;
      }
    }
    if (first < 0) continue;
    left = Math.min(left, first + 0.5 - crossing(at(first, y), at(first - 1, y)));
    right = Math.max(right, last + 0.5 + crossing(at(last, y), at(last + 1, y)));
  }
  if (left === Infinity) return null;
  for (let x = 0; x < width; x += 1) {
    let first = -1, last = -1;
    for (let y = 0; y < height; y += 1) {
      if (alpha[y * width + x]! >= threshold) {
        if (first < 0) first = y;
        last = y;
      }
    }
    if (first < 0) continue;
    top = Math.min(top, first + 0.5 - crossing(at(x, first), at(x, first - 1)));
    bottom = Math.max(bottom, last + 0.5 + crossing(at(x, last), at(x, last + 1)));
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function isBlankFullMask(alpha: Float32Array, width: number, height: number, extent: ProductFrameRect): boolean {
  if (extent.width < width - 0.5 || extent.height < height - 0.5) return false;
  return alpha[0]! >= 0.5 && alpha[width - 1]! >= 0.5 && alpha[(height - 1) * width]! >= 0.5 && alpha[height * width - 1]! >= 0.5;
}

/**
 * Fits the page around the product using the mask already on the page and the project tools' framing numbers
 * (default margin 7.5% -> 85% fill along the limiting axis). Returns a plain one-sentence refusal when no mask is present.
 */
export function planProductInFrame(input: Readonly<{
  page: ProductFramePage;
  wish: ProductInFrameWish;
  readMask: (source: ProductMaskSource) => ProductMaskSample | null;
}>): ProductInFrameResult {
  const missing = (): ProductInFrameMissingMask => Object.freeze({ kind: 'missing-mask', message: PRODUCT_IN_FRAME_MISSING_MASK_COPY });
  const maskSource = findProductMaskOnPage(input.page);
  if (!maskSource) return missing();
  const sample = input.readMask(maskSource);
  if (!sample) return missing();
  const invertForSubject = sample.effective ? maskSource.invertEffectiveMask : maskSource.invertStoredMask;
  const alpha = subjectAlphaFromPageMask(sample, invertForSubject);
  if (!alpha) return missing();
  const extent = subjectExtentFromAlpha(alpha, { width: sample.width, height: sample.height });
  if (!extent || isBlankFullMask(alpha, sample.width, sample.height, extent)) return missing();

  const sx = maskSource.size.w / sample.width;
  const sy = maskSource.size.h / sample.height;
  const x0 = Math.max(0, maskSource.offset.x + extent.x * sx);
  const y0 = Math.max(0, maskSource.offset.y + extent.y * sy);
  const x1 = Math.min(input.page.width, maskSource.offset.x + (extent.x + extent.width) * sx);
  const y1 = Math.min(input.page.height, maskSource.offset.y + (extent.y + extent.height) * sy);
  if (!(x1 > x0 && y1 > y0)) return missing();

  const subject: ProductFrameRect = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  let margin = input.wish.margin;
  if (!input.wish.explicitMargin && input.wish.sizeCue === 'larger') {
    const currentFill = Math.max(subject.width / input.page.width, subject.height / input.page.height);
    if (currentFill >= PRODUCT_IN_FRAME_DEFAULT_FILL - 0.01) {
      margin = PRODUCT_IN_FRAME_TIGHT_MARGIN;
    }
  }
  const marginPermille = Math.round(margin * 1000);
  const normalizedMargin = marginPermille / 1000;
  const targetFill = Number((1 - 2 * normalizedMargin).toFixed(6));

  const cropSide = Math.max(1, Math.round(Math.max(subject.width, subject.height) / targetFill));
  const canvas = input.wish.square
    ? { width: cropSide, height: cropSide }
    : { width: input.page.width, height: input.page.height };
  const scale = targetFill * Math.min(canvas.width / subject.width, canvas.height / subject.height);
  const centerX = subject.x + subject.width / 2;
  const centerY = subject.y + subject.height / 2;
  const translateX = canvas.width / 2 - scale * centerX;
  const translateY = canvas.height / 2 - scale * centerY;
  const placedBox = {
    left: scale * subject.x + translateX,
    top: scale * subject.y + translateY,
    right: scale * (subject.x + subject.width) + translateX,
    bottom: scale * (subject.y + subject.height) + translateY,
  };

  const cropWidth = input.wish.square ? cropSide : Math.max(1, Math.round(input.page.width / scale));
  const cropHeight = input.wish.square ? cropSide : Math.max(1, Math.round(input.page.height / scale));
  const cropX = Math.round(centerX - cropWidth / 2);
  const cropY = Math.round(centerY - cropHeight / 2);
  const pastEdges = cropX < 0 || cropY < 0 || cropX + cropWidth > input.page.width || cropY + cropHeight > input.page.height;
  const crop: ProductInFrameCrop = pastEdges
    ? { kind: 'crop', x: cropX, y: cropY, width: cropWidth, height: cropHeight, pastEdges: true }
    : { kind: 'crop', x: cropX, y: cropY, width: cropWidth, height: cropHeight };

  return Object.freeze({
    kind: 'planned',
    maskSource,
    subject,
    margin: normalizedMargin,
    marginPermille,
    targetFill,
    square: input.wish.square,
    crop,
    layout: { scale, translateX, translateY, canvas, placedBox, mode: 'centre' as const },
  });
}
