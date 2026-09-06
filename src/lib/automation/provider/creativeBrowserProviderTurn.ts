import type {
  CreativeCandidateProposalV1,
  CreativeCritiquePortV1,
  CreativeCritiqueReplyV1,
  CreativeCritiqueRequestV1,
  CreativePlanningPortV1,
  CreativePlanningRequestV1,
  CreativeCandidateTemplateIdV1,
} from '@/lib/automation/agent/creative/creativeSessionTypes';
import {
  parseCreativeCandidateProposalV1,
  parseCreativeCritiqueReplyV1,
} from '@/lib/automation/agent/creative/creativeCandidateProposal';
import {
  CREATIVE_PLANNER_CRITIQUE_INSTRUCTIONS_V1,
  CREATIVE_PLANNER_INSTRUCTIONS_V1,
} from '@/lib/automation/agent/creativePlanner/creativePlannerPrompt';
import { agentBrowserProviderGrantIsCurrentV1, consumeAgentBrowserProviderGrantV1 } from '@/lib/automation/agent/trust/agentBrowserProviderConsent';
import { getProviderKey } from '@/lib/library/providerKeyStore';
import {
  AGENT_BROWSER_PROVIDER_MODELS_V1,
  agentBrowserProviderTurnAvailable,
  createAgentBrowserProviderResponderV1,
  type AgentBrowserProviderResponderHandleV1,
} from './agentBrowserProviderTurn';
import {
  consumeCreativeBrowserProviderAdmissionV1,
  creativeBrowserProviderAdmissionIsCurrentV1,
  releaseCreativeBrowserProviderAdmissionV1,
  snapshotCreativeBrowserProviderLeaseV1,
  type CreativeBrowserProviderLeaseSnapshotV1,
  type CreativeBrowserProviderRequestV1,
} from './creativeBrowserProviderAdmission';
import { readBoundedJsonResponseText } from './boundedJsonResponse';
import {
  openAiAutomationUserInput,
  parseOpenAiAutomationResponse,
  type OpenAiAutomationFunctionTool,
  type OpenAiAutomationImageContext,
  type OpenAiResponsesRequest,
} from './responsesProtocol';

export const CREATIVE_CANDIDATE_REPLY_TOOL_V1 = 'creative_candidate_reply';
export const CREATIVE_CRITIQUE_REPLY_TOOL_V1 = 'creative_critique_reply';
export const CREATIVE_BROWSER_PROVIDER_TIMEOUT_MS_V1 = 45_000;
export const CREATIVE_BROWSER_PROVIDER_MAX_RESPONSE_BYTES_V1 = 65_536;
export const CREATIVE_BROWSER_PROVIDER_MAX_REQUEST_BYTES_V1 = 3_000_000;

export type CreativeBrowserProviderFailureCodeV1 =
  | 'provider-unavailable' | 'consent-required' | 'invalid-request' | 'invalid-response'
  | 'cancelled' | 'timeout' | 'provider-request-failed' | 'stale-request';
export class CreativeBrowserProviderFailureV1 extends Error {
  constructor(readonly code: CreativeBrowserProviderFailureCodeV1, readonly providerRequestCount = 0) {
    super(code);
    this.name = 'CreativeBrowserProviderFailureV1';
  }
}

const integer = (minimum: number, maximum: number) => ({ type: 'integer', minimum, maximum });
const templateSchemas: Readonly<Record<CreativeCandidateTemplateIdV1, Readonly<Record<string, unknown>>>> = Object.freeze({
  'temperature-v1': { temperaturePermille: integer(-1000, 1000) },
  'exposure-v1': { exposureMilliEv: integer(-2000, 2000) },
  'exposure-temperature-v1': { exposureMilliEv: integer(-2000, 2000), temperaturePermille: integer(-1000, 1000) },
  'light-balance-v1': { balanceMillistops: integer(-1000, 1000), liftMillistops: integer(-1000, 1000) },
  'warm-color': {}, 'tonal-contrast': {}, 'soft-detail': {},
});

function candidateTool(request: CreativePlanningRequestV1): OpenAiAutomationFunctionTool {
  return {
    type: 'function', name: CREATIVE_CANDIDATE_REPLY_TOOL_V1, strict: false,
    description: 'Return inert photographic candidate values. This function never executes an edit.',
    parameters: {
      type: 'object', additionalProperties: false,
      properties: {
        version: { type: 'string', enum: ['creative-candidates-v1'] },
        requestId: { type: 'string', enum: [request.requestId] },
        candidates: {
          type: 'array', minItems: 1, maxItems: request.maxCandidates,
          items: { anyOf: request.allowedTemplates.map((templateId) => ({
            type: 'object', additionalProperties: false,
            properties: { templateId: { type: 'string', enum: [templateId] }, ...templateSchemas[templateId] },
            required: ['templateId', ...Object.keys(templateSchemas[templateId])],
          })) },
        },
      },
      required: ['version', 'requestId', 'candidates'],
    },
  };
}
function critiqueTool(request: CreativeCritiqueRequestV1): OpenAiAutomationFunctionTool {
  return {
    type: 'function', name: CREATIVE_CRITIQUE_REPLY_TOOL_V1, strict: false,
    description: 'Return advisory goal judgments only. No action or measured fact is accepted.',
    parameters: {
      type: 'object', additionalProperties: false,
      properties: {
        version: { type: 'string', enum: ['creative-critique-v1'] },
        requestId: { type: 'string', enum: [request.requestId] },
        judgments: { type: 'array', minItems: 1, maxItems: 4, items: {
          type: 'object', additionalProperties: false,
          properties: {
            clauseId: { type: 'string', enum: request.clauses.map((clause) => clause.clauseId) },
            verdict: { type: 'string', enum: ['supports', 'tradeoff', 'uncertain'] },
            observation: { type: 'string', minLength: 1, maxLength: 500 },
          },
          required: ['clauseId', 'verdict', 'observation'],
        } },
      },
      required: ['version', 'requestId', 'judgments'],
    },
  };
}

function wireRequest(lease: CreativeBrowserProviderLeaseSnapshotV1): OpenAiResponsesRequest {
  const request = lease.request;
  const critique = request.version === 'creative-critique-request-v1';
  // Local IDs, grant identities, source stamps, resource digests and keys never
  // ride the wire. Image labels are harness-authored, not asset/file names.
  const prompt = critique
    ? { version: request.version, requestId: request.requestId, clauses: request.clauses }
    : { version: request.version, requestId: request.requestId, mode: request.mode, goal: request.goal,
      scope: request.scope, allowedTemplates: request.allowedTemplates, maxCandidates: request.maxCandidates };
  const images: OpenAiAutomationImageContext[] = lease.captures.map((capture, index) => ({
    imageUrl: capture.dataUrl, detail: 'high',
    inlineLabel: 'IMAGE ' + String(index + 1) + ' — ' + (request.images[index]?.role === 'reference'
      ? 'before' : request.images[index]?.role === 'candidate' ? 'after' : 'current'),
  }));
  return {
    instructions: critique ? CREATIVE_PLANNER_CRITIQUE_INSTRUCTIONS_V1 : CREATIVE_PLANNER_INSTRUCTIONS_V1,
    input: [openAiAutomationUserInput(JSON.stringify(prompt), undefined, images)],
    model: AGENT_BROWSER_PROVIDER_MODELS_V1[lease.provider], max_output_tokens: 4096,
    parallel_tool_calls: false, store: false, tool_choice: 'auto',
    tools: [critique ? critiqueTool(request) : candidateTool(request)],
  };
}

interface TurnOptions {
  readonly admission: object;
  readonly request: CreativeBrowserProviderRequestV1;
  readonly signal: AbortSignal;
  /** Test/cassette seam only; production uses the same vendor fetch adapter. */
  readonly fetcher?: typeof fetch;
  /** May tighten but never lengthen the production deadline. */
  readonly timeoutMs?: number;
}

/**
 * One closed request, one dispatch, no execution loop or follow-up. This is the
 * only owner of the raw responder; feature callers receive the typed port below.
 */
export async function runCreativeBrowserProviderTurnV1(options: TurnOptions): Promise<CreativeCandidateProposalV1 | CreativeCritiqueReplyV1> {
  if (!agentBrowserProviderTurnAvailable()) throw new CreativeBrowserProviderFailureV1('provider-unavailable');
  if (options.signal.aborted) throw new CreativeBrowserProviderFailureV1('cancelled');
  const lease = consumeCreativeBrowserProviderAdmissionV1(options.admission, options.request);
  if (!lease) throw new CreativeBrowserProviderFailureV1('consent-required');
  const snapshot = snapshotCreativeBrowserProviderLeaseV1(lease);
  if (!snapshot) {
    releaseCreativeBrowserProviderAdmissionV1(lease);
    throw new CreativeBrowserProviderFailureV1('consent-required');
  }
  const controller = new AbortController();
  let reason: 'cancelled' | 'timeout' = 'cancelled';
  let dispatches = 0;
  let invalidResponse = false;
  const handle: { current: AgentBrowserProviderResponderHandleV1 | null } = { current: null };
  let settleAbort: (error: CreativeBrowserProviderFailureV1) => void = () => undefined;
  const boundary = new Promise<never>((_resolve, reject) => { settleAbort = reject; });
  const abort = () => {
    controller.abort();
    settleAbort(new CreativeBrowserProviderFailureV1(reason, dispatches));
  };
  options.signal.addEventListener('abort', abort, { once: true });
  snapshot.signal.addEventListener('abort', abort, { once: true });
  const timeout = Number.isFinite(options.timeoutMs)
    ? Math.max(1, Math.min(CREATIVE_BROWSER_PROVIDER_TIMEOUT_MS_V1, options.timeoutMs!))
    : CREATIVE_BROWSER_PROVIDER_TIMEOUT_MS_V1;
  const timer = setTimeout(() => { reason = 'timeout'; abort(); }, timeout);
  const assertCurrent = () => {
    if (controller.signal.aborted || options.signal.aborted || snapshot.signal.aborted) {
      throw new CreativeBrowserProviderFailureV1(reason, dispatches);
    }
    if (!creativeBrowserProviderAdmissionIsCurrentV1(lease)) throw new CreativeBrowserProviderFailureV1('stale-request', dispatches);
    if (!agentBrowserProviderGrantIsCurrentV1(snapshot.providerGrant, { documentId: snapshot.request.source.documentId, provider: snapshot.provider, runId: snapshot.runId })) {
      throw new CreativeBrowserProviderFailureV1('consent-required', dispatches);
    }
  };
  const run = async () => {
    assertCurrent();
    const request = wireRequest(snapshot);
    if (new TextEncoder().encode(JSON.stringify(request)).byteLength > CREATIVE_BROWSER_PROVIDER_MAX_REQUEST_BYTES_V1) {
      throw new CreativeBrowserProviderFailureV1('invalid-request');
    }
    const apiKey = await getProviderKey(snapshot.provider);
    assertCurrent();
    if (apiKey === null) throw new CreativeBrowserProviderFailureV1('provider-unavailable');
    // The exact image/text admission and the existing provider-spend grant are
    // independent. Both are consumed, neither can be restored from a receipt.
    const consumed = consumeAgentBrowserProviderGrantV1(snapshot.providerGrant, {
      documentId: snapshot.request.source.documentId, runId: snapshot.runId, provider: snapshot.provider,
    });
    if (!consumed.ok) throw new CreativeBrowserProviderFailureV1('consent-required');
    const boundedFetcher: typeof fetch = async (url, init) => {
      assertCurrent();
      if (dispatches !== 0) throw new CreativeBrowserProviderFailureV1('invalid-request', dispatches);
      dispatches += 1;
      const response = await (options.fetcher ?? fetch)(url, init);
      assertCurrent();
      let body: string;
      try {
        body = await readBoundedJsonResponseText(response, { maxBytes: CREATIVE_BROWSER_PROVIDER_MAX_RESPONSE_BYTES_V1, signal: controller.signal });
      } catch (error) { invalidResponse = !controller.signal.aborted; throw error; }
      assertCurrent();
      return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
    };
    handle.current = createAgentBrowserProviderResponderV1({ apiKey, provider: snapshot.provider, signal: controller.signal, fetcher: boundedFetcher });
    const raw = await handle.current.respond(request);
    assertCurrent();
    const parsed = parseOpenAiAutomationResponse(raw);
    const expectedTool = snapshot.request.version === 'creative-planning-request-v1' ? CREATIVE_CANDIDATE_REPLY_TOOL_V1 : CREATIVE_CRITIQUE_REPLY_TOOL_V1;
    if (parsed.errors.length !== 0 || parsed.outputText.trim() !== '' || parsed.functionCalls.length !== 1
      || parsed.functionCalls[0]?.name !== expectedTool) throw new CreativeBrowserProviderFailureV1('invalid-response', dispatches);
    const reply = snapshot.request.version === 'creative-planning-request-v1'
      ? parseCreativeCandidateProposalV1(parsed.functionCalls[0].arguments, snapshot.request)
      : parseCreativeCritiqueReplyV1(parsed.functionCalls[0].arguments, snapshot.request);
    if (!reply) throw new CreativeBrowserProviderFailureV1('invalid-response', dispatches);
    assertCurrent();
    return reply;
  };
  try {
    // Racing the whole operation also covers stalled key storage and late local
    // normalization. Every later dispatch/result still checks the aborted state.
    return await Promise.race([run(), boundary]);
  } catch (error) {
    if (error instanceof CreativeBrowserProviderFailureV1) throw error;
    if (controller.signal.aborted) throw new CreativeBrowserProviderFailureV1(reason, dispatches);
    // Vendor error normalization intentionally discards thrown caller details.
    // Re-read our local evidence instead of classifying provider prose.
    assertCurrent();
    if (invalidResponse) throw new CreativeBrowserProviderFailureV1('invalid-response', dispatches);
    throw new CreativeBrowserProviderFailureV1('provider-request-failed', dispatches);
  } finally {
    clearTimeout(timer);
    options.signal.removeEventListener('abort', abort);
    snapshot.signal.removeEventListener('abort', abort);
    handle.current?.dispose();
    releaseCreativeBrowserProviderAdmissionV1(lease);
  }
}

/** Host creates this only after the explicit planning OR Review Result gesture. */
export function createCreativeBrowserProviderPortV1(options: Omit<TurnOptions, 'request' | 'signal'>): CreativePlanningPortV1 & CreativeCritiquePortV1 {
  return Object.freeze({
    requestCandidates: (request: CreativePlanningRequestV1, signal: AbortSignal) => runCreativeBrowserProviderTurnV1({ ...options, request, signal }),
    requestCritique: (request: CreativeCritiqueRequestV1, signal: AbortSignal) => runCreativeBrowserProviderTurnV1({ ...options, request, signal }),
  });
}
