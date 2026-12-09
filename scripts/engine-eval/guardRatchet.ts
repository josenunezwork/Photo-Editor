/** Compare complete engine guard receipts against the committed main ceilings and non-vacuous counter floors. */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  CORE_FLOW_GUARD_IDS,
  isNonVacuousGuardTriple,
  type CoreFlowGuardId,
  type GuardCounterTriple,
} from './guardCensusCoreFlow';
import { developmentPath } from './removalPhysicsBank';
import { isEntryModule } from '../lib/isEntryModule';

export const CENSUS_EXECUTION_TARGETS = [
  'overlayStrokeFootprint',
  'evaluatePersonSafety',
  'reviewFinalists',
  'corroboratesBoundaryFlux',
  'memoizeWorkerSources',
  'parseReviewModelResponse',
  'bracketSlotOrder',
  'prepareSubjectRecolor',
  'selectSubjectCutoutEdge',
  'createTasteExperimentV1',
  'readComparativeSteeringV1',
  'computePeakRiskWindows',
  'steerComparativeDraft',
  'computePhotoPhysicsProfile',
  'canExecuteNativeRoi',
  'detectNeutralOverlayStrokes',
  'fitRailExtrusion',
  'fitSilhouetteFacet',
  'executeMarkReplaceSandwich',
  'parseBlendSpec',
  'screenedPoissonBlend',
  'decontaminateMatteRim',
  'applyExteriorRingGrain',
  'detectDamage',
  'repairSurgicalDamage',
] as const;

export const REQUIRED_GUARD_TARGETS = [
  ...CENSUS_EXECUTION_TARGETS,
  'knockoutShadow',
  'removalCompetition',
  'workerRetry',
] as const;

export interface GuardCounts {
  readonly neighbourCells: number;
  readonly neighbourFailing: number;
  readonly workerCells: number;
  readonly workerFailing: number;
  readonly censusUnexpected: number;
  readonly neverEvaluated: number;
  readonly neverFired: number;
  readonly predicates: number;
  readonly replayCases: number;
  readonly physicsCases: number;
  readonly executed: Readonly<Record<string, number>>;
  readonly guardCounters?: Readonly<Partial<Record<CoreFlowGuardId, GuardCounterTriple>>>;
  readonly failures: Readonly<{ neighbours: readonly string[]; worker: readonly string[]; census: readonly string[] }>;
}

export type GuardCeilings = Omit<GuardCounts, 'executed' | 'guardCounters'> & { readonly revision: string };

export interface GuardRatchetFloorSpec {
  readonly schema: 1;
  readonly revision: string;
  readonly executionFloors: Readonly<Record<typeof REQUIRED_GUARD_TARGETS[number], number>>;
  readonly guardCounterFloors: Readonly<Record<CoreFlowGuardId, GuardCounterTriple>>;
}

interface PixelRow {
  readonly id: string;
  readonly grid: string;
  readonly route: string;
  readonly counts: Readonly<Record<string, number>>;
  readonly predicates?: Readonly<Record<string, { evaluated: number }>>;
}

interface CensusCaseRow {
  readonly id?: string;
  readonly bank: string;
  readonly allowed?: boolean | null;
  readonly expected?: boolean | null;
  readonly error?: string;
}

interface CensusReceipt {
  readonly revision: string;
  readonly cases: readonly CensusCaseRow[];
  readonly predicates: readonly { neverFired: boolean; unexercised: boolean }[];
  readonly executedCells: Readonly<Record<string, number>>;
  readonly guardCounters?: Readonly<Partial<Record<CoreFlowGuardId, GuardCounterTriple>>>;
  readonly failures?: Readonly<{ unexpectedIds?: readonly string[] }>;
}

const violationKeys = ['protected', 'excluded', 'exterior', 'alpha'] as const;
const cell = ({ id, grid }: PixelRow) => JSON.stringify([id, grid]);

function countCells(rows: readonly PixelRow[]) {
  if (!Array.isArray(rows) || rows.some((row: PixelRow) => typeof row.id !== 'string' || typeof row.grid !== 'string' || typeof row.route !== 'string'
    || !row.counts || violationKeys.some(key => !Object.hasOwn(row.counts, key))
    || Object.values(row.counts).some(value => !Number.isSafeInteger(value) || value < 0))) {
    throw new Error('Invalid pixel guard receipt.');
  }
  return {
    cells: new Set(rows.map(cell)).size,
    failures: [...new Set(rows.filter((row: PixelRow) => Object.entries(row.counts).some(([key, value]) => key !== 'edited' && value > 0))
      .map(cell))].sort(),
  };
}

export function guardCounts(neighbour: readonly PixelRow[], worker: readonly PixelRow[], census: CensusReceipt): GuardCounts {
  if (!/^[a-f0-9]{40}$/.test(census.revision) || !Array.isArray(census.predicates)
    || census.predicates.some(row => typeof row.unexercised !== 'boolean' || typeof row.neverFired !== 'boolean')) {
    throw new Error('Invalid predicate census receipt.');
  }
  const host = countCells(neighbour);
  const python = countCells(worker);
  const censusFailures = census.failures?.unexpectedIds
    ? [...new Set(census.failures.unexpectedIds)].sort()
    : [...new Set(census.cases
        .filter(row => Boolean(row.error) || (row.expected !== undefined && row.expected !== null && row.allowed !== row.expected))
        .map(row => row.id ?? ''))].filter(Boolean).sort();
  return {
    neighbourCells: host.cells,
    neighbourFailing: host.failures.length,
    workerCells: python.cells,
    workerFailing: python.failures.length,
    censusUnexpected: censusFailures.length,
    neverEvaluated: census.predicates.filter(row => row.unexercised === true).length,
    neverFired: census.predicates.filter(row => row.neverFired === true).length,
    predicates: census.predicates.length,
    replayCases: census.cases.filter(row => row.bank === 'replay').length,
    physicsCases: census.cases.filter(row => row.bank === 'physics-v2').length,
    failures: { neighbours: host.failures, worker: python.failures, census: censusFailures },
    ...(census.guardCounters ? { guardCounters: census.guardCounters } : {}),
    executed: {
      ...Object.fromEntries(CENSUS_EXECUTION_TARGETS.map(target => [target, census.executedCells[target] ?? 0])),
      knockoutShadow: worker.filter(row => row.id.startsWith('shadow/') &&
        (row.predicates?._uot_fit_drop_shadow?.evaluated ?? 0) > 0).length,
      removalCompetition: new Set(neighbour.filter(row => row.id.startsWith('competition/')).map(cell)).size,
      workerRetry: new Set(neighbour.filter(row => row.id.startsWith('worker-retry/')
        && row.route.includes('host:retry-source:')).map(cell)).size,
    },
  };
}

export function ratchetCounterIssues(
  observed: Readonly<Partial<Record<CoreFlowGuardId, GuardCounterTriple>>> | undefined,
  floors: GuardRatchetFloorSpec,
): string[] {
  const issues: string[] = [];
  if (floors.schema !== 1 || !/^[a-f0-9]{40}$/.test(floors.revision)) {
    issues.push('Invalid guardRatchet.json floor specification.');
    return issues;
  }
  for (const id of CORE_FLOW_GUARD_IDS) {
    const floor = floors.guardCounterFloors[id];
    if (!floor || !isNonVacuousGuardTriple(floor)) {
      issues.push(`${id} has a vacuous or missing floor in guardRatchet.json.`);
      continue;
    }
    const current = observed?.[id];
    if (!current || !isNonVacuousGuardTriple(current)) {
      issues.push(`${id} is vacuous or missing in guardCounters.`);
      continue;
    }
    for (const field of ['reached', 'triggered', 'adversarialRejected'] as const) {
      if (current[field] < floor[field]) {
        issues.push(`${id}.${field} fell from ${floor[field]} to ${current[field]}.`);
      }
    }
  }
  return issues;
}

export function ratchetIssues(counts: GuardCounts, baseline: GuardCeilings, floors?: GuardRatchetFloorSpec) {
  const issues: string[] = [];
  for (const key of ['neighbourFailing', 'workerFailing', 'censusUnexpected', 'neverEvaluated', 'neverFired'] as const) {
    if (counts[key] > baseline[key]) issues.push(`${key} rose from ${baseline[key]} to ${counts[key]}.`);
  }
  for (const key of ['neighbourCells', 'workerCells', 'replayCases', 'physicsCases'] as const) {
    if (counts[key] < baseline[key]) issues.push(`${key} fell from ${baseline[key]} to ${counts[key]}.`);
  }
  for (const guard of ['neighbours', 'worker', 'census'] as const) {
    const oldFailures = new Set(baseline.failures[guard]);
    const newFailures = counts.failures[guard].filter(item => !oldFailures.has(item));
    if (newFailures.length) issues.push(`${guard} added ${newFailures.length} failing cells.`);
  }
  for (const target of REQUIRED_GUARD_TARGETS) {
    const executions = counts.executed[target];
    const minExecutions = floors?.executionFloors[target] ?? 1;
    if (!Number.isSafeInteger(minExecutions) || minExecutions < 1) {
      issues.push(`${target} has an invalid execution floor.`);
    } else if (!Number.isSafeInteger(executions) || executions! < 1) {
      issues.push(`${target} did not execute.`);
    } else if (executions! < minExecutions) {
      issues.push(`${target} executions fell from ${minExecutions} to ${executions}.`);
    }
  }
  if (floors) {
    issues.push(...ratchetCounterIssues(counts.guardCounters, floors));
  }
  return issues;
}

if (isEntryModule(import.meta.url)) {
  const { values } = parseArgs({ args: process.argv.slice(2), options: {
    neighbours: { type: 'string' }, worker: { type: 'string' }, census: { type: 'string' }, out: { type: 'string' },
  } });
  if (!values.neighbours || !values.worker || !values.census) throw new Error('Supply --neighbours, --worker, and --census receipts.');
  const read = async (path: string) => JSON.parse(await readFile(await developmentPath(path), 'utf8'));
  const [neighbour, worker, census, baseline, floors] = await Promise.all([
    read(values.neighbours),
    read(values.worker),
    read(values.census),
    read(fileURLToPath(new URL('./guardRatchetMain.json', import.meta.url))),
    read(fileURLToPath(new URL('./guardRatchet.json', import.meta.url))) as Promise<GuardRatchetFloorSpec>,
  ]);
  const counts = guardCounts(neighbour, worker, census);
  const issues = ratchetIssues(counts, baseline, floors);
  const receipt = { revision: census.revision, main: baseline.revision, ratchetFloorRevision: floors.revision, pass: !issues.length, counts, issues };
  const output = JSON.stringify(receipt, null, 2) + '\n';
  if (values.out) await writeFile(await developmentPath(values.out, true), output, { flag: 'wx' });
  process.stdout.write(output);
  if (issues.length) process.exitCode = 1;
}
