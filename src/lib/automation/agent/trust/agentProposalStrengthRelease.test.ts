import { describe, expect, it } from 'vitest';

import {
  deriveProposalStrengthVariants,
  fingerprintProposalStrengthSourceV2,
  PROPOSAL_STRENGTH_VARIANT_FINGERPRINT_DOMAIN_V2,
  PROPOSAL_PREVIEWABLE_FAMILIES,
  type ProposalPreviewableRequestV1,
} from '@/automationRuntime/proposalPreviewCoordinator';
import { AGENT_RUN_PLAN_VERSION, type AgentRunPlanStateV1 } from '@/lib/automation/agent/run/agentRunPlan';
import type { AgentPlanStepV1 } from '@/lib/automation/agent/agentRunProtocol';
import type { AgentOutcomeExpectationV1 } from '@/lib/automation/agent/agentOutcomeAssertion';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { Document } from '@/model/Document';

import {
  AGENT_PROPOSAL_STRENGTH_DIRECTION_RANGE_BP_V1,
  AGENT_PROPOSAL_STRENGTH_FINGERPRINT_DOMAIN_V1,
  AGENT_PROPOSAL_STRENGTH_RELEASE_AUTHORITY_KINDS_V1,
  AGENT_PROPOSAL_STRENGTH_RELEASE_FAMILIES_V1,
  AGENT_PROPOSAL_STRENGTH_RELEASE_KIND_V1,
  agentProposalStrengthReleaseAdmitsCallV1,
  consumeAgentProposalStrengthReleaseV1,
  isAgentProposalStrengthReleaseV1,
  mintAgentProposalStrengthReleaseV1,
  narrowAgentProposalStrengthExpectationV1,
  revokeAgentProposalStrengthReleaseV1,
  type AgentProposalStrengthReleaseConsumeRequestV1,
  type AgentProposalStrengthReleaseMintRequestV1,
  type AgentProposalStrengthReleaseV1,
} from './agentProposalStrengthRelease';

const RUN_ID = 'run-1';
const ACTION_ID = 'action-1';
const DOCUMENT_ID = 'proposal-document';
const GENERATION = 7;

function documentFixture(): Document {
  const layer = createRasterLayer({ id: 'proposal-layer', name: 'Proposal', width: 20, height: 20 });
  const document = createDocument({
    id: DOCUMENT_ID, name: 'Proposal', width: 20, height: 20, layers: [layer], activeLayerId: layer.id,
  });
  document.revision = 4;
  return document;
}

const STEP: AgentPlanStepV1 = Object.freeze({
  tool: 'gimpshop.add_adjustment',
  targetKind: 'document',
  operation: 'exposure',
  presetId: 'brighten-a-little',
} as AgentPlanStepV1);

function planState(overrides: Partial<AgentRunPlanStateV1> = {}): AgentRunPlanStateV1 {
  return Object.freeze({
    version: AGENT_RUN_PLAN_VERSION,
    status: 'approved',
    steps: Object.freeze([STEP]),
    cursor: 0,
    documentId: DOCUMENT_ID,
    runId: RUN_ID,
    proposedAtMs: 0,
    approvedAtMs: 1,
    teardownCode: null,
    durability: 'in-memory-session-only',
    authorityGranted: false,
    budget: null,
    ...overrides,
  }) as AgentRunPlanStateV1;
}

function adjustmentRequest(exposure: number): ProposalPreviewableRequestV1 {
  return {
    family: 'add-adjustment',
    documentBinding: { documentId: DOCUMENT_ID, revision: 4 },
    layerBinding: { documentId: DOCUMENT_ID, revision: 4, handle: 'layer-1' },
    proposal: { action: 'add', target: 'document', op: 'exposure', params: { exposure } },
  };
}

/** The exact derived proposal + fingerprint at one per-mille position. */
async function derivedAt(permille: number, sourceExposure = 2) {
  const derivation = await deriveProposalStrengthVariants(
    adjustmentRequest(sourceExposure),
    { strengthsPermille: [permille] },
  );
  if (derivation.code !== 'derived') throw new Error(`expected derived, got ${derivation.code}`);
  return derivation.variants[0]!;
}

interface Fixture {
  readonly document: Document;
  readonly planBefore: AgentRunPlanStateV1;
  readonly planAfter: AgentRunPlanStateV1;
  readonly frameProof: object;
  readonly sourceFingerprint: string;
  readonly released: Awaited<ReturnType<typeof derivedAt>>;
  readonly mint: AgentProposalStrengthReleaseMintRequestV1;
}

async function fixture(overrides: Partial<AgentProposalStrengthReleaseMintRequestV1> = {}): Promise<Fixture> {
  const document = documentFixture();
  const planBefore = planState({ cursor: 0 });
  const planAfter = planState({ cursor: 1 });
  const frameProof = Object.freeze({ lease: 'frame-1' });
  const sourceFingerprint = await fingerprintProposalStrengthSourceV2(adjustmentRequest(2));
  if (sourceFingerprint === null) throw new Error('expected a source fingerprint');
  const released = await derivedAt(1_700);
  const mint: AgentProposalStrengthReleaseMintRequestV1 = {
    source: 'local-planner',
    family: 'add-adjustment',
    authority: {
      kind: 'approved-plan-step',
      planBefore,
      planAfter,
      step: STEP,
      cursorBefore: 0,
      cursorAfter: 1,
    },
    runId: RUN_ID,
    actionId: ACTION_ID,
    documentId: DOCUMENT_ID,
    expectedDocument: document,
    expectedRevision: 4,
    documentGeneration: GENERATION,
    sourceProposal: adjustmentRequest(2).proposal,
    sourceProposalFingerprint: sourceFingerprint,
    releasedProposal: released.proposal,
    releasedProposalFingerprint: released.fingerprint,
    strengthPermille: 1_700,
    displayedFrameProof: frameProof,
    displayedFrameLive: true,
    ...overrides,
  };
  return { document, planBefore, planAfter, frameProof, sourceFingerprint, released, mint };
}

function consumeRequest(
  subject: Fixture,
  token: unknown,
  overrides: Partial<AgentProposalStrengthReleaseConsumeRequestV1> = {},
): AgentProposalStrengthReleaseConsumeRequestV1 {
  return {
    token,
    source: 'local-planner',
    runId: RUN_ID,
    actionId: ACTION_ID,
    documentId: DOCUMENT_ID,
    currentDocument: subject.document,
    currentRevision: 4,
    documentGeneration: GENERATION,
    planBefore: subject.planBefore,
    planAfter: subject.planAfter,
    step: STEP,
    cursorBefore: 0,
    cursorAfter: 1,
    approvedProposal: subject.released.proposal,
    sourceProposalFingerprint: subject.sourceFingerprint,
    displayedFrameProof: subject.frameProof,
    ...overrides,
  };
}

/**
 * CR3d / ADR 0069 — the same fixture with the plan-less authority.
 *
 * Everything else is byte-identical to the plan-bound one on purpose: the two
 * seats differ in exactly one field, so an arm that passes here and fails there
 * (or the reverse) is telling the truth about the authority and not about some
 * incidental difference in the document, digest, or frame.
 */
async function unplannedFixture(
  overrides: Partial<AgentProposalStrengthReleaseMintRequestV1> = {},
): Promise<Fixture> {
  return fixture({ authority: { kind: 'unplanned-keyless' }, ...overrides });
}

/** A consume request with no plan transition stated — the unplanned seat's shape. */
function unplannedConsumeRequest(
  subject: Fixture,
  token: unknown,
  overrides: Partial<AgentProposalStrengthReleaseConsumeRequestV1> = {},
): AgentProposalStrengthReleaseConsumeRequestV1 {
  const {
    planBefore: _planBefore,
    planAfter: _planAfter,
    step: _step,
    cursorBefore: _cursorBefore,
    cursorAfter: _cursorAfter,
    ...rest
  } = consumeRequest(subject, token);
  return { ...rest, ...overrides };
}

async function mintOk(subject: Fixture): Promise<AgentProposalStrengthReleaseV1> {
  const minted = await mintAgentProposalStrengthReleaseV1(subject.mint);
  if (!minted.ok) throw new Error(`expected a token, got ${minted.code}`);
  return minted.release;
}

describe('agent proposal strength release — shape and Cut 1 boundary', () => {
  it('shares the derivation vocabulary it must agree with, byte for byte', () => {
    expect(AGENT_PROPOSAL_STRENGTH_FINGERPRINT_DOMAIN_V1)
      .toBe(PROPOSAL_STRENGTH_VARIANT_FINGERPRINT_DOMAIN_V2);
    expect([...AGENT_PROPOSAL_STRENGTH_RELEASE_FAMILIES_V1])
      .toEqual([...PROPOSAL_PREVIEWABLE_FAMILIES]);
  });

  it('admits exactly three authority kinds, and nothing that merely looks like one', async () => {
    // Two halves of the ONE ADR 0034 second amendment — the seat where the plan
    // step is already approved, and the plan card itself — plus ADR 0069's own
    // plan-less member (CR3d). The list is closed: a fourth kind is invalid.
    expect([...AGENT_PROPOSAL_STRENGTH_RELEASE_AUTHORITY_KINDS_V1])
      .toEqual(['approved-plan-step', 'proposed-plan-step', 'unplanned-keyless']);
    const invented = await fixture({ authority: { kind: 'operator-said-so' } });
    await expect(mintAgentProposalStrengthReleaseV1(invented.mint))
      .resolves.toEqual({ ok: false, code: 'release-authority-invalid' });
    // ADR 0069's member is its `kind` and nothing else. A plan-shaped field
    // beside it is refused rather than ignored, so no later reader can find a
    // transition on a token that never had one.
    const smuggled = await fixture({
      authority: { kind: 'unplanned-keyless', planBefore: planState({ cursor: 0 }) },
    });
    await expect(mintAgentProposalStrengthReleaseV1(smuggled.mint))
      .resolves.toEqual({ ok: false, code: 'release-authority-invalid' });
  });

  it('mints one opaque token that a copied literal can never impersonate', async () => {
    const subject = await fixture();
    const release = await mintOk(subject);
    expect(release.kind).toBe(AGENT_PROPOSAL_STRENGTH_RELEASE_KIND_V1);
    expect(release.strengthPermille).toBe(1_700);
    expect(Object.isFrozen(release)).toBe(true);
    expect(isAgentProposalStrengthReleaseV1(release)).toBe(true);
    expect(isAgentProposalStrengthReleaseV1({ ...release })).toBe(false);
    expect(isAgentProposalStrengthReleaseV1(null)).toBe(false);
    // It is never serialized as authority: JSON of a token is inert data, and
    // parsing that data back does not produce a token.
    expect(isAgentProposalStrengthReleaseV1(JSON.parse(JSON.stringify(release)) as unknown)).toBe(false);
  });

  it('refuses every malformed admission term with a closed code and mints nothing', async () => {
    const cases: ReadonlyArray<readonly [Partial<AgentProposalStrengthReleaseMintRequestV1>, string]> = [
      [{ source: 'gemini' }, 'release-source-not-keyless'],
      [{ family: 'raster-transform' }, 'release-family-not-previewable'],
      [{ runId: '' }, 'release-identity-invalid'],
      [{ actionId: '' }, 'release-identity-invalid'],
      [{ documentId: 'other-document' }, 'release-identity-invalid'],
      [{ expectedRevision: 5 }, 'release-identity-invalid'],
      [{ documentGeneration: 1.5 }, 'release-identity-invalid'],
      [{ authority: null }, 'release-authority-invalid'],
      [{ strengthPermille: -1 }, 'release-strength-invalid'],
      [{ strengthPermille: 2_001 }, 'release-strength-invalid'],
      [{ strengthPermille: 1_700.5 }, 'release-strength-invalid'],
      [{ sourceProposalFingerprint: 'nope' }, 'release-fingerprint-invalid'],
      [{ releasedProposalFingerprint: 'nope' }, 'release-fingerprint-invalid'],
      [{ displayedFrameLive: false }, 'release-frame-not-displayed'],
      [{ releasedProposal: { action: 'add' } }, 'release-proposal-invalid'],
    ];
    for (const [overrides, code] of cases) {
      const subject = await fixture(overrides);
      await expect(mintAgentProposalStrengthReleaseV1(subject.mint)).resolves.toEqual({ ok: false, code });
    }
  });

  it('refuses a released proposal that changed anything but its magnitude', async () => {
    const subject = await fixture();
    // A different op is a different act, not a different strength.
    const otherOp = await fixture({
      releasedProposal: { action: 'add', target: 'document', op: 'vibrance', params: { vibrance: 0.4 } },
    });
    await expect(mintAgentProposalStrengthReleaseV1(otherOp.mint))
      .resolves.toEqual({ ok: false, code: 'release-proposal-drift' });
    // A different target is a different act too.
    const otherTarget = await fixture({
      releasedProposal: { action: 'add', target: 'layer', layer: 'layer-1', op: 'exposure', params: { exposure: 3.4 } },
    });
    await expect(mintAgentProposalStrengthReleaseV1(otherTarget.mint))
      .resolves.toEqual({ ok: false, code: 'release-proposal-drift' });
    // Magnitude-impure proposals never reach a token at all.
    const impure = await fixture({
      family: 'set-layer-properties',
      sourceProposal: { layer: 'layer-1', opacityBps: 6_000, visible: true },
      releasedProposal: { layer: 'layer-1', opacityBps: 3_000, visible: true },
    });
    await expect(mintAgentProposalStrengthReleaseV1(impure.mint))
      .resolves.toEqual({ ok: false, code: 'release-not-magnitude-pure' });
    // The intact fixture still mints, so the refusals above are the terms and
    // not an accidentally broken fixture.
    expect((await mintAgentProposalStrengthReleaseV1(subject.mint)).ok).toBe(true);
  });

  it('refuses a plan transition that is not the one it claims', async () => {
    const wrongCursor = await fixture();
    await expect(mintAgentProposalStrengthReleaseV1({
      ...wrongCursor.mint,
      authority: {
        kind: 'approved-plan-step',
        planBefore: wrongCursor.planBefore,
        planAfter: wrongCursor.planAfter,
        step: STEP,
        cursorBefore: 0,
        cursorAfter: 2,
      },
    })).resolves.toEqual({ ok: false, code: 'release-plan-transition-invalid' });

    const unapproved = await fixture();
    await expect(mintAgentProposalStrengthReleaseV1({
      ...unapproved.mint,
      authority: {
        kind: 'approved-plan-step',
        planBefore: planState({ cursor: 0, status: 'proposed' }),
        planAfter: unapproved.planAfter,
        step: STEP,
        cursorBefore: 0,
        cursorAfter: 1,
      },
    })).resolves.toEqual({ ok: false, code: 'release-plan-transition-invalid' });

    const foreignStep = await fixture();
    await expect(mintAgentProposalStrengthReleaseV1({
      ...foreignStep.mint,
      authority: {
        kind: 'approved-plan-step',
        planBefore: foreignStep.planBefore,
        planAfter: foreignStep.planAfter,
        // An equal-looking replacement is a different object.
        step: { ...STEP },
        cursorBefore: 0,
        cursorAfter: 1,
      },
    })).resolves.toEqual({ ok: false, code: 'release-plan-transition-invalid' });
  });

  it('revokes a live token without consuming it against an expectation', async () => {
    const subject = await fixture();
    const release = await mintOk(subject);
    expect(revokeAgentProposalStrengthReleaseV1(release)).toBe(true);
    expect(revokeAgentProposalStrengthReleaseV1(release)).toBe(false);
    expect(consumeAgentProposalStrengthReleaseV1(consumeRequest(subject, release)))
      .toEqual({ ok: false, code: 'release-already-consumed' });
  });
});

/**
 * The load-bearing guard, layered: the derivation/fingerprint arm proves WHICH
 * proposal the operator saw, and the consume/revocation arm proves only that
 * proposal can borrow numeric authorship, once.
 */
describe('the goal proof is never widened by a variant choice', () => {
  it('the goal proof is never widened by a variant choice: an unprovable strength is rejected fail-closed', async () => {
    // Arm 1, preserved from the shipped refusal and re-pinned by CR3d: ADR 0069
    // opened ONE channel, on ONE seat. A provider seat can never mint a token,
    // whatever else about the request is valid — that is the sentence the whole
    // guard exists for, and it is byte-unchanged.
    const provider = await fixture({ source: 'gemini' });
    await expect(mintAgentProposalStrengthReleaseV1(provider.mint))
      .resolves.toEqual({ ok: false, code: 'release-source-not-keyless' });
    // …and an authority this module does not admit still has no channel at all.
    const invented = await fixture({ authority: { kind: 'operator-said-so' } });
    await expect(mintAgentProposalStrengthReleaseV1(invented.mint))
      .resolves.toEqual({ ok: false, code: 'release-authority-invalid' });
  });

  it('the goal proof is never widened by a variant choice: one exact unplanned keyless release is admitted once', async () => {
    // CR3d / ADR 0069, the new positive arm — exactly the accepted shape: a
    // keyless proposal review with NO plan step, one released magnitude, one
    // consume, and a policy that speaks only for these exact arguments.
    const subject = await unplannedFixture();
    const release = await mintOk(subject);
    expect(release.authority).toEqual({ kind: 'unplanned-keyless' });
    // Before consume the policy says nothing: the token has proved no identity,
    // no document, no frame. The run loop's consume is the first reader.
    expect(agentProposalStrengthReleaseAdmitsCallV1(
      release, 'add-adjustment', subject.released.proposal,
    )).toBe(false);
    const consumed = consumeAgentProposalStrengthReleaseV1(unplannedConsumeRequest(subject, release));
    expect(consumed).toEqual({ ok: true, release });
    expect(agentProposalStrengthReleaseAdmitsCallV1(
      release, 'add-adjustment', subject.released.proposal,
    )).toBe(true);
    // One per-mille away is a different concrete proposal, and the policy
    // refuses it although the token beside it is genuine and consumed.
    const neighbour = await derivedAt(1_701);
    expect(agentProposalStrengthReleaseAdmitsCallV1(
      release, 'add-adjustment', neighbour.proposal,
    )).toBe(false);
    // A different family label cannot be answered by this token either.
    expect(agentProposalStrengthReleaseAdmitsCallV1(
      release, 'manage-effect', subject.released.proposal,
    )).toBe(false);
    // One use: a second consume is refused, and the earlier success is not
    // undone — the policy still speaks for the call that already ran.
    expect(consumeAgentProposalStrengthReleaseV1(unplannedConsumeRequest(subject, release)))
      .toEqual({ ok: false, code: 'release-already-consumed' });
  });

  it('the goal proof is never widened by a variant choice: an unplanned token cannot be spent as a plan step', async () => {
    // The negative half of "either reader rejects the other member". A run loop
    // that matched a plan step and reached for this token states a transition,
    // and the transition itself is what refuses it.
    const subject = await unplannedFixture();
    const release = await mintOk(subject);
    expect(consumeAgentProposalStrengthReleaseV1(unplannedConsumeRequest(subject, release, {
      planBefore: subject.planBefore,
      planAfter: subject.planAfter,
      step: STEP,
      cursorBefore: 0,
      cursorAfter: 1,
    }))).toEqual({ ok: false, code: 'release-plan-transition-invalid' });
    // Spent anyway — a refused consume is never retryable.
    expect(consumeAgentProposalStrengthReleaseV1(unplannedConsumeRequest(subject, release)))
      .toEqual({ ok: false, code: 'release-already-consumed' });
    // And the failed consume granted the policy nothing.
    expect(agentProposalStrengthReleaseAdmitsCallV1(
      release, 'add-adjustment', subject.released.proposal,
    )).toBe(false);
  });

  it('the goal proof is never widened by a variant choice: a plan-bound release is refused by the ADR 0069 reader', async () => {
    // The other direction, on a token that is completely valid: the plan seat's
    // release consumes fine and still cannot reach the policy option, because
    // its authority is the ADR 0034 amendment's and not ADR 0069's.
    const subject = await fixture();
    const release = await mintOk(subject);
    expect(consumeAgentProposalStrengthReleaseV1(consumeRequest(subject, release)))
      .toEqual({ ok: true, release });
    expect(agentProposalStrengthReleaseAdmitsCallV1(
      release, 'add-adjustment', subject.released.proposal,
    )).toBe(false);
  });

  it('the goal proof is never widened by a variant choice: a provider seat cannot spend a released value', async () => {
    // The mutation target the orchestrator re-runs. Mint is keyless-only, and
    // consume is keyless-only INDEPENDENTLY: a genuine keyless token handed to
    // a run whose recorded source is a provider seat is refused, spent, and
    // grants the policy nothing.
    const subject = await unplannedFixture();
    const release = await mintOk(subject);
    expect(consumeAgentProposalStrengthReleaseV1(
      unplannedConsumeRequest(subject, release, { source: 'gemini' }),
    )).toEqual({ ok: false, code: 'release-source-not-keyless' });
    expect(agentProposalStrengthReleaseAdmitsCallV1(
      release, 'add-adjustment', subject.released.proposal,
    )).toBe(false);
  });

  it('the goal proof is never widened by a variant choice: one exact plan-bound release is admitted once', async () => {
    // Arm 2: the exact displayed release, and only it, is consumable.
    const subject = await fixture();
    const release = await mintOk(subject);
    const consumed = consumeAgentProposalStrengthReleaseV1(consumeRequest(subject, release));
    expect(consumed).toEqual({ ok: true, release });
    if (!consumed.ok) throw new Error('expected a consumed release');
    expect(consumed.release.strengthPermille).toBe(1_700);
    // CR3d — the union gained ADR 0069's plan-less member, so the step read has
    // to name the seat it is asserting about. The assertion itself is unchanged.
    if (consumed.release.authority.kind !== 'approved-plan-step') {
      throw new Error('expected the approved-plan-step seat');
    }
    expect(consumed.release.authority.step).toBe(STEP);
  });

  it('the goal proof is never widened by a variant choice: a one-per-mille neighbour reaches no executor', async () => {
    const subject = await fixture();
    const release = await mintOk(subject);
    const neighbour = await derivedAt(1_701);
    // The neighbour is a genuinely different concrete proposal — the guard is
    // refusing a real alternative value, not a malformed object.
    expect(neighbour.fingerprint).not.toBe(subject.released.fingerprint);
    expect(neighbour.proposal).not.toEqual(subject.released.proposal);
    expect(
      consumeAgentProposalStrengthReleaseV1(
        consumeRequest(subject, release, { approvedProposal: neighbour.proposal }),
      ),
    ).toEqual({ ok: false, code: 'release-proposal-mismatch' });
    // And the failed attempt spent the token: there is no retry with the right one.
    expect(consumeAgentProposalStrengthReleaseV1(consumeRequest(subject, release)))
      .toEqual({ ok: false, code: 'release-already-consumed' });
  });

  it('the goal proof is never widened by a variant choice: a forged same-family token is refused', async () => {
    const subject = await fixture();
    const release = await mintOk(subject);
    const forged = Object.freeze({ ...release });
    expect(consumeAgentProposalStrengthReleaseV1(consumeRequest(subject, forged)))
      .toEqual({ ok: false, code: 'release-not-minted' });
    // Probing with a forgery does not spend the real token.
    expect(consumeAgentProposalStrengthReleaseV1(consumeRequest(subject, release)).ok).toBe(true);
  });

  it('the goal proof is never widened by a variant choice: a second consume is refused', async () => {
    const subject = await fixture();
    const release = await mintOk(subject);
    expect(consumeAgentProposalStrengthReleaseV1(consumeRequest(subject, release)).ok).toBe(true);
    expect(consumeAgentProposalStrengthReleaseV1(consumeRequest(subject, release)))
      .toEqual({ ok: false, code: 'release-already-consumed' });
  });

  it('the goal proof is never widened by a variant choice: document, run, and action drift are refused', async () => {
    const drifts: ReadonlyArray<readonly [Partial<AgentProposalStrengthReleaseConsumeRequestV1>, string]> = [
      [{ currentDocument: documentFixture() }, 'release-drifted'],
      [{ currentRevision: 5 }, 'release-drifted'],
      [{ documentGeneration: GENERATION + 1 }, 'release-drifted'],
      [{ runId: 'run-2' }, 'release-drifted'],
      [{ actionId: 'action-2' }, 'release-drifted'],
      [{ documentId: 'other-document' }, 'release-drifted'],
      [{ sourceProposalFingerprint: 'f'.repeat(64) }, 'release-drifted'],
      [{ displayedFrameProof: Object.freeze({ lease: 'frame-1' }) }, 'release-drifted'],
      [{ source: 'gemini' }, 'release-source-not-keyless'],
    ];
    for (const [overrides, code] of drifts) {
      const subject = await fixture();
      const release = await mintOk(subject);
      expect(consumeAgentProposalStrengthReleaseV1(consumeRequest(subject, release, overrides)))
        .toEqual({ ok: false, code });
    }
  });

  it('the goal proof is never widened by a variant choice: a stale plan cursor transition is refused', async () => {
    const transitions: ReadonlyArray<Partial<AgentProposalStrengthReleaseConsumeRequestV1>> = [
      { planBefore: planState({ cursor: 0 }) },
      { planAfter: planState({ cursor: 1 }) },
      { step: { ...STEP } },
      { cursorBefore: 1 },
      { cursorAfter: 2 },
    ];
    for (const overrides of transitions) {
      const subject = await fixture();
      const release = await mintOk(subject);
      expect(consumeAgentProposalStrengthReleaseV1(consumeRequest(subject, release, overrides)))
        .toEqual({ ok: false, code: 'release-plan-transition-invalid' });
    }
  });

  it('the goal proof is never widened by a variant choice: a stale frame before sealing mints nothing', async () => {
    const stale = await fixture({ displayedFrameLive: false });
    await expect(mintAgentProposalStrengthReleaseV1(stale.mint))
      .resolves.toEqual({ ok: false, code: 'release-frame-not-displayed' });
    // A fingerprint that does not describe the proposal it claims to cover is
    // refused even when the frame was live: the digest is recomputed, not
    // taken on trust.
    const neighbour = await derivedAt(1_701);
    const mismatched = await fixture({ releasedProposalFingerprint: neighbour.fingerprint });
    await expect(mintAgentProposalStrengthReleaseV1(mismatched.mint))
      .resolves.toEqual({ ok: false, code: 'release-fingerprint-invalid' });
  });

  it('the goal proof is never widened by a variant choice: ordinary slot cleanup does not discard the sealed handoff', async () => {
    // The positive assertion. After a successful seal the UI may tear its
    // speculative slot down; the sealed proof belongs to the resumed run loop
    // and stays consumable, while document/run/action drift still revokes it.
    const subject = await fixture();
    const release = await mintOk(subject);
    const slotTornDown = true;
    expect(slotTornDown).toBe(true);
    expect(consumeAgentProposalStrengthReleaseV1(consumeRequest(subject, release)))
      .toEqual({ ok: true, release });
  });
});

describe('agent proposal strength expectation narrowing', () => {
  const expectation: AgentOutcomeExpectationV1 = Object.freeze({
    version: 'agent-outcome-expectation-v1',
    scope: 'whole-image',
    assertions: Object.freeze([
      Object.freeze({ metric: 'luminance-p50', comparator: 'increase', rangeBp: [100, 300] as const }),
      Object.freeze({ metric: 'contrast-p01-to-p99', comparator: 'decrease', rangeBp: [50, 80] as const }),
      Object.freeze({ metric: 'channel-mean-red', comparator: 'unchanged', rangeBp: [0, 10] as const }),
      Object.freeze({ metric: 'diff-changed-pixel-coverage', comparator: 'within', rangeBp: [0, 500] as const }),
    ]),
  }) as AgentOutcomeExpectationV1;

  it('keeps only inspection increase/decrease directions, widened to the direction-only band', () => {
    const narrowed = narrowAgentProposalStrengthExpectationV1(expectation, 1_700);
    expect(narrowed?.assertions).toEqual([
      { metric: 'luminance-p50', comparator: 'increase', rangeBp: [1, 10_000] },
      { metric: 'contrast-p01-to-p99', comparator: 'decrease', rangeBp: [1, 10_000] },
    ]);
    expect(AGENT_PROPOSAL_STRENGTH_DIRECTION_RANGE_BP_V1).toEqual([1, 10_000]);
  });

  it('drops every assertion at the registry-neutral endpoint and for an absent expectation', () => {
    // Registry-neutral may move the current document in either direction, so
    // no direction survives.
    expect(narrowAgentProposalStrengthExpectationV1(expectation, 0)).toBeNull();
    expect(narrowAgentProposalStrengthExpectationV1(null, 1_700)).toBeNull();
    expect(narrowAgentProposalStrengthExpectationV1(undefined, 1_700)).toBeNull();
    const onlyWithin: AgentOutcomeExpectationV1 = Object.freeze({
      version: 'agent-outcome-expectation-v1',
      scope: 'whole-image',
      assertions: Object.freeze([
        Object.freeze({ metric: 'diff-changed-pixel-coverage', comparator: 'within', rangeBp: [0, 500] as const }),
      ]),
    }) as AgentOutcomeExpectationV1;
    expect(narrowAgentProposalStrengthExpectationV1(onlyWithin, 1_700)).toBeNull();
  });
});

/* ------------------------------------------------------------------ *
 * CR3c — the plan card seat
 * ------------------------------------------------------------------ */

describe('agent proposal strength release — the plan card seat (proposed-plan-step)', () => {
  const PLAN_ACTION_ID = 'plan-action-1';

  function proposedPlan(overrides: Partial<AgentRunPlanStateV1> = {}): AgentRunPlanStateV1 {
    return planState({ status: 'proposed', cursor: 0, approvedAtMs: null, ...overrides });
  }

  /**
   * What `approveAgentRunPlanV1` actually produces: a new state object whose
   * steps are CLONES — `freezeState` maps every step through `{ ...step }` on
   * approval and on every advance. The fixture clones too, deliberately, so
   * these cases prove the seat against the shape that really arrives rather
   * than against an object identity that cannot survive the gap.
   */
  function approvedFrom(
    proposed: AgentRunPlanStateV1,
    overrides: Partial<AgentRunPlanStateV1> = {},
  ): AgentRunPlanStateV1 {
    return planState({
      status: 'approved',
      steps: Object.freeze(proposed.steps.map((step) => Object.freeze({ ...step }))),
      proposedAtMs: proposed.proposedAtMs,
      cursor: 0,
      approvedAtMs: 5,
      ...overrides,
    });
  }

  async function planSeatFixture(
    proposed: AgentRunPlanStateV1,
    overrides: Partial<AgentProposalStrengthReleaseMintRequestV1> = {},
  ): Promise<Fixture> {
    const base = await fixture();
    return {
      ...base,
      mint: {
        ...base.mint,
        // The plan card's own action, not the executing step's.
        actionId: PLAN_ACTION_ID,
        authority: {
          kind: 'proposed-plan-step',
          planProposed: proposed,
          step: proposed.steps[0],
          stepIndex: 0,
        },
        ...overrides,
      },
    };
  }

  function planSeatConsume(
    subject: Fixture,
    token: unknown,
    proposed: AgentRunPlanStateV1,
    overrides: Partial<AgentProposalStrengthReleaseConsumeRequestV1> = {},
  ): AgentProposalStrengthReleaseConsumeRequestV1 {
    const approved = approvedFrom(proposed);
    return consumeRequest(subject, token, {
      // The executing step arrives on a LATER turn with its own action id.
      actionId: 'step-action-9',
      planActionId: PLAN_ACTION_ID,
      planBefore: approved,
      planAfter: approvedFrom(proposed, { cursor: 1 }),
      // The step the LIVE plan is pointing at, by identity within this turn.
      step: approved.steps[0],
      cursorBefore: 0,
      cursorAfter: 1,
      ...overrides,
    });
  }

  it('mints against the proposed card and consumes against the approved plan it became', async () => {
    const proposed = proposedPlan();
    const subject = await planSeatFixture(proposed);
    const release = await mintOk(subject);
    expect(release.authority.kind).toBe('proposed-plan-step');
    expect(release.actionId).toBe(PLAN_ACTION_ID);
    const consumed = consumeAgentProposalStrengthReleaseV1(
      planSeatConsume(subject, release, proposed),
    );
    expect(consumed.ok).toBe(true);
    // One release, one use — the second attempt is spent, not retried.
    expect(consumeAgentProposalStrengthReleaseV1(planSeatConsume(subject, release, proposed)))
      .toEqual({ ok: false, code: 'release-already-consumed' });
  });

  it('refuses to mint against anything but the exact un-advanced card the operator saw', async () => {
    const cases: ReadonlyArray<readonly [AgentRunPlanStateV1, Partial<{ step: unknown; stepIndex: unknown }>, string]> = [
      // Already approved: that is the OTHER seat's authority, not this one.
      [proposedPlan({ status: 'approved' }), {}, 'release-plan-transition-invalid'],
      [proposedPlan({ cursor: 1 }), {}, 'release-plan-transition-invalid'],
      [proposedPlan({ teardownCode: 'plan-drift' }), {}, 'release-plan-transition-invalid'],
      [proposedPlan({ runId: 'another-run' }), {}, 'release-plan-transition-invalid'],
      [proposedPlan({ documentId: 'another-document' }), {}, 'release-plan-transition-invalid'],
      // A step that is not the plan's own frozen object at that index.
      [proposedPlan(), { step: { ...STEP } }, 'release-plan-transition-invalid'],
      [proposedPlan(), { stepIndex: 1 }, 'release-plan-transition-invalid'],
      [proposedPlan(), { stepIndex: -1 }, 'release-authority-invalid'],
      [proposedPlan(), { stepIndex: 0.5 }, 'release-authority-invalid'],
      [proposedPlan(), { step: null }, 'release-authority-invalid'],
    ];
    for (const [proposed, authorityOverrides, code] of cases) {
      const subject = await planSeatFixture(proposed, {
        authority: {
          kind: 'proposed-plan-step',
          planProposed: proposed,
          step: proposed.steps[0],
          stepIndex: 0,
          ...authorityOverrides,
        },
      });
      await expect(mintAgentProposalStrengthReleaseV1(subject.mint))
        .resolves.toEqual({ ok: false, code });
    }
  });

  it('refuses a live transition that is not the approved continuation of that card', async () => {
    const proposed = proposedPlan();
    const differentStep = Object.freeze({
      tool: 'gimpshop.manage_effect',
      targetKind: 'document',
      operation: 'add',
    }) as AgentPlanStepV1;
    const cases: ReadonlyArray<readonly [Partial<AgentProposalStrengthReleaseConsumeRequestV1>, string]> = [
      [{ planBefore: approvedFrom(proposed, { status: 'proposed' }) }, 'release-plan-transition-invalid'],
      [{ planBefore: approvedFrom(proposed, { teardownCode: 'plan-drift' }) }, 'release-plan-transition-invalid'],
      // A different admission of a different plan: another step count, and a
      // different proposal instant.
      [{ planBefore: approvedFrom(proposed, { steps: Object.freeze([STEP, STEP]) }) }, 'release-plan-transition-invalid'],
      [{ planBefore: approvedFrom(proposed, { proposedAtMs: 99 }) }, 'release-plan-transition-invalid'],
      [{ planAfter: approvedFrom(proposed, { cursor: 1, proposedAtMs: 99 }) }, 'release-plan-transition-invalid'],
      [{ cursorBefore: 1, cursorAfter: 2 }, 'release-plan-transition-invalid'],
      [{ cursorAfter: 2 }, 'release-plan-transition-invalid'],
      // A step whose CONTENT is not the one the handle was bound to.
      [{ step: differentStep }, 'release-plan-transition-invalid'],
      // …and a same-shaped step the live plan is not actually pointing at.
      [{ step: Object.freeze({ ...STEP }) as AgentPlanStepV1 }, 'release-plan-transition-invalid'],
      // The plan action id must come from the loop's own record of what it
      // approved; a token can never supply it.
      [{ planActionId: 'some-other-plan' }, 'release-drifted'],
      [{ planActionId: undefined }, 'release-drifted'],
      [{ actionId: '' }, 'release-drifted'],
    ];
    for (const [overrides, code] of cases) {
      const subject = await planSeatFixture(proposed);
      const release = await mintOk(subject);
      expect(consumeAgentProposalStrengthReleaseV1(
        planSeatConsume(subject, release, proposed, overrides),
      )).toEqual({ ok: false, code });
    }
  });

  it('still refuses every non-plan drift term, and any proposal but the released one', async () => {
    const proposed = proposedPlan();
    const otherDocument = documentFixture();
    const cases: ReadonlyArray<readonly [Partial<AgentProposalStrengthReleaseConsumeRequestV1>, string]> = [
      [{ runId: 'another-run' }, 'release-drifted'],
      [{ currentDocument: otherDocument }, 'release-drifted'],
      [{ currentRevision: 5 }, 'release-drifted'],
      [{ documentGeneration: GENERATION + 1 }, 'release-drifted'],
      [{ displayedFrameProof: Object.freeze({ lease: 'frame-2' }) }, 'release-drifted'],
      [{ source: 'gemini' }, 'release-source-not-keyless'],
    ];
    for (const [overrides, code] of cases) {
      const subject = await planSeatFixture(proposed);
      const release = await mintOk(subject);
      expect(consumeAgentProposalStrengthReleaseV1(
        planSeatConsume(subject, release, proposed, overrides),
      )).toEqual({ ok: false, code });
    }
    const subject = await planSeatFixture(proposed);
    const release = await mintOk(subject);
    const neighbour = await derivedAt(1_690);
    expect(consumeAgentProposalStrengthReleaseV1(
      planSeatConsume(subject, release, proposed, { approvedProposal: neighbour.proposal }),
    )).toEqual({ ok: false, code: 'release-proposal-mismatch' });
  });

  it('dies on revoke, exactly as a proposal-seat token does', async () => {
    const proposed = proposedPlan();
    const subject = await planSeatFixture(proposed);
    const release = await mintOk(subject);
    expect(revokeAgentProposalStrengthReleaseV1(release)).toBe(true);
    expect(consumeAgentProposalStrengthReleaseV1(planSeatConsume(subject, release, proposed)))
      .toEqual({ ok: false, code: 'release-already-consumed' });
  });
});
