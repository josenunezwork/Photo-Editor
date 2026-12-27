import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';

interface Size { readonly width: number; readonly height: number }

export const dimensions = '(\\d{1,9})\\s*[×x]\\s*(\\d{1,9})(?:\\s*(?:px|pixels?))?';
const wholePhoto = '(?:(?:the|this) (?:photo|image|picture)|it|this)';
const resizeVerb = `(?:resize|scale)(?: ${wholePhoto})?`;
const preserveRatio = /(?:[.,;]?\s+(?:(?:while )?(?:preserving|keeping|maintaining)|(?:and )?(?:preserve|keep|maintain))\s+(?:the )?(?:(?:original|existing|same) )?(?:aspect ratio|proportions)(?: unchanged)?|\s+without (?:changing|altering) (?:the )?(?:aspect ratio|proportions))$/iu;
const exactResize = new RegExp(`^${resizeVerb} to ${dimensions}$`, 'iu');
const longEdge = 'long(?:est)? (?:edge|side)';
const length = '(\\d{1,9})(?:\\s*(?:px|pixels?))?';
const longEdgeResize = new RegExp(`^${resizeVerb} (?:(?:so (?:that )?the ${longEdge} is|(?:the )?${longEdge} to|to (?:a )?${longEdge} of) ${length}|to ${length} (?:on the )?${longEdge})$`, 'iu');
const fitResize = new RegExp(`^(?:fit(?: ${wholePhoto})? within|${resizeVerb} to fit within) ${dimensions}$`, 'iu');

// One named side, or a share of the current size. The verb takes only the whole photo, so a named part stays
// with the planner. "by" takes only half: "reduce by 25%" or "by a quarter" means 75%.
const shrinkVerb = `(?:(?:resize|scale|shrink|downsize|reduce)(?: ${wholePhoto})?|make ${wholePhoto})`;
const sideResize = new RegExp(`^${shrinkVerb} (?:(?:to |so (?:that )?)?(?:a |the )?(width|height)(?: (?:is|of|to))? ${length}|(?:to )?${length} (wide|across|tall|high|in (?:width|height)))$`, 'iu');
const fractions: Readonly<Record<string, number>> = { half: 1 / 2, third: 1 / 3, quarter: 1 / 4, fourth: 1 / 4 };
const fraction = '(?:(?:a|one) )?(half|third|quarter|fourth)';
const ofSize = '(?: (?:(?:of )?(?:the|its) )?(?:(?:original|current) )?size| size)?';
const shareResize = new RegExp(`^${shrinkVerb} (?:(?:to )?(\\d{1,2}(?:\\.\\d+)?)\\s*(?:%|percent|per cent)${ofSize}|(?:(?:to )?${fraction}|by (half))${ofSize})$`, 'iu');

type LocalResizeRequest =
  | Readonly<{ kind: 'exact' | 'fit'; size: Size }>
  | Readonly<{ kind: 'long-edge' | 'width' | 'height'; length: number }>
  | Readonly<{ kind: 'scale'; factor: number }>;

/** Read only standalone size requests. Placement, margins and background stay on the framing route. */
export function readLocalResizeRequest(goal: string): LocalResizeRequest | null {
  const text = stripConversationalEdgesV1(goal);
  const size = text.replace(preserveRatio, '');
  const exact = exactResize.exec(size);
  if (exact) return { kind: 'exact', size: { width: Number(exact[1]), height: Number(exact[2]) } };
  // Fitting inside a box keeps the ratio by definition; "fit the product within" stays on the framing route.
  const fit = fitResize.exec(size);
  if (fit) return { kind: 'fit', size: { width: Number(fit[1]), height: Number(fit[2]) } };
  const long = longEdgeResize.exec(size);
  if (long) return { kind: 'long-edge', length: Number(long[1] ?? long[2]) };
  const side = sideResize.exec(size);
  if (side) {
    const word = (side[1] ?? side[4]!).toLowerCase();
    return { kind: /width|wide|across/u.test(word) ? 'width' : 'height', length: Number(side[2] ?? side[3]) };
  }
  const share = shareResize.exec(size);
  if (!share) return null;
  const factor = share[1] !== undefined ? Number(share[1]) / 100 : fractions[(share[2] ?? share[3]!).toLowerCase()]!;
  return factor > 0 ? { kind: 'scale', factor } : null;
}

/** Anchor an exact request on its longer native axis. Derived axes round to the nearest pixel. */
export function localResizeDimensions(request: LocalResizeRequest, native: Size): Size | null {
  const wide = native.width >= native.height;
  const longer = wide ? native.width : native.height;
  const scale = request.kind === 'scale' ? request.factor
    : 'length' in request ? request.length / (request.kind === 'width' ? native.width : request.kind === 'height' ? native.height : longer)
    : request.kind === 'fit' ? Math.min(1, request.size.width / native.width, request.size.height / native.height)
      : (wide ? request.size.width : request.size.height) / longer;
  if (scale <= 0 || scale >= 1) return null;
  const output = { width: Math.max(1, Math.round(native.width * scale)), height: Math.max(1, Math.round(native.height * scale)) };
  return request.kind !== 'exact' || (output.width === request.size.width && output.height === request.size.height) ? output : null;
}
