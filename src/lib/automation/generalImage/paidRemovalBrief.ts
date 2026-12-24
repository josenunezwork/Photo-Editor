import type { Size } from '@/lib/marketplace/types';
import type { LayerProgramWirePart } from './layerProgramContract';
import type { MatteExpr, PixelRect } from './layerProgramTypes';
import type { PaidSecondTryReason } from './paidPatchPrompt';
import { shortenRemovalTarget } from './removalTargetWords';
import { normalizedBoxToPixelBox } from './sceneModelAnalysis';

/**
 * The paid removal brief's structured fields. The brief is built from these alone, never from a reviewer's sentence:
 * a pasted finding ("no trace of <note>") changed the provider's wording on every run and named the defect's look
 * (white, bright, ghost) in words that also describe untouched neighbours.
 */
export interface PaidRemovalBriefFields {
  readonly target: string;
  readonly keep: readonly string[];
}

const MAX_KEEP = 3;
const MAX_LABEL_CHARS = 40;
export const PAID_REMOVAL_FALLBACK_TARGET = 'marked object';
/** Part kinds that are removal targets or the frame itself, never neighbours to keep. */
const NOT_NEIGHBOURS: ReadonlySet<string> = new Set(['backdrop', 'mark', 'text', 'interior-hole']);

/** Labels the device writes for its own finds; they say how a part was found, not what it is. */
const DEVICE_LABEL_RE = /^(?:matching colou?r|(?:clicked|marked|selected) area|mark|capability \(.*\)|mark-stroke\b.*|whole photo)$/iu;

/** A part's label as a person would say it, or null when it only says how the device found the part. */
export function plainPartLabel(label: string): string | null {
  const text = label.replace(/\s*\/\s*background plane$/iu, '').trim();
  return text && !DEVICE_LABEL_RE.test(text) ? text : null;
}

function cleanLabel(label: string): string {
  const words = (plainPartLabel(label) ?? '').toLowerCase().replace(/[^\p{L}\p{N}' -]+/gu, ' ').replace(/\s+/gu, ' ').trim()
    .replace(/^(?:the|a|an) /u, '').split(' ');
  let text = '';
  for (const word of words) {
    const next = text ? `${text} ${word}` : word;
    if (next.length > MAX_LABEL_CHARS) break;
    text = next;
  }
  return text;
}

/** Part ids the matte adds (not the ones it subtracts or protects). */
function targetPartRefs(where: MatteExpr, parts: readonly LayerProgramWirePart[]): ReadonlySet<string> {
  const ids = new Set<string>();
  const visit = (expr: MatteExpr) => {
    if ('part' in expr) ids.add(expr.part);
    else if ('pick' in expr) { const part = parts.find(item => item.pick === expr.pick); if (part) ids.add(part.id); }
    else if ('union' in expr) expr.union.forEach(visit);
    else if ('intersect' in expr) { if (expr.intersect[0]) visit(expr.intersect[0]); }
    else if ('minus' in expr) visit(expr.minus[0]);
    else if ('ring' in expr) visit(expr.ring);
    else if ('holesOf' in expr) visit(expr.holesOf);
  };
  visit(where);
  return ids;
}

/**
 * Names the target and up to three reliable neighbours whose box meets the area the provider's crop shows (the zone grown
 * by half its long side, which the regional crop's context margin never exceeds), largest overlap first.
 */
export function paidRemovalBriefFields(input: Readonly<{
  where: MatteExpr;
  parts: readonly LayerProgramWirePart[];
  roi: PixelRect;
  working: Size;
}>): PaidRemovalBriefFields {
  const { where, parts, roi, working } = input;
  const targets = targetPartRefs(where, parts);
  const target = parts.filter(part => targets.has(part.id)).map(part => cleanLabel(part.label)).find(Boolean) ?? PAID_REMOVAL_FALLBACK_TARGET;
  const grow = Math.ceil(Math.max(roi.width, roi.height) / 2);
  const x0 = Math.max(0, roi.x - grow), y0 = Math.max(0, roi.y - grow);
  const x1 = Math.min(working.width, roi.x + roi.width + grow), y1 = Math.min(working.height, roi.y + roi.height + grow);
  const near = parts.flatMap(part => {
    if (!part.reliable || targets.has(part.id) || part.id === 'whole-photo' || NOT_NEIGHBOURS.has(part.kind)) return [];
    const box = normalizedBoxToPixelBox(part.box, working);
    const overlap = Math.max(0, Math.min(x1, box.x + box.width) - Math.max(x0, box.x))
      * Math.max(0, Math.min(y1, box.y + box.height) - Math.max(y0, box.y));
    const label = cleanLabel(part.label);
    return overlap > 0 && label && label !== target ? [{ label, overlap }] : [];
  }).sort((a, b) => b.overlap - a.overlap || a.label.localeCompare(b.label));
  const keep = [...new Set(near.map(item => item.label))].slice(0, MAX_KEEP);
  return Object.freeze({ target, keep: Object.freeze(keep) });
}

/**
 * Bounds the neighbours named beside the target. paidPatchPrompt drops the last ones itself when the finished request has
 * no room, so this only has to stay under the flow's own 320-character cut, which would end mid-name.
 */
export const PAID_REMOVAL_BRIEF_MAX_CHARS = 200;

/**
 * One positive clause for the `remove` template's detail slot, in the structured-clause form paidPatchPrompt uses for
 * task classes; neighbours that do not fit the budget are left out whole.
 */
export function paidRemovalBrief(fields: PaidRemovalBriefFields): string {
  const base = `the surface continuing unbroken where the ${shortenRemovalTarget(fields.target)} was`;
  for (let count = fields.keep.length; count > 0; count--) {
    const named = fields.keep.slice(0, count).map(label => `the ${label}`);
    const list = named.length === 1 ? named[0]! : `${named.slice(0, -1).join(', ')} and ${named.at(-1)!}`;
    const brief = `${base}, and ${list} left intact`;
    if (brief.length <= PAID_REMOVAL_BRIEF_MAX_CHARS) return brief;
  }
  return base;
}

/** The worker check that refused a picture and what it measured, as its failure detail ends: "[check drift: limit=6]". */
const REFUSING_CHECK_RE = /\[check ([a-z-]+): ([^\]]*)\]$/u;

/**
 * Why the image service's own check refused a paid removal it had received, from its fixed failure reason and, where one
 * reason serves several faults, the check named in `detail`. Null when that still leaves two.
 *
 * `named`: the service tells an invented detail from a changed surround under 'protected-product-check-failed' (Gemini
 * runs only the first of those checks); elsewhere that reason means either, so it says nothing.
 */
export function secondTryReasonOfRefusal(refusal: string | null | undefined, named: boolean, detail?: string): PaidSecondTryReason | null {
  const [, check, measured = ''] = REFUSING_CHECK_RE.exec(detail ?? '') ?? [];
  switch (refusal) {
    // The hardware check also refuses what it could not read ("unaudited"), which is no change it saw.
    case 'overlay-structure-changed': return check === 'hardware-inventory' && /^unaudited=\d+$/u.test(measured) ? null : 'neighbour-changed';
    // The engine's late colour check borrows this reason and gives no detail.
    case 'boundary-spill-rejected': return detail ? 'neighbour-changed' : null;
    // Only the drift check names one fault: a tone difference in place, which a large shift can also cause. The others
    // refuse a moved, a darker and a partly redrawn picture alike.
    case 'misaligned-candidate': return check === 'drift' ? 'tone-changed' : null;
    case 'protected-product-check-failed': return named ? 'something-new' : null;
    default: return null;
  }
}

/** What the device measured on a paid removal that came back and was not used. */
export interface PaidRemovalLoss {
  /** The comparison's reason (`paidPatchWins`), or the device rule that decided before it. */
  readonly comparison: string;
  /** The lettering edit's own check, when that is what refused it (`RegionalRepairCoverCheck['check']`). */
  readonly coverCheck?: string;
  /** The object's outline still shows in the paid draft by the app's contour limit. */
  readonly outlineKept: boolean;
  /** The removal witness's defect kinds for the paid draft; empty when it was not read. */
  readonly defects: readonly string[];
}

/** Why a paid removal lost on the device; null when the checks name no single plain cause. */
export function secondTryReasonOfLoss({ comparison, coverCheck, outlineKept, defects }: PaidRemovalLoss): PaidSecondTryReason | null {
  switch (coverCheck) {
    case 'lettering-left': return 'still-there';
    case 'covers-product':
    case 'detail-lost': return 'neighbour-changed';
    default:
  }
  switch (comparison) {
    case 'no-op-on-source':
    case 'retained-mark-contour':
    case 'residual-ink-chroma':
    case 'mark-removal-regressed': return 'still-there';
    case 'landmark-corrupted': return 'neighbour-changed';
    case 'hallucination-flagged': return 'something-new';
    default:
  }
  if (outlineKept || defects.includes('contour')) return 'still-there';
  return defects.includes('cast-shadow') ? 'shadow-left' : null;
}

const SECOND_TRY_LOST: Readonly<Record<PaidSecondTryReason, string>> = {
  'still-there': 'still showed what you asked to remove',
  'neighbour-changed': 'changed details it should have left alone',
  'something-new': 'drew something new in the area',
  'tone-changed': 'changed the colour or brightness around the area',
  'shadow-left': 'left a shadow behind',
};

/**
 * What the person reads when the removal's second and last paid try is not used either. `measured` is the device check's
 * own line, told instead when no plain cause is known.
 */
export function secondTryLostNote(reason: PaidSecondTryReason | null, { charged = false, measured }: Readonly<{ charged?: boolean; measured?: string }> = {}): string {
  const bill = charged ? ' It was charged.' : '';
  if (!reason && measured) return `${measured}${bill} That was the second try; nothing more was sent for this removal.`;
  return `The second paid try ${reason ? SECOND_TRY_LOST[reason] : 'did not pass the checks'}, so it was not used.${bill} Nothing more was sent for this removal.`;
}
