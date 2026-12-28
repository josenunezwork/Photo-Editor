import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationV1, CreativeAssignmentScopeV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { COLOR_RANGES, type ColorRange } from '@/lib/automation/agent/creativePartner/colorRanges';
import { keptColorOfV1 } from '@/lib/automation/agent/creativePartner/colorTreatments';
import { describeColorFillLabelV1 } from '@/lib/automation/agent/creativePartner/regions/backgroundReplacement';
import { signedPercentText } from '@/lib/shell/copyFormat';
import { ASK_DRAFT_PARTS_COPY as COPY } from './askDraftPartsCopy';
import { askOperationChangesNothing } from './useAskKeep';

/** One unkept change derived from the draft graph, in request order. */
export interface AskDraftPart {
  readonly key: string;
  readonly name: string;
  readonly instanceId: string;
  readonly kind: CreativeAssignmentOperationV1['kind'];
}

/** Small negative contrast headroom without an explicit "less contrast" step (-50 permille or more). */
const CONTRAST_HELPER_CEILING_PERMILLE = 50;

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function scopeKey(scope: CreativeAssignmentScopeV1): string {
  return scope.kind === 'whole-photo' ? 'whole-photo' : `region:${scope.regionId}`;
}

function namedPercent(label: string, permille: number): string {
  const percent = Math.round(permille / 10);
  return percent === 0 ? label : COPY.withAmount(label, signedPercentText(percent));
}

function capitalise(text: string): string {
  return text.length > 0 ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/**
 * Computes the strongest colour adjustment per scope so subordinate highlight-headroom light helpers
 * (`brightnessPermille` / `contrastPermille` paired with a warmer or more vivid photo) fold into their
 * parent rather than appearing as separate parts on the bar.
 */
function colourStrengthByScope(operations: readonly CreativeAssignmentOperationV1[]): ReadonlyMap<string, number> {
  const strength = new Map<string, number>();
  for (const op of operations) {
    let mag = 0;
    if (op.kind === 'temperature') mag = Math.max(Math.abs(num(op.temperaturePermille)), Math.abs(num(op.tintPermille)));
    else if (op.kind === 'vibrance' && num(op.saturationPermille) > -950) mag = Math.max(Math.abs(num(op.vibrancePermille)), Math.abs(num(op.saturationPermille)));
    if (mag <= 0) continue;
    const key = scopeKey(op.scope);
    strength.set(key, Math.max(strength.get(key) ?? 0, mag));
  }
  return strength;
}

function isBrightnessHelper(brightnessPermille: number, contrastPermille: number, colourStrength: number): boolean {
  if (brightnessPermille >= 0) return false;
  if (colourStrength > 0 && Math.abs(brightnessPermille) <= colourStrength) return true;
  // Safe contrast on bright photos can pre-pull brightness slightly to avoid clipping highlights.
  return contrastPermille > 0 && Math.abs(brightnessPermille) * 2 <= contrastPermille;
}

function isContrastHelper(brightnessPermille: number, contrastPermille: number, colourStrength: number): boolean {
  if (contrastPermille >= 0 || colourStrength <= 0 || Math.abs(contrastPermille) > colourStrength) return false;
  return brightnessPermille < 0 ? Math.abs(contrastPermille) <= Math.abs(brightnessPermille) : Math.abs(contrastPermille) < CONTRAST_HELPER_CEILING_PERMILLE;
}

function describeCurve(op: Extract<CreativeAssignmentOperationV1, { kind: 'curves' }>): string | null {
  const bl = num(op.blackPermille), t = num(op.toePermille), m = num(op.midPermille), s = num(op.shoulderPermille), w = num(op.whitePermille);
  const maxKnot = Math.max(Math.abs(bl), Math.abs(t), Math.abs(m), Math.abs(s), Math.abs(w));
  if (maxKnot === 0) return null;
  const sCurve = s - t;
  const shadowSum = bl + t;
  const highlightSum = s + w;
  if (bl >= 25 && w <= -15) return COPY.matteFade;
  if (sCurve >= 28 || (t <= -20 && (m >= 12 || s >= -8))) return COPY.moreContrast;
  if (sCurve <= -28) return COPY.lessContrast;
  if (Math.abs(shadowSum) >= Math.abs(m) && Math.abs(shadowSum) >= Math.abs(highlightSum)) {
    return shadowSum > 0 ? COPY.liftedShadows : COPY.deeperShadows;
  }
  if (Math.abs(m) >= Math.abs(highlightSum)) return m > 0 ? COPY.brighterMidtones : COPY.darkerMidtones;
  return highlightSum > 0 ? COPY.brighterHighlights : COPY.softenedHighlights;
}

function describeColorRange(op: Extract<CreativeAssignmentOperationV1, { kind: 'color-range' }>): string | null {
  const kept = keptColorOfV1(op);
  if (kept) return COPY.onlyColor(kept.slice(0, -1));
  let bestRange: ColorRange | null = null;
  let bestMag = 0;
  for (const range of COLOR_RANGES) {
    const mag = Math.max(
      Math.abs(num(op[`${range}HuePermille`])),
      Math.abs(num(op[`${range}SaturationPermille`])),
      Math.abs(num(op[`${range}LightnessPermille`])),
    );
    if (mag > bestMag) {
      bestMag = mag;
      bestRange = range;
    }
  }
  return bestRange && bestMag > 0 ? COPY.adjustedRange(bestRange) : null;
}

/**
 * Turns a draft graph into the ordered list of unkept changes the result bar names: request order is preserved,
 * no-op operations left at zero by an earlier undo are skipped, and subordinate light helpers paired with a colour
 * change fold into their parent so they never show as a part of their own.
 */
export function askDraftParts(graph: CreativeAssignmentGraphV1 | null | undefined): readonly AskDraftPart[] {
  if (!graph || !Array.isArray(graph.operations) || graph.operations.length === 0) return [];
  const regions = Array.isArray(graph.regions) ? graph.regions : [];
  const activeOps = graph.operations.filter(op => !askOperationChangesNothing(op));
  if (activeOps.length === 0) return [];

  const colourByScope = colourStrengthByScope(activeOps);
  // A local-match region that brightens and desaturates together is one "Whitened background" edit.
  const whitenedRegionIds = new Set<string>();
  for (const region of regions) {
    if (region.provenance !== 'local-match') continue;
    const hasBrighten = activeOps.some(op => op.scope.kind === 'region' && op.scope.regionId === region.regionId && op.kind === 'exposure' && num(op.exposureMilliEv) > 0);
    const hasDesat = activeOps.some(op => op.scope.kind === 'region' && op.scope.regionId === region.regionId && op.kind === 'vibrance' && num(op.saturationPermille) < 0);
    if (hasBrighten && hasDesat) whitenedRegionIds.add(region.regionId);
  }
  const emittedWhitened = new Set<string>();
  const parts: AskDraftPart[] = [];
  let opIndex = 0;
  const push = (op: CreativeAssignmentOperationV1, name: string, suffix?: string) => {
    const id = op.instanceId || `${op.kind}-${String(opIndex)}`;
    parts.push({ key: suffix ? `${id}:${suffix}` : id, name, instanceId: id, kind: op.kind });
  };

  for (const op of activeOps) {
    opIndex += 1;
    const regional = op.scope.kind === 'region';
    if (regional && whitenedRegionIds.has(op.scope.regionId) && (op.kind === 'exposure' || op.kind === 'vibrance')) {
      if (!emittedWhitened.has(op.scope.regionId)) {
        emittedWhitened.add(op.scope.regionId);
        push(op, COPY.whitenedBackground);
      }
      continue;
    }
    const region = regional ? regions.find(item => item.regionId === op.scope.regionId) : undefined;
    const localRegion = region?.provenance === 'local-match';

    switch (op.kind) {
      case 'temperature': {
        const temp = num(op.temperaturePermille);
        const tint = num(op.tintPermille);
        if (temp !== 0) push(op, namedPercent(temp > 0 ? COPY.warmer : COPY.cooler, temp), tint !== 0 ? 'temperature' : undefined);
        if (tint !== 0) push(op, namedPercent(tint > 0 ? COPY.magenta : COPY.greener, tint), temp !== 0 ? 'tint' : undefined);
        break;
      }
      case 'brightness-contrast': {
        const b = num(op.brightnessPermille);
        const c = num(op.contrastPermille);
        const colour = colourByScope.get(scopeKey(op.scope)) ?? 0;
        const showBrightness = b !== 0 && !isBrightnessHelper(b, c, colour);
        // A small contrast pull beside a much larger brightening is that brightening's highlight headroom, one change.
        const brighteningHeadroom = showBrightness && b > 0 && c < 0 && -c < CONTRAST_HELPER_CEILING_PERMILLE && -c * 4 <= b;
        const showContrast = c !== 0 && !isContrastHelper(b, c, colour) && !brighteningHeadroom;
        if (showBrightness) push(op, namedPercent(b > 0 ? COPY.brighter : COPY.darker, b), showContrast ? 'brightness' : undefined);
        if (showContrast) push(op, namedPercent(COPY.contrast, c), showBrightness ? 'contrast' : undefined);
        break;
      }
      case 'vibrance': {
        const vib = num(op.vibrancePermille);
        const sat = num(op.saturationPermille);
        if (sat <= -950) {
          push(op, COPY.blackAndWhite);
        } else if (vib !== 0 && sat !== 0 && Math.sign(vib) === Math.sign(sat)) {
          const stronger = Math.abs(vib) >= Math.abs(sat) ? vib : sat;
          push(op, namedPercent(stronger > 0 ? COPY.moreVivid : COPY.lessVivid, stronger));
        } else {
          if (vib !== 0) push(op, namedPercent(vib > 0 ? COPY.moreVivid : COPY.lessVivid, vib), sat !== 0 ? 'vibrance' : undefined);
          if (sat !== 0) push(op, namedPercent(sat > 0 ? COPY.moreSaturated : COPY.lessSaturated, sat), vib !== 0 ? 'saturation' : undefined);
        }
        break;
      }
      case 'exposure': {
        const ev = num(op.exposureMilliEv);
        if (ev !== 0) push(op, ev > 0 ? COPY.brighter : COPY.darker);
        break;
      }
      case 'vignette': {
        const vig = num(op.vignettePermille);
        if (vig !== 0) push(op, vig > 0 ? COPY.whiteVignette : COPY.vignette);
        break;
      }
      case 'clarity': {
        const amt = num(op.amountPermille);
        if (amt !== 0) push(op, namedPercent(amt > 0 ? COPY.clarity : COPY.softer, amt));
        break;
      }
      case 'shadows-highlights': {
        const sh = num(op.shadowsPermille);
        const hi = num(op.highlightsPermille);
        if (sh !== 0) push(op, namedPercent(COPY.shadows, sh), hi !== 0 ? 'shadows' : undefined);
        if (hi !== 0) push(op, namedPercent(COPY.highlights, hi), sh !== 0 ? 'highlights' : undefined);
        break;
      }
      case 'curves': {
        const label = describeCurve(op);
        if (label) push(op, label);
        break;
      }
      case 'gaussian-blur':
        if (num(op.stdDevMilliPixels) > 0) push(op, regional && localRegion ? COPY.blurredBackground : COPY.blurred);
        break;
      case 'sharpen':
        if (num(op.scalePermille) > 0) push(op, COPY.sharper);
        break;
      case 'denoise':
        if (num(op.denoisePermille) > 0) push(op, COPY.reducedNoise);
        break;
      case 'film-grain':
        if (num(op.grainPermille) > 0) push(op, COPY.filmGrain);
        break;
      case 'sepia':
        if (num(op.sepiaPermille) > 0) push(op, COPY.sepia);
        break;
      case 'glow':
        if (num(op.glowPermille) > 0) push(op, COPY.glow);
        break;
      case 'invert':
        if (op.enabled !== false) push(op, COPY.inverted);
        break;
      case 'crop':
        if (num(op.leftPixels) > 0 || num(op.topPixels) > 0 || num(op.rightPixels) > 0 || num(op.bottomPixels) > 0 || num(op.aspectWidth) > 0 || num(op.outputSquarePixels) > 0) {
          push(op, !op.outputHeightPixels ? COPY.cropped : num(op.aspectWidth) > 0 ? COPY.croppedAndResized : COPY.resized);
        }
        break;
      case 'straighten':
        if (num(op.angleMillidegrees) !== 0 || num(op.tipMillidegrees) !== 0) push(op, COPY.straightened);
        break;
      case 'frame-subject':
        push(op, op.square === 1 ? COPY.extendedSquare : COPY.centred);
        break;
      case 'floor-shadow':
        if (num(op.strengthPermille) > 0) push(op, COPY.floorShadow);
        break;
      case 'mark-removal':
        if (num(op.retouchPermille) > 0) push(op, COPY.removedMark);
        break;
      case 'color-fill':
        if (num(op.opacityPermille) > 0) {
          const fill = capitalise(describeColorFillLabelV1(num(op.redByte), num(op.greenByte), num(op.blueByte), num(op.transparentPermille)).toLowerCase());
          push(op, COPY.backgroundFill(fill));
        }
        break;
      case 'pixelate':
        if (num(op.blockPixels) > 0) push(op, COPY.pixelated);
        break;
      case 'layer-from-area':
        push(op, op.cut === 1 ? COPY.liftedToLayer : COPY.duplicatedArea);
        break;
      case 'split-tone':
        if (num(op.splitTonePermille) !== 0) push(op, COPY.splitToning);
        break;
      case 'recolor':
        if (num(op.amountPermille) > 0) {
          const fill = describeColorFillLabelV1(num(op.redByte), num(op.greenByte), num(op.blueByte), 0).toLowerCase();
          push(op, COPY.recoloured(fill));
        }
        break;
      case 'color-range': {
        const label = describeColorRange(op);
        if (label) push(op, label);
        break;
      }
    }
  }
  return parts;
}

/** What a person calls each kind of change when they ask to undo it. A kind that is absent has no such words. */
const CHANGE_WORDS: Readonly<Partial<Record<CreativeAssignmentOperationV1['kind'], readonly string[]>>> = {
  exposure: ['brightness'],
  'brightness-contrast': ['brightness', 'contrast'],
  temperature: ['temperature', 'magenta tint', 'green tint'],
  vibrance: ['vibrance', 'saturation'],
  'shadows-highlights': ['shadows', 'highlights'],
  clarity: ['clarity'],
  'gaussian-blur': ['blur'],
  sharpen: ['sharpness'],
  'film-grain': ['grain'],
  vignette: ['vignette'],
  sepia: ['sepia'],
  glow: ['glow'],
};

/** Where a part's change sits and which control makes it: the same words can name one change on the photo and one on an area. */
function partSlot(graph: CreativeAssignmentGraphV1, part: AskDraftPart): string {
  const op = graph.operations.find(item => item.instanceId === part.instanceId);
  return `${op ? scopeKey(op.scope) : part.instanceId}:${part.kind}`;
}
/** Every part's own identity without the instance id, which a removal may renumber. */
const partIds = (graph: CreativeAssignmentGraphV1, parts: readonly AskDraftPart[]): string =>
  parts.map(part => `${partSlot(graph, part)}:${part.name}`).sort().join('\n');

/** Every value the graph sets, by control, leaving out changes that do nothing. */
function activeValues(graph: CreativeAssignmentGraphV1): ReadonlyMap<string, string> {
  const values = new Map<string, string>();
  for (const { instanceId: _instanceId, scope, kind, ...fields } of graph.operations.filter(op => !askOperationChangesNothing(op))) {
    for (const [field, value] of Object.entries(fields)) if (value !== 0) values.set(`${scopeKey(scope)}:${kind}:${field}`, String(value));
  }
  return values;
}

/**
 * The words that take `parts[index]` out of the draft and leave every other part exactly as it is, or null when no words
 * do. `preview` reads words without running them, so the answer is what sending them would leave.
 */
export function askDraftPartRemovalWords(graph: CreativeAssignmentGraphV1 | null, parts: readonly AskDraftPart[], index: number,
  preview: (words: string) => CreativeAssignmentGraphV1 | null): string | null {
  const part = parts[index];
  if (!graph || !part) return null;
  const others = parts.filter((_, at) => at !== index);
  const wanted = partIds(graph, others), slot = partSlot(graph, part);
  const otherSlots = new Set(others.map(other => partSlot(graph, other)).filter(other => other !== slot));
  const before = activeValues(graph);
  const candidates = [COPY.withdrawNewestWords, ...(CHANGE_WORDS[part.kind] ?? []).map(COPY.withdrawNamedWords)];
  return candidates.find(words => {
    const after = preview(words);
    if (!after || partIds(after, askDraftParts(after)) !== wanted) return false;
    // Nothing may be added or moved to another value; only values that belonged to the removed part may go.
    const left = activeValues(after);
    return [...left].every(([key, value]) => before.get(key) === value)
      && [...before.keys()].every(key => left.has(key) || !otherSlots.has(key.slice(0, key.lastIndexOf(':'))));
  }) ?? null;
}
