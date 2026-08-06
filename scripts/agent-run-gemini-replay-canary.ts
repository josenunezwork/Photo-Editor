/**
 * A bounded, text-only GenerateContent continuation canary. It proves that a
 * single responder replays prior model Content plus the correlated local
 * function response without exposing provider payloads or touching the editor.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  disposeGeminiNodeResponder,
  geminiNodeResponder,
  resolveGeminiApiKey,
} from '../src/lib/automation/provider/geminiNodeTransport';
import {
  runOpenAiAutomationInstruction,
  type OpenAiAutomationFunctionCall,
  type OpenAiAutomationFunctionTool,
  type OpenAiResponsesRequest,
} from '../src/lib/automation/provider/responsesProtocol';
import { createProviderDeadline } from './provider-deadline';
import { GEMINI_AGENT_RUN_MODEL } from '../src/lib/automation/provider/providerDefaults';
import { ProviderCassetteError } from '../src/lib/automation/provider/providerCassette';
import { createCassetteTransport, parseCassetteModeArgs } from './provider-cassette-io';

const CANARY_ID = 'agent-run-gemini-replay-canary';
const MODEL = GEMINI_AGENT_RUN_MODEL;
const EXACT_FLAGS = new Set(['--live', '--allow-remote-content', '--max-provider-requests=3']);
const STATUS_TOOL = 'gimpshop_get_status';
const VALIDATE_TOOL = 'gimpshop_validate_replay_canary';
const FINISH_TOOL = 'gimpshop_finish_replay_canary';

type SafeClassification =
  | 'cassette-corpus-empty'
  | 'cassette-miss'
  | 'invalid-cli-arguments'
  | 'provider-unavailable'
  | 'provider-timeout'
  | 'provider-error'
  | 'replay-attestation-failed'
  | 'terminal-rejected'
  | 'upstream-call-cap-exceeded'
  | 'passed';

export interface ReplayCanaryResult {
  status: 'failed' | 'passed';
  classification: SafeClassification;
  providerCalls: number;
  continuationRequests: number;
  simulatedLocalResults: number;
  evidence: Readonly<{ editorMutations: 0; fileOperations: 0; imageInputs: 0 }>;
  replay: Readonly<{
    finalVaultEntries: number;
    peakVaultEntries: number;
    requestRoles: readonly string[];
    secondRequestReplayedModelAndResponse: boolean;
    thirdRequestReplayedModelAndResponse: boolean;
  }>;
}

export type GeminiReplayCanaryFetcher = typeof fetch;

export interface RunGeminiReplayCanaryOptions {
  apiKey: string;
  fetcher?: GeminiReplayCanaryFetcher;
  signal?: AbortSignal;
}

interface AttestationState {
  calls: number;
  continuationRequests: number;
  requestRoles: string[];
  secondRequestReplayedModelAndResponse: boolean;
  thirdRequestReplayedModelAndResponse: boolean;
}

class UpstreamCallCapError extends Error {}

function statusTool(): OpenAiAutomationFunctionTool {
  return {
    description: 'Return the fixed canary readiness status.',
    name: STATUS_TOOL,
    parameters: { additionalProperties: false, properties: {}, type: 'object' },
    strict: false,
    type: 'function',
  };
}

function validateTool(): OpenAiAutomationFunctionTool {
  return {
    description: 'Validate the fixed replay canary state.',
    name: VALIDATE_TOOL,
    parameters: { additionalProperties: false, properties: {}, type: 'object' },
    strict: false,
    type: 'function',
  };
}

function finishTool(): OpenAiAutomationFunctionTool {
  return {
    description: 'Finish the replay canary after both fixed local checks succeed.',
    name: FINISH_TOOL,
    parameters: {
      additionalProperties: false,
      properties: { outcome: { enum: ['complete'], type: 'string' } },
      required: ['outcome'],
      type: 'object',
    },
    strict: false,
    type: 'function',
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function modelAndCorrelatedResponse(contents: unknown): boolean {
  if (!Array.isArray(contents)) return false;
  const model = contents.filter((content) => record(content)?.role === 'model');
  const responses = contents.filter((content) => record(content)?.role === 'user');
  // Each continuation must preserve every earlier model turn, then add exactly
  // one correlated user result for each. Inspect only the latest pair while
  // retaining the role-count invariant for the complete replay graph.
  if (responses.length < 2 || model.length !== responses.length - 1) return false;
  const modelParts = record(model[model.length - 1])?.parts;
  const responseParts = record(responses[responses.length - 1])?.parts;
  if (!Array.isArray(modelParts) || !Array.isArray(responseParts)) return false;
  // A complete Gemini model Content may include thought text, signature-only
  // Parts, and opaque metadata beside its one tool call. Those exact Parts are
  // what the responder must preserve; only tool-call cardinality is closed.
  const calls = modelParts.flatMap((part) => {
    const call = record(record(part)?.functionCall);
    return call ? [call] : [];
  });
  const functionResponses = responseParts.flatMap((part) => {
    const response = record(record(part)?.functionResponse);
    return response ? [response] : [];
  });
  return calls.length === 1
    && functionResponses.length === 1
    && typeof calls[0]?.name === 'string'
    && calls[0]?.name === functionResponses[0]?.name
    && record(functionResponses[0]?.response) !== null;
}

function attestOutboundBody(init: RequestInit | undefined, state: AttestationState): void {
  if (typeof init?.body !== 'string') return;
  let body: Record<string, unknown> | null = null;
  try { body = record(JSON.parse(init.body) as unknown); } catch { return; }
  const contents = body?.contents;
  const roles = Array.isArray(contents)
    ? contents.map((content) => typeof record(content)?.role === 'string' ? record(content)?.role as string : 'invalid')
    : [];
  state.requestRoles.push(roles.join(','));
  if (state.calls === 2) {
    state.continuationRequests += 1;
    state.secondRequestReplayedModelAndResponse = roles.join(',') === 'user,model,user' && modelAndCorrelatedResponse(contents);
  }
  if (state.calls === 3) {
    state.continuationRequests += 1;
    state.thirdRequestReplayedModelAndResponse = roles.join(',') === 'user,model,user,model,user' && modelAndCorrelatedResponse(contents);
  }
}

function exactEmptyArguments(call: OpenAiAutomationFunctionCall, name: string): boolean {
  return call.name === name && Object.keys(call.arguments).length === 0;
}

function baseResult(state: AttestationState, vaultCounts: readonly number[], status: ReplayCanaryResult['status'], classification: SafeClassification, simulatedLocalResults: number): ReplayCanaryResult {
  return {
    classification,
    continuationRequests: state.continuationRequests,
    evidence: { editorMutations: 0, fileOperations: 0, imageInputs: 0 },
    providerCalls: state.calls,
    replay: {
      finalVaultEntries: vaultCounts.at(-1) ?? 0,
      peakVaultEntries: vaultCounts.reduce((maximum, value) => Math.max(maximum, value), 0),
      requestRoles: state.requestRoles,
      secondRequestReplayedModelAndResponse: state.secondRequestReplayedModelAndResponse,
      thirdRequestReplayedModelAndResponse: state.thirdRequestReplayedModelAndResponse,
    },
    simulatedLocalResults,
    status,
  };
}

/** Runs three required, one-tool rounds without a browser, document, image, or file dependency. */
export async function runGeminiReplayCanary(options: RunGeminiReplayCanaryOptions): Promise<ReplayCanaryResult> {
  const state: AttestationState = {
    calls: 0,
    continuationRequests: 0,
    requestRoles: [],
    secondRequestReplayedModelAndResponse: false,
    thirdRequestReplayedModelAndResponse: false,
  };
  const vaultCounts: number[] = [];
  const fetcher: GeminiReplayCanaryFetcher = async (input, init) => {
    state.calls += 1;
    if (state.calls > 3) throw new UpstreamCallCapError();
    attestOutboundBody(init, state);
    return (options.fetcher ?? fetch)(input, init);
  };
  const responder = geminiNodeResponder({
    apiKey: options.apiKey,
    fetcher,
    replayVaultTestOptions: { onCount: (count) => vaultCounts.push(count) },
    signal: options.signal,
  });
  let localResults = 0;
  let status: ReplayCanaryResult['status'] = 'failed';
  let classification: SafeClassification = 'provider-error';
  try {
    const run = await runOpenAiAutomationInstruction({
      executeToolCall: async (_toolCall, call) => {
        if (exactEmptyArguments(call, STATUS_TOOL) && localResults === 0) {
          localResults += 1;
          return { ok: true, phase: 'status' };
        }
        if (exactEmptyArguments(call, VALIDATE_TOOL) && localResults === 1) {
          localResults += 1;
          return { ok: true, phase: 'validated' };
        }
        throw new Error('Replay canary local execution rejected.');
      },
      convertToolCall: (call) => (
        call.name === STATUS_TOOL || call.name === VALIDATE_TOOL
          ? { errors: [], toolCall: { arguments: {}, name: STATUS_TOOL } }
          : { errors: [], toolCall: { arguments: call.arguments, name: call.name } }
      ),
      instruction: 'Run the fixed replay canary. Call the only available function in every round and do not emit prose.',
      maxOutputTokens: 1024,
      maxRounds: 3,
      model: MODEL,
      rejectOutputTextWithFunctionCalls: true,
      requireSingleFunctionCallPerResponse: true,
      respond: responder,
      terminalFunctionCallDecision: (call) => (
        call.name === FINISH_TOOL && call.arguments.outcome === 'complete' && Object.keys(call.arguments).length === 1
          ? 'accepted'
          : call.name === FINISH_TOOL ? 'rejected' : 'non-terminal'
      ),
      toolChoice: 'required',
      toolDefinitionSelector: ({ round }) => round === 0 ? [statusTool()] : round === 1 ? [validateTool()] : [finishTool()],
      mayAcceptTerminalFunctionCallAfterExecutions: ({ executions, terminalFunctionCall }) => (
        terminalFunctionCall.name === FINISH_TOOL
        && terminalFunctionCall.arguments.outcome === 'complete'
        && executions.length === 2
        && executions[0]?.toolCall.name === STATUS_TOOL
        && executions[0]?.result instanceof Object
        && (executions[0]?.result as { ok?: unknown; phase?: unknown }).ok === true
        && (executions[0]?.result as { phase?: unknown }).phase === 'status'
        && executions[1]?.toolCall.name === VALIDATE_TOOL
        && executions[1]?.result instanceof Object
        && (executions[1]?.result as { ok?: unknown; phase?: unknown }).ok === true
        && (executions[1]?.result as { phase?: unknown }).phase === 'validated'
      ),
    });
    const attested = run.rounds === 3
      && run.executions.length === 2
      && run.terminalFunctionCall?.name === FINISH_TOOL
      && state.calls === 3
      && state.secondRequestReplayedModelAndResponse
      && state.thirdRequestReplayedModelAndResponse
      && localResults === 2;
    status = attested ? 'passed' : 'failed';
    classification = attested ? 'passed' : 'replay-attestation-failed';
  } catch (error) {
    status = 'failed';
    classification = error instanceof UpstreamCallCapError
      ? 'upstream-call-cap-exceeded'
      : error instanceof DOMException && error.name === 'AbortError'
        ? 'provider-timeout'
        : error instanceof ProviderCassetteError
          ? 'cassette-miss'
          : error instanceof Error && /terminal planning outcome|ambiguous terminal planning outcome/i.test(error.message)
            ? 'terminal-rejected'
            : 'provider-error';
  } finally {
    // Promptly discard thought-bearing continuation metadata after either a
    // successful terminal call or any rejected/aborted path.
    disposeGeminiNodeResponder(responder);
  }
  return baseResult(state, vaultCounts, status, classification, localResults);
}

function parseCli(args: readonly string[]): boolean {
  return args.length === 3 && new Set(args).size === 3 && args.every((arg) => EXACT_FLAGS.has(arg));
}

export async function main(
  args = process.argv.slice(2),
  env = process.env,
  write: (line: string) => void = console.log,
): Promise<number> {
  const cassetteArgs = parseCassetteModeArgs(args);
  if (!cassetteArgs || !parseCli(cassetteArgs.rest)) {
    write(JSON.stringify({ classification: 'invalid-cli-arguments', status: 'failed' }));
    return 2;
  }
  // This canary makes three ordered, deliberately different requests, so its
  // corpus is ordinal-indexed; the scenario name keeps it in one directory.
  const cassette = await createCassetteTransport({
    mode: cassetteArgs.mode,
    ref: { canaryId: CANARY_ID, scenario: 'replay-vault' },
  });
  if (cassetteArgs.mode === 'replay' && cassette.cassetteCount === 0) {
    write(JSON.stringify({ classification: 'cassette-corpus-empty', status: 'failed' }));
    return 2;
  }
  let apiKey: string;
  if (cassette.apiKeyOverride !== null) {
    apiKey = cassette.apiKeyOverride;
  } else {
    try { apiKey = resolveGeminiApiKey(env); } catch {
      write(JSON.stringify({ classification: 'provider-unavailable', status: 'failed' }));
      return 1;
    }
    if (!apiKey) {
      write(JSON.stringify({ classification: 'provider-unavailable', status: 'failed' }));
      return 1;
    }
  }
  const deadline = createProviderDeadline();
  try {
    const result = await deadline.race(runGeminiReplayCanary({
      apiKey, fetcher: cassette.transport, signal: deadline.signal,
    }));
    if (result.status === 'passed') await cassette.flush();
    write(JSON.stringify(result));
    return result.status === 'passed' ? 0 : 1;
  } catch {
    write(JSON.stringify({ classification: 'provider-timeout', status: 'failed' }));
    return 1;
  } finally {
    deadline.clear();
  }
}

export function isDirectGeminiReplayCanaryEntry(
  entryPath: string | undefined = process.argv[1],
  moduleUrl: string = import.meta.url,
): boolean {
  if (!entryPath) return false;
  if (resolve(entryPath) === fileURLToPath(moduleUrl)) return true;
  return /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(entryPath);
}

if (isDirectGeminiReplayCanaryEntry()) void main().then((code) => { process.exitCode = code; });
