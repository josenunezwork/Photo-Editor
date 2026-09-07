import type { CreativePartnerPreparedRequestV1 } from './providerRequest';
import type { CreativePartnerProviderRefusedV1 } from './providerTypes';
import { parseCreativePartnerProviderProposalV1, type CreativePartnerProviderProposalV1 } from './providerResponse';
export type CreativePartnerProviderTransportV1 = (prepared: CreativePartnerPreparedRequestV1, signal: AbortSignal) => Promise<Readonly<{ code: 'response'; request: CreativePartnerPreparedRequestV1['request']; payloadDigest: string; reply: unknown }> | CreativePartnerProviderRefusedV1>;
/** Injected admitted transport only. No fallback, retries, source capture, native work or permission minting. */
export async function requestCreativePartnerProviderV1(prepared: CreativePartnerPreparedRequestV1, transport: CreativePartnerProviderTransportV1, signal: AbortSignal): Promise<
  Readonly<{ code: 'proposed'; request: CreativePartnerPreparedRequestV1['request']; proposal: CreativePartnerProviderProposalV1 }>
  | Readonly<{ code: 'review-response'; request: CreativePartnerPreparedRequestV1['request']; reply: unknown }>
  | CreativePartnerProviderRefusedV1
> {
  if (signal.aborted) return { code: 'refused', reason: 'cancelled' };
  try {
    const result = await transport(prepared, signal);
    if (signal.aborted) return { code: 'refused', reason: 'cancelled' };
    if (result.code === 'refused') return result;
    if (result.request !== prepared.request || result.payloadDigest !== prepared.payloadDigest) return { code: 'refused', reason: 'stale-request' };
    // CP08 owns strict semantic reply admission; this result is explicitly not evidence.
    if (result.request.purpose === 'review') return Object.freeze({ code: 'review-response', request: result.request, reply: result.reply });
    const proposal = parseCreativePartnerProviderProposalV1(result.reply, result.request);
    return proposal ? Object.freeze({ code: 'proposed', request: result.request, proposal }) : { code: 'refused', reason: 'invalid-response' };
  } catch { return { code: 'refused', reason: signal.aborted ? 'cancelled' : 'provider-unavailable' }; }
}
/** Existing companion envelopes do not admit CP wire grammar yet. */
export const creativePartnerCompanionAvailableV1 = (): false => false;
