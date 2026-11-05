import { GENERAL_IMAGE_QUALITY_EVIDENCE_LIMITS, type GeneralImageQualityBox, type GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import type { GeneralImagePriorOpenFinding } from '@/lib/automation/generalImage/types';

/**
 * Open-tell ledger: one cumulative, deduplicated list of the composite tells still open in a task intent revision. It joins the
 * first plan's composite-tell inventory with every later review's open findings, so a tell an earlier review cited stays in front of
 * the planner and critic after a later review stops mentioning it. Pure: the controller owns when it is fed and reset.
 */
export type GeneralImageTellCategory = GeneralImagePriorOpenFinding['category'];
export type GeneralImageTellSeverity = GeneralImagePriorOpenFinding['severity'];
export type GeneralImageTellItem = Readonly<{ bbox: GeneralImageQualityBox; severity: GeneralImageTellSeverity; category: GeneralImageTellCategory }>;
/** 'inventory' items are the first plan's own guesses; 'critic' items were cited by a review. Only critic items are review findings. */
export type GeneralImageTellOrigin = 'inventory' | 'critic';
export type GeneralImageTellLedgerItem = GeneralImageTellItem & Readonly<{ origin: GeneralImageTellOrigin }>;
/** 'uncertain' reviews add their open findings like a rejection: only an accepted or revise review can close an item. */
export type GeneralImageTellReviewOutcome = 'accepted' | 'revise' | 'rejected' | 'uncertain';

export const GENERAL_IMAGE_TELL_INVENTORY_MAX_ITEMS = 8;
/** The overlap padding modelContract uses to decide that a finding disposes a prior box. */
export const GENERAL_IMAGE_TELL_OVERLAP_PAD = 0.015;
/** A merged item's union box may be at most this multiple of the larger merged box's area. */
export const GENERAL_IMAGE_TELL_UNION_AREA_CAP = 1.5;
/** Internal bound on remembered items; open() returns at most the request limit. */
const MAX_LEDGER_ITEMS = 64;

const NUMBER = String.raw`(-?\d+(?:\.\d+)?)\s*(?:px)?`;
const BRACKET_BOX = String.raw`\[\s*${NUMBER}\s*,\s*${NUMBER}\s*,\s*${NUMBER}\s*,\s*${NUMBER}\s*\]`;
const NAMED_BOX = String.raw`\bx\s*[=:]\s*${NUMBER}\s*,?\s*y\s*[=:]\s*${NUMBER}\s*,?\s*(?:w|width)\s*[=:]\s*${NUMBER}\s*,?\s*(?:h|height)\s*[=:]\s*${NUMBER}`;
/** Every box in a segment, either form: groups 1-4 are the bracket form, 5-8 the named form. */
const ANY_BOX = () => new RegExp(`${BRACKET_BOX}|${NAMED_BOX}`, 'gi');
/** The guidance asks for a "composite-tell inventory"; saved plans also open with a preservation "Inventory: preserve ..." clause. */
const COMPOSITE_TELL_ANCHOR = /composite[- ]tell inventory\s*:/i;
const ANY_INVENTORY_ANCHOR = /inventory\s*:/i;
/** Leading separators, list markers ("(2)", "2.", "-") and joining words before an item label. */
const LABEL_LEAD = /^(?:[\s,.:)\]-]|\(?\d+[).]|and\b|or\b)+/i;
const PRESERVATION_LABEL = /^preserv/i;
const SEVERITY_RANK: Readonly<Record<GeneralImageTellSeverity, number>> = Object.freeze({ critical: 3, major: 2, minor: 1 });

/** Category from an inventory label, in the order the spec lists the classes. */
export function generalImageTellCategory(label: string): GeneralImageTellCategory {
  if (/halo|fring|matte|rim|remnant|outline|stair|jag|alias|edge/i.test(label)) return 'matte-edge';
  if (/shadow|contact|float|ground/i.test(label)) return 'contact';
  if (/light|tone|cast|colou?r|exposure|white balance/i.test(label)) return 'lighting';
  return 'other';
}

/**
 * Parses the composite-tell inventory of a plan summary into at most eight normalized boxes, in listed order. The clause is the one
 * after "composite-tell inventory:"; a bare "inventory:" is read only when no composite-tell clause exists, and never when it opens
 * with "preserve" (a preservation inventory). The clause ends at the next "inventory:". Items are separated by ';', a newline, or
 * simply by their boxes: every source-pixel box '[x, y, width, height]' or 'x=.., y=.., w=.., h=..' is one item, labelled by the text
 * since the previous box. An item labelled "preserve ..." is skipped. A box is clamped to the frame and dropped when the clamped box
 * is under 2 px on a side. 'inventory: none' and a summary without an inventory give [].
 */
export function parseCompositeTellInventory(summary: string, sourceWidth: number, sourceHeight: number): readonly GeneralImageTellItem[] {
  if (!(sourceWidth >= 1) || !(sourceHeight >= 1)) return [];
  const composite = COMPOSITE_TELL_ANCHOR.exec(summary);
  const start = composite ?? ANY_INVENTORY_ANCHOR.exec(summary);
  if (!start) return [];
  let clause = summary.slice(start.index + start[0].length);
  const next = ANY_INVENTORY_ANCHOR.exec(clause);
  if (next) clause = clause.slice(0, next.index);
  if (/^\s*none\b/i.test(clause) || !composite && /^\s*preserv/i.test(clause)) return [];
  const items: GeneralImageTellItem[] = [];
  for (const segment of clause.split(/[;\n]/)) {
    let labelStart = 0;
    for (const match of segment.matchAll(ANY_BOX())) {
      if (items.length >= GENERAL_IMAGE_TELL_INVENTORY_MAX_ITEMS) break;
      const label = segment.slice(labelStart, match.index).replace(LABEL_LEAD, '').trim();
      labelStart = match.index + match[0].length;
      if (PRESERVATION_LABEL.test(label)) continue;
      const [x, y, width, height] = (match[1] === undefined ? match.slice(5, 9) : match.slice(1, 5)).map(Number) as [number, number, number, number];
      if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) continue;
      const left = Math.max(0, x), top = Math.max(0, y), right = Math.min(sourceWidth, x + width), bottom = Math.min(sourceHeight, y + height);
      if (right - left < 2 || bottom - top < 2) continue;
      const category = generalImageTellCategory(label);
      items.push(Object.freeze({
        bbox: unitBox(left / sourceWidth, top / sourceHeight, (right - left) / sourceWidth, (bottom - top) / sourceHeight),
        severity: category === 'matte-edge' || category === 'contact' ? 'major' : 'minor',
        category,
      }));
    }
  }
  return Object.freeze(items);
}

export const generalImageTellBoxesOverlap = (left: GeneralImageQualityBox, right: GeneralImageQualityBox, pad = GENERAL_IMAGE_TELL_OVERLAP_PAD) =>
  left.x <= right.x + right.width + pad && left.x + left.width + pad >= right.x && left.y <= right.y + right.height + pad && left.y + left.height + pad >= right.y;
const area = (box: GeneralImageQualityBox) => box.width * box.height;
/** Keeps start + size within the unit frame despite float rounding, which the request protocol checks exactly. */
const fitUnit = (start: number, size: number) => start + size <= 1 ? size : Math.max(0, 1 - start - 1e-12);
const unitBox = (x: number, y: number, width: number, height: number): GeneralImageQualityBox => Object.freeze({ x, y, width: fitUnit(x, width), height: fitUnit(y, height) });
const union = (left: GeneralImageQualityBox, right: GeneralImageQualityBox): GeneralImageQualityBox => {
  const x = Math.min(left.x, right.x), y = Math.min(left.y, right.y);
  return unitBox(x, y, Math.max(left.x + left.width, right.x + right.width) - x, Math.max(left.y + left.height, right.y + right.height) - y);
};

type Entry = { bbox: GeneralImageQualityBox; severity: GeneralImageTellSeverity; category: GeneralImageTellCategory; origin: GeneralImageTellOrigin; order: number };

export interface GeneralImageTellLedger {
  addInventory(items: readonly GeneralImageTellItem[]): void;
  recordReview(candidateId: string, outcome: GeneralImageTellReviewOutcome, findings: readonly GeneralImageQualityFinding[]): void;
  /** Open items (only `origin`'s when given), critical > major > minor, inventory before critic-origin within a tier, at most twelve. */
  open(origin?: GeneralImageTellOrigin): readonly GeneralImageTellItem[];
  /** open() with each item's origin, for the planner feedback text. */
  openWithOrigin(): readonly GeneralImageTellLedgerItem[];
  reset(): void;
}

export function createTellLedger(): GeneralImageTellLedger {
  let entries: Entry[] = [];
  let order = 0;
  const ranked = (origin?: GeneralImageTellOrigin) => entries.filter(entry => origin === undefined || entry.origin === origin)
    .sort((left, right) => SEVERITY_RANK[right.severity] - SEVERITY_RANK[left.severity] || (left.origin === right.origin ? 0 : left.origin === 'inventory' ? -1 : 1) || left.order - right.order)
    .slice(0, GENERAL_IMAGE_QUALITY_EVIDENCE_LIMITS.findings);
  const add = (item: GeneralImageTellItem, origin: Entry['origin']) => {
    // Same category, overlapping, and the union stays within 1.5x the larger box: merge; otherwise keep the item separate.
    const target = entries.find(entry => entry.category === item.category && generalImageTellBoxesOverlap(entry.bbox, item.bbox)
      && area(union(entry.bbox, item.bbox)) <= GENERAL_IMAGE_TELL_UNION_AREA_CAP * Math.max(area(entry.bbox), area(item.bbox)));
    if (target) {
      target.bbox = union(target.bbox, item.bbox);
      if (SEVERITY_RANK[item.severity] > SEVERITY_RANK[target.severity]) target.severity = item.severity;
      return;
    }
    if (entries.length >= MAX_LEDGER_ITEMS) return;
    entries.push({ bbox: Object.freeze({ ...item.bbox }), severity: item.severity, category: item.category, origin, order: order++ });
  };
  return {
    addInventory(items) { for (const item of items) add(item, 'inventory'); },
    recordReview(_candidateId, outcome, findings) {
      // Close first, so a defect the same review places at the same box keeps (or reopens) the item; a nonissue closes only its own category.
      if (outcome === 'accepted' || outcome === 'revise') {
        const cleared = findings.filter(finding => finding.disposition === 'nonissue');
        if (cleared.length > 0) entries = entries.filter(entry => !cleared.some(finding => finding.category === entry.category && generalImageTellBoxesOverlap(entry.bbox, finding.bbox)));
      }
      for (const finding of findings) {
        if (finding.disposition === 'nonissue' || finding.severity === 'none') continue;
        add({ bbox: finding.bbox, severity: finding.severity, category: finding.category }, 'critic');
      }
    },
    open(origin) { return Object.freeze(ranked(origin).map(({ bbox, severity, category }) => Object.freeze({ bbox, severity, category }))); },
    openWithOrigin() { return Object.freeze(ranked().map(({ bbox, severity, category, origin }) => Object.freeze({ bbox, severity, category, origin }))); },
    reset() { entries = []; order = 0; },
  };
}

/**
 * Planner feedback for open ledger items, at most 700 characters: the boxes and classes, split into the plan inventory's own guesses
 * and what earlier reviews cited, then the one-class-per-step instruction. Items are taken in the given order while they fit.
 */
export const GENERAL_IMAGE_TELL_FEEDBACK_MAX_CHARACTERS = 700;
export function formatGeneralImageTellLedgerFeedback(items: readonly GeneralImageTellLedgerItem[]): string {
  const head = 'Open composite tells (normalized source boxes). ';
  const tail = ' Address one tell class per step, name the boxes it fixes, and do not finish while one stays open and work remains.';
  const listed: Record<GeneralImageTellOrigin, string[]> = { inventory: [], critic: [] };
  const text = () => {
    const groups = [listed.inventory.length ? `From the plan inventory (the plan's own guesses, no review has cited them): ${listed.inventory.join('; ')}.` : '', listed.critic.length ? `Cited by earlier reviews: ${listed.critic.join('; ')}.` : ''];
    return `${head}${groups.filter(Boolean).join(' ')}${tail}`;
  };
  for (const { bbox, severity, category, origin } of items) {
    listed[origin].push(`[x ${bbox.x.toFixed(3)}, y ${bbox.y.toFixed(3)}, w ${bbox.width.toFixed(3)}, h ${bbox.height.toFixed(3)}] ${severity} ${category}`);
    if (text().length > GENERAL_IMAGE_TELL_FEEDBACK_MAX_CHARACTERS) { listed[origin].pop(); break; }
  }
  return listed.inventory.length + listed.critic.length === 0 ? '' : text();
}
