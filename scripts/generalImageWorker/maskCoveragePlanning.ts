import type { GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import type { GeneralImageRegionCoverageObservation } from './taskRegionRegistry';
import type { MaskCoverageObservation } from './maskCoverageDiagnostics';

export interface RegisteredOutputMaskCoverage {
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly outputId: string;
  readonly sourceSha256: string;
  readonly candidatePixelDigest: string;
  readonly protectionMaskSha256: string | null;
  readonly scopeDigest: string;
  readonly effectiveMaskSha256: string | null;
  readonly measurement: MaskCoverageObservation;
}
export interface VerifiedMaskCoveragePlanning {
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly regions: readonly GeneralImageRegionCoverageObservation[];
  readonly requestedRegionCount: number;
  readonly omittedRegionCount: number;
}
const snapshot = (request: GeneralImageModelRequest): string => JSON.stringify({ taskId: request.taskId, intentEpoch: request.intentEpoch, role: request.role, shareEvidence: request.shareEvidence, regions: request.regions });
const issued = new WeakMap<GeneralImageModelRequest, { context: VerifiedMaskCoveragePlanning; snapshot: string; current: () => boolean }>();

/** Request identity and the live registry callback bind metadata; wire fields cannot mint it. */
export function bindVerifiedMaskCoveragePlanning(request: GeneralImageModelRequest, regions: readonly GeneralImageRegionCoverageObservation[], current: () => boolean): void {
  if (request.role !== 'planner' || !request.shareEvidence || !current() || regions.length > 6) return;
  const requested = request.regions ?? [];
  if (regions.some(region => region.taskId !== request.taskId || region.intentEpoch !== request.intentEpoch || !requested.some(item => item.id === region.regionId && item.sourceSha256 === region.sourceSha256 && item.maskSha256 === region.rawMaskSha256))) return;
  const context = Object.freeze({ taskId: request.taskId, intentEpoch: request.intentEpoch, regions: Object.freeze([...regions]), requestedRegionCount: requested.length, omittedRegionCount: requested.length - regions.length });
  issued.set(request, { context, snapshot: snapshot(request), current });
}
export function getVerifiedMaskCoveragePlanning(request: GeneralImageModelRequest): VerifiedMaskCoveragePlanning | null {
  const record = issued.get(request);
  return record && record.current() && snapshot(request) === record.snapshot ? record.context : null;
}
