/**
 * Keyless Agent Run canary. It drives the local planner's real closed turn
 * envelopes through plan → observe → act → visual review → finish without
 * importing a provider transport or consulting credentials.
 */
import { planLocalTurn } from '../src/lib/automation/agent/local/agentLocalPlanner';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgentLocalPlannerInputV1 } from '../src/lib/automation/agent/local/agentLocalPlanner';
import type { AgentJournalEntryV1, AgentReadResultV1 } from '../src/lib/automation/agent/agentRunProtocol';

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

function input(overrides: Partial<AgentLocalPlannerInputV1> = {}): AgentLocalPlannerInputV1 {
  return {
    goal: 'Add an exposure adjustment to the whole image with exposure 0.5.',
    runId: 'agent-local-planner-canary', turn: 1,
    budget: { maxTurns: 8, maxMutations: 4, maxVisualObservations: 5 },
    observation: {
      localBinding: { documentId: 'canary-document', revision: 1, width: 2, height: 2 },
      observationDigest: HASH_A, commandCatalogGeneration: HASH_B,
      documentGraph: { version: 'agent-document-graph-v1', document: { revision: 1, width: 2, height: 2 }, activeHandle: 'layer-1', graphDigest: 'c'.repeat(64), layers: [{ handle: 'layer-1', parentHandle: null, type: 'raster', visible: true, locked: false, opacityBps: 10000, blendMode: 'normal', hasMask: false, maskEnabled: false, clipToBelow: false, adjustmentScope: 'backdrop', effectTypes: [], styleTypes: [], transform: { offsetX: 0, offsetY: 0, width: 2, height: 2, rotationMilliDegrees: 0 } }] },
      summary: { document: { revision: 1, width: 2, height: 2 }, activeLayer: { type: 'raster', visible: true, locked: false, effectCount: 0, maskCount: 0, styleCount: 0 }, selection: null, structure: { layerCount: 1, groupCount: 0, visibleLayerCount: 1 } },
    }, journal: [], readResults: [], ...overrides,
  };
}

function entry(turn: number, tool: string, sideEffect: AgentJournalEntryV1['sideEffect'], revisionAfter = 1): AgentJournalEntryV1 {
  return { turn, actionId: `canary-${turn}-${tool}`, kind: 'execution', tool, outcome: 'ok', sideEffect, revisionBefore: 1, revisionAfter, summaryCode: 'executed', errorCode: null };
}

export async function runKeylessAgentRunCanary(): Promise<{ readonly classification: 'keyless-agent-run-passed'; readonly providerDispatches: 0; readonly terminalOutcome: 'completed'; readonly journalEntries: number; readonly receipt: Readonly<{ readonly model: 'agent-local-planner-v1'; readonly terminalOutcome: 'completed' }> }> {
  const plan = await planLocalTurn(input({ planArmed: true }));
  if (plan.kind !== 'turn' || plan.envelope.proposal.kind !== 'plan-proposal') throw new Error('canary-plan-missing');
  const observe = await planLocalTurn(input({ turn: 2, journal: [entry(1, 'none', 'none')] }));
  if (observe.kind !== 'turn' || observe.envelope.proposal.kind !== 'tool-call' || observe.envelope.proposal.tool !== 'gimpshop.inspect_image') throw new Error('canary-observe-missing');
  const readResults: readonly AgentReadResultV1[] = [{ actionId: 'canary-read', observationDigest: HASH_A, documentRevision: 1, result: { version: 'agent-image-inspection-v1', scope: 'document', sampleCount: 4, metrics: { 'luminance-percentiles': { p01: 1, p50: 4000, p99: 9999 } }, digest: 'd'.repeat(64) } }];
  const act = await planLocalTurn(input({ turn: 3, journal: [entry(1, 'none', 'none'), entry(2, 'gimpshop.inspect_image', 'none')], readResults }));
  if (act.kind !== 'turn' || act.envelope.proposal.kind !== 'tool-call' || act.envelope.proposal.tool !== 'gimpshop.add_adjustment') throw new Error('canary-act-missing');
  const journal = [entry(1, 'none', 'none'), entry(2, 'gimpshop.inspect_image', 'none'), entry(3, 'gimpshop.add_adjustment', 'mutation', 2), entry(4, 'none', 'visual-observation', 2)];
  const finish = await planLocalTurn(input({ turn: 5, journal, readResults }));
  if (finish.kind !== 'turn' || finish.envelope.proposal.kind !== 'finish' || finish.envelope.proposal.outcomeCode !== 'completed') throw new Error('canary-terminal-missing');
  return { classification: 'keyless-agent-run-passed', providerDispatches: 0, terminalOutcome: 'completed', journalEntries: journal.length, receipt: { model: 'agent-local-planner-v1', terminalOutcome: 'completed' } };
}

export function isDirectLocalPlannerCanaryEntry(entryPath: string | undefined = process.argv[1], moduleUrl: string = import.meta.url): boolean {
  if (!entryPath) return false;
  if (resolve(entryPath) === fileURLToPath(moduleUrl)) return true;
  return /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(entryPath);
}

if (isDirectLocalPlannerCanaryEntry()) {
  runKeylessAgentRunCanary().then((result) => console.log(JSON.stringify(result))).catch((error: unknown) => { console.error(error instanceof Error ? error.message : 'canary-failed'); process.exitCode = 1; });
}
