/**
 * One-turn, key-backed compatibility canary for the fixed Agent Run route.
 * It never supplies editor pixels, files, images, provider text, IDs, keys, or arguments to stdout.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAgentProviderTurnV1 } from '../src/lib/automation/agent/agentProviderTurn';
import { AGENT_RUN_PROFILE, AGENT_RUN_PROTOCOL_VERSION, type AgentTurnResponseV1 } from '../src/lib/automation/agent/agentRunProtocol';
import { disposeGeminiNodeResponder, geminiNodeResponder, resolveGeminiApiKey } from '../src/lib/automation/provider/geminiNodeTransport';
import { GEMINI_AGENT_RUN_MODEL } from '../src/lib/automation/provider/providerDefaults';
import { ProviderCassetteError } from '../src/lib/automation/provider/providerCassette';
import { createCassetteTransport, parseCassetteModeArgs } from './provider-cassette-io';
import { createProviderDeadline } from './provider-deadline';

const HASH = 'a'.repeat(64);
const CANARY_ID = 'agent-run-gemini-canary';
const EXACT_FLAGS = new Set(['--live', '--allow-remote-content', '--max-provider-dispatches=2']);
const MAX_PROVIDER_DISPATCHES = 2;

type CanaryClassification =
  | 'accepted-exact-proposal'
  | 'cassette-corpus-empty'
  | 'cassette-miss'
  | 'invalid-cli-arguments'
  | 'provider-call-cap-exceeded'
  | 'provider-error'
  | 'provider-timeout'
  | 'provider-unavailable'
  | 'proposal-rejected';

type CanaryOutput = Readonly<{
  classification: CanaryClassification;
  providerDispatches: number;
  status: 'accepted' | 'failed';
}>;

type Responder = ReturnType<typeof geminiNodeResponder>;

export interface GeminiCanaryDependencies {
  createDeadline: typeof createProviderDeadline;
  createResponder: typeof geminiNodeResponder;
  disposeResponder: typeof disposeGeminiNodeResponder;
  resolveApiKey: typeof resolveGeminiApiKey;
  runTurn: typeof runAgentProviderTurnV1;
  /**
   * Cassette corpus root. Production leaves it undefined so the transport falls
   * back to the repository corpus. It exists so a test can own an empty corpus
   * and still exercise the network-abstinence path: without a seam, the
   * `cassette-corpus-empty` branch became unreachable the moment a cassette was
   * committed, and the test asserting it silently stopped testing abstinence.
   */
  cassetteRoot?: string;
}

const productionDependencies: GeminiCanaryDependencies = {
  createDeadline: createProviderDeadline,
  createResponder: geminiNodeResponder,
  disposeResponder: disposeGeminiNodeResponder,
  resolveApiKey: resolveGeminiApiKey,
  runTurn: runAgentProviderTurnV1,
};

class ProviderDispatchCapError extends Error {
  constructor() {
    super('Provider dispatch cap exceeded.');
    this.name = 'ProviderDispatchCapError';
  }
}

const request = {
  allowRemoteContent: true,
  budget: { maxMutations: 1, maxTurns: 1, maxVisualObservations: 1 },
  goal: 'Flip the active layer horizontally.',
  journal: [],
  observation: {
    commandCatalogGeneration: 'b'.repeat(64),
    localBinding: { documentId: 'local-document', height: 2, revision: 1, width: 2 },
    documentGraph: {
      activeHandle: 'layer-2', document: { height: 2, revision: 1, width: 2 }, graphDigest: 'c'.repeat(64),
      layers: [
        { adjustmentScope: 'backdrop', blendMode: 'normal', clipToBelow: false, effectTypes: [], handle: 'layer-1', hasMask: false, locked: false, maskEnabled: true, opacityBps: 10_000, parentHandle: null, styleTypes: [], transform: { height: 2, offsetX: 0, offsetY: 0, rotationMilliDegrees: 0, width: 2 }, type: 'group', visible: true },
        { adjustmentScope: 'backdrop', blendMode: 'normal', clipToBelow: false, effectTypes: [], handle: 'layer-2', hasMask: false, locked: false, maskEnabled: true, opacityBps: 10_000, parentHandle: 'layer-1', styleTypes: [], transform: { height: 2, offsetX: 0, offsetY: 0, rotationMilliDegrees: 0, width: 2 }, type: 'raster', visible: true },
      ], version: 'agent-document-graph-v1',
    },
    observationDigest: HASH,
    summary: { activeLayer: { effectCount: 0, locked: false, maskCount: 0, styleCount: 0, type: 'raster', visible: true }, document: { height: 2, revision: 1, width: 2 }, selection: null, structure: { groupCount: 1, layerCount: 2, visibleLayerCount: 2 } },
  },
  readResults: [], runId: 'agent-gemini-canary', turn: 1, version: AGENT_RUN_PROTOCOL_VERSION,
} as const;

function parseCli(args: readonly string[]): boolean {
  return args.length === EXACT_FLAGS.size && new Set(args).size === EXACT_FLAGS.size && args.every((arg) => EXACT_FLAGS.has(arg));
}

function exactAcceptedProposal(result: AgentTurnResponseV1): boolean {
  const proposal = result.proposal;
  if (proposal.kind !== 'tool-call' || proposal.tool !== 'gimpshop.transform_raster_layer') return false;
  const args = proposal.args;
  return Object.keys(args).length === 2 && args.layer === 'layer-2' && args.operation === 'flip-horizontal';
}

function fixedOutput(classification: CanaryClassification, providerDispatches: number): CanaryOutput {
  return {
    classification,
    providerDispatches: Math.min(MAX_PROVIDER_DISPATCHES, Math.max(0, providerDispatches)),
    status: classification === 'accepted-exact-proposal' ? 'accepted' : 'failed',
  };
}

function failureClassification(error: unknown): CanaryClassification {
  if (error instanceof ProviderDispatchCapError) return 'provider-call-cap-exceeded';
  if (error instanceof DOMException && error.name === 'AbortError') return 'provider-timeout';
  // A replay miss is its own signal: the recorded shape no longer matches what
  // the transport builds. Folding it into 'provider-error' would hide exactly
  // the drift this mode exists to catch.
  if (error instanceof ProviderCassetteError) return 'cassette-miss';
  return 'provider-error';
}

/**
 * The closed CLI grammar prevents accidental billing or broad replays. Invalid
 * admission and missing credentials return before responder construction.
 */
export async function main(
  args = process.argv.slice(2),
  env: { GEMINI_API_KEY?: string; GOOGLE_API_KEY?: string } = process.env,
  write: (line: string) => void = console.log,
  dependencies: GeminiCanaryDependencies = productionDependencies,
): Promise<number> {
  // The cassette flags are split off before the canary's own closed grammar
  // sees argv, so that grammar stays exactly as strict as it was.
  const cassetteArgs = parseCassetteModeArgs(args);
  if (!cassetteArgs || !parseCli(cassetteArgs.rest)) {
    write(JSON.stringify(fixedOutput('invalid-cli-arguments', 0)));
    return 2;
  }
  const cassette = await createCassetteTransport({
    mode: cassetteArgs.mode,
    ref: { canaryId: CANARY_ID, scenario: 'flip-horizontal' },
    ...(dependencies.cassetteRoot === undefined
      ? {}
      : { root: dependencies.cassetteRoot }),
  });
  if (cassetteArgs.mode === 'replay' && cassette.cassetteCount === 0) {
    write(JSON.stringify(fixedOutput('cassette-corpus-empty', 0)));
    return 2;
  }
  // Replay needs no credential because it never reaches the network; live and
  // record keep the real provider-unavailable path ahead of any construction.
  let apiKey: string;
  if (cassette.apiKeyOverride !== null) {
    apiKey = cassette.apiKeyOverride;
  } else {
    try { apiKey = dependencies.resolveApiKey(env); } catch {
      write(JSON.stringify(fixedOutput('provider-unavailable', 0)));
      return 1;
    }
    if (!apiKey) {
      write(JSON.stringify(fixedOutput('provider-unavailable', 0)));
      return 1;
    }
  }

  const deadline = dependencies.createDeadline();
  let providerDispatches = 0;
  let responder: Responder | undefined;
  try {
    responder = dependencies.createResponder({
      apiKey,
      fetcher: async (input, init) => {
        providerDispatches += 1;
        if (providerDispatches > MAX_PROVIDER_DISPATCHES) throw new ProviderDispatchCapError();
        return cassette.transport(input, init);
      },
      signal: deadline.signal,
      thinkingLevel: 'medium',
    });
    const result = await deadline.race(dependencies.runTurn({
      request,
      responder: responder as Responder,
      route: { model: GEMINI_AGENT_RUN_MODEL, profile: AGENT_RUN_PROFILE },
    }));
    const classification = exactAcceptedProposal(result) ? 'accepted-exact-proposal' : 'proposal-rejected';
    // Record only a run that actually passed. Flushing a failed exchange would
    // seed the corpus with a shape that then "replays green" forever.
    if (classification === 'accepted-exact-proposal') await cassette.flush();
    write(JSON.stringify(fixedOutput(classification, providerDispatches)));
    return classification === 'accepted-exact-proposal' ? 0 : 1;
  } catch (error) {
    write(JSON.stringify(fixedOutput(failureClassification(error), providerDispatches)));
    return 1;
  } finally {
    if (responder) dependencies.disposeResponder(responder);
    deadline.clear();
  }
}

export function isDirectGeminiCanaryEntry(
  entryPath: string | undefined = process.argv[1],
  moduleUrl: string = import.meta.url,
): boolean {
  if (!entryPath) return false;
  if (resolve(entryPath) === fileURLToPath(moduleUrl)) return true;
  return /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(entryPath);
}

if (isDirectGeminiCanaryEntry()) void main().then((code) => { process.exitCode = code; });
