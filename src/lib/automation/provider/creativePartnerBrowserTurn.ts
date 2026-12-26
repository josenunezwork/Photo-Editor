import { getProviderKey, listStoredProviders } from '@/lib/library/providerKeyStore';
import type { CreativePartnerCoverageV1 } from '@/lib/automation/agent/creativePartner/providerCoverage';
import { consumeCreativePartnerPreparedRequestV1, type CreativePartnerPreparedRequestV1 } from '@/lib/automation/agent/creativePartner/providerRequest';
import { CREATIVE_PARTNER_PROVIDER_LIMITS_V1 as LIMITS, type CreativePartnerContextDispatchV1, type CreativePartnerProviderFailureV1, type CreativePartnerProviderRefusedV1, type CreativePartnerProviderV1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import { CREATIVE_PARTNER_PROPOSAL_TOOL_V1, CREATIVE_PARTNER_REVIEW_TOOL_V1, createCreativePartnerProviderWireV1 } from '@/lib/automation/agent/creativePartner/providerPrompt';
import { parseCreativePartnerProviderProposalV1 } from '@/lib/automation/agent/creativePartner/providerResponse';
import { agentBrowserProviderTurnAvailable, AGENT_BROWSER_PROVIDER_MODELS_V1, createAgentBrowserProviderResponderV1 } from './agentBrowserProviderTurn';
import { readBoundedJsonResponseText } from './boundedJsonResponse';
import { parseOpenAiAutomationResponse, type OpenAiResponsesRequest } from './responsesProtocol';

export type CreativePartnerBrowserTurnResultV1 = Readonly<{ code: 'response'; request: CreativePartnerPreparedRequestV1['request']; payloadDigest: string; reply: unknown }> | CreativePartnerProviderRefusedV1;
/** CP-only admitted runner; legacy one-turn grants and callers are untouched. */
export async function runCreativePartnerBrowserTurnV1(input: {
  readonly prepared: CreativePartnerPreparedRequestV1;
  readonly coverage: CreativePartnerCoverageV1;
  readonly signal: AbortSignal;
  /** Test/cassette seam; production uses the existing vendor adapter. */
  readonly fetcher?: typeof fetch;
  readonly timeoutMs?: number;
  /** Existing CP07 stage token covers capture plus transport without double accounting. */
  readonly activeStage?: object;
  readonly contextDispatch?: CreativePartnerContextDispatchV1;
}): Promise<CreativePartnerBrowserTurnResultV1> {
  if (!agentBrowserProviderTurnAvailable()) return { code: 'refused', reason: 'provider-unavailable' };
  if (input.signal.aborted) return { code: 'refused', reason: 'cancelled' };
  const material = consumeCreativePartnerPreparedRequestV1(input.prepared);
  if (!material) return { code: 'refused', reason: 'invalid-request' };
  const { request, payloadDigest } = material.prepared;
  if (request.context !== null && !input.contextDispatch) return { code: 'refused', reason: 'stale-context' };
  if (request.model !== AGENT_BROWSER_PROVIDER_MODELS_V1[request.provider]) return { code: 'refused', reason: 'provider-unavailable' };
  const activeStage = input.activeStage ?? input.coverage.beginActiveStage();
  if (!activeStage || !input.coverage.activeStageIsCurrent(activeStage)) return { code: 'refused', reason: 'permission-required' };
  const lease = input.coverage.reserve(request, payloadDigest);
  if (!lease) {
    // CP0 §7: an allowance ceiling is not a permission problem. Reporting every refused
    // reservation as `permission-required` framed a spent allowance as something the person could
    // grant, and the runtime answers that reason by offering a sharing review the request could
    // never have used. Ask the coverage which of the two it actually was; this spends nothing.
    const reason = input.coverage.reserveRefusal(request, payloadDigest);
    if (!input.activeStage) input.coverage.endActiveStage(activeStage);
    return { code: 'refused', reason };
  }
  const controller = new AbortController();
  const coveredSignal = input.coverage.signal(lease)!;
  let outcome: CreativePartnerProviderFailureV1 | 'completed' = 'provider-request-failed';
  let handle: ReturnType<typeof createAgentBrowserProviderResponderV1> | null = null;
  let finishAbort: () => void = () => undefined;
  const boundary = new Promise<CreativePartnerBrowserTurnResultV1>(resolve => { finishAbort = () => resolve({ code: 'refused', reason: outcome === 'completed' ? 'cancelled' : outcome }); });
  const abort = () => { controller.abort(); if (outcome !== 'timeout' && outcome !== 'allowance-exhausted') outcome = 'cancelled'; finishAbort(); };
  input.signal.addEventListener('abort', abort, { once: true }); coveredSignal.addEventListener('abort', abort, { once: true });
  const timeoutMs = Number.isFinite(input.timeoutMs) ? Math.max(1, Math.min(45_000, input.timeoutMs!)) : 45_000;
  const accounting = input.coverage.port.getSnapshot();
  const remainingActiveMs = Math.max(1, accounting.activeMillisecondsLimit - accounting.activeMillisecondsSpent);
  const timer = setTimeout(() => { outcome = remainingActiveMs <= timeoutMs ? 'allowance-exhausted' : 'timeout'; abort(); }, Math.min(timeoutMs, remainingActiveMs));
  const current = () => !input.signal.aborted && !coveredSignal.aborted && !controller.signal.aborted && input.coverage.isCurrent(lease) && input.coverage.activeStageIsCurrent(activeStage);
  const assertCurrent = () => { if (!current()) { if (!controller.signal.aborted) outcome = 'stale-request'; throw new Error('closed'); } };
  const run = async (): Promise<CreativePartnerBrowserTurnResultV1> => {
    try {
      assertCurrent();
      const wire = createCreativePartnerProviderWireV1(request, material.captures);
      if (new TextEncoder().encode(JSON.stringify(wire)).byteLength > LIMITS.requestBytes) { outcome = 'invalid-request'; throw new Error('closed'); }
      const apiKey = await getProviderKey(request.provider);
      assertCurrent();
      if (apiKey === null) { outcome = 'provider-unavailable'; throw new Error('closed'); }
      const boundedFetcher: typeof fetch = async (url, init) => {
        const started: { response: Promise<Response> | null } = { response: null };
        let dispatchOpen = true, invoked = false;
        const dispatch = (): boolean => {
          if (!dispatchOpen || invoked) return false;
          invoked = true;
          assertCurrent();
          if (!input.coverage.beginDispatch(lease)) { outcome = 'allowance-exhausted'; throw new Error('closed'); }
          // Start the request inside the synchronous storage tail. Never return its Promise to IDB.
          started.response = (input.fetcher ?? fetch)(url, { ...init, signal: controller.signal });
          void started.response.catch(() => undefined);
          return true;
        };
        let admitted = false;
        try { admitted = request.context === null ? dispatch() : await input.contextDispatch!(request.context.manifestDigest, dispatch); }
        finally { dispatchOpen = false; }
        if (!admitted || started.response === null) { if (!controller.signal.aborted) outcome = 'stale-context'; throw new Error('closed'); }
        const response = await started.response;
        assertCurrent();
        let body: string;
        try { body = await readBoundedJsonResponseText(response, { maxBytes: LIMITS.responseBytes, signal: controller.signal }); }
        catch { outcome = 'invalid-response'; throw new Error('closed'); }
        assertCurrent();
        return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
      };
      handle = createAgentBrowserProviderResponderV1({ apiKey, provider: request.provider, signal: controller.signal, fetcher: boundedFetcher });
      const raw = await handle.respond(wire);
      assertCurrent();
      const response = parseOpenAiAutomationResponse(raw);
      const expected = request.purpose === 'review' ? CREATIVE_PARTNER_REVIEW_TOOL_V1 : CREATIVE_PARTNER_PROPOSAL_TOOL_V1;
      if (response.errors.length || response.outputText.trim() || response.functionCalls.length !== 1 || response.functionCalls[0]?.name !== expected) {
        outcome = 'invalid-response'; throw new Error('closed');
      }
      if (request.purpose !== 'review' && !parseCreativePartnerProviderProposalV1(response.functionCalls[0].arguments, request)) {
        outcome = 'invalid-response'; throw new Error('closed');
      }
      outcome = 'completed';
      return Object.freeze({ code: 'response', request, payloadDigest, reply: response.functionCalls[0].arguments });
    } catch { return { code: 'refused', reason: outcome === 'completed' ? 'invalid-response' : outcome }; }
  };
  try {
    if (input.signal.aborted || coveredSignal.aborted) abort();
    return await Promise.race([run(), boundary]);
  } finally {
    clearTimeout(timer); controller.abort();
    input.signal.removeEventListener('abort', abort); coveredSignal.removeEventListener('abort', abort);
    // Late key reads, replies and fetch attempts see a revoked local controller.
    const responder = handle as ReturnType<typeof createAgentBrowserProviderResponderV1> | null;
    responder?.dispose();
    const settled = outcome as CreativePartnerProviderFailureV1 | 'completed';
    input.coverage.settle(lease, settled === 'completed' ? 'response-received' : settled);
    if (!input.activeStage) input.coverage.endActiveStage(activeStage);
  }
}

/** Why a request of a wish done by hand brought no answer. */
export type CreativePartnerHandRefusalV1 = CreativePartnerProviderFailureV1 | 'offline' | 'key-refused' | 'busy';

/**
 * One request of a wish that Ask does by hand (`draft-hand-ask`): the photo and the words that the person pressed Send for,
 * to the service named on that card. `leave` is asked in the moment the request goes out; it takes the request from what
 * that press allows, or says why it may not go.
 */
export async function runCreativePartnerHandTurnV1({ provider, request, tool, leave, signal, fetcher }: {
  readonly provider: CreativePartnerProviderV1;
  readonly request: OpenAiResponsesRequest;
  readonly tool: string;
  readonly leave: () => CreativePartnerHandRefusalV1 | null;
  readonly signal: AbortSignal;
  /** Answers in place of the service, in a test or on a development page. No key is read then. */
  readonly fetcher?: typeof fetch;
}): Promise<Readonly<{ answer: unknown }> | Readonly<{ refused: CreativePartnerHandRefusalV1 }>> {
  if (!agentBrowserProviderTurnAvailable() || request.model !== AGENT_BROWSER_PROVIDER_MODELS_V1[provider]) return { refused: 'provider-unavailable' };
  let refused: CreativePartnerHandRefusalV1 = 'provider-request-failed', handle: ReturnType<typeof createAgentBrowserProviderResponderV1> | null = null;
  const send: typeof fetch = async (url, init) => {
    const held = signal.aborted ? 'cancelled' : leave();
    if (held) { refused = held; throw new Error('closed'); }
    let response: Response, text: string;
    try { response = await (fetcher ?? fetch)(url, { ...init, signal }); } catch (error) { if (navigator.onLine === false) refused = 'offline'; throw error; }
    if (!response.ok) refused = response.status === 401 || response.status === 403 ? 'key-refused' : response.status === 429 ? 'busy' : 'provider-request-failed';
    try { text = await readBoundedJsonResponseText(response, { maxBytes: LIMITS.responseBytes, signal }); } catch { if (response.ok) refused = 'invalid-response'; throw new Error('closed'); }
    return new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers });
  };
  try {
    const apiKey = fetcher ? 'stand-in' : await getProviderKey(provider);
    if (!apiKey) return { refused: 'provider-unavailable' };
    if (signal.aborted) return { refused: 'cancelled' };
    // Places are read off the picture best without long thinking, and in a few seconds.
    handle = createAgentBrowserProviderResponderV1({ apiKey, provider, signal, fetcher: send, thinkingLevel: 'low' });
    const reply = parseOpenAiAutomationResponse(await handle.respond(request)), call = reply.functionCalls[0];
    return !reply.errors.length && reply.functionCalls.length === 1 && call?.name === tool ? { answer: call.arguments } : { refused: 'invalid-response' };
  } catch { return { refused }; } finally { handle?.dispose(); }
}

/** The services that the person has a key of their own for. Never a key itself. */
export const creativePartnerKeyedProvidersV1 = (): Promise<readonly CreativePartnerProviderV1[]> => listStoredProviders();
