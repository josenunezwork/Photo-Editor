import { readBackgroundReplacementRequestV1, readProductFramingRequestV1 } from '@/lib/automation/agent/creativePartner/regions/backgroundReplacement';
import { resolveBackgroundColourName } from '@/lib/selection/subjectBackgroundColours';
import type { Size } from '@/lib/marketplace/types';

type Background = NonNullable<ReturnType<typeof readBackgroundReplacementRequestV1>>;

export interface LocalFrameRequest {
  readonly frame: boolean;
  readonly square: boolean;
  readonly ratio: Size | null;
  readonly size: Size | null;
  readonly margin: number | null;
  readonly marginPixels: number | null;
  readonly background: Background | null;
}

const subject = '(?:(?:the |this )?(?:(?:whole|entire) )?(?:subject|product|item|object|photo|image)|it)';
const center = new RegExp(`^(?:reframe|frame|fit|cent(?:er|re)) ${subject}(?: (?:in|on) the (?:frame|canvas))?$`, 'iu');
const dimensions = '(\\d{1,9})\\s*[×x]\\s*(\\d{1,9})(?:\\s*(?:px|pixels?))?';
const sizeClause = new RegExp(`^(?:(?:resize|crop|reframe|frame|fit|make|set|output|give)\\s+(?:${subject}\\s+|(?:the )?(?:frame|canvas)\\s+)?(?:(?:to|at|into)\\s+)?(?:a\\s+)?)?${dimensions}(?:\\s+(?:square|frame|canvas|portrait|landscape)(?: crop)?)?$`, 'iu');
const squareClause = new RegExp(`^(?:make|frame|fit|pad|reframe) (?:${subject} )?(?:(?:to|into|in) )?(?:a )?(?:square|1\\s*:\\s*1)(?: (?:frame|canvas))?$`, 'iu');
const ratioClause = new RegExp(`^(?:make|frame|fit|pad|reframe) (?:${subject} )?(?:(?:to|into|in) )?(?:a )?(\\d{1,3})\\s*:\\s*(\\d{1,3})(?: (portrait|landscape|frame|canvas))?$`, 'iu');
const extendSquare = /^(?:extend|pad|expand) (?:the )?(?:background|backdrop) to fill (?:a )?square(?: (?:frame|canvas))?$/iu;
const marginClause = /^(?:(?:with|add|leave|give it) )?(?:about )?(\d+(?:\.\d+)?)\s*(%|px|pixels?)(?:\s+(?:of\s+)?(?:even |equal |balanced )?(?:padding|margins?))?(?:\s+(?:on|at)\s+(?:each|both)\s+(?:side|end)s?(?:\s+of\s+(?:its|the)\s+longest\s+(?:side|axis|dimension))?)?$/iu;
const protectedSubject = /^(?:keep|preserve|retain|leave) (?:the )?(?:original |existing |same |product(?:'s)? |subject(?:'s)? )?(?:proportions|perspective|finish|hardware|details?|aspect ratio)(?:,?\s+(?:and\s+)?(?:proportions|perspective|finish|hardware|details?|aspect ratio))*(?: (?:unchanged|intact|as is))?$/iu;

const wholePhoto = '(?:(?:the|this) (?:photo|image|picture)|it)';
const resizeVerb = `(?:resize|scale)(?: ${wholePhoto})?`;
const preserveRatio = /(?:[.,;]?\s+(?:(?:while )?(?:preserving|keeping|maintaining)|(?:and )?(?:preserve|keep|maintain))\s+(?:the )?(?:(?:original|existing|same) )?(?:aspect ratio|proportions)(?: unchanged)?|\s+without (?:changing|altering) (?:the )?(?:aspect ratio|proportions))$/iu;
const exactResize = new RegExp(`^${resizeVerb} to ${dimensions}$`, 'iu');
const longEdge = 'long(?:est)? (?:edge|side)';
const length = '(\\d{1,9})(?:\\s*(?:px|pixels?))?';
const longEdgeResize = new RegExp(`^${resizeVerb} (?:(?:so (?:that )?the ${longEdge} is|(?:the )?${longEdge} to|to (?:a )?${longEdge} of) ${length}|to ${length} (?:on the )?${longEdge})$`, 'iu');
const fitResize = new RegExp(`^(?:fit(?: ${wholePhoto})? within|${resizeVerb} to fit within) ${dimensions}$`, 'iu');

type LocalResizeRequest =
  | Readonly<{ kind: 'exact' | 'fit'; size: Size }>
  | Readonly<{ kind: 'long-edge'; length: number }>;

/** Read only standalone size requests. Placement, margins and background stay on the framing route. */
export function readLocalResizeRequest(goal: string): LocalResizeRequest | null {
  const text = goal.trim().replace(/^please[,\s]+/iu, '').replace(/[.!?]+$/u, '').replace(/\s+/gu, ' ');
  const size = text.replace(preserveRatio, '');
  const exact = exactResize.exec(size);
  if (exact) return { kind: 'exact', size: { width: Number(exact[1]), height: Number(exact[2]) } };
  const fit = size !== text ? fitResize.exec(size) : null;
  if (fit) return { kind: 'fit', size: { width: Number(fit[1]), height: Number(fit[2]) } };
  const long = longEdgeResize.exec(size);
  return long ? { kind: 'long-edge', length: Number(long[1] ?? long[2]) } : null;
}

/** Anchor an exact request on its longer native axis. Derived axes round to the nearest pixel. */
export function localResizeDimensions(request: LocalResizeRequest, native: Size): Size | null {
  const wide = native.width >= native.height;
  const longer = wide ? native.width : native.height;
  const scale = request.kind === 'long-edge' ? request.length / longer
    : request.kind === 'fit' ? Math.min(1, request.size.width / native.width, request.size.height / native.height)
      : (wide ? request.size.width : request.size.height) / longer;
  if (scale <= 0 || scale >= 1) return null;
  const output = { width: Math.max(1, Math.round(native.width * scale)), height: Math.max(1, Math.round(native.height * scale)) };
  return request.kind !== 'exact' || (output.width === request.size.width && output.height === request.size.height) ? output : null;
}

/** Every clause must map directly to a deterministic local framing or background action. */
export function readLocalFrameRequest(goal: string): LocalFrameRequest | null {
  if (readLocalResizeRequest(goal)) return null;
  const clauses = goal.trim().split(/[.!?;]+(?=\s|$)|\n+|,\s*(?=(?:and |then |with |keep |preserve |retain |cent(?:er|re) ))|\s+(?:and|then|then also)\s+(?=(?:make|set|put|place|change|replace|swap|crop|resize|reframe|frame|fit|cent(?:er|re)|add|keep|preserve|retain|leave)\s)/iu);
  let frame = false, square = false;
  let size: Size | null = null, background: Background | null = null;
  let ratio: Size | null = null;
  let margin: number | null = null, marginPixels: number | null = null;
  for (const part of clauses) {
    let clause = part.trim().replace(/^(?:(?:please|and|then)[, ]+)+/iu, '');
    if (!clause || protectedSubject.test(clause)) continue;
    const marginSuffix = /\s+with\s+(?=(?:about\s+)?\d+(?:\.\d+)?\s*(?:%|px|pixels?)\b|\d+\s*%)/iu.exec(clause);
    if (marginSuffix) {
      const value = marginClause.exec(clause.slice(marginSuffix.index).trim());
      if (!value || margin !== null || marginPixels !== null) return null;
      if (value[2] === '%') margin = Number(value[1]) / 100;
      else marginPixels = Number(value[1]);
      frame = true;
      clause = clause.slice(0, marginSuffix.index);
    }
    const directBackground = readBackgroundReplacementRequestV1(clause);
    const onColor = /\s+on\s+(?:an?\s+)?((?:(?:solid|plain|pure|opaque|clean)\s+)*[a-z][a-z -]*?)(?:\s+(?:background|backdrop))?$/iu.exec(clause);
    const color = directBackground ?? (onColor && resolveBackgroundColourName(onColor[1]!.toLowerCase()));
    if (color) {
      if (background !== null) return null;
      background = color;
      if (directBackground) continue;
      clause = clause.slice(0, onColor!.index);
    }
    const explicitSize = sizeClause.exec(clause);
    if (explicitSize) {
      if (size) return null;
      size = { width: Number(explicitSize[1]), height: Number(explicitSize[2]) };
      square ||= /\bsquare$/iu.test(clause);
      frame = true;
      continue;
    }
    const explicitMargin = marginClause.exec(clause);
    if (explicitMargin) {
      if (margin !== null || marginPixels !== null) return null;
      if (explicitMargin[2] === '%') margin = Number(explicitMargin[1]) / 100;
      else marginPixels = Number(explicitMargin[1]);
      frame = true;
      continue;
    }
    const aspect = ratioClause.exec(clause);
    if (aspect && !squareClause.test(clause)) {
      if (ratio) return null;
      ratio = { width: Number(aspect[1]), height: Number(aspect[2]) };
      if (!ratio.width || !ratio.height || (aspect[3]?.toLowerCase() === 'portrait' && ratio.width >= ratio.height)
        || (aspect[3]?.toLowerCase() === 'landscape' && ratio.width <= ratio.height)) return null;
      frame = true;
      continue;
    }
    const framing = readProductFramingRequestV1(clause);
    if (framing || center.test(clause) || squareClause.test(clause) || extendSquare.test(clause)) {
      frame = true;
      square ||= framing?.square === 1 || squareClause.test(clause) || extendSquare.test(clause);
      if (framing && /\d\s*%/u.test(clause)) margin ??= framing.marginPermille / 1000;
      continue;
    }
    return null;
  }
  if ((!frame && !background)
    || (ratio && (square || (size && size.width * ratio.height !== size.height * ratio.width)))
    || (size && (size.width < 1 || size.height < 1 || square && size.width !== size.height))
    || (margin !== null && (margin < 0 || margin >= 0.5)) || (marginPixels !== null && !Number.isFinite(marginPixels))) return null;
  return { frame, square, size, ratio, margin, marginPixels, background };
}
