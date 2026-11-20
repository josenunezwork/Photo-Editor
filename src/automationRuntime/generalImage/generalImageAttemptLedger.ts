import { generalImageDeliveryRank, generalImageDeliveryStaticIneligibility } from './generalImageBestEffortDelivery';
import type {
  GeneralImageCandidate,
  GeneralImageDeliveryGateResult,
  GeneralImageExperimentDiagnostic,
  GeneralImageJournalEntry,
  GeneralImageTaskView,
} from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_VIEW_LIMITS } from '@/lib/automation/generalImage/types';

export const GENERAL_IMAGE_ATTEMPT_LEDGER_LIMITS = Object.freeze({
  maxJournalEntries: 12,
  maxJournalCharacters: 2400,
  maxFeedbackCharacters: GENERAL_IMAGE_VIEW_LIMITS.maxAttemptFeedbackCharacters,
  maxBoxesPerEntry: 3,
  maxHelpersPerEntry: 4,
  maxSummaryCharacters: 120,
});

const KNOWN_HELPER_PATTERN = /\b(unmix_overlay_text|refine_overlay_residue|harmonize_subject_to_scene|add_contact_shadow|defringe_subject_edges|match_border_tone|matte_foreground|inpaint_region|remove_overlay_text|level_flat_panel|feather_mask|gaussian_filter|distance_transform_edt|binary_dilation|binary_erosion)\b/g;

/** Extracts unique built-in / scientific helper names referenced by a Python program. */
export function extractGeneralImageHelperNames(program: string | null | undefined): readonly string[] {
  if (!program || program.length === 0) return Object.freeze([]);
  const found: string[] = [];
  for (const match of program.matchAll(KNOWN_HELPER_PATTERN)) {
    const name = match[1]!;
    if (!found.includes(name)) {
      found.push(name);
      if (found.length >= GENERAL_IMAGE_ATTEMPT_LEDGER_LIMITS.maxHelpersPerEntry) break;
    }
  }
  return Object.freeze(found);
}

/** Formats a compact failure code for a sandbox refusal diagnostic. */
export function formatGeneralImageRefusalReason(diagnostic: GeneralImageExperimentDiagnostic): string {
  const base = `${diagnostic.stage}:${diagnostic.code}`;
  return diagnostic.exceptionClass ? `${base}(${diagnostic.exceptionClass})` : base;
}

export interface GeneralImageAttemptLedgerRecord {
  readonly sequence: number;
  readonly intentRevision: number;
  readonly kind: 'experiment' | 'image-edit';
  readonly outcome: GeneralImageTaskView['attempts'][number]['outcome'];
  readonly candidateId: string | null;
  readonly baseLabel: string;
  readonly helpers: readonly string[];
  readonly changedPixels: number | null;
  readonly outsideMaskDelta: number | null;
  readonly failureReason: string | null;
  readonly note: string;
}

export interface GeneralImageAttemptLedgerRenderInput {
  readonly records: readonly GeneralImageAttemptLedgerRecord[];
  readonly intentRevision: number;
  readonly candidates: readonly GeneralImageCandidate[];
  readonly hasDeliveryGate: boolean;
  readonly settledGate: (candidate: GeneralImageCandidate) => GeneralImageDeliveryGateResult | null;
  readonly incumbentId: string | null;
  readonly bestEffortId: string | null;
  readonly repairParentId: string | null;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly plateauAdvice?: readonly string[];
  readonly maxCharacters?: number;
}

function collapseWhitespace(text: string): string {
  return text.replace(/[\r\n\u2028\u2029\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

function truncateText(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

function pixelBoxLabel(
  bbox: Readonly<{ x: number; y: number; width: number; height: number }>,
  width: number,
  height: number,
): string {
  const x1 = Math.max(0, Math.min(width, Math.floor(bbox.x * width + 1e-9)));
  const y1 = Math.max(0, Math.min(height, Math.floor(bbox.y * height + 1e-9)));
  const x2 = Math.max(x1, Math.min(width, Math.ceil((bbox.x + bbox.width) * width - 1e-9)));
  const y2 = Math.max(y1, Math.min(height, Math.ceil((bbox.y + bbox.height) * height - 1e-9)));
  return `px=[${x1}:${x2},${y1}:${y2}]`;
}

function compareRankKeys(left: readonly number[], right: readonly number[]): number {
  const len = Math.max(left.length, right.length);
  for (let i = 0; i < len; i += 1) {
    const a = left[i] ?? 0;
    const b = right[i] ?? 0;
    if (a !== b) return a - b;
  }
  return 0;
}

function compactGateFailure(failure: string): string {
  const cleaned = collapseWhitespace(failure);
  const head = cleaned.split(':')[0]?.trim() || cleaned;
  return truncateText(head.length > 0 && head.length <= 36 ? head : cleaned, 36);
}

function buildRankMap(input: GeneralImageAttemptLedgerRenderInput): Readonly<{
  bestId: string | null;
  rankByCandidateId: ReadonlyMap<string, string>;
}> {
  const bestId = input.incumbentId ?? input.bestEffortId;
  const passing: Array<{ candidate: GeneralImageCandidate; rank: readonly number[] }> = [];
  const rankByCandidateId = new Map<string, string>();
  for (const candidate of input.candidates) {
    if (candidate.hardChecks !== 'passed') {
      rankByCandidateId.set(candidate.id, '[HARD-FAIL]');
      continue;
    }
    const gate = input.hasDeliveryGate ? input.settledGate(candidate) : null;
    if (input.hasDeliveryGate && gate && !gate.pass) {
      rankByCandidateId.set(candidate.id, '[GATE-FAIL]');
      continue;
    }
    const ineligible = generalImageDeliveryStaticIneligibility(candidate);
    if (ineligible === 'verified-fact' || ineligible === 'introduced-artifact') {
      rankByCandidateId.set(candidate.id, '[REGRESSED]');
      continue;
    }
    const rank = generalImageDeliveryRank(candidate, input.intentRevision) ?? [999];
    passing.push({ candidate, rank });
  }
  passing.sort((a, b) => {
    if (bestId !== null) {
      if (a.candidate.id === bestId && b.candidate.id !== bestId) return -1;
      if (b.candidate.id === bestId && a.candidate.id !== bestId) return 1;
    }
    return compareRankKeys(a.rank, b.rank);
  });
  passing.forEach((entry, index) => {
    const isBest = bestId !== null ? entry.candidate.id === bestId : index === 0;
    rankByCandidateId.set(entry.candidate.id, isBest ? '[BEST #1]' : `[#${index + 1}]`);
  });
  return { bestId: bestId ?? passing[0]?.candidate.id ?? null, rankByCandidateId };
}

function formatRecordLine(
  record: GeneralImageAttemptLedgerRecord,
  candidate: GeneralImageCandidate | undefined,
  rankTag: string,
  input: GeneralImageAttemptLedgerRenderInput,
): string {
  const parts: string[] = [];
  if (candidate) {
    parts.push(`#${record.sequence} ${candidate.id} ${rankTag}`);
  } else {
    parts.push(`#${record.sequence} [${record.outcome.toUpperCase()}]`);
  }
  parts.push(record.kind);
  parts.push(`base=${record.baseLabel}`);
  if (record.helpers.length > 0) parts.push(`helpers=${record.helpers.join(',')}`);
  const changed = candidate?.measurement.changedPixels ?? record.changedPixels;
  if (changed !== null) parts.push(`changed=${changed}px`);
  const outside = candidate?.measurement.maxOutsideMaskDelta ?? record.outsideMaskDelta;
  if (outside !== null && outside > 0) parts.push(`outsideDelta=${outside}`);

  if (candidate && input.hasDeliveryGate) {
    const gate = input.settledGate(candidate);
    if (gate === null) parts.push('gate=pending');
    else if (gate.pass) parts.push('gate=PASS');
    else parts.push(`gate=FAIL(${gate.failures.slice(0, 2).map(compactGateFailure).join(',') || 'failed'})`);
  }

  if (candidate) {
    const open = candidate.qualityEvidence?.findings.filter(f => f.disposition !== 'nonissue' && f.severity !== 'none') ?? [];
    if (open.length > 0) {
      const c = open.filter(f => f.severity === 'critical').length;
      const m = open.filter(f => f.severity === 'major').length;
      const n = open.filter(f => f.severity === 'minor').length;
      const counts = [c ? `${c}C` : '', m ? `${m}M` : '', n ? `${n}m` : ''].filter(Boolean).join('/');
      parts.push(`crit=${candidate.review}(${counts})`);
      const boxes = open
        .slice(0, GENERAL_IMAGE_ATTEMPT_LEDGER_LIMITS.maxBoxesPerEntry)
        .map(f => pixelBoxLabel(f.bbox, input.sourceWidth, input.sourceHeight));
      if (boxes.length > 0) parts.push(`boxes=${boxes.join(' ')}`);
    } else {
      parts.push(`crit=${candidate.review}`);
    }
  }

  if (record.failureReason) parts.push(`reason=${record.failureReason}`);

  const summaryRaw = candidate?.reviewSummary?.trim() || record.note.trim();
  const summary = summaryRaw.length > 0 ? truncateText(collapseWhitespace(summaryRaw), GENERAL_IMAGE_ATTEMPT_LEDGER_LIMITS.maxSummaryCharacters) : '';
  return summary.length > 0 ? `${parts.join(' ')} — ${summary}` : parts.join(' ');
}

function selectBoundedRecords(
  records: readonly GeneralImageAttemptLedgerRecord[],
  bestId: string | null,
  maxEntries: number,
): readonly GeneralImageAttemptLedgerRecord[] {
  if (records.length <= maxEntries) return records;
  const tail = records.slice(-maxEntries);
  if (!bestId || tail.some(entry => entry.candidateId === bestId)) return tail;
  const bestRecord = [...records].reverse().find(entry => entry.candidateId === bestId);
  return bestRecord ? [bestRecord, ...records.slice(-(maxEntries - 1))] : tail;
}

/**
 * Formats the structured cross-attempt ledger for planner `feedback`, always pinning the current
 * best candidate alongside recent attempts within the prompt budget.
 */
export function formatGeneralImageAttemptLedger(input: GeneralImageAttemptLedgerRenderInput): string {
  const maxChars = input.maxCharacters ?? GENERAL_IMAGE_ATTEMPT_LEDGER_LIMITS.maxFeedbackCharacters;
  const current = input.records.filter(entry => entry.intentRevision === input.intentRevision);
  const advice = input.plateauAdvice ?? [];
  if (current.length === 0) return advice.join('\n').slice(0, maxChars);

  const byId = new Map(input.candidates.map(candidate => [candidate.id, candidate]));
  const { bestId, rankByCandidateId } = buildRankMap(input);
  const selected = selectBoundedRecords(current, bestId, GENERAL_IMAGE_ATTEMPT_LEDGER_LIMITS.maxJournalEntries);

  const header = `Attempt ledger (best=${bestId ?? 'none'}; repair-parent=${input.repairParentId ?? 'none'}):`;
  const rendered = selected.map(record => {
    const candidate = record.candidateId ? byId.get(record.candidateId) : undefined;
    const rankTag = candidate ? (rankByCandidateId.get(candidate.id) ?? '') : '';
    return formatRecordLine(record, candidate, rankTag, input);
  });

  const prefixLines = [...advice, header];
  let result = prefixLines.join('\n');
  // Append newest entries preferentially while always retaining the pinned [BEST #1] line if present.
  const pinnedIndex = bestId ? selected.findIndex(entry => entry.candidateId === bestId) : -1;
  const kept: string[] = [];
  let budget = maxChars - result.length;
  for (let index = rendered.length - 1; index >= 0; index -= 1) {
    const line = rendered[index]!;
    if (line.length + 1 <= budget) {
      kept.unshift(line);
      budget -= line.length + 1;
    } else if (index === pinnedIndex && budget > 48) {
      kept.unshift(truncateText(line, budget - 1));
      budget = 0;
    }
  }
  if (kept.length > 0) result = `${result}\n${kept.join('\n')}`;
  return result.slice(0, maxChars);
}

/**
 * Builds the bounded structured `request.journal` entries for planner turns. Lives in
 * `contract.turnMetadata` after previews so the stable prompt-cache prefix is never disturbed.
 */
export function buildGeneralImagePlannerJournal(
  input: GeneralImageAttemptLedgerRenderInput,
): readonly GeneralImageJournalEntry[] {
  const current = input.records.filter(entry => entry.intentRevision === input.intentRevision);
  if (current.length === 0) return Object.freeze([]);
  const byId = new Map(input.candidates.map(candidate => [candidate.id, candidate]));
  const { bestId, rankByCandidateId } = buildRankMap(input);
  const selected = selectBoundedRecords(current, bestId, GENERAL_IMAGE_ATTEMPT_LEDGER_LIMITS.maxJournalEntries);

  const entries: GeneralImageJournalEntry[] = [];
  let usedChars = 0;
  for (const record of selected) {
    const candidate = record.candidateId ? byId.get(record.candidateId) : undefined;
    const rankTag = candidate ? (rankByCandidateId.get(candidate.id) ?? '') : '';
    const line = formatRecordLine(record, candidate, rankTag, input);
    const remaining = GENERAL_IMAGE_ATTEMPT_LEDGER_LIMITS.maxJournalCharacters - usedChars;
    if (remaining < 48) break;
    const summary = truncateText(line, remaining);
    const stage: GeneralImageJournalEntry['stage'] =
      record.outcome === 'failed' || record.outcome === 'refused' || record.outcome === 'invalid'
        ? 'failure'
        : candidate && candidate.review !== 'unreviewed'
          ? 'review'
          : 'experiment';
    entries.push(Object.freeze({
      sequence: record.sequence,
      stage,
      summary,
      ...(record.candidateId ? { candidateId: record.candidateId } : {}),
    }));
    usedChars += summary.length;
  }
  return Object.freeze(entries);
}
