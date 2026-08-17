/**
 * Shared outbound Agent Run wire budget.  This is intentionally a data-only
 * core leaf: browser transports, the local companion, and verify assembly all
 * use the same ceiling, so an individually valid image part can never make a
 * turn invalid only after it reaches a different transport.
 */
export const AGENT_TURN_MAX_REQUEST_WIRE_BYTES_V1 = 2_621_440;

/**
 * Reserve 512 KiB for the closed turn envelope, journal, observations, and
 * JSON framing. The image allowance is measured as UTF-8 data-URL bytes,
 * which are ASCII and therefore exact on the JSON wire before escaping.
 */
export const AGENT_TURN_MAX_PREVIEW_DATA_URL_BYTES_V1 = 2_097_152;

export type AgentPreviewWireOmissionReasonV1 = 'aggregate-wire-budget';

export interface AgentPreviewWireCandidateV1 {
  readonly dataUrl: string;
  readonly role: 'before' | 'diff' | 'crop';
}

export interface AgentPreviewWireSelectionV1<T extends AgentPreviewWireCandidateV1> {
  readonly included: readonly T[];
  readonly omitted: readonly Readonly<{ role: T['role']; reason: AgentPreviewWireOmissionReasonV1 }> [];
}

/**
 * Preserve candidate order as the explicit fidelity priority. The primary
 * preview is mandatory; optional parts that do not fit are omitted rather
 * than renamed, truncated, or allowed to cross a transport boundary.
 */
export function selectAgentPreviewPartsForWireBudgetV1<T extends AgentPreviewWireCandidateV1>(
  primaryPreviewDataUrl: string,
  candidates: readonly T[],
): AgentPreviewWireSelectionV1<T> | null {
  if (typeof primaryPreviewDataUrl !== 'string' || primaryPreviewDataUrl.length > AGENT_TURN_MAX_PREVIEW_DATA_URL_BYTES_V1) return null;
  let used = primaryPreviewDataUrl.length;
  const included: T[] = [];
  const omitted: { role: T['role']; reason: AgentPreviewWireOmissionReasonV1 }[] = [];
  for (const candidate of candidates) {
    if (used + candidate.dataUrl.length <= AGENT_TURN_MAX_PREVIEW_DATA_URL_BYTES_V1) {
      used += candidate.dataUrl.length;
      included.push(candidate);
    } else {
      omitted.push({ role: candidate.role, reason: 'aggregate-wire-budget' });
    }
  }
  return Object.freeze({ included: Object.freeze(included), omitted: Object.freeze(omitted) });
}
