import { describe, expect, it } from 'vitest';
import { buildGeneralImageVerificationRequests } from '@/automationRuntime/generalImage/generalImageBoundedVerification';
import { generalImageVerificationFindings, generalImageVerificationRubric, reconcileBoundedVerification } from '@/lib/automation/generalImage/boundedVerification';
import { packGeneralImageVerificationRegions } from '@/lib/automation/generalImage/criticCoverageKernel';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';

const dims = { width: 1050, height: 600 };
const before = new Uint8Array(dims.width * dims.height * 4).fill(255);
const after = before.slice();
const source: GeneralImageAsset = { ...encodeGeneralImagePixels(dims.width, dims.height, before)!, name: 'Photo', id: 'source', role: 'source' };
const candidate = { id: 'candidate', pixels: encodeGeneralImagePixels(dims.width, dims.height, after)! };
const goal = 'Make the items inside the cabinet look like they are behind real glass. Keep the person unchanged.';
const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, goal,
  role: 'critic', routing: { route: 'critic', reason: 'critic' }, routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId,
  maxModelCostMicros: 20_000, maxImageCostMicros: 0, planAllowed: false, shareEvidence: true, imageServicesAllowed: false,
  assets: [{ id: 'source', role: 'source', name: 'Photo', ...dims }], previews: [], journal: [], observations: [],
  remainingExperiments: 0, remainingInspections: 0, feedback: '', previousProgram: null, userDirections: [],
  requirements: [{ id: 'req-1', text: goal }], step: 1,
};
const target = { x: 20, y: 30, width: 30, height: 40 };
const atlasPairs = [target, { ...target, x: 120 }];
const sweepPairs = [{ ...target, x: 220 }, { ...target, x: 320 }, { ...target, x: 420 }];
const split = () => buildGeneralImageVerificationRequests(request, source, candidate, { atlasPairs, sweepPairs }, ['frame']);
const modelChecks = (turn: GeneralImageModelRequest) => generalImageVerificationRubric(turn).map(({ id }) =>
  ({ id, result: 'unclear', observation: 'The visible evidence is incomplete.', defect: null, alternateOperation: null }));

describe('bounded verifier', () => {
  it('uses a single full-frame comparison for up to two regions and splits larger reviews in two', async () => {
    expect(packGeneralImageVerificationRegions({ atlasPairs: [target], sweepPairs: [target] })).toEqual([{ scope: 'all', rects: [target] }]);
    expect(packGeneralImageVerificationRegions({ atlasPairs, sweepPairs })).toEqual([
      { scope: 'edit', rects: atlasPairs }, { scope: 'preservation', rects: sweepPairs.slice(0, 2) },
    ]);
    const turns = await split();
    expect(turns.map(turn => turn.verification?.scope)).toEqual(['edit', 'preservation']);
    for (const turn of turns) {
      expect(parseGeneralImageModelRequest(JSON.parse(JSON.stringify(turn)))).not.toBeNull();
      const contract = prepareGeneralImageModelContract(turn);
      expect(turn.remainingInspections).toBe(0);
      expect(contract.previews).toHaveLength(6);
      expect(contract.previews.slice(0, 2).map(preview => JSON.parse(preview.metadata))).toMatchObject([
        { role: 'source', width: 1024, crop: null }, { role: 'candidate', width: 1024, crop: null },
      ]);
      expect(contract.previews.slice(2).map(preview => JSON.parse(preview.metadata).width)).toEqual([30, 30, 30, 30]);
      expect(JSON.stringify(contract.schema)).not.toContain('inspect');
    }
  });

  it('admits observations within the requested scope and rejects extra fields, boxes, and alternates', async () => {
    const turn = (await split())[0]!;
    const checks = modelChecks(turn);
    const answer = (rows: unknown) => ({ proposal: { kind: 'verification', checks: rows } });
    expect(validateGeneralImageModelProposal(answer(checks), turn)).toEqual(answer(checks).proposal);
    expect(() => validateGeneralImageModelProposal(answer([checks[0], checks[0]]), turn)).toThrow();
    expect(() => validateGeneralImageModelProposal(answer(checks), request)).toThrow();
    expect(() => validateGeneralImageModelProposal(answer([{ ...checks[0], extra: true }, ...checks.slice(1)]), turn)).toThrow();
    const failure = { ...checks[0], result: 'fail', defect: { x: 0.75, y: 0.1, width: 0.1, height: 0.2 }, alternateOperation: 'frame' };
    expect(validateGeneralImageModelProposal(answer([failure, ...checks.slice(1)]), turn).kind).toBe('verification');
    expect(() => validateGeneralImageModelProposal(answer([{ ...failure, alternateOperation: 'replace-logo' }, ...checks.slice(1)]), turn)).toThrow();
    expect(() => validateGeneralImageModelProposal(answer([{ ...failure, defect: { ...failure.defect, width: 0.5 } }, ...checks.slice(1)]), turn)).toThrow();
  });

  it('rejects unpaired crops, inspect capacity and absent sharing', async () => {
    const turn = (await split())[0]!;
    expect(parseGeneralImageModelRequest({ ...turn, shareEvidence: false })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...turn, remainingInspections: 1 })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...turn, previews: turn.previews.slice(0, -1) })).toBeNull();
    const ordinary = parseGeneralImageModelRequest({ ...turn, verification: undefined });
    expect(ordinary).not.toBeNull();
    expect(() => validateGeneralImageModelProposal({ proposal: { kind: 'verification', checks: modelChecks(turn) } }, ordinary!)).toThrow();
    expect(await buildGeneralImageVerificationRequests({ ...request, shareEvidence: false }, source, candidate, null)).toEqual([]);
  });

  it('allows only an uncontested check at or above 85% into the gating set', async () => {
    const turn = (await split())[0]!;
    const verdict = validateGeneralImageModelProposal({ proposal: { kind: 'verification', checks: modelChecks(turn) } }, turn);
    if (verdict.kind !== 'verification') throw new Error('Expected a verifier result.');
    const [first, second] = verdict.checks;
    expect(first && second).toBeTruthy();
    expect(generalImageVerificationFindings(verdict.checks, 'glass', {})).toEqual({ gating: [], advisory: verdict.checks });
    expect(generalImageVerificationFindings(verdict.checks, 'glass', {
      [`glass/${first!.id}`]: { matched: 17, consensus: 20 }, [`glass/${second!.id}`]: { matched: 19, consensus: 19 },
    })).toEqual({ gating: [first], advisory: [second] });
    const below = { [`glass/${first!.id}`]: { matched: 84, consensus: 100 } };
    expect(generalImageVerificationFindings(verdict.checks, 'glass', below).gating).toEqual([]);
    const otherScope = { [`recolor/${first!.id}`]: { matched: 20, consensus: 20 } };
    expect(generalImageVerificationFindings(verdict.checks, 'glass', otherScope).gating).toEqual([]);
  });

  it('uses an admitted defect as a repair finding while retaining other critic issues', () => {
    const accepted = { kind: 'critique', verdict: 'accept', summary: 'Ready.', issues: [], metRequirementIds: ['req-1'] } as const;
    expect(reconcileBoundedVerification(accepted, [])).toBe(accepted);
    expect(reconcileBoundedVerification(accepted, ['The old badge is still visible.'])).toMatchObject({
      verdict: 'revise', metRequirementIds: [], issues: ['The old badge is still visible.'],
    });
    expect(reconcileBoundedVerification({ ...accepted, verdict: 'revise', issues: ['The trim changed.'] }, ['The old badge is still visible.']).issues)
      .toEqual(['The trim changed.', 'The old badge is still visible.']);
    const uncertain = reconcileBoundedVerification({
      ...accepted, verdict: 'uncertain', uncertainReason: 'insufficient-evidence',
    }, ['The old badge is still visible.']);
    expect(uncertain.verdict).toBe('revise');
    expect(uncertain.uncertainReason).toBeUndefined();
  });
});
