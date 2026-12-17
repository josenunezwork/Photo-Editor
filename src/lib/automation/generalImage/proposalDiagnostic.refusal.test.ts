import { describe, expect, it } from 'vitest';
import { GeneralImageModelTurnError } from './errors';
import { generalImageLayerProgramReplyAllowed, type GeneralImageLayerProgramContext, type LayerProgramWireScene } from './layerProgramContract';
import type { Layer, LayerProgram, ReframeSpec } from './layerProgramTypes';
import { formatGeneralImageProposalDiagnostic, parseGeneralImageProposalDiagnostic, proposalDiagnosticFromDetail } from './proposalDiagnostic';

// Synthetic scene: no photo data. The two reply shapes mirror the baseline refusals (t7 straighten + square crop,
// t2 remove red text); the live replies were not kept, so these are reconstructions of the suspected branch.
const scene: LayerProgramWireScene = {
  native: { width: 1200, height: 900 }, working: { width: 1200, height: 900 }, backdrop: 'plain',
  subject: { x: 180, y: 120, width: 640, height: 680 }, tilt: 0, corners: [], logoReference: false, upscale: false,
  markRemoval: true, localSkills: 'qualified', localSkillSegmentation: true, semanticSegmentation: true,
  inpaintDonorAvailable: true, inpaintLamaAvailable: true, generativeEditAvailable: true,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Product', box: { left: 1500, top: 1333, right: 6833, bottom: 8889 }, reliable: true, surfaceKind: 'flat' },
    { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'Backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true, surfaceKind: 'flat' },
    { pick: 3, id: 'text_mark', kind: 'mark', label: 'Text', box: { left: 7800, top: 8400, right: 9800, bottom: 9800 }, reliable: true },
  ],
};
const planContext: GeneralImageLayerProgramContext = { mode: 'plan', scene, refusedRungs: [] };
const squareCrop: ReframeSpec = { kind: 'crop', box: { left: 0, top: 0, right: 7500, bottom: 10_000 }, width: 900, height: 900, margin: 0, padding: 'refuse' };
const textFill: Layer = { id: 'l-fill', kind: 'patch', where: { pick: 3 }, protect: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' };
/** Model-supplied ids: they must never reach the closed diagnostic. */
const MODEL_ID_A = 'PRIVATEsquareCropStep';
const MODEL_ID_B = 'PRIVATEredTextQuery';

const plan = (pre: readonly Layer[], reframe: ReframeSpec | null, intentLayerIds: readonly string[]) => ({
  kind: 'layer-program-plan', queries: [], pre, post: [], reframe, summary: 'Edit.',
  intent: intentLayerIds.map((layerId, index) => ({ id: `i-${index}`, layerId, say: 'Do it.' })),
});

function admission(reply: { kind: string }, context: GeneralImageLayerProgramContext = planContext) {
  const reasons: string[] = [];
  const admitted = generalImageLayerProgramReplyAllowed(reply, context, true, reason => { reasons.push(reason); });
  // The verdict never depends on whether a caller listens for reasons.
  expect(generalImageLayerProgramReplyAllowed(reply, context, true)).toBe(admitted);
  return { admitted, reasons };
}

/** What modelContract.validateGeneralImageModelProposal throws for a refusal with a reason. */
const refusal = (reason: string) => new GeneralImageModelTurnError('invalid-proposal', null, reason);

describe('planner refusals that used to be a bare proposal: not-allowed', () => {
  it('t7 shape: a reframe-only plan whose intent names its own step id gets the intent path, not proposal', () => {
    const verdict = admission(plan([], squareCrop, [MODEL_ID_A]));
    expect(verdict).toEqual({ admitted: false, reasons: ['intent layerId must name a pre or post layer id or "reframe" for the reframe'] });
    const error = refusal(verdict.reasons[0]!);
    expect(error.diagnostic).toEqual({ path: 'proposal.intent.layerId', reason: 'invalid-value' });
    expect(JSON.stringify(error.diagnostic)).not.toContain('PRIVATE');
    expect(error.detail).not.toContain('PRIVATE');
    // The same plan with the intent pointed at the reframe is admitted, with no reason.
    expect(admission(plan([], squareCrop, ['reframe']))).toEqual({ admitted: true, reasons: [] });
  });

  it('t2 shape: a removal plan whose intent names a query id gets the intent path; without a reframe it says so', () => {
    const verdict = admission(plan([textFill], null, [MODEL_ID_B]));
    expect(verdict).toEqual({ admitted: false, reasons: ['intent layerId must name a pre or post layer id'] });
    expect(refusal(verdict.reasons[0]!).diagnostic).toEqual({ path: 'proposal.intent.layerId', reason: 'invalid-value' });
    expect(admission(plan([textFill], null, ['l-fill']))).toEqual({ admitted: true, reasons: [] });
  });

  it('every other silent plan/diff refusal now names a reason that projects to a closed path', () => {
    const empty = admission(plan([], null, ['x']));
    expect(empty.reasons).toEqual(['program has no pre, reframe or post layer']);
    expect(refusal(empty.reasons[0]!).diagnostic).toEqual({ path: 'proposal', reason: 'invalid-structure' });
    const noIntent = admission(plan([textFill], null, []));
    expect(noIntent.reasons).toEqual(['intent is empty; add one intent for each layer']);
    expect(refusal(noIntent.reasons[0]!).diagnostic).toEqual({ path: 'proposal.intent', reason: 'invalid-structure' });
    const wrongMode = admission(plan([textFill], null, ['l-fill']), { ...planContext, mode: 'diff', currentProgram: undefined } as GeneralImageLayerProgramContext);
    expect(wrongMode.admitted).toBe(false);
    expect(refusal(wrongMode.reasons[0]!).diagnostic).toEqual({ path: 'proposal.kind', reason: 'not-allowed' });
    const base: LayerProgram = { programId: 'lp', sourceSha256: 'b'.repeat(64), steerEpoch: 0, attempts: [], queries: [], pre: [textFill], reframe: null, post: [],
      intent: [{ id: 'i', layerId: 'l-fill', say: 'Keep.' }] };
    const diffReply = { kind: 'layer-program-diff', queries: [], removeLayerIds: [], upsertPre: [{ ...textFill, id: 'l-new' }], upsertPost: [], reframe: null, keepReframe: true,
      summary: 'Change.', intent: [{ id: 'n', layerId: MODEL_ID_A, say: 'Change.' }] };
    const diffVerdict = admission(diffReply, { mode: 'plan', scene, refusedRungs: [], startingProgram: base });
    expect(diffVerdict.reasons).toEqual(['intent layerId must name a pre or post layer id']);
    expect(refusal(diffVerdict.reasons[0]!).diagnostic).toEqual({ path: 'proposal.intent.layerId', reason: 'invalid-value' });
  });

  it('existing contract sentences project to their field; unknown prose and the kind-level refusal stay closed', () => {
    const cases: readonly [string, string][] = [
      ['ground-composite cannot be combined with a reframe. Drop the reframe or the ground-composite layer', 'proposal.reframe: incompatible-fields'],
      ['layer.over must reference an earlier layer id', 'proposal.over: invalid-value'],
      ['source fill:match-ring refused or unavailable for this layer', 'proposal.source: not-allowed'],
      ['adjust op curves is not allowed for this request', 'proposal.node.type: not-allowed'],
      ['query kind text is not offered on this turn', 'proposal.queries: not-allowed'],
      ['this request asks for a perspective correction; keep the perspective reframe', 'proposal.reframe.kind: invalid-value'],
      ['straighten sets width 900 but height 0, which would stretch the photo; set height 675 to keep its shape, or set both to 0', 'proposal.reframe: incompatible-fields'],
      ['frame reframe requires a known subject or explicit subject matte', 'proposal.reframe.subject: invalid-structure'],
      ['removal or inpaint source cannot target whole-photo or full-frame', 'proposal.where: incompatible-fields'],
      ['layer-program-plan proposal is not allowed by this request\'s capabilities', 'proposal: not-allowed'],
      [`intent ${MODEL_ID_A} anything else`, 'proposal: not-allowed'],
    ];
    for (const [detail, expected] of cases) {
      const diagnostic = proposalDiagnosticFromDetail(detail);
      expect(formatGeneralImageProposalDiagnostic(diagnostic)).toBe(expected);
      expect(parseGeneralImageProposalDiagnostic({ ...diagnostic })).toEqual(diagnostic);
      expect(JSON.stringify(diagnostic)).not.toContain('PRIVATE');
    }
  });
});
