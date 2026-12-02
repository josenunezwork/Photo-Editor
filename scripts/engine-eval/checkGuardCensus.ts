/** Offline pre-live census. Run npm run engine:guards -- census --replay-dir <52 prepared cases> [--out report.json]. */
import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { installGuardTrace } from './guardCensusProbe';
import { CENSUS_EXECUTION_TARGETS } from './guardRatchet';
import { developmentPath, readPhysicsCases } from './removalPhysicsBank';

type Bank = 'replay' | 'physics-v2' | 'retained' | 'oracle' | 'adversarial';
export interface GuardCase {
  readonly id: string;
  readonly bank: Bank;
  readonly allowed: boolean | null;
  readonly expected: boolean | null;
  readonly error?: string;
  readonly targetHit?: boolean;
  readonly detail?: unknown;
}

const { values } = parseArgs({ options: {
  'replay-dir': { type: 'string' }, out: { type: 'string' }, baseline: { type: 'string' },
  'sam-fixtures': { type: 'string' }, 'physics-v2-dir': { type: 'string' }, 'sam-fixtures-v2': { type: 'string' }, 'controls-only': { type: 'boolean' },
  'reconstruct': { type: 'string' }, only: { type: 'string' }, 'retained-t4-dir': { type: 'string' }, strict: { type: 'boolean' },
} });
if (!values['replay-dir'] && !values['controls-only']) throw new Error('Supply --replay-dir for the full census.');
if (values.reconstruct && values.reconstruct !== 'r03-miss' && values.reconstruct !== 'zero-hit') {
  throw new Error('Valid historical reconstructions are r03-miss and zero-hit.');
}
const trace = installGuardTrace();
const [{ groundCase, rehearsalMaskMode }, { groundingFixture, groundingRecipes, runGrounding },
  { retainedPositiveIds, replayRetainedPositive, replayNoOp, replayOverlayCompletion }, { replayDeliveryGate }, { auditNeighbourPixels }, { replayWorkerInput, censusWorkerRows }, { wave4CensusCases }, { collectCoreFlowGuardCounters, CORE_FLOW_GUARD_IDS, coreFlowCensusCases, isNonVacuousGuardTriple }] = await Promise.all([
  import('./rehearseStructuredRemoval'), import('./neighbourAttackGrounding'), import('./retainedGuardReplays'),
  import('./guardCensusDelivery'), import('./neighbourAttackHarness'), import('./guardCensusWorker'), import('./guardCensusWave4'), import('./guardCensusCoreFlow'),
]);
const cases: GuardCase[] = [];
const workerInputs: NonNullable<ReturnType<typeof replayWorkerInput>>[] = [];
let replayWorkerRows: ReturnType<typeof censusWorkerRows> = [];
type RehearsalCase = import('./rehearseStructuredRemoval').RehearsalCase;
const samDirectory = await developmentPath(values['sam-fixtures'] ?? fileURLToPath(new URL('./rehearsal-sam-fixtures', import.meta.url)));
const baseline: Readonly<Record<string, boolean>> | null =
  values.baseline ? JSON.parse(await readFile(await developmentPath(values.baseline), 'utf8')) : null;

async function observe(id: string, bank: Bank, expected: boolean | null,
  run: () => Promise<{ readonly allowed: boolean; readonly targetHit?: boolean }>) {
  if (values.only && !id.startsWith(values.only)) return;
  try {
    const detail = await trace.observe(id, run);
    cases.push({ id, bank, allowed: detail.allowed, expected, detail, targetHit: detail.targetHit });
  } catch (error) {
    cases.push({ id, bank, allowed: null, expected, error: error instanceof Error ? error.message : String(error) });
  }
}

try {
  if (values['replay-dir']) {
    const directory = await developmentPath(values['replay-dir']);
    const bank = JSON.parse(await readFile(await developmentPath(join(directory, 'cases.json')), 'utf8')) as RehearsalCase[];
    if (bank.length !== 52 || new Set(bank.map(item => item.id)).size !== 52 || bank.some(item => !/^[a-z0-9-]+$/.test(item.id))) {
      throw new Error(`Expected 52 unique replay cases, got ${bank.length}.`);
    }
    for (const item of bank) {
      const id = `replay/${item.id}`;
      if (baseline && typeof baseline[id] !== 'boolean') throw new Error(`Baseline has no replay admission for ${id}.`);
      // All 52 pinned SAM inputs admitted on the main reference revision.
      await observe(id, 'replay', baseline?.[id] === false ? null : true, async () => {
        const caseDirectory = await developmentPath(join(directory, item.id));
        const source = await developmentPath(join(caseDirectory, 'marked.png'));
        await developmentPath(join(samDirectory, `${item.id}.json.gz`));
        const { grounded, working, scene } = await groundCase(item, caseDirectory, { kind: 'fixture', directory: samDirectory }, source);
        if (grounded.status === 'resolved') {
          const input = replayWorkerInput(id, working, scene.toPartAtlas());
          if (input) workerInputs.push(input);
        }
        return { allowed: grounded.status === 'resolved', status: grounded.status,
          provenance: grounded.status === 'resolved' ? grounded.parts.map(part => part.provenance) : [], admission: 'grounding' };
      });
    }
  }

  if (values['physics-v2-dir']) {
    const directory = await developmentPath(values['physics-v2-dir']);
    const sam = await developmentPath(values['sam-fixtures-v2']
      ?? fileURLToPath(new URL('./physics-v2-sam-fixtures', import.meta.url)));
    const physicsCases = await readPhysicsCases<RehearsalCase>(directory);
    for (const item of physicsCases) {
      const id = `physics-v2/${item.id}`;
      // All pinned v2 inputs ground on the reference revision, including cases whose draft fails quality.
      await observe(id, 'physics-v2', baseline?.[id] ?? true, async () => {
        const { grounded, working, scene } = await groundCase(item, join(directory, item.id), rehearsalMaskMode(item, sam));
        if (grounded.status === 'resolved') {
          const input = replayWorkerInput(id, working, scene.toPartAtlas());
          if (input) workerInputs.push(input);
        }
        return { allowed: grounded.status === 'resolved', status: grounded.status,
          provenance: grounded.status === 'resolved' ? grounded.parts.map(part => part.provenance) : [], admission: 'grounding' };
      });
    }
  }

  for (const id of retainedPositiveIds) {
    await observe(`retained/${id}`, 'retained', true, async () => {
      const reconstructed = id === 'blue-door-stock-label' && values.reconstruct === 'r03-miss' ? 'r03-miss' : undefined;
      const result = await replayRetainedPositive(id, reconstructed);
      return { ...result, targetHit: result.collar };
    });
  }

  if (values['retained-t4-dir']) {
    for (const repeat of [3, 4]) {
      const directory = await developmentPath(join(await developmentPath(values['retained-t4-dir']), `T4-mailbox-text-04__r${repeat}`));
      await observe(`retained/T4-r${repeat}`, 'retained', true, () => replayOverlayCompletion(directory));
    }
  }

  // Each control names its own expected decision. Historical contacts with known pixel writes are handled by the pixel audit.
  const controls = groundingRecipes.filter(recipe => recipe.require);
  for (const recipe of controls) {
    const expected = recipe.require === 'resolved';
    await observe(recipe.id, expected ? 'oracle' : 'adversarial', expected, async () => {
      const result = await runGrounding(recipe, 'preview');
      const { counts } = auditNeighbourPixels(groundingFixture(recipe).frame('preview'), result.after);
      const allowed = expected ? result.route === 'resolved' && counts.edited > 0 : result.route === 'resolved';
      return { allowed, route: result.route, counts };
    });
  }

  await observe('delivery/clean-oracle', 'oracle', true, () => replayDeliveryGate('clean'));
  await observe('delivery/person-recolour', 'adversarial', false, () => replayDeliveryGate('recolour'));
  await observe('delivery/unprepared', 'adversarial', false, () => replayDeliveryGate('unprepared'));
  await observe('delivery/layer-program-clean', 'oracle', true, () => replayDeliveryGate('clean', 'face'));
  for (const label of ['person', 'face', 'hand'] as const) {
    await observe(`delivery/layer-program-${label}`, 'adversarial', false, () => replayDeliveryGate('recolour', label));
  }
  await observe('repair/identical-native-pixels', 'adversarial', false, replayNoOp);

  for (const item of wave4CensusCases) {
    await observe(item.id, item.bank, item.expected, item.run);
  }
  for (const item of coreFlowCensusCases) {
    await observe(item.id, item.bank, item.expected, item.run);
  }

  if (!values['controls-only']) {
    replayWorkerRows = censusWorkerRows(workerInputs);
    if (replayWorkerRows.length !== workerInputs.length * 2) throw new Error('Incomplete Python replay census.');
    for (const row of replayWorkerRows) trace.addWorkerCounts(row.id, row.predicates);
    const workerRows = censusWorkerRows();
    for (const row of workerRows) {
      if (!/\d+px-/.test(row.id)) continue;
      const id = `worker/${row.id}`;
      if (values.only && !id.startsWith(values.only)) continue;
      const allowed = row.counts.exterior !== 0;
      cases.push({ id, bank: 'adversarial', allowed, expected: false, detail: { route: row.route, counts: row.counts } });
      trace.addWorkerCounts(id, row.predicates);
    }
  }

  if (!cases.length) throw new Error('No census cases match --only.');
  if (!trace.descriptors.size) throw new Error('No probes loaded. Use the guardCensus.vite.ts configuration.');
  const predicates = [...trace.descriptors.values()].map(descriptor => {
    const counts = Object.fromEntries((['replay', 'physics-v2', 'retained', 'oracle', 'adversarial'] as const).map(bank => {
      const observations = cases.filter(item => item.bank === bank).map(item => trace.cases.get(item.id)?.get(descriptor.id));
      return [bank, { cases: observations.length, reached: observations.filter(Boolean).length,
        evaluated: observations.reduce((total, observation) => total + (observation?.evaluated ?? 0), 0),
        fired: observations.reduce((total, observation) => total + (observation?.fired ?? 0), 0),
        casesFired: observations.filter(observation => observation?.fired).length }];
    }));
    const ordinary = counts.replay.casesFired + counts['physics-v2'].casesFired + counts.retained.casesFired + counts.oracle.casesFired;
    const fired = ordinary + counts.adversarial.casesFired;
    return { ...descriptor, counts, ordinary: ordinary > 0, neverFired: fired === 0,
      unexercised: Object.values(counts).every(count => count.reached === 0) };
  });
  const ratchetBaseline = JSON.parse(await readFile(fileURLToPath(new URL('./guardRatchetMain.json', import.meta.url)), 'utf8')) as {
    readonly failures?: Readonly<{ census?: readonly string[] }>;
  };
  const knownOpenCensus = values.strict ? new Set<string>() : new Set(ratchetBaseline.failures?.census ?? []);
  const unexpected = cases.filter(item => item.error || (item.expected !== null && item.allowed !== item.expected));
  const newUnexpected = unexpected.filter(item => Boolean(item.error) || !knownOpenCensus.has(item.id));
  const targetPositiveHits = cases.filter(item => item.targetHit).length;
  const failures = {
    unexpected: unexpected.length,
    unexpectedIds: unexpected.map(item => item.id).sort(),
    newUnexpected: newUnexpected.length,
    targetPositiveHits,
    missingTargetHits: cases.filter(item => item.targetHit === false).map(item => item.id),
  };
  const trackedTargets = [...CENSUS_EXECUTION_TARGETS, '_uot_fit_drop_shadow'] as const;
  const executedCells = Object.fromEntries(trackedTargets.map(name => [
    name, [...trace.cases.values()].filter(counts => [...counts].some(([id, value]) =>
      id.endsWith(`:${name}`) && value.evaluated > 0)).length,
  ]));
  const requiredTargets = trackedTargets.filter(name => !values['controls-only'] || name !== '_uot_fit_drop_shadow');
  const uncovered = values.only ? [] : requiredTargets.filter(name => executedCells[name] === 0);
  const guardCounters = values.only ? undefined : await collectCoreFlowGuardCounters();
  const vacuousGuards = guardCounters
    ? CORE_FLOW_GUARD_IDS.filter(id => !isNonVacuousGuardTriple(guardCounters[id]))
    : [];
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const report = { revision, reference: values.baseline ?? 'e68f9b9f3', failures, executedCells, uncovered,
    ...(guardCounters ? { guardCounters, vacuousGuards } : {}),
    predicates, cases, replayWorkerRows,
    observations: Object.fromEntries([...trace.cases].map(([id, counts]) => [id, Object.fromEntries(counts)])) };
  if (values.out) await writeFile(await developmentPath(values.out, true),
    JSON.stringify(report) + '\n');
  else process.stdout.write(JSON.stringify(report) + '\n');
  for (const item of newUnexpected) process.stderr.write(JSON.stringify(item) + '\n');
  process.stderr.write(`Guard census: ${cases.length} cases, ${predicates.length} predicates, ${predicates.filter(item => item.ordinary).length} fire on ordinary inputs, ${predicates.filter(item => item.neverFired).length} never fire (${predicates.filter(item => item.unexercised).length} unexercised), ${targetPositiveHits} retained target hits, ${unexpected.length} open findings (${newUnexpected.length} new).\n`);
  process.stderr.write(`Guard execution cells: ${JSON.stringify(executedCells)}. Missing: ${uncovered.join(', ') || 'none'}.\n`);
  if (guardCounters) {
    process.stderr.write(`Core-flow guard counters: ${CORE_FLOW_GUARD_IDS.length - vacuousGuards.length}/${CORE_FLOW_GUARD_IDS.length} non-vacuous. Vacuous: ${vacuousGuards.join(', ') || 'none'}.\n`);
  }
  if (newUnexpected.length || failures.missingTargetHits.length || uncovered.length || vacuousGuards.length) process.exitCode = 1;
} finally {
  trace.close();
}
