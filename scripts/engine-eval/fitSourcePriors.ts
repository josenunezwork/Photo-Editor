/**
 * Fits a source prior table (`sources/sourcePriorTable.ts`) from saved METADATA only:
 *
 * - `--budget-csv`: the committed error-budget per-case table. Per case, the route oracle's source won and main's
 *   source, when different, lost. Draft ids name the route after the last colon.
 * - `--dump`: a draft-choice dump. Only `manifest.json` and each case's `case.json` are read, never a pixel file.
 *   Per case, every rendered draft is an observation: the truth-best route won, the others lost.
 * - `--receipts`: a JSON manifest `{ "receipts": [{ "path", "features" }] }` of live-run receipts. Receipts do not
 *   record physical features, so the manifest supplies them. Only `diagnostics.workerSourceOutcomes[].kind/refused`
 *   is read (the kind as the live flow records it: `remove-mark`, `donor`, `lama`): a refusal is a failure, any other
 *   outcome counts as useful (it was admitted; whether it won is unknown).
 *
 * Cases carrying a source photo hash are split with `developmentSplit`: only the tune side is fitted. The check side
 * is scored in totals only: how many drafts the fitted table would have pruned, and how many of those were the
 * truth-best (a pruned winner is a regression). Receipts carry no photo hash and are fitted whole.
 *
 * No photo hash, case id, file name or path ever enters the table: observations carry closed-list features only.
 * Every input and output path is refused when it names a held-out folder, also through a link.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  addSourcePriorObservations, emptySourcePriorTable, isSourcePriorSourceKind, parseSourcePriorFeatures,
  serializeSourcePriorTable, shouldSkipSource, sourcePriorClassKey, sourcePriorSizeBand,
  type SourcePriorFeatures, type SourcePriorObservation, type SourcePriorTable,
} from '@/lib/automation/generalImage/sources/sourcePriorTable';
import { developmentSplit, type DevelopmentSplit } from './developmentSplit';
import { developmentPath } from './removalPhysicsBank';
import { isEntryModule } from '../lib/isEntryModule';

const FORBIDDEN = /holdout|heldout|held[-_]out/i;

/** One competition: the drafts it rendered or refused, with the photo-side split it belongs to. */
export interface SourcePriorCompetition {
  readonly split: DevelopmentSplit | 'live';
  readonly features: SourcePriorFeatures;
  readonly observations: readonly SourcePriorObservation[];
}

/** Draft route name (text after the last colon of a draft id) to source kind; baseline variants are unattributable. */
const ROUTE_KINDS: Readonly<Record<string, string>> = Object.freeze({
  donor: 'inpaint:donor', lama: 'inpaint:lama', 'match-ring': 'fill:match-ring', 'remove-mark': 'op:remove-mark',
});

export function routeSourceKind(draftId: string): string | null {
  const route = draftId.slice(draftId.lastIndexOf(':') + 1);
  return ROUTE_KINDS[route] ?? null;
}

const OPAQUE_FAMILIES = new Set(['opaque', 'badge']);
const GROUNDINGS: Readonly<Record<string, SourcePriorFeatures['grounding']>> = Object.freeze({
  find: 'tier1-sam', 'mark-stroke': 'tier1-mark-stroke',
});

/**
 * Physical features of a planted-mark case from its family and grounding. Planted marks are overlays; opaque labels
 * and badges block light, the other families are translucent ink; only the periodic family is known to sit on a
 * repeating surface. Surface kind is not recorded, so it stays unknown, and an unknown feature never prunes.
 */
export function plantedCaseFeatures(
  family: string, grounding: string, sizeBand: SourcePriorFeatures['sizeBand'] = 'unknown',
): SourcePriorFeatures {
  const base = family.replace(/^v[12]-/, '').replace(/-\d+(?:-(?:find|mark-stroke))?$/, '');
  return parseSourcePriorFeatures({
    requestClass: 'remove-overlay',
    surfaceKind: 'unknown',
    grounding: GROUNDINGS[grounding] ?? 'unknown',
    transmittance: OPAQUE_FAMILIES.has(base) ? 'opaque' : 'translucent',
    periodicity: base === 'periodic' ? 'periodic' : 'unknown',
    sizeBand,
  });
}

function parseCsv(text: string): Record<string, string>[] {
  const [header, ...lines] = text.trim().split('\n');
  const names = header!.split(',');
  return lines.map(line => {
    const cells = line.split(',');
    if (cells.length !== names.length) throw new Error('The per-case table has a quoted or malformed row.');
    return Object.fromEntries(names.map((name, i) => [name, cells[i]!]));
  });
}

export function competitionsFromBudgetCsv(text: string): SourcePriorCompetition[] {
  const cases = new Map<string, Map<string, Record<string, string>>>();
  for (const row of parseCsv(text)) {
    if (!cases.has(row.case!)) cases.set(row.case!, new Map());
    cases.get(row.case!)!.set(row.arm!, row);
  }
  const out: SourcePriorCompetition[] = [];
  for (const [id, arms] of cases) {
    const main = arms.get('main'), route = arms.get('route');
    if (!main || !route) throw new Error(`${id} lacks a main or route row.`);
    const features = plantedCaseFeatures(main.family!, main.grounding!);
    const winner = routeSourceKind(route.id!), chosen = routeSourceKind(main.id!);
    const observations: SourcePriorObservation[] = [];
    if (winner) observations.push({ features, sourceKind: winner, outcome: 'won' });
    if (chosen && chosen !== winner) observations.push({ features, sourceKind: chosen, outcome: 'lost' });
    out.push({ split: developmentSplit(main.sourceSha256!), features, observations });
  }
  return out;
}

interface StoredDumpCase {
  readonly group: string;
  readonly sourceSha256: string;
  readonly width: number;
  readonly height: number;
  readonly matte: { readonly roi: { readonly width: number; readonly height: number } };
  readonly candidates: readonly { readonly id: string; readonly truth: { readonly loss: number; readonly outsideChanged: number } }[];
}

/** The grounding of a dump case, from its id suffix (`-find` / `-mark-stroke`), else unknown. */
const dumpGrounding = (id: string) => id.endsWith('-mark-stroke') ? 'mark-stroke' : id.endsWith('-find') ? 'find' : 'unknown';

export function competitionFromDumpCase(id: string, stored: StoredDumpCase): SourcePriorCompetition {
  const sizeBand = sourcePriorSizeBand(stored.matte.roi.width * stored.matte.roi.height, stored.width * stored.height);
  const features = plantedCaseFeatures(stored.group, dumpGrounding(id), sizeBand);
  const ranked = stored.candidates.map(candidate => ({ kind: routeSourceKind(candidate.id), truth: candidate.truth }));
  const bestLoss = Math.min(...ranked.map(draft => draft.truth.loss));
  const bestOutside = Math.min(...ranked.filter(draft => draft.truth.loss === bestLoss).map(draft => draft.truth.outsideChanged));
  const winning = (draft: typeof ranked[number]) => draft.truth.loss === bestLoss && draft.truth.outsideChanged === bestOutside;
  const observations: SourcePriorObservation[] = [];
  const seen = new Set<string>();
  for (const draft of ranked) {
    if (!draft.kind || seen.has(draft.kind)) continue;
    seen.add(draft.kind);
    // A kind wins when any of its drafts ties the truth-best; tied winners all count as won.
    const won = ranked.some(other => other.kind === draft.kind && winning(other));
    observations.push({ features, sourceKind: draft.kind, outcome: won ? 'won' : 'lost' });
  }
  return { split: developmentSplit(stored.sourceSha256), features, observations };
}

async function safePath(path: string, mayCreate = false): Promise<string> {
  if (FORBIDDEN.test(path) || FORBIDDEN.test(resolve(path))) throw new Error('fitSourcePriors reads development metadata only.');
  return developmentPath(path, mayCreate);
}

export async function competitionsFromDump(directory: string): Promise<SourcePriorCompetition[]> {
  const root = await safePath(directory);
  const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8')) as { cases?: { id?: unknown }[] };
  if (!Array.isArray(manifest.cases)) throw new Error('The dump manifest lists no cases.');
  const out: SourcePriorCompetition[] = [];
  for (const entry of manifest.cases) {
    if (typeof entry.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(entry.id)) throw new Error('The dump manifest has a malformed case id.');
    const stored = JSON.parse(await readFile(join(root, entry.id, 'case.json'), 'utf8')) as StoredDumpCase;
    out.push(competitionFromDumpCase(entry.id, stored));
  }
  return out;
}

/**
 * Live receipts name a worker source by its layer-source request kind (`layerSourceProtocol.ts`), not by the source
 * kind the table is keyed on. Without this map every real receipt read as zero observations.
 */
const RECEIPT_KINDS: Readonly<Record<string, string>> = Object.freeze({
  'remove-mark': 'op:remove-mark', donor: 'inpaint:donor', lama: 'inpaint:lama',
});

export function competitionFromReceipt(features: SourcePriorFeatures, receipt: unknown): SourcePriorCompetition {
  const outcomes = (receipt as { diagnostics?: { workerSourceOutcomes?: unknown } } | null)?.diagnostics?.workerSourceOutcomes;
  const observations: SourcePriorObservation[] = [];
  for (const outcome of Array.isArray(outcomes) ? outcomes : []) {
    const { kind: recorded, refused } = (outcome ?? {}) as { kind?: unknown; refused?: unknown };
    const kind = typeof recorded === 'string' ? RECEIPT_KINDS[recorded] ?? recorded : recorded;
    if (!isSourcePriorSourceKind(kind) || typeof refused !== 'boolean') continue;
    observations.push({ features, sourceKind: kind, outcome: refused ? 'refused' : 'admitted' });
  }
  return { split: 'live', features, observations };
}

export async function competitionsFromReceipts(manifestPath: string): Promise<SourcePriorCompetition[]> {
  const path = await safePath(manifestPath);
  const manifest = JSON.parse(await readFile(path, 'utf8')) as { receipts?: { path?: unknown; features?: unknown }[] };
  if (!Array.isArray(manifest.receipts)) throw new Error('The receipt manifest lists no receipts.');
  const out: SourcePriorCompetition[] = [];
  for (const entry of manifest.receipts) {
    if (typeof entry.path !== 'string') throw new Error('A receipt entry has no path.');
    const features = parseSourcePriorFeatures(entry.features);
    const receiptPath = await safePath(resolve(dirname(path), entry.path));
    out.push(competitionFromReceipt(features, JSON.parse(await readFile(receiptPath, 'utf8')) as unknown));
  }
  return out;
}

/** Fits on everything but the check split. */
export function fitSourcePriorTable(toolkitRevision: string, competitions: readonly SourcePriorCompetition[]): SourcePriorTable {
  return addSourcePriorObservations(emptySourcePriorTable(toolkitRevision),
    competitions.filter(item => item.split !== 'check').flatMap(item => item.observations));
}

export interface SourcePriorPruneSummary {
  readonly competitions: number;
  readonly observations: number;
  /** Drafts the table would have left out. */
  readonly pruned: number;
  /** Of those, drafts that won (a regression if pruned). */
  readonly prunedWinners: number;
  /** Of those, drafts that were refused (wasted worker calls saved). */
  readonly prunedRefusals: number;
}

/** What the table would have pruned on the given competitions. Totals only. */
export function scoreSourcePriorPruning(
  table: SourcePriorTable, competitions: readonly SourcePriorCompetition[],
): SourcePriorPruneSummary {
  let observations = 0, pruned = 0, prunedWinners = 0, prunedRefusals = 0;
  for (const item of competitions) {
    for (const observation of item.observations) {
      observations += 1;
      const decision = shouldSkipSource(table, {
        ...observation.features, sourceKind: observation.sourceKind, toolkitRevision: table.toolkitRevision,
      });
      if (!decision.skip) continue;
      pruned += 1;
      if (observation.outcome === 'won') prunedWinners += 1;
      if (observation.outcome === 'refused') prunedRefusals += 1;
    }
  }
  return { competitions: competitions.length, observations, pruned, prunedWinners, prunedRefusals };
}

export interface SourcePriorFitReport {
  readonly table: SourcePriorTable;
  readonly fitted: SourcePriorPruneSummary;
  readonly check: SourcePriorPruneSummary;
  readonly skipCells: readonly string[];
}

export function fitAndScore(toolkitRevision: string, competitions: readonly SourcePriorCompetition[]): SourcePriorFitReport {
  const table = fitSourcePriorTable(toolkitRevision, competitions);
  const skipCells: string[] = [];
  for (const [key, kinds] of Object.entries(table.cells)) {
    const [requestClass, surfaceKind, grounding, transmittance, periodicity, sizeBand] = key.split('|');
    const features = parseSourcePriorFeatures({ requestClass, surfaceKind, grounding, transmittance, periodicity, sizeBand });
    for (const kind of Object.keys(kinds)) {
      if (shouldSkipSource(table, { ...features, sourceKind: kind, toolkitRevision }).skip) skipCells.push(`${sourcePriorClassKey(features)} ${kind}`);
    }
  }
  return {
    table,
    fitted: scoreSourcePriorPruning(table, competitions.filter(item => item.split !== 'check')),
    check: scoreSourcePriorPruning(table, competitions.filter(item => item.split === 'check')),
    skipCells,
  };
}

const line = (label: string, s: SourcePriorPruneSummary) => `${label}: ${s.competitions} competitions, ${s.observations} `
  + `drafts; would prune ${s.pruned} (winners ${s.prunedWinners}, refusals ${s.prunedRefusals}).`;

async function main() {
  const { values } = parseArgs({ options: {
    'budget-csv': { type: 'string' }, dump: { type: 'string', multiple: true }, receipts: { type: 'string', multiple: true },
    revision: { type: 'string' }, out: { type: 'string' },
  } });
  if (!values.revision) throw new Error('Pass --revision <toolkit revision> the inputs were observed under.');
  const competitions: SourcePriorCompetition[] = [];
  if (values['budget-csv']) competitions.push(...competitionsFromBudgetCsv(await readFile(await safePath(values['budget-csv']), 'utf8')));
  for (const dump of values.dump ?? []) competitions.push(...await competitionsFromDump(dump));
  for (const receipts of values.receipts ?? []) competitions.push(...await competitionsFromReceipts(receipts));
  if (!competitions.length) throw new Error('Pass --budget-csv, --dump or --receipts.');
  const report = fitAndScore(values.revision, competitions);
  const text = serializeSourcePriorTable(report.table);
  if (values.out) await writeFile(await safePath(values.out, true), text);
  process.stdout.write([
    `Cells ${Object.keys(report.table.cells).length}, ${text.length} bytes.`,
    line('Fitted (tune + live)', report.fitted),
    line('Check (totals only)', report.check),
    `Skip cells: ${report.skipCells.length ? report.skipCells.join('; ') : 'none'}.`,
  ].join('\n') + '\n');
}

if (isEntryModule(import.meta.url)) {
  main().catch(error => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
