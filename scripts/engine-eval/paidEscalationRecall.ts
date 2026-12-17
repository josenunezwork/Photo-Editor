/**
 * Paid-escalation recall meter. On a truth-labelled draft-choice bank (`oracleBudget.ts --dump-candidates`), a case is
 * "unfixable locally" when no local draft reaches a truth loss of at most 5 RGB levels: only a paid patch can fix it.
 * For every case this recomputes, with main's own functions on the bank's rasters, what main would decide after its
 * local draft:
 *
 * - the flow route (layerProgramFlow `removalEvidence`): `needsPaid(draft) = evaluateRemovalFloorTrigger(..).trigger
 *   || shouldEscalateRemoval(measureRemovalDraftDefects(..)).escalate` on the delivered draft, then vetoed when a
 *   passing runner draft does not need paid and is not an interior blotch the incumbent lacks;
 * - `measuredRemovalNeedsPaidPatch` (the asset-source route), split into its four reasons (retained contour, residual
 *   ink chroma, donor refusal with seam step > 14, broken boundary flux), each re-read with the same calls.
 *
 * It reports recall (escalated / unfixable) and false escalation (escalated / fixable) per trigger and overall, the
 * surface groups of the misses, and searches one trigger change (an OR-ed threshold on one signal already measured
 * for every draft) on a tune half of the photos, scored on the disjoint check half (split by sourceSha256).
 *
 * Inputs the bank does not record are SIMULATED and named in the report (`SIMULATED_INPUTS`). Measurement only, $0:
 * nothing here calls a provider or edits the flow. Paths are read by exact name; held-out paths are refused.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { scoreLayerCandidate } from '@/lib/automation/generalImage/measuredVerification';
import { measureBoundaryFlux, traceBoundaryFlux } from '@/lib/automation/generalImage/sources/boundaryFlux';
import {
  MARK_CONTOUR_LIMIT, measuredRemovalNeedsPaidPatch, measureRetainedMarkContour,
} from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import {
  evaluateRemovalFloorTrigger, interiorBlotchDominates, measureRemovalDraftDefects, shouldEscalateRemoval,
} from '@/lib/automation/generalImage/sources/removalFloorTrigger';
import { loadDraftChoiceDump, type DraftChoiceCase } from './draftChoiceEval';
import { developmentSplit } from './developmentSplit';
import { developmentPath } from './removalPhysicsBank';
import { isEntryModule } from '../lib/isEntryModule';

/** A case is fixable locally when some draft's truth loss is at most this many RGB levels. */
export const FIXABLE_MAX_LOSS = 5;
const FORBIDDEN = /hold[-_ ]?out|held[-_ ]?out/i;

export function refuseHeldOut(path: string): string {
  if (FORBIDDEN.test(path)) throw new Error(`Refusing a held-out path: ${path}`);
  return path;
}

/** Refuses held-out names in the path as written, as resolved, and after following symlinks (`--out` may not exist yet). */
export async function guardedPath(path: string, mayCreate = false): Promise<string> {
  refuseHeldOut(path);
  return refuseHeldOut(await developmentPath(path, mayCreate));
}

/** A label becomes a file name: one plain segment, no held-out name. */
export function safeLabel(label: string): string {
  refuseHeldOut(label);
  if (!/^[\w.-]+$/.test(label) || label === '.' || label === '..') throw new Error(`--label must be one plain file name, got ${label}`);
  return label;
}

/** What the bank does not record, and what this meter used in its place. */
export const SIMULATED_INPUTS: Readonly<Record<string, string>> = {
  core: 'grounded mark core = the bank matte alpha (resolveGroundedMark is not recorded)',
  triggerMatte: 'layerSourceVerificationMatte(source, matte) = the bank matte as recorded',
  donorRefused: 'true when the case has no donor draft (refused rungs are not recorded)',
  nativeSize: 'working size (downscale factor 1; native size is not recorded)',
  runners: 'every non-delivered draft in the bank (all passed hard checks), standing in for localRemovalRunners',
  gates: 'people check, isLive, grounded.reliable, paid-mark admission and allowPaidRemoval assumed to pass',
};

/** measuredRemovalNeedsPaidPatch reasons, in its own order. */
export type PaidPatchReason = 'retained-contour' | 'residual-ink-chroma' | 'donor-refused-seam' | 'broken-flux';

export interface DraftSignals {
  readonly id: string;
  readonly route: string;
  readonly delivered: boolean;
  /** Passed the hard checks. The flow only keeps hard-check-passing drafts as local runners; absent in old rows = passed. */
  readonly hardChecks?: boolean;
  /** Pixel-identical to the delivered draft (the flow skips such a runner). */
  readonly sameAsDelivered: boolean;
  readonly loss: number;
  readonly floor: { readonly trigger: boolean; readonly reasons: readonly string[] };
  readonly witness: { readonly escalate: boolean; readonly kinds: readonly string[] };
  /** interiorBlotchDominates(this draft's witness, the delivered draft's witness). */
  readonly blotchOverDelivered: boolean;
  readonly paidPatch: { readonly needs: boolean; readonly reasons: readonly PaidPatchReason[]; readonly outsideGuard: boolean };
  /** Every numeric signal already measured for this draft, by `floor.`, `witness.` or `physical.` name. */
  readonly features: Readonly<Record<string, number>>;
}

export interface EscalationRow {
  readonly id: string;
  readonly group: string;
  readonly sourceSha256: string;
  readonly unfixable: boolean;
  readonly bestLoss: number;
  readonly deliveredLoss: number | null;
  readonly drafts: readonly DraftSignals[];
}

// ── Pure core ────────────────────────────────────────────────────────────

/** An extra OR-ed clause on one signal: `feature >= threshold` (or `<=`). */
export interface TriggerClause {
  readonly feature: string;
  readonly direction: '>=' | '<=';
  readonly threshold: number;
}

export function clauseFires(draft: DraftSignals, clause: TriggerClause | null): boolean {
  if (!clause) return false;
  const value = draft.features[clause.feature];
  if (value === undefined || !Number.isFinite(value)) return false;
  return clause.direction === '>=' ? value >= clause.threshold : value <= clause.threshold;
}

export type FlowOutcome = 'escalate' | 'clean' | 'runner-veto' | 'no-draft';

/** The flow's needsPaid: floor trigger OR witness escalation (OR the extra clause). */
export function flowNeedsPaid(draft: DraftSignals, clause: TriggerClause | null = null): boolean {
  return draft.floor.trigger || draft.witness.escalate || clauseFires(draft, clause);
}

/** layerProgramFlow removalEvidence, from the delivered draft to the runner veto. */
export function flowDecision(row: EscalationRow, clause: TriggerClause | null = null): FlowOutcome {
  const delivered = row.drafts.find(draft => draft.delivered);
  if (!delivered) return 'no-draft';
  if (!flowNeedsPaid(delivered, clause)) return 'clean';
  const veto = row.drafts.some(draft => !draft.delivered && draft.hardChecks !== false && !draft.sameAsDelivered
    && !flowNeedsPaid(draft, clause) && !draft.blotchOverDelivered);
  return veto ? 'runner-veto' : 'escalate';
}

export interface Rate {
  readonly unfixable: number;
  readonly fixable: number;
  readonly hits: number;
  readonly falseEscalations: number;
  readonly recall: number;
  readonly falseEscalationRate: number;
}

export function rate(rows: readonly EscalationRow[], fires: (row: EscalationRow) => boolean): Rate {
  let unfixable = 0, fixable = 0, hits = 0, falseEscalations = 0;
  for (const row of rows) {
    const fired = fires(row);
    if (row.unfixable) { unfixable += 1; if (fired) hits += 1; } else { fixable += 1; if (fired) falseEscalations += 1; }
  }
  return { unfixable, fixable, hits, falseEscalations,
    recall: unfixable ? hits / unfixable : 0, falseEscalationRate: fixable ? falseEscalations / fixable : 0 };
}

const delivered = (row: EscalationRow) => row.drafts.find(draft => draft.delivered);

/** Recall and false escalation per trigger on the delivered draft, and for each route overall. */
export function triggerTable(rows: readonly EscalationRow[]): Record<string, Rate> {
  const table: Record<string, Rate> = {};
  const add = (name: string, fires: (draft: DraftSignals) => boolean) => {
    table[name] = rate(rows, row => { const d = delivered(row); return d ? fires(d) : false; });
  };
  add('flow:floor-trigger', d => d.floor.trigger);
  for (const reason of new Set(rows.flatMap(row => row.drafts.flatMap(d => d.floor.reasons)))) {
    add(`flow:floor:${reason}`, d => d.floor.reasons.includes(reason));
  }
  add('flow:witness', d => d.witness.escalate);
  for (const kind of new Set(rows.flatMap(row => row.drafts.flatMap(d => d.witness.kinds)))) {
    add(`flow:witness:${kind}`, d => d.witness.kinds.includes(kind));
  }
  add('flow:needsPaid (before runner veto)', d => flowNeedsPaid(d));
  table['flow:overall (after runner veto)'] = rate(rows, row => flowDecision(row) === 'escalate');
  for (const reason of ['retained-contour', 'residual-ink-chroma', 'donor-refused-seam', 'broken-flux'] as const) {
    add(`paidPatch:${reason}`, d => d.paidPatch.reasons.includes(reason));
  }
  add('paidPatch:overall', d => d.paidPatch.needs);
  table['either route'] = rate(rows, row => flowDecision(row) === 'escalate' || Boolean(delivered(row)?.paidPatch.needs));
  return table;
}

/** Unfixable cases main does not escalate on the flow route, by surface group and by why. */
export function missBreakdown(rows: readonly EscalationRow[]): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const row of rows) {
    if (!row.unfixable) continue;
    const outcome = flowDecision(row);
    if (outcome === 'escalate') continue;
    const byGroup = out[row.group] ??= {};
    byGroup[outcome] = (byGroup[outcome] ?? 0) + 1;
  }
  return out;
}

/** The repo's one tune/check split (developmentSplit): every case of one source photo lands on the same side. */
export function splitSide(sourceSha256: string): 'tune' | 'check' {
  return developmentSplit(sourceSha256);
}

export interface ClauseResult {
  readonly clause: TriggerClause;
  readonly tune: Rate;
  readonly check: Rate;
}

export interface ClauseSearch {
  readonly baseline: { readonly tune: Rate; readonly check: Rate };
  readonly best: ClauseResult | null;
  /** The next best clauses on tune, for context. */
  readonly runnersUp: readonly ClauseResult[];
}

/**
 * Searches one OR-ed clause on the flow route. A clause qualifies on tune when it adds escalations and its false
 * escalations do not exceed the baseline's; the best adds the most hits (ties: the threshold furthest from the nearest
 * fixable case's value, so the margin is widest). Thresholds are midpoints between observed tune values.
 */
export function searchClause(rows: readonly EscalationRow[], features?: readonly string[]): ClauseSearch {
  const tune = rows.filter(row => splitSide(row.sourceSha256) === 'tune');
  const check = rows.filter(row => splitSide(row.sourceSha256) === 'check');
  const fires = (clause: TriggerClause | null) => (row: EscalationRow) => flowDecision(row, clause) === 'escalate';
  const baseline = { tune: rate(tune, fires(null)), check: rate(check, fires(null)) };
  const names = features ?? [...new Set(rows.flatMap(row => row.drafts.flatMap(d => Object.keys(d.features))))].sort();
  const found: (ClauseResult & { margin: number })[] = [];
  for (const feature of names) {
    const values = [...new Set(tune.flatMap(row => row.drafts.map(d => d.features[feature]))
      .filter((value): value is number => value !== undefined && Number.isFinite(value)))].sort((a, b) => a - b);
    if (values.length < 2) continue;
    const fixableValues = tune.filter(row => !row.unfixable)
      .flatMap(row => row.drafts.map(d => d.features[feature]).filter((v): v is number => v !== undefined && Number.isFinite(v)));
    for (const direction of ['>=', '<='] as const) {
      let bestHere: (ClauseResult & { margin: number }) | null = null;
      for (let i = 0; i + 1 < values.length; i += 1) {
        const threshold = (values[i]! + values[i + 1]!) / 2;
        const clause = { feature, direction, threshold };
        const tuned = rate(tune, fires(clause));
        if (tuned.hits <= baseline.tune.hits || tuned.falseEscalations > baseline.tune.falseEscalations) continue;
        const margin = fixableValues.length
          ? Math.min(...fixableValues.map(v => direction === '>=' ? threshold - v : v - threshold).filter(m => m > 0), Infinity)
          : Infinity;
        const candidate = { clause, tune: tuned, check: rate(check, fires(clause)), margin };
        if (!bestHere || tuned.hits > bestHere.tune.hits || (tuned.hits === bestHere.tune.hits && margin > bestHere.margin)) {
          bestHere = candidate;
        }
      }
      if (bestHere) found.push(bestHere);
    }
  }
  found.sort((a, b) => b.tune.hits - a.tune.hits || b.margin - a.margin || a.clause.feature.localeCompare(b.clause.feature));
  const strip = ({ margin: _margin, ...rest }: ClauseResult & { margin: number }): ClauseResult => rest;
  return { baseline, best: found[0] ? strip(found[0]) : null, runnersUp: found.slice(1, 8).map(strip) };
}

/** A fixed clause (chosen elsewhere, for example on another bank) against the baseline, on all rows and per half. */
export function evaluateClause(rows: readonly EscalationRow[], clause: TriggerClause) {
  const fires = (c: TriggerClause | null) => (row: EscalationRow) => flowDecision(row, c) === 'escalate';
  const sides = { all: rows, tune: rows.filter(r => splitSide(r.sourceSha256) === 'tune'),
    check: rows.filter(r => splitSide(r.sourceSha256) === 'check') };
  return Object.fromEntries(Object.entries(sides).map(([name, part]) =>
    [name, { baseline: rate(part, fires(null)), clause: rate(part, fires(clause)) }])) as
    Record<'all' | 'tune' | 'check', { baseline: Rate; clause: Rate }>;
}

export function parseClause(text: string): TriggerClause {
  const match = /^\s*([\w.]+)\s*(>=|<=)\s*(-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*$/.exec(text);
  if (!match) throw new Error(`--clause is <feature>>=<number> or <feature><=<number>, got ${text}`);
  const threshold = Number(match[3]);
  if (!Number.isFinite(threshold)) throw new Error(`--clause threshold is not a finite number: ${text}`);
  return { feature: match[1]!, direction: match[2] as '>=' | '<=', threshold };
}

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
const fmtRate = (r: Rate) => `recall ${r.hits}/${r.unfixable} (${pct(r.recall)}), false escalation ${r.falseEscalations}/${r.fixable} (${pct(r.falseEscalationRate)})`;

export function formatReport(bank: string, rows: readonly EscalationRow[], consistency: { checked: number; mismatched: number }): string {
  const lines = [`# Paid-escalation recall on ${bank}`, '',
    `${rows.length} cases, ${rows.filter(r => r.unfixable).length} unfixable locally (no draft with truth loss <= ${FIXABLE_MAX_LOSS}),`
    + ` ${new Set(rows.map(r => r.sourceSha256)).size} source photos.`, '',
    '## Simulated inputs (not in the bank)', ...Object.entries(SIMULATED_INPUTS).map(([k, v]) => `- ${k}: ${v}`), '',
    `paidPatch reason split re-read == measuredRemovalNeedsPaidPatch on ${consistency.checked - consistency.mismatched}/${consistency.checked} drafts.`, '',
    '## Per trigger (delivered draft)'];
  for (const [name, r] of Object.entries(triggerTable(rows))) lines.push(`- ${name}: ${fmtRate(r)}`);
  lines.push('', '## Flow outcomes on unfixable cases');
  const outcomes: Record<string, number> = {};
  for (const row of rows) if (row.unfixable) outcomes[flowDecision(row)] = (outcomes[flowDecision(row)] ?? 0) + 1;
  lines.push(...Object.entries(outcomes).map(([k, v]) => `- ${k}: ${v}`));
  lines.push('', '## Flow misses by surface group');
  for (const [group, counts] of Object.entries(missBreakdown(rows)).sort()) {
    lines.push(`- ${group}: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  }
  const search = searchClause(rows);
  lines.push('', '## One trigger change (photo-grouped tune/check split)',
    `- baseline tune: ${fmtRate(search.baseline.tune)}`, `- baseline check: ${fmtRate(search.baseline.check)}`);
  if (search.best) {
    const { clause, tune, check } = search.best;
    lines.push(`- best: needsPaid ||= ${clause.feature} ${clause.direction} ${Number(clause.threshold.toFixed(4))}`,
      `  - tune: ${fmtRate(tune)}`, `  - check: ${fmtRate(check)}`,
      `  - check verdict: ${check.hits > search.baseline.check.hits && check.falseEscalations <= search.baseline.check.falseEscalations
        ? 'HOLDS (more recall, no more false escalation)' : 'DOES NOT HOLD'}`);
    lines.push('- runners-up:');
    for (const item of search.runnersUp) {
      lines.push(`  - ${item.clause.feature} ${item.clause.direction} ${Number(item.clause.threshold.toFixed(4))}: tune ${item.tune.hits}/${item.tune.falseEscalations}, check ${item.check.hits}/${item.check.falseEscalations}`);
    }
  } else {
    lines.push('- no single clause adds recall on tune without adding false escalation');
  }
  return `${lines.join('\n')}\n`;
}

// ── Measurement (reads rasters; main's functions unchanged) ────────────────

/** measuredRemovalNeedsPaidPatch's four reasons, re-read with the same calls it makes, in the same order. */
export function paidPatchReasons(before: Raster, incumbent: Raster, matte: ResolvedMatte, core: Uint8Array, donorRefused: boolean) {
  const score = scoreLayerCandidate({ kind: 'removal', before, after: incumbent, matte,
    groundedMarkTargets: [{ id: 'mark', roi: matte.roi, alpha: core }] });
  const reasons: PaidPatchReason[] = [];
  const outsideGuard = Boolean(score.outsideMatte.violatedPixels || score.personProtection?.violatedPixels);
  if (outsideGuard) return { reasons, outsideGuard, seamStep: score.seam.meanAddedStep };
  const retained = measureRetainedMarkContour(before, incumbent, core, true);
  if (retained !== null && retained > MARK_CONTOUR_LIMIT && retained <= 1) reasons.push('retained-contour');
  if (score.ringMatch?.residualInkChroma?.residualPixels) reasons.push('residual-ink-chroma');
  if (donorRefused && score.seam.meanAddedStep > 14) reasons.push('donor-refused-seam');
  const witnesses = traceBoundaryFlux(before, matte);
  const { errors } = measureBoundaryFlux(incumbent, witnesses);
  const sourceFlux = measureBoundaryFlux(before, witnesses);
  const broken = [0, 0, 0, 0];
  for (const [index, { face, exterior: [left, right] }] of witnesses.entries()) {
    const contrast = left.reduce((sum, value, channel) => sum + Math.abs(value - right[channel]!), 0) / 3;
    const error = errors[index]!;
    if (contrast >= 24 && 1 - error / contrast < 0.45 && error > sourceFlux.errors[index]! + contrast / 8) broken[face]!++;
  }
  if ((broken[0]! >= 3 && broken[1]! >= 3) || (broken[2]! >= 3 && broken[3]! >= 3)) reasons.push('broken-flux');
  return { reasons, outsideGuard, seamStep: score.seam.meanAddedStep };
}

function numericFeatures(prefix: string, record: object | undefined, out: Record<string, number>) {
  if (!record) return;
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === 'number' && Number.isFinite(value)) out[`${prefix}${key}`] = value;
    else if (typeof value === 'boolean') out[`${prefix}${key}`] = value ? 1 : 0;
    else if (value && typeof value === 'object' && !Array.isArray(value)) numericFeatures(`${prefix}${key}.`, value, out);
  }
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((value, index) => value === b[index]);

/** One bank case to one row, plus the count of drafts where the reason split disagreed with main's function. */
export function measureCase(item: DraftChoiceCase): { row: EscalationRow; mismatched: number; checked: number } | null {
  const view = item.view;
  if (!view) return null;
  const { before, matte } = view;
  const core = matte.alpha; // SIMULATED: see SIMULATED_INPUTS.core
  const donorRefused = !view.candidates.some(candidate => candidate.route === 'donor'); // SIMULATED
  const deliveredView = view.candidates.find(candidate => candidate.id === item.truth.mainChoice);
  const witnessOf = new Map(view.candidates.map(candidate => [candidate.id,
    measureRemovalDraftDefects({ before, draft: candidate.raster, matte, core })]));
  let mismatched = 0;
  const drafts = view.candidates.map((candidate): DraftSignals => {
    const witness = witnessOf.get(candidate.id)!;
    const floor = evaluateRemovalFloorTrigger({ before, incumbent: candidate.raster, matte, core, donorRefused });
    const split = paidPatchReasons(before, candidate.raster, matte, core, donorRefused);
    const needs = measuredRemovalNeedsPaidPatch({ before, incumbent: candidate.raster, matte, core, donorRefused });
    if (needs !== split.reasons.length > 0) mismatched += 1;
    const features: Record<string, number> = {};
    numericFeatures('floor.', floor.signals, features);
    features['floor.score'] = floor.score;
    numericFeatures('witness.', witness.scores, features);
    features['paidPatch.seamStep'] = split.seamStep;
    numericFeatures('physical.', candidate.physical as object | undefined, features);
    delete features['physical.baseline'];
    const truth = item.truth.candidates.find(entry => entry.id === candidate.id)!.truth;
    return {
      id: candidate.id, route: candidate.route,
      delivered: candidate === deliveredView,
      hardChecks: candidate.hardChecks,
      sameAsDelivered: candidate !== deliveredView && Boolean(deliveredView) && sameBytes(candidate.raster.data, deliveredView!.raster.data),
      loss: truth.loss,
      floor: { trigger: floor.trigger, reasons: [...floor.reasons] },
      witness: { escalate: shouldEscalateRemoval(witness).escalate, kinds: [...witness.kinds] },
      blotchOverDelivered: deliveredView ? interiorBlotchDominates(witness, witnessOf.get(deliveredView.id)!) : false,
      paidPatch: { needs, reasons: split.reasons, outsideGuard: split.outsideGuard },
      features,
    };
  });
  // A draft that failed the hard checks is never a local solution (the flow does not keep it as a runner).
  const losses = item.truth.candidates.filter(candidate => candidate.hardChecks).map(candidate => candidate.truth.loss);
  const bestLoss = losses.length ? Math.min(...losses) : Infinity;
  return {
    row: {
      id: item.truth.id, group: item.truth.group, sourceSha256: item.truth.sourceSha256,
      unfixable: !(bestLoss <= FIXABLE_MAX_LOSS), bestLoss,
      deliveredLoss: drafts.find(draft => draft.delivered)?.loss ?? null, drafts,
    },
    mismatched, checked: drafts.length,
  };
}

export async function main(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({ args: [...argv], options: {
    bank: { type: 'string' }, out: { type: 'string' }, rows: { type: 'string' }, label: { type: 'string' },
    clause: { type: 'string' },
  } });
  if (!values.out || (!values.bank && !values.rows)) {
    throw new Error('Usage: paidEscalationRecall.ts --bank <dump dir> | --rows <rows.json>  --out <dir> [--label name]');
  }
  const label = safeLabel(values.label ?? (values.bank ? values.bank.split('/').filter(Boolean).pop()! : 'rows'));
  const out = await guardedPath(values.out, true);
  await mkdir(out, { recursive: true });
  await guardedPath(out);
  let rows: EscalationRow[];
  let consistency = { checked: 0, mismatched: 0 };
  if (values.bank) {
    const { cases } = await loadDraftChoiceDump(await guardedPath(values.bank));
    rows = [];
    for (const item of cases) {
      const measured = measureCase(item);
      if (!measured) continue;
      rows.push(measured.row);
      consistency = { checked: consistency.checked + measured.checked, mismatched: consistency.mismatched + measured.mismatched };
    }
    await writeFile(join(out, `${label}.rows.json`), JSON.stringify({ consistency, rows }));
  } else {
    const stored = JSON.parse(await readFile(await guardedPath(values.rows!), 'utf8')) as { consistency: typeof consistency; rows: EscalationRow[] };
    rows = stored.rows;
    if (rows.some(row => row.drafts.some(draft => typeof draft.hardChecks !== 'boolean'))) {
      throw new Error('--rows file predates the hardChecks field (stale rows): regenerate it with --bank.');
    }
    consistency = stored.consistency;
  }
  let report = formatReport(label, rows, consistency);
  const fixed = values.clause ? parseClause(values.clause) : null;
  if (fixed) {
    const result = evaluateClause(rows, fixed);
    report += `\n## Fixed clause ${fixed.feature} ${fixed.direction} ${fixed.threshold}\n`
      + Object.entries(result).map(([side, { baseline, clause }]) =>
        `- ${side}: baseline ${fmtRate(baseline)}; with clause ${fmtRate(clause)}`).join('\n') + '\n';
  }
  await writeFile(join(out, `${label}.report.md`), report);
  await writeFile(join(out, `${label}.report.json`), JSON.stringify({
    bank: label, simulated: SIMULATED_INPUTS, consistency, triggers: triggerTable(rows), misses: missBreakdown(rows),
    search: searchClause(rows), ...(fixed ? { fixedClause: { clause: fixed, result: evaluateClause(rows, fixed) } } : {}),
  }, null, 2));
  process.stdout.write(report);
  return 0;
}

if (isEntryModule(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
