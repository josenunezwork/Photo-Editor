/**
 * SVG export of a whole vector+text deliverable (DT7).
 *
 * The shipped handoff is per LAYER — `layerCss` / `layerHtml` emit one box at a
 * time. A deliverable is a document, so this generalises it: one `<svg>` at the
 * deliverable's media size carrying the ground, every shape as real geometry,
 * and every text element as real `<text>` with per-run `<tspan>`s. A developer
 * handed this gets editable vectors and selectable copy, not a picture.
 *
 * ## Geometry comes from the shipped path builder, not from a second one
 *
 * Shapes are serialised from the same `VectorContent` that
 * `designShapeVectorContentV2` hands the rasteriser. A private SVG path builder
 * would be a second implementation of rounded rectangles and polygons, and the
 * failure mode of two implementations is an SVG that quietly disagrees with the
 * PNG beside it in the same package.
 *
 * ## Divergences are reported, never smoothed over
 *
 * SVG can draw a gradient; DT1's raster path currently cannot, and the compiler
 * records that as a substrate gap with a solid mean as the fallback. Rather than
 * choosing silently, this writer draws the REAL gradient — that is what a vector
 * handoff is for — and returns a `divergences` entry saying the raster deliverable
 * shows a flat colour instead. Both artifacts are then honest about each other.
 *
 * Images are refused unless the caller supplies bytes for them (`missing-image`):
 * an `<image>` with no href is a hole, and a placeholder rectangle would be a
 * picture of a missing photograph rather than a report of one.
 */
import type { VectorPath } from '@/model/VectorContent';
import { designShapeVectorContentV2 } from '@/lib/automation/studio/candidates/v2/shapeGeometryV2';
import type {
  DesignMaterializationPlanV2,
  DesignPlanColorV2,
  DesignPlanElementV2,
  DesignPlanFillV2,
  DesignPlanShapeElementV2,
  DesignPlanTextElementV2,
} from '@/lib/automation/studio/candidates/v2/compilerV2';

export const DELIVERY_SVG_V1 = 'delivery-svg-v1' as const;

export type DeliverySvgDivergenceIdV1 =
  | 'gradient-drawn-as-vector'
  | 'stroke-align-centred'
  | 'stroke-dash-solid'
  | 'treatment-omitted'
  | 'text-not-wrapped'
  | 'text-valign-top-anchored'
  | 'text-max-lines-not-clipped'
  | 'text-autofit-not-applied';

export const DELIVERY_SVG_DIVERGENCE_LEGEND_V1: Readonly<Record<DeliverySvgDivergenceIdV1, string>> = Object.freeze({
  'gradient-drawn-as-vector': 'the SVG draws the authored gradient; the raster deliverable shows the solid mean fallback',
  'stroke-align-centred': 'the authored stroke alignment is not expressible; both artifacts draw a centered stroke',
  'stroke-dash-solid': 'the authored dash pattern is not carried by the raster path; the SVG draws it and the raster does not',
  'treatment-omitted': 'a document-wide look treatment cannot be expressed in SVG and is not drawn here',
  'text-not-wrapped': 'the copy is written as one unwrapped line; the raster deliverable wraps it to the element box',
  'text-valign-top-anchored': 'the copy is top-anchored in its frame; the raster deliverable applies the authored vertical alignment',
  'text-max-lines-not-clipped': 'the copy is written in full; the raster deliverable clips it to the authored line limit',
  'text-autofit-not-applied': 'the copy is written at the authored size; the raster deliverable may shrink it to fit the box',
});

export interface DeliverySvgDivergenceV1 {
  readonly elementId: string | null;
  readonly id: DeliverySvgDivergenceIdV1;
}

export type DeliverySvgRefusalCodeV1 = 'missing-image' | 'empty-document';

export type DeliverySvgResultV1 =
  | Readonly<{
    readonly code: 'written';
    readonly svg: string;
    readonly divergences: readonly DeliverySvgDivergenceV1[];
  }>
  | Readonly<{ readonly code: DeliverySvgRefusalCodeV1; readonly elementId: string | null }>;

/** Image bytes as a `data:` URI, keyed by the element id that names the image. */
export type DeliverySvgImageSourceV1 = (elementId: string) => string | null;

function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeXmlAttribute(value: string): string {
  return escapeXmlText(value).replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

const SVG_HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const SVG_RGB_COLOR = /^rgba?\(\s*[+-]?(?:\d+\.?\d*|\.\d+)%?\s*,\s*[+-]?(?:\d+\.?\d*|\.\d+)%?\s*,\s*[+-]?(?:\d+\.?\d*|\.\d+)%?(?:\s*,\s*[+-]?(?:\d+\.?\d*|\.\d+)%?)?\s*\)$/i;
const SVG_HSL_COLOR = /^hsla?\(\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:deg|grad|rad|turn)?\s*,\s*[+-]?(?:\d+\.?\d*|\.\d+)%\s*,\s*[+-]?(?:\d+\.?\d*|\.\d+)%(?:\s*,\s*[+-]?(?:\d+\.?\d*|\.\d+)%?)?\s*\)$/i;
const SVG_COLOR_KEYWORD = /^[a-zA-Z]{3,20}$/;
const ALLOWED_SVG_BLEND_MODES = new Set<string>([
  'multiply', 'screen', 'overlay', 'darken', 'lighten',
  'color-dodge', 'color-burn', 'hard-light', 'soft-light',
  'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity',
  'plus-darker', 'plus-lighter',
]);

/** Encodes unsafe XML/CSS fragment delimiters while leaving `[A-Za-z0-9_.-]` IDs byte-identical. */
function safeSvgIdToken(value: string): string {
  return value.replace(/[^A-Za-z0-9_.-]/g, (ch) => `_x${ch.codePointAt(0)!.toString(16)}_`);
}

function safeSvgColor(value: string, fallback = '#000000'): string {
  const trimmed = value.trim();
  if (
    trimmed.length > 0
    && trimmed.length <= 128
    && !/[;{}<>\\/"'\u0000-\u001f\u007f]/.test(trimmed)
    && (SVG_HEX_COLOR.test(trimmed) || SVG_RGB_COLOR.test(trimmed) || SVG_HSL_COLOR.test(trimmed) || SVG_COLOR_KEYWORD.test(trimmed))
  ) {
    return trimmed;
  }
  return fallback;
}

/** Trim to four decimals, matching the PDF writer's resolution. */
function svgNumber(value: number): string {
  const rounded = Math.round(value * 10_000) / 10_000;
  return Number.isFinite(rounded) ? rounded.toString() : '0';
}

function alphaAttribute(color: DesignPlanColorV2): string {
  return color.alphaBp >= 10_000 ? '' : ` fill-opacity="${svgNumber(color.alphaBp / 10_000)}"`;
}

/**
 * A `VectorPath` as an SVG `d`. Cubic segments use the anchors' own handles, and
 * a missing handle degenerates to a straight line by using the endpoint itself as
 * the control point — the same reading the rasteriser gives an absent handle.
 */
export function vectorPathToSvgPathDataV1(path: VectorPath): string {
  const parts: string[] = [];
  for (const subpath of path.subpaths) {
    const anchors = subpath.anchors;
    if (anchors.length === 0) continue;
    const first = anchors[0]!;
    parts.push(`M ${svgNumber(first.x)} ${svgNumber(first.y)}`);
    const segments = subpath.closed ? anchors.length : anchors.length - 1;
    for (let index = 0; index < segments; index += 1) {
      const from = anchors[index]!;
      const to = anchors[(index + 1) % anchors.length]!;
      const c1 = from.hOut ?? { x: from.x, y: from.y };
      const c2 = to.hIn ?? { x: to.x, y: to.y };
      parts.push(
        `C ${svgNumber(c1.x)} ${svgNumber(c1.y)} ${svgNumber(c2.x)} ${svgNumber(c2.y)}`
        + ` ${svgNumber(to.x)} ${svgNumber(to.y)}`,
      );
    }
    if (subpath.closed) parts.push('Z');
  }
  return parts.join(' ');
}

function gradientDefinition(element: DesignPlanShapeElementV2, fill: DesignPlanFillV2): string | null {
  if (fill.kind !== 'gradient') return null;
  const id = escapeXmlAttribute(`grad-${safeSvgIdToken(element.id)}`);
  const fromColor = escapeXmlAttribute(safeSvgColor(fill.from.hex));
  const toColor = escapeXmlAttribute(safeSvgColor(fill.to.hex));
  const stops = `<stop offset="0" stop-color="${fromColor}" stop-opacity="${svgNumber(fill.from.alphaBp / 10_000)}"/>`
    + `<stop offset="1" stop-color="${toColor}" stop-opacity="${svgNumber(fill.to.alphaBp / 10_000)}"/>`;
  if (fill.gradient === 'radial') {
    return `<radialGradient id="${id}" cx="0.5" cy="0.5" r="0.5">${stops}</radialGradient>`;
  }
  // SVG's gradientTransform rotates about the unit square's origin, so the vector
  // is stated directly instead: the authored angle is measured clockwise from the
  // positive x axis, matching the compiler's `angleDeg`.
  const radians = ((fill.angleDeg ?? 0) * Math.PI) / 180;
  const dx = Math.cos(radians) / 2;
  const dy = Math.sin(radians) / 2;
  return `<linearGradient id="${id}" x1="${svgNumber(0.5 - dx)}" y1="${svgNumber(0.5 - dy)}"`
    + ` x2="${svgNumber(0.5 + dx)}" y2="${svgNumber(0.5 + dy)}">${stops}</linearGradient>`;
}

function shapeMarkup(
  element: DesignPlanShapeElementV2,
  divergences: DeliverySvgDivergenceV1[],
): Readonly<{ readonly defs: string | null; readonly body: string }> {
  const fill = element.fill;
  const paintHex = fill.kind === 'solid' ? fill.color.hex : fill.rendered.hex;
  const paintAlphaBp = fill.kind === 'solid' ? fill.color.alphaBp : fill.rendered.alphaBp;
  const content = designShapeVectorContentV2({
    id: element.id,
    geometry: element.geometry,
    sides: element.sides,
    width: element.frame.width,
    height: element.frame.height,
    radiusPx: element.radiusPx,
    fill: { color: paintHex, alpha: paintAlphaBp / 10_000 },
    stroke: element.stroke
      ? { color: element.stroke.color.hex, alpha: element.stroke.color.alphaBp / 10_000, widthPx: element.stroke.widthPx }
      : null,
  });
  const shape = content.shapes[0]!;
  const defs = gradientDefinition(element, fill);
  if (defs) divergences.push(Object.freeze({ elementId: element.id, id: 'gradient-drawn-as-vector' as const }));
  if (element.stroke && element.stroke.align !== 'center') {
    divergences.push(Object.freeze({ elementId: element.id, id: 'stroke-align-centred' as const }));
  }
  const dashArray = element.stroke && element.stroke.dash !== 'solid'
    ? element.stroke.dash === 'dashed'
      ? ` stroke-dasharray="${svgNumber(element.stroke.widthPx * 3)} ${svgNumber(element.stroke.widthPx * 2)}"`
      : ` stroke-dasharray="${svgNumber(element.stroke.widthPx)} ${svgNumber(element.stroke.widthPx * 2)}"`
    : '';
  if (dashArray) divergences.push(Object.freeze({ elementId: element.id, id: 'stroke-dash-solid' as const }));

  const gradId = escapeXmlAttribute(`grad-${safeSvgIdToken(element.id)}`);
  const fillAttribute = shape.fill.enabled
    ? defs
      ? ` fill="url(#${gradId})"`
      : ` fill="${escapeXmlAttribute(safeSvgColor(shape.fill.color))}"${shape.fill.alpha >= 1 ? '' : ` fill-opacity="${svgNumber(shape.fill.alpha)}"`}`
    : ' fill="none"';
  const strokeAttribute = shape.stroke.enabled
    ? ` stroke="${escapeXmlAttribute(safeSvgColor(shape.stroke.color))}" stroke-width="${svgNumber(shape.stroke.width)}"`
      + (shape.stroke.alpha >= 1 ? '' : ` stroke-opacity="${svgNumber(shape.stroke.alpha)}"`)
      + dashArray
    : '';
  const body = `<path d="${vectorPathToSvgPathDataV1(shape.path)}"${fillAttribute}${strokeAttribute}/>`;
  return Object.freeze({ defs, body });
}

/**
 * A text element as one `<text>` with a `<tspan>` per run.
 *
 * This writer emits ONE unwrapped line and anchors it at the top of the frame.
 * The raster deliverable does neither: `prepareV2` wraps to `boxWidthPx`, offsets
 * the painted stack by the authored `valign`, clips at `maxLines` and may shrink
 * an `auto-fit` box below the authored size. SVG could express all four, but only
 * by re-implementing the line breaker — a second text engine whose failure mode
 * is an SVG that silently disagrees with the PNG beside it in the same package.
 *
 * So the divergence is REPORTED rather than approximated. `textDivergences`
 * records exactly which of the four applies to each element, and a caller that
 * hands over both artifacts can say what differs instead of discovering it.
 * Approximating here would produce the one thing this module refuses: a handoff
 * that looks finished and is wrong in a way nobody wrote down.
 */
function textDivergences(
  element: DesignPlanTextElementV2,
  divergences: DeliverySvgDivergenceV1[],
): void {
  // Wrapping only matters where the raster actually has a box to wrap into.
  if (element.boxWidthPx !== null && element.wrap !== 'clip') {
    divergences.push(Object.freeze({ elementId: element.id, id: 'text-not-wrapped' as const }));
  }
  if (element.valign !== 'top') {
    divergences.push(Object.freeze({ elementId: element.id, id: 'text-valign-top-anchored' as const }));
  }
  if (element.maxLines !== null) {
    divergences.push(Object.freeze({ elementId: element.id, id: 'text-max-lines-not-clipped' as const }));
  }
  if (element.overflow === 'auto-fit') {
    divergences.push(Object.freeze({ elementId: element.id, id: 'text-autofit-not-applied' as const }));
  }
}

function textMarkup(element: DesignPlanTextElementV2): string {
  const anchor = element.align === 'center' ? 'middle' : element.align === 'right' ? 'end' : 'start';
  const x = element.align === 'center' ? element.frame.width / 2
    : element.align === 'right' ? element.frame.width : 0;
  const baseline = element.fontSizePx * element.lineHeight;
  const spans = element.runs.map((run) =>
    `<tspan fill="${escapeXmlAttribute(safeSvgColor(run.color))}" font-family="${escapeXmlAttribute(run.fontFamily)}"`
    + ` font-size="${svgNumber(run.fontSizePx)}" font-weight="${svgNumber(run.fontWeight)}"`
    + (run.italic ? ' font-style="italic"' : '')
    + (run.letterSpacingPx === 0 ? '' : ` letter-spacing="${svgNumber(run.letterSpacingPx)}"`)
    + `>${escapeXmlText(run.text)}</tspan>`).join('');
  return `<text x="${svgNumber(x)}" y="${svgNumber(baseline)}" text-anchor="${anchor}"`
    + ` xml:space="preserve">${spans}</text>`;
}

function elementGroup(element: DesignPlanElementV2, body: string): string {
  const frame = 'frame' in element ? element.frame : null;
  const transform = frame && (frame.x !== 0 || frame.y !== 0)
    ? ` transform="translate(${svgNumber(frame.x)} ${svgNumber(frame.y)})"` : '';
  const opacity = element.opacity >= 1 ? '' : ` opacity="${svgNumber(element.opacity)}"`;
  const blend = 'blend' in element && ALLOWED_SVG_BLEND_MODES.has(element.blend)
    ? ` style="mix-blend-mode:${element.blend}"` : '';
  return `<g id="${escapeXmlAttribute(element.id)}"${transform}${opacity}${blend}>${body}</g>`;
}

/**
 * Write one deliverable as SVG.
 *
 * The output is self-contained: no external stylesheet, no font file reference
 * beyond the family name the plan already resolved, and no script. Font families
 * are named, not embedded — a family the recipient does not have will substitute,
 * which is a real limitation and is why the tokens handoff ships the type scale
 * beside it.
 */
export function writeDeliverySvgV1(
  plan: DesignMaterializationPlanV2,
  images: DeliverySvgImageSourceV1,
): DeliverySvgResultV1 {
  if (plan.elements.length === 0) {
    return Object.freeze({ code: 'empty-document' as const, elementId: null });
  }
  const divergences: DeliverySvgDivergenceV1[] = [];
  const defs: string[] = [];
  const bodies: string[] = [];

  if (plan.background.kind === 'color') {
    bodies.push(
      `<rect x="0" y="0" width="${svgNumber(plan.canvasWidth)}" height="${svgNumber(plan.canvasHeight)}"`
      + ` fill="${escapeXmlAttribute(safeSvgColor(plan.background.color.hex))}"${alphaAttribute(plan.background.color)}/>`,
    );
  }

  for (const element of plan.elements) {
    if (element.kind === 'treatment') {
      divergences.push(Object.freeze({ elementId: element.id, id: 'treatment-omitted' as const }));
      continue;
    }
    if (element.kind === 'image') {
      const href = images(element.id);
      if (!href) return Object.freeze({ code: 'missing-image' as const, elementId: element.id });
      const clipId = escapeXmlAttribute(`clip-${safeSvgIdToken(element.id)}`);
      const clip = element.radiusPx > 0
        ? ` clip-path="url(#${clipId})"` : '';
      if (element.radiusPx > 0) {
        defs.push(
          `<clipPath id="${clipId}">`
          + `<rect x="0" y="0" width="${svgNumber(element.frame.width)}" height="${svgNumber(element.frame.height)}"`
          + ` rx="${svgNumber(element.radiusPx)}" ry="${svgNumber(element.radiusPx)}"/></clipPath>`,
        );
      }
      bodies.push(elementGroup(element,
        `<image href="${escapeXmlAttribute(href)}" x="0" y="0"`
        + ` width="${svgNumber(element.frame.width)}" height="${svgNumber(element.frame.height)}"`
        + ` preserveAspectRatio="${element.fit === 'cover' ? 'xMidYMid slice' : 'xMidYMid meet'}"${clip}/>`));
      continue;
    }
    if (element.kind === 'shape') {
      const markup = shapeMarkup(element, divergences);
      if (markup.defs) defs.push(markup.defs);
      bodies.push(elementGroup(element, markup.body));
      continue;
    }
    textDivergences(element, divergences);
    bodies.push(elementGroup(element, textMarkup(element)));
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${plan.canvasWidth.toString()}"`
    + ` height="${plan.canvasHeight.toString()}"`
    + ` viewBox="0 0 ${plan.canvasWidth.toString()} ${plan.canvasHeight.toString()}">`
    + (defs.length > 0 ? `<defs>${defs.join('')}</defs>` : '')
    + bodies.join('')
    + '</svg>';
  return Object.freeze({ code: 'written' as const, svg, divergences: Object.freeze(divergences) });
}
