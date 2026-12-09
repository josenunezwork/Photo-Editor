import { afterEach, expect, it } from 'vitest';
import type { CreativePartnerAcceptedMaskV1 } from '@/lib/automation/agent/creative/creativePartnerNativePorts';
import { creativeAssignmentRegionFixtureV1, creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { clearDiagnostics, getDiagnostics } from '@/lib/platform/errorLog';
import { createReviewedRegionInspectionV1 } from './creativePartnerReviewedRegionInspection';

afterEach(() => clearDiagnostics());

it('answers a coverage copy that throws with an internal failure, not a full draft', () => {
  const region = { ...creativeAssignmentRegionFixtureV1(), width: 4, height: 4 };
  const source = creativeAssignmentSourceFixtureV1();
  const alpha8 = new Proxy(new Uint8Array(16), { get(target, key) {
    if (typeof key === 'string' && /^\d+$/u.test(key)) throw new Error('lost buffer');
    return Reflect.get(target, key) as unknown;
  } });
  const captured = { mask: { region, alpha8 } as unknown as CreativePartnerAcceptedMaskV1, source, anchor: {}, storage: 'rgba8' as const };
  const inspections = createReviewedRegionInspectionV1({ capture: () => captured, beforeWork: () => undefined });
  const inspection = inspections.inspect(region, source);
  if ('code' in inspection) throw new Error(`inspection refused: ${inspection.reason}`);
  expect(inspection.copyCoverage()).toEqual({ code: 'refused', reason: 'internal-failure' });
  expect(getDiagnostics().map(entry => entry.detail)).toEqual(['region-inspection:internal-failure']);
});
