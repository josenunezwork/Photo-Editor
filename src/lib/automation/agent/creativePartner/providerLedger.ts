import type { CreativeAssignmentAllowanceV1 } from './assignmentTypes';
import { CREATIVE_PARTNER_PROVIDER_LIMITS_V1 as LIMITS, type CreativePartnerProviderLedgerRowV1, type CreativePartnerProviderPurposeV1 } from './providerTypes';

export interface CreativePartnerProviderClockV1 { wall(): number; monotonic(): number; }
const realClock: CreativePartnerProviderClockV1 = { wall: () => Date.now(), monotonic: () => performance.now() };
/** A ledger contains accounting only. Creating it never admits transport or native work. */
export function createCreativePartnerProviderLedgerV1(allowanceId: string, clock: CreativePartnerProviderClockV1 = realClock) {
  const createdAt = clock.wall(), expiresAt = createdAt + LIMITS.lifetimeMilliseconds;
  let status: CreativeAssignmentAllowanceV1['status'] = 'current';
  let requestsSpent = 0, modelAttemptsSpent = 0, automaticRevisionsSpent = 0, activeMillisecondsSpent = 0;
  let epoch = 0;
  const rows: CreativePartnerProviderLedgerRowV1[] = [];
  const reservations = new Map<object, { index: number; epoch: number }>();
  const usedRequests = new Set<string>(), usedCandidates = new Set<string>(), revisionRequests = new Set<string>();
  let active: { token: object; start: number } | null = null;
  const activeSpent = () => activeMillisecondsSpent + (active ? Math.max(0, clock.monotonic() - active.start) : 0);
  const state = (): CreativeAssignmentAllowanceV1['status'] => {
    if (status === 'closed' || status === 'unknown') return status;
    const now = clock.wall();
    if (!Number.isFinite(now) || now < createdAt || now >= expiresAt || !Number.isFinite(activeSpent())) return 'expired';
    return status;
  };
  const room = () => state() === 'current' && activeSpent() < LIMITS.activeMilliseconds;
  const remaining = () => LIMITS.requests - requestsSpent - [...reservations.values()].filter(entry => rows[entry.index]?.outcome === 'reserved').length;
  const settleActive = () => { activeMillisecondsSpent = activeSpent(); active = null; };
  const abandonReservations = () => {
    for (const { index } of reservations.values()) if (rows[index]?.outcome === 'reserved') {
      rows[index] = Object.freeze({ ...rows[index]!, settledAt: clock.wall(), outcome: 'not-sent' });
    }
    for (const [token, { index }] of reservations) if (rows[index]?.outcome === 'not-sent') reservations.delete(token);
  };
  return Object.freeze({
    getSnapshot(): CreativeAssignmentAllowanceV1 {
      return Object.freeze({ allowanceId, status: state(), requestsSpent, requestsLimit: LIMITS.requests,
        modelAttemptsSpent, modelAttemptsLimit: LIMITS.modelAttempts, automaticRevisionsSpent,
        automaticRevisionsLimit: LIMITS.automaticRevisions, activeMillisecondsSpent: Math.ceil(activeSpent()),
        activeMillisecondsLimit: LIMITS.activeMilliseconds, expiresAt });
    },
    getRows: (): readonly CreativePartnerProviderLedgerRowV1[] => Object.freeze(rows.map(row => Object.freeze({ ...row }))),
    canRequest: (purpose: CreativePartnerProviderPurposeV1) => room() && remaining() > (purpose === 'proposal' ? 2 : purpose === 'revision' ? 1 : 0),
    /** Whether a proposal could still be paid for if permission were given, whatever the permission is now. */
    couldFundProposal: () => (state() === 'current' || state() === 'revoked') && activeSpent() < LIMITS.activeMilliseconds
      && modelAttemptsSpent < LIMITS.modelAttempts && remaining() > 2,
    reserve(requestId: string, purpose: CreativePartnerProviderPurposeV1, payloadDigest: string): object | null {
      if (!room() || usedRequests.has(requestId) || remaining() <= (purpose === 'proposal' ? 2 : purpose === 'revision' ? 1 : 0)
        || purpose === 'revision' && (automaticRevisionsSpent >= LIMITS.automaticRevisions || [...reservations.values()].some(entry => rows[entry.index]?.purpose === 'revision'))) return null;
      usedRequests.add(requestId);
      const token = Object.freeze({});
      const index = rows.length;
      rows.push(Object.freeze({ requestId, purpose, payloadDigest, reservedAt: clock.wall(), dispatchedAt: null, settledAt: null, outcome: 'reserved' }));
      reservations.set(token, { index, epoch });
      return token;
    },
    dispatch(token: object): boolean {
      const reservation = reservations.get(token);
      if (!reservation || reservation.epoch !== epoch || !room() || rows[reservation.index]?.outcome !== 'reserved') return false;
      if (rows[reservation.index]!.purpose === 'revision') {
        if (automaticRevisionsSpent >= LIMITS.automaticRevisions) return false;
        automaticRevisionsSpent++; revisionRequests.add(rows[reservation.index]!.requestId);
      }
      requestsSpent++;
      rows[reservation.index] = Object.freeze({ ...rows[reservation.index]!, dispatchedAt: clock.wall(), outcome: 'dispatched' });
      return true;
    },
    settle(token: object, outcome: Exclude<CreativePartnerProviderLedgerRowV1['outcome'], 'reserved' | 'dispatched' | 'not-sent'>): void {
      const reservation = reservations.get(token);
      if (!reservation) return;
      const row = rows[reservation.index]!;
      if (row.settledAt !== null) return;
      rows[reservation.index] = Object.freeze({ ...row, settledAt: clock.wall(), outcome: row.dispatchedAt === null ? 'not-sent' : outcome });
      reservations.delete(token);
    },
    beginModelAttempt(candidateId: string, automaticRevision: boolean, revisionRequestId?: string): boolean {
      const revisionAlreadyCharged = revisionRequestId !== undefined && revisionRequests.has(revisionRequestId);
      if (revisionRequestId !== undefined && !revisionAlreadyCharged) return false;
      if (!room() || remaining() < 1 || usedCandidates.has(candidateId) || modelAttemptsSpent >= LIMITS.modelAttempts
        || automaticRevision && !revisionAlreadyCharged && automaticRevisionsSpent >= LIMITS.automaticRevisions) return false;
      usedCandidates.add(candidateId); modelAttemptsSpent++;
      if (automaticRevision && !revisionAlreadyCharged) automaticRevisionsSpent++;
      if (revisionAlreadyCharged) revisionRequests.delete(revisionRequestId!);
      return true;
    },
    beginActiveStage(): object | null {
      if (!room() || active) return null;
      const token = Object.freeze({}); active = { token, start: clock.monotonic() }; return token;
    },
    activeStageIsCurrent: (token: object): boolean => active?.token === token && room(),
    endActiveStage(token: object): boolean {
      if (active?.token !== token) return false;
      settleActive(); return true;
    },
    stop(): void { settleActive(); status = 'revoked'; epoch++; abandonReservations(); },
    continue(): boolean { const current = state(); if (current !== 'revoked' && current !== 'current' || activeSpent() >= LIMITS.activeMilliseconds) return false; status = 'current'; return true; },
    close(): void { settleActive(); status = 'closed'; epoch++; abandonReservations(); },
  });
}
export type CreativePartnerProviderLedgerV1 = ReturnType<typeof createCreativePartnerProviderLedgerV1>;
