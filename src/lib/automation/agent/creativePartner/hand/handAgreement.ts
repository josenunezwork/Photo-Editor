import { createCreativePartnerProviderLedgerV1, type CreativePartnerProviderClockV1 } from '@/lib/automation/agent/creativePartner/providerLedger';
import { CREATIVE_PARTNER_PROVIDER_LIMITS_V1 as LIMITS, type CreativePartnerProviderFailureV1, type CreativePartnerProviderPurposeV1, type CreativePartnerProviderV1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import { sha256Text } from '@/lib/automation/core/digest';
import { AGENT_BROWSER_PROVIDER_MODELS_V1 } from '@/lib/automation/provider/agentBrowserProviderTurn';
import { runCreativePartnerHandTurnV1, type CreativePartnerHandRefusalV1 } from '@/lib/automation/provider/creativePartnerBrowserTurn';
import type { OpenAiResponsesRequest } from '@/lib/automation/provider/responsesProtocol';
import { HAND_ANSWER_TOOL } from './handAnswer';
import { handStandIn } from './handStandIn';

/** The most requests for one wish, however much of Ask's allowance is left. */
export const HAND_REQUESTS = 4;
/** One request may take as long as any other of Ask's. */
const REQUEST_MS = 45_000;

export type HandRefusal = CreativePartnerHandRefusalV1;
export type HandTurn = { readonly answer: unknown } | { readonly refused: HandRefusal };

/**
 * What one press of Send allows for a wish done by hand: this photo, this service and its model, and at most four
 * requests. Nothing else can send for the hand. The requests count in Ask's own ledger, against the limits that every
 * agreement of Ask has; a second wish, a change or another try is another press and another agreement.
 */
export function openHandAgreement({ provider, samePhoto, clock, fetcher }: {
  readonly provider: CreativePartnerProviderV1;
  /** Whether the open photo is still the one that was sent. Asked again in the moment a request leaves. */
  readonly samePhoto: () => boolean;
  readonly clock?: CreativePartnerProviderClockV1;
  readonly fetcher?: typeof fetch;
}) {
  const ledger = createCreativePartnerProviderLedgerV1(`hand-${crypto.randomUUID()}`, clock), model = AGENT_BROWSER_PROVIDER_MODELS_V1[provider];
  let sent = 0, last = '';

  async function ask(purpose: CreativePartnerProviderPurposeV1, request: OpenAiResponsesRequest, signal: AbortSignal): Promise<HandTurn> {
    const body = JSON.stringify(request);
    if (new TextEncoder().encode(body).byteLength > LIMITS.requestBytes) return { refused: 'invalid-request' };
    const id = `hand-${crypto.randomUUID()}`, digest = await sha256Text(body);
    if (signal.aborted) return { refused: 'cancelled' };
    const stage = ledger.beginActiveStage(), token = stage && sent < HAND_REQUESTS ? ledger.reserve(id, purpose, digest) : null;
    if (!stage || !token) {
      if (stage) ledger.endActiveStage(stage);
      return { refused: ledger.getSnapshot().status === 'expired' ? 'expired' : 'allowance-exhausted' };
    }
    const controller = new AbortController(), cancel = () => controller.abort('cancelled'), { activeMillisecondsLimit, activeMillisecondsSpent } = ledger.getSnapshot();
    signal.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(() => controller.abort('timeout'), Math.min(REQUEST_MS, Math.max(1, activeMillisecondsLimit - activeMillisecondsSpent)));
    // A stop ends the wait at once; whatever arrives later is dropped unread.
    const stopped = new Promise<HandTurn>((resolve) => controller.signal.addEventListener('abort', () => resolve({ refused: controller.signal.reason === 'timeout' ? 'timeout' : 'cancelled' }), { once: true }));
    // Counted in the moment it leaves: a request that never left costs nothing, one that did always counts.
    const leave = (): HandRefusal | null => {
      if (!samePhoto()) return 'stale-request';
      if (sent >= HAND_REQUESTS || !ledger.dispatch(token)) return 'allowance-exhausted';
      sent += 1; last = id;
      return null;
    };
    const turn = await Promise.race([runCreativePartnerHandTurnV1({ provider, request, tool: HAND_ANSWER_TOOL, leave, signal: controller.signal, fetcher: handStandIn() ?? fetcher }), stopped]);
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
    const settled: CreativePartnerProviderFailureV1 | 'response-received' = 'answer' in turn ? 'response-received'
      : turn.refused === 'offline' || turn.refused === 'key-refused' || turn.refused === 'busy' ? 'provider-request-failed' : turn.refused;
    ledger.settle(token, settled);
    ledger.endActiveStage(stage);
    return turn;
  }

  return {
    model, ask,
    /** How many more requests this press pays for. */
    left: (): number => (ledger.canRequest('review') ? Math.max(0, HAND_REQUESTS - sent) : 0),
    /** Whether the allowance still has room for one more try at the strokes (a first try, or an automatic mend). */
    canTry: (automatic: boolean): boolean => {
      const { modelAttemptsSpent, modelAttemptsLimit, automaticRevisionsSpent, automaticRevisionsLimit } = ledger.getSnapshot();
      return sent < HAND_REQUESTS && ledger.canRequest(automatic ? 'revision' : 'proposal')
        && modelAttemptsSpent < modelAttemptsLimit && (!automatic || automaticRevisionsSpent < automaticRevisionsLimit);
    },
    /** Counts one try at the strokes; false when the allowance has no more of them. */
    startTry: (automatic: boolean): boolean => ledger.beginModelAttempt(`${last}-try`, automatic, automatic ? last : undefined),
    close: (): void => ledger.close(),
  };
}
export type HandAgreement = ReturnType<typeof openHandAgreement>;
