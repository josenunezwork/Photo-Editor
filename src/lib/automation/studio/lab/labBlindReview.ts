/**
 * The blinded professional review: protocol, export and results schema (DT8).
 *
 * ## What this is for
 *
 * The Creative Studio north star ends with a sentence that has to stay true
 * until it is earned:
 *
 * > It does not claim senior-designer quality. The evidence ladder proves
 * > contracts, bounds, and refusals; it cannot prove taste, brand fidelity, or
 * > client readiness.
 *
 * No evaluator retires that sentence. `labScorecard.ts` measures conformance, and
 * conformance is not taste; a candidate can pass every metric in this repository
 * and still be work no designer would put their name to. The only thing that
 * could retire it is people who do this for a living looking at the work without
 * knowing what made it.
 *
 * **This module ships the apparatus. It does not ship a result, and nothing here
 * licenses the claim.** No review has been run. Until one has, the refusal
 * stands, and any summary of this program that says otherwise is wrong.
 *
 * ## Why blinding matters here specifically
 *
 * The interesting comparison is model output against the preset fallback, and a
 * reviewer told which is which will find what they expect to find in both
 * directions. So the export carries no provenance, no brand identity, no case
 * id and no ordering that could be decoded — the order is a seeded shuffle over
 * the whole corpus, so adjacent sheets are rarely even from the same brief. The
 * seed is printed, so the shuffle is reproducible and auditable; it is not a
 * secret, it is a record.
 *
 * `assertBlindReviewSheetV1` checks the de-identification by searching the
 * serialized sheet for every identifier it is supposed to have removed. A
 * de-identification nobody tests is a de-identification that quietly stops
 * working the first time a field is added.
 *
 * Pure: no capability, no I/O, no clock, no network, no randomness beyond the
 * stated seed.
 */
import type { Sha256Hex } from '../../core/digest';
import type { DesignCopySourceV2 } from '../grammar/designResolutionV2';
import type { DesignRenderSampleV1 } from '../evaluators/evaluatorPort';
import { projectTasteAttributesV1, type TasteEventDraftV1 } from '../memory/tasteMemory';
import type { LabDeliverableClassV1 } from './labCorpus';
import type { LabCaseResultV1 } from './labScorecard';
import { createLabRandomV1 } from './labSeed';

export const DESIGN_LAB_BLIND_REVIEW_V1 = 'design-lab-blind-review-v1' as const;

/**
 * What actually drew the pixels a reviewer is looking at.
 *
 * This is the most important field in the export, and it exists because of what
 * the lab's renders actually look like. `labRaster.ts` paints glyphs as a
 * stem-coverage model: the layout, the colour, the hierarchy and the spacing are
 * real, and the letterforms are bars. A designer cannot score typography or
 * craft from that, and a result gathered over such renders is NOT evidence about
 * this product's design quality however carefully it was blinded.
 *
 * The apparatus is renderer-independent on purpose — protocol, shuffle, key,
 * form and results schema all work unchanged over samples from the shipped
 * browser renderer — so the only thing standing between this pack and an
 * admissible review is a browser-side exporter feeding real samples in.
 *
 * Until then this field says `lab-coverage-model`, every page of the export says
 * so in the first paragraph, and `blindReviewTasteDraftsV1` refuses to turn such
 * a review into taste memory.
 */
export type LabRenderModelV1 = 'lab-coverage-model' | 'shipped-renderer';

export const BLIND_REVIEW_ADMISSIBILITY_V1: Readonly<Record<LabRenderModelV1, string>> = Object.freeze({
  'lab-coverage-model':
    'NOT ADMISSIBLE as evidence about design quality. These images come from the offline lab '
    + 'rasterizer, which paints letterforms as coverage bars rather than glyphs. Layout, colour, '
    + 'hierarchy and spacing are faithful to the compiled plan; typography and craft are not '
    + 'representable. Use this pack to rehearse the protocol, never to make a claim.',
  'shipped-renderer':
    'Admissible: the images come from the same renderer a user would see. A completed review '
    + 'under this protocol is evidence about the work, for the claim stated in the protocol and '
    + 'for no wider one.',
});

/** The default seed. Stated in a committed file so a run is reproducible. */
export const LAB_BLIND_REVIEW_SEED_V1 = 'dt8-blind-review-2026-08' as const;

/**
 * The protocol. Written down because "we showed it to some designers" is not a
 * result, and because the decisions below are exactly the ones that get quietly
 * relaxed when the answer comes back unflattering.
 */
export const BLIND_REVIEW_PROTOCOL_V1 = Object.freeze({
  /**
   * Five reviewers. Three is the smallest number that can break a tie, and it
   * leaves no room for one reviewer's off day; five gives a median that survives
   * one outlier in each direction. Fewer than three is an anecdote.
   */
  minimumReviewers: 3,
  targetReviewers: 5,
  /**
   * Practising designers with at least five years of commercial experience in
   * the deliverable classes under review, none of whom has worked on this
   * software or seen its output before.
   */
  reviewerQualification: 'practising designer, 5+ years commercial, no prior exposure to this software',
  /**
   * Reviewers score independently and do not confer. No shared document, no
   * group session, no visible aggregate until every sheet is scored. A panel
   * that discusses converges, and a converged panel of five is a panel of one.
   */
  independence: 'independent scoring, no conferring, no visible aggregate until all sheets are complete',
  /**
   * A sheet's score is the MEDIAN of its reviewers' totals, not the mean: one
   * reviewer who hates a direction should not be able to move a result the other
   * four agree on.
   */
  aggregation: 'median of per-reviewer totals',
  /**
   * A tie is a tie. It produces no preference record at all — neither candidate
   * is recorded as chosen. Breaking ties by any rule (order, id, a tiebreak
   * dimension) manufactures a preference nobody expressed, and taste memory would
   * then learn it.
   */
  ties: 'a tie records nothing; no tiebreak rule exists on purpose',
  /**
   * Reported as: n reviewers, per-dimension medians with the full spread, the
   * count of sheets no reviewer would put in front of a client, and the seed.
   * Never as a single headline number.
   */
  reporting: 'per-dimension medians with spread, client-ready count, reviewer n, and the seed; never one headline number',
  /**
   * The claim this review could support, stated in advance so it cannot be
   * widened after the fact.
   */
  claimUnderTest: 'that candidates from this system are, to independent professionals, of a standard '
    + 'they would put in front of a client — measured per deliverable class, not in aggregate',
});

export type BlindReviewDimensionIdV1 =
  | 'concept' | 'hierarchy' | 'typography' | 'colour' | 'craft' | 'brief-fit';

export interface BlindReviewDimensionV1 {
  readonly id: BlindReviewDimensionIdV1;
  readonly label: string;
  readonly question: string;
  /** Anchors for 1, 3 and 5. Unanchored scales measure the reviewer, not the work. */
  readonly anchorLow: string;
  readonly anchorMid: string;
  readonly anchorHigh: string;
}

/**
 * Six dimensions, anchored at 1, 3 and 5.
 *
 * Anchors are the whole point of the form. An unanchored 1-5 scale measures how
 * generous a reviewer feels, and five reviewers' unanchored fives are five
 * different things; an anchored scale is at least measuring the same thing badly.
 * The dimensions are the ones designers actually argue about in a crit, not the
 * ones this repository happens to be able to compute.
 */
export const LAB_REVIEW_DIMENSIONS_V1: readonly BlindReviewDimensionV1[] = Object.freeze([
  Object.freeze({
    id: 'concept' as const, label: 'Concept',
    question: 'Is there an idea here, or only an arrangement?',
    anchorLow: '1 — no idea; elements placed with nothing said',
    anchorMid: '3 — a serviceable, familiar idea, competently executed',
    anchorHigh: '5 — a specific idea that could only be this brief',
  }),
  Object.freeze({
    id: 'hierarchy' as const, label: 'Hierarchy',
    question: 'Does the eye go where the brief needs it to, in order?',
    anchorLow: '1 — the reading order fights the brief, or there is none',
    anchorMid: '3 — the order is right but not felt; you have to look for it',
    anchorHigh: '5 — the reading path is inevitable and effortless',
  }),
  Object.freeze({
    id: 'typography' as const, label: 'Typography',
    question: 'Setting, scale, spacing, rag: is the type set by someone who sets type?',
    anchorLow: '1 — defaults; bad rag, wrong sizes, no relationships',
    anchorMid: '3 — clean and unremarkable; nothing wrong, nothing chosen',
    anchorHigh: '5 — considered scale and spacing; the setting is part of the idea',
  }),
  Object.freeze({
    id: 'colour' as const, label: 'Colour',
    question: 'Is the colour doing work, and does it belong to this brand?',
    anchorLow: '1 — arbitrary or off-brand; colour applied, not used',
    anchorMid: '3 — on-brand and safe',
    anchorHigh: '5 — on-brand and specific; the palette carries meaning',
  }),
  Object.freeze({
    id: 'craft' as const, label: 'Craft',
    question: 'Alignment, spacing, edges, optical corrections: does it hold up close?',
    anchorLow: '1 — visible misalignments and collisions',
    anchorMid: '3 — mechanically correct; no optical judgement visible',
    anchorHigh: '5 — optically corrected; holds up at any size',
  }),
  Object.freeze({
    id: 'brief-fit' as const, label: 'Brief fit',
    question: 'Does this do the job the brief asked for, for the audience named?',
    anchorLow: '1 — answers a different brief',
    anchorMid: '3 — answers the brief literally',
    anchorHigh: '5 — answers the brief and its unstated intent',
  }),
]);

export const LAB_REVIEW_DIMENSION_IDS_V1: readonly BlindReviewDimensionIdV1[] = Object.freeze(
  LAB_REVIEW_DIMENSIONS_V1.map((dimension) => dimension.id),
);

export interface BlindReviewEntryV1 {
  /** Opaque, assigned AFTER the shuffle so position carries no information. */
  readonly sheetId: string;
  /** Opaque brief label. Shared by sheets answering the same brief. */
  readonly briefKey: string;
  readonly deliverable: LabDeliverableClassV1;
  readonly widthPx: number;
  readonly heightPx: number;
  /** The brief as the reviewer sees it; `brief-fit` is unanswerable without it. */
  readonly brief: DesignCopySourceV2;
  readonly sample: DesignRenderSampleV1;
}

export interface BlindReviewSheetV1 {
  readonly version: typeof DESIGN_LAB_BLIND_REVIEW_V1;
  readonly seed: string;
  /** What drew these pixels. Decides whether a result means anything. */
  readonly renderModel: LabRenderModelV1;
  readonly entries: readonly BlindReviewEntryV1[];
}

export interface BlindReviewKeyEntryV1 {
  readonly sheetId: string;
  readonly caseId: string;
  readonly boardId: string;
}

/**
 * The de-blinding key. Kept OUT of the sheet and written to its own file, so
 * handing a reviewer the export cannot accidentally hand them the answer.
 */
export interface BlindReviewKeyV1 {
  readonly version: typeof DESIGN_LAB_BLIND_REVIEW_V1;
  readonly seed: string;
  readonly entries: readonly BlindReviewKeyEntryV1[];
}

function sheetLabel(index: number): string {
  return `S-${String(index + 1).padStart(3, '0')}`;
}

function briefLabel(index: number): string {
  return `BRIEF-${String.fromCharCode(65 + (index % 26))}${index >= 26 ? String(Math.floor(index / 26)) : ''}`;
}

/**
 * Build the de-identified sheet and its key.
 *
 * Only scored candidates with a kept sample are eligible: a refused candidate has
 * no pixels, and putting a blank in front of a reviewer would spend their
 * attention on the lab's limitations rather than on the work.
 *
 * The shuffle is over the WHOLE set, not within briefs, so a reviewer cannot use
 * position to infer that two adjacent sheets answer the same brief and compare
 * them against each other rather than against the brief. Brief keys are assigned
 * in first-appearance order of the shuffled sequence, for the same reason: the
 * label ordering leaks nothing about the corpus.
 */
export function buildBlindReviewSheetV1(input: Readonly<{
  readonly results: readonly LabCaseResultV1[];
  readonly briefs: ReadonlyMap<string, DesignCopySourceV2>;
  /** Required, with no default: nobody should be able to forget to state it. */
  readonly renderModel: LabRenderModelV1;
  readonly seed?: string;
}>): Readonly<{ sheet: BlindReviewSheetV1; key: BlindReviewKeyV1 }> {
  const seed = input.seed ?? LAB_BLIND_REVIEW_SEED_V1;
  const eligible = input.results.filter(
    (result) => result.outcome.status === 'scored' && result.sample !== null,
  );
  const shuffled = createLabRandomV1(seed).shuffle(eligible);
  const briefKeys = new Map<string, string>();
  const entries: BlindReviewEntryV1[] = [];
  const keyEntries: BlindReviewKeyEntryV1[] = [];
  for (let index = 0; index < shuffled.length; index += 1) {
    const result = shuffled[index]!;
    let briefKey = briefKeys.get(result.boardId);
    if (briefKey === undefined) {
      briefKey = briefLabel(briefKeys.size);
      briefKeys.set(result.boardId, briefKey);
    }
    const brief = input.briefs.get(result.boardId);
    if (!brief) continue;
    const sheetId = sheetLabel(index);
    entries.push(Object.freeze({
      sheetId,
      briefKey,
      deliverable: result.deliverable,
      widthPx: result.sample!.width,
      heightPx: result.sample!.height,
      brief: Object.freeze({
        objective: brief.objective,
        hierarchy: Object.freeze([...brief.hierarchy]),
        requiredCopy: Object.freeze([...brief.requiredCopy]),
      }),
      sample: result.sample!,
    }));
    keyEntries.push(Object.freeze({ sheetId, caseId: result.caseId, boardId: result.boardId }));
  }
  return Object.freeze({
    sheet: Object.freeze({
      version: DESIGN_LAB_BLIND_REVIEW_V1, seed,
      renderModel: input.renderModel, entries: Object.freeze(entries),
    }),
    key: Object.freeze({ version: DESIGN_LAB_BLIND_REVIEW_V1, seed, entries: Object.freeze(keyEntries) }),
  });
}

export type BlindReviewSheetCheckV1 =
  | Readonly<{ readonly ok: true; readonly entryCount: number }>
  | Readonly<{ readonly ok: false; readonly leaks: readonly string[] }>;

/**
 * Prove the sheet is de-identified, rather than asserting it in a comment.
 *
 * Every identifier the export is supposed to have dropped — case ids, board ids,
 * layout names, provenance labels, spec digests — is searched for in the
 * serialized sheet. This is the check that survives someone adding a helpful
 * `sourceCaseId` field six months from now.
 */
export function assertBlindReviewSheetV1(
  sheet: BlindReviewSheetV1,
  results: readonly LabCaseResultV1[],
): BlindReviewSheetCheckV1 {
  const forbidden = new Set<string>();
  for (const result of results) {
    forbidden.add(result.caseId);
    forbidden.add(result.boardId);
    if (result.plan) {
      forbidden.add(result.plan.specDigest);
      forbidden.add(result.plan.resolutionDigest);
    }
  }
  for (const label of ['hand-authored', 'council-cassette', 'preset-fallback']) forbidden.add(label);
  // Pixels are excluded from the search: a megabyte of RGBA will contain any
  // short byte sequence by chance, and a leak detector that fires on noise is a
  // leak detector everybody disables.
  const serialized = JSON.stringify(sheet.entries.map((entry) => ({
    sheetId: entry.sheetId, briefKey: entry.briefKey, deliverable: entry.deliverable,
    widthPx: entry.widthPx, heightPx: entry.heightPx, brief: entry.brief,
  })));
  const leaks = [...forbidden].filter((term) => term.length > 0 && serialized.includes(term)).sort();
  return leaks.length === 0
    ? Object.freeze({ ok: true as const, entryCount: sheet.entries.length })
    : Object.freeze({ ok: false as const, leaks: Object.freeze(leaks) });
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export interface BlindReviewScoreV1 {
  readonly sheetId: string;
  /** Opaque reviewer label. Never a name: the results file travels. */
  readonly reviewerId: string;
  readonly scores: Readonly<Record<BlindReviewDimensionIdV1, number>>;
  readonly note: string | null;
}

export interface BlindReviewResultsV1 {
  readonly version: typeof DESIGN_LAB_BLIND_REVIEW_V1;
  readonly seed: string;
  readonly scores: readonly BlindReviewScoreV1[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parse a results file. Refusal, never repair: a partially-understood review is
 * worse than none, because it would be aggregated as if it were complete.
 */
export function parseBlindReviewResultsV1(value: unknown): BlindReviewResultsV1 | null {
  if (!isRecord(value)) return null;
  if (value.version !== DESIGN_LAB_BLIND_REVIEW_V1) return null;
  if (typeof value.seed !== 'string' || value.seed.length === 0) return null;
  if (!Array.isArray(value.scores)) return null;
  const scores: BlindReviewScoreV1[] = [];
  const seen = new Set<string>();
  for (const entry of value.scores) {
    if (!isRecord(entry)) return null;
    if (typeof entry.sheetId !== 'string' || !/^S-\d{3}$/u.test(entry.sheetId)) return null;
    if (typeof entry.reviewerId !== 'string' || entry.reviewerId.length === 0) return null;
    // One reviewer scores one sheet once. A duplicate is a data-entry error that
    // would silently double that reviewer's weight.
    const pairKey = `${entry.reviewerId}\u0000${entry.sheetId}`;
    if (seen.has(pairKey)) return null;
    seen.add(pairKey);
    if (!isRecord(entry.scores)) return null;
    const dimensionKeys = Object.keys(entry.scores).sort();
    if (dimensionKeys.length !== LAB_REVIEW_DIMENSION_IDS_V1.length) return null;
    const scoresOut: Partial<Record<BlindReviewDimensionIdV1, number>> = {};
    for (const dimension of LAB_REVIEW_DIMENSION_IDS_V1) {
      const score = entry.scores[dimension];
      if (typeof score !== 'number' || !Number.isInteger(score) || score < 1 || score > 5) return null;
      scoresOut[dimension] = score;
    }
    if (entry.note !== null && typeof entry.note !== 'string') return null;
    scores.push(Object.freeze({
      sheetId: entry.sheetId,
      reviewerId: entry.reviewerId,
      scores: Object.freeze(scoresOut as Record<BlindReviewDimensionIdV1, number>),
      note: entry.note,
    }));
  }
  return Object.freeze({ version: DESIGN_LAB_BLIND_REVIEW_V1, seed: value.seed, scores: Object.freeze(scores) });
}

export interface BlindReviewSheetSummaryV1 {
  readonly sheetId: string;
  readonly reviewerCount: number;
  /** Median of the per-reviewer totals; null below the protocol's minimum. */
  readonly medianTotal: number | null;
  readonly lowestTotal: number;
  readonly highestTotal: number;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/**
 * Summarise per sheet.
 *
 * `medianTotal` is null — not zero, not the single reviewer's score — below the
 * protocol's minimum. A one-reviewer median is one person's opinion wearing a
 * statistic's clothes, and every downstream consumer must be able to see the
 * difference.
 */
export function summariseBlindReviewV1(results: BlindReviewResultsV1): readonly BlindReviewSheetSummaryV1[] {
  const bySheet = new Map<string, number[]>();
  for (const score of results.scores) {
    const total = LAB_REVIEW_DIMENSION_IDS_V1.reduce((sum, dimension) => sum + score.scores[dimension], 0);
    const list = bySheet.get(score.sheetId) ?? [];
    list.push(total);
    bySheet.set(score.sheetId, list);
  }
  return Object.freeze([...bySheet.entries()]
    .sort((left, right) => left[0].localeCompare(right[0]))
    .map(([sheetId, totals]) => Object.freeze({
      sheetId,
      reviewerCount: totals.length,
      medianTotal: totals.length >= BLIND_REVIEW_PROTOCOL_V1.minimumReviewers ? median(totals) : null,
      lowestTotal: Math.min(...totals),
      highestTotal: Math.max(...totals),
    })));
}

/**
 * Turn a completed review into DT4 taste-memory drafts.
 *
 * This is the compatibility the lane was asked for: a professional's preference
 * enters the same ranking channel as a user's own selection, through
 * `createTasteEventV1`, carrying the same projected attributes and the same
 * measured findings. Nothing about the event says a designer produced it, which
 * is correct — taste memory ranks specifications, and where a preference came
 * from is the caller's business.
 *
 * Three refusals, each protecting a number downstream:
 *
 *  - Sheets below the protocol's reviewer minimum produce nothing.
 *  - A tie produces nothing. `BLIND_REVIEW_PROTOCOL_V1.ties` says why there is
 *    deliberately no tiebreak rule.
 *  - Pairs are formed only WITHIN a brief. A preference between answers to two
 *    different briefs is not a preference about design.
 */
export function blindReviewTasteDraftsV1(input: Readonly<{
  readonly key: BlindReviewKeyV1;
  readonly results: BlindReviewResultsV1;
  readonly cases: readonly LabCaseResultV1[];
  /**
   * What the reviewers actually saw. A review of lab-model renders produces NO
   * drafts: taste memory would then be learning a professional's judgement of
   * bar-glyph mock-ups and ranking real specifications with it.
   */
  readonly renderModel: LabRenderModelV1;
}>): readonly TasteEventDraftV1[] {
  if (input.renderModel !== 'shipped-renderer') return Object.freeze([]);
  if (input.key.seed !== input.results.seed) return Object.freeze([]);
  const summaries = new Map(summariseBlindReviewV1(input.results).map((entry) => [entry.sheetId, entry] as const));
  const caseById = new Map(input.cases.map((entry) => [entry.caseId, entry] as const));
  const byBoard = new Map<string, BlindReviewKeyEntryV1[]>();
  for (const entry of input.key.entries) {
    const list = byBoard.get(entry.boardId) ?? [];
    list.push(entry);
    byBoard.set(entry.boardId, list);
  }

  const drafts: TasteEventDraftV1[] = [];
  for (const boardId of [...byBoard.keys()].sort()) {
    const entries = [...byBoard.get(boardId)!].sort((left, right) => left.sheetId.localeCompare(right.sheetId));
    for (let first = 0; first < entries.length; first += 1) {
      for (let second = first + 1; second < entries.length; second += 1) {
        const left = entries[first]!;
        const right = entries[second]!;
        const leftSummary = summaries.get(left.sheetId);
        const rightSummary = summaries.get(right.sheetId);
        if (!leftSummary?.medianTotal || !rightSummary?.medianTotal) continue;
        if (leftSummary.medianTotal === rightSummary.medianTotal) continue;
        const winner = leftSummary.medianTotal > rightSummary.medianTotal ? left : right;
        const loser = winner === left ? right : left;
        const chosen = caseById.get(winner.caseId);
        const rejected = caseById.get(loser.caseId);
        if (!chosen?.spec || !chosen.plan || !rejected?.spec || !rejected.plan) continue;
        drafts.push(Object.freeze({
          briefDigest: chosen.spec.briefDigest as Sha256Hex,
          chosen: Object.freeze({
            specDigest: chosen.plan.specDigest,
            attributes: projectTasteAttributesV1(chosen.spec, chosen.findings),
            findings: chosen.findings,
          }),
          rejected: Object.freeze({
            specDigest: rejected.plan.specDigest,
            attributes: projectTasteAttributesV1(rejected.spec, rejected.findings),
            findings: rejected.findings,
          }),
        }));
      }
    }
  }
  return Object.freeze(drafts);
}

// ---------------------------------------------------------------------------
// The exported artifacts
// ---------------------------------------------------------------------------

/** A blank results file, ready for a reviewer to fill in. */
export function blindReviewResultsTemplateV1(sheet: BlindReviewSheetV1, reviewerId: string): string {
  const zeroed = Object.fromEntries(LAB_REVIEW_DIMENSION_IDS_V1.map((dimension) => [dimension, 3]));
  return `${JSON.stringify({
    version: DESIGN_LAB_BLIND_REVIEW_V1,
    seed: sheet.seed,
    scores: sheet.entries.map((entry) => ({
      sheetId: entry.sheetId,
      reviewerId,
      scores: zeroed,
      note: null,
    })),
  }, null, 2)}\n`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/gu, (character) => (
    character === '&' ? '&amp;'
      : character === '<' ? '&lt;'
        : character === '>' ? '&gt;'
          : character === '"' ? '&quot;' : '&#39;'
  ));
}

/**
 * The reviewer-facing contact sheet.
 *
 * Plain HTML referencing sibling image files by relative name — no scripts, no
 * fonts, no network. A reviewer opens it from the folder they were sent and it
 * works with no install; the same folder printed is the same review.
 */
export function renderBlindReviewIndexHtmlV1(
  sheet: BlindReviewSheetV1,
  imageName: (entry: BlindReviewEntryV1) => string,
): string {
  const dimensions = LAB_REVIEW_DIMENSIONS_V1.map((dimension) => `
      <li><strong>${escapeHtml(dimension.label)}</strong> — ${escapeHtml(dimension.question)}
        <ul><li>${escapeHtml(dimension.anchorLow)}</li><li>${escapeHtml(dimension.anchorMid)}</li><li>${escapeHtml(dimension.anchorHigh)}</li></ul>
      </li>`).join('');
  const admissibility = BLIND_REVIEW_ADMISSIBILITY_V1[sheet.renderModel];
  const cards = sheet.entries.map((entry) => `
    <section class="card">
      <h2>${escapeHtml(entry.sheetId)}</h2>
      <p class="meta">${escapeHtml(entry.briefKey)} · ${escapeHtml(entry.deliverable)} · ${entry.widthPx}&times;${entry.heightPx}</p>
      <img src="${escapeHtml(imageName(entry))}" alt="Candidate ${escapeHtml(entry.sheetId)}" width="${entry.widthPx}" height="${entry.heightPx}">
      <details><summary>The brief</summary>
        <p><strong>Objective.</strong> ${escapeHtml(entry.brief.objective)}</p>
        <p><strong>Hierarchy.</strong> ${escapeHtml(entry.brief.hierarchy.join(' / '))}</p>
        <p><strong>Required copy.</strong> ${escapeHtml(entry.brief.requiredCopy.join(' / '))}</p>
      </details>
      <table>
        <tr><th>dimension</th><th>1</th><th>2</th><th>3</th><th>4</th><th>5</th></tr>
        ${LAB_REVIEW_DIMENSIONS_V1.map((dimension) => `<tr><td>${escapeHtml(dimension.label)}</td><td>&#9744;</td><td>&#9744;</td><td>&#9744;</td><td>&#9744;</td><td>&#9744;</td></tr>`).join('')}
      </table>
    </section>`).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Blind design review</title>
<style>
  body { font: 16px/1.5 Georgia, serif; margin: 0 auto; max-width: 62rem; padding: 2rem; color: #1c1d21; background: #fff; }
  h1 { font-size: 1.6rem; } h2 { font-size: 1.1rem; margin: 0 0 .25rem; }
  .card { border: 1px solid #d9dade; border-radius: 6px; padding: 1rem; margin: 1.5rem 0; break-inside: avoid; }
  .meta { color: #4c4e57; font-size: .85rem; margin: 0 0 .75rem; }
  img { max-width: 100%; height: auto; border: 1px solid #d9dade; display: block; }
  table { border-collapse: collapse; margin-top: .75rem; font-size: .85rem; }
  th, td { border: 1px solid #d9dade; padding: .25rem .6rem; text-align: center; }
  th:first-child, td:first-child { text-align: left; }
  .protocol { background: #f6f6f8; border-left: 4px solid #245fc7; padding: 1rem 1.25rem; }
  .warning { background: #fdf1ef; border-left: 4px solid #c0392b; padding: 1rem 1.25rem; }
</style></head><body>
<h1>Blind design review</h1>
<div class="${sheet.renderModel === 'shipped-renderer' ? 'protocol' : 'warning'}">
  <p><strong>Render model: ${escapeHtml(sheet.renderModel)}.</strong> ${escapeHtml(admissibility)}</p>
</div>
<div class="protocol">
  <p>You are looking at ${sheet.entries.length} pieces of work. You have not been told what made any of
  them, and the sheets are in a shuffled order. Please do not look for a pattern — there is a real one,
  and finding it is what this review is designed to prevent.</p>
  <p><strong>Score independently.</strong> ${escapeHtml(BLIND_REVIEW_PROTOCOL_V1.independence)}.</p>
  <p><strong>Ties are fine.</strong> ${escapeHtml(BLIND_REVIEW_PROTOCOL_V1.ties)}.</p>
  <p><strong>Seed.</strong> <code>${escapeHtml(sheet.seed)}</code> — the shuffle is reproducible from this.</p>
</div>
<h2>The dimensions</h2>
<ul>${dimensions}</ul>
<p>Record your scores in the JSON file supplied with this folder. One row per sheet; every dimension is
required; whole numbers 1&ndash;5 only.</p>
${cards}
</body></html>
`;
}
