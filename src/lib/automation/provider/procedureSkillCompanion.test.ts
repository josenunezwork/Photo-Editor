import { describe, expect, it } from 'vitest';
import { createProcedureSkillCompanionRequestV1, parseProcedureSkillCompanionRequestV1, parseProcedureSkillCompanionResponseV1, verifyProcedureSkillCompanionRequestV1 } from './procedureSkillCompanion';

const summary = { operationClasses: ['set-layer-properties'] as const, roleCount: 1, targetSetCount: 0, worstCase: { assertions: 0, executions: 1, inspections: 0, mutations: 1 }, parameters: [{ ref: 'p1', type: 'basis-points' as const, value: 6000 }] };
describe('Procedure skill companion', () => {
  it('uses a strict consented provider-safe wire and rejects hostile assignments', async () => {
    const request = await createProcedureSkillCompanionRequestV1('Polish', summary); if (!request) throw new Error('request');
    expect(await verifyProcedureSkillCompanionRequestV1(request)).toEqual(request);
    expect(parseProcedureSkillCompanionRequestV1({ ...request, skillId: 'secret' })).toBeNull();
    expect(parseProcedureSkillCompanionRequestV1({ ...request, allowRemoteContent: false })).toBeNull();
    expect(await createProcedureSkillCompanionRequestV1('api_key=AIzaabcdefghijklmnopqrstuvwxyz123456', summary)).toBeNull();
    expect(await verifyProcedureSkillCompanionRequestV1({ ...request, summary: { ...summary, roleCount: 2 } })).toBeNull();
    expect(parseProcedureSkillCompanionResponseV1({ applicability: 'applicable', assignments: [{ ref: 'p1', value: 7200 }] }, summary)).not.toBeNull();
    expect(parseProcedureSkillCompanionResponseV1({ applicability: 'applicable', assignments: [{ ref: 'p1', value: 10001 }] }, summary)).toBeNull();
    expect(parseProcedureSkillCompanionResponseV1({ applicability: 'not-applicable', assignments: [{ ref: 'p1', value: 6000 }] }, summary)).toBeNull();
  });
});
