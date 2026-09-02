import { describe, expect, it } from 'vitest';

import {
  composeDesignCritiqueRationaleV2,
  createDesignCouncilCritiquePortV1Adapter,
  designCouncilReviewersV2,
  foldDesignCouncilLedgerV2,
  projectDesignCouncilCritiqueV1,
  runDesignCouncilCritiqueRoundV2,
  runDesignCouncilCritiqueTurnV2,
  type DesignCouncilCandidateEvidenceV2,
  type DesignCouncilCritiqueEntryV2,
  type DesignCouncilCritiqueRoundV2,
  type DesignCouncilCritiqueTurnPortV2,
} from './designCouncilCritique';
import {
  DESIGN_COUNCIL_REVISION_CLAUSES_V2,
  designCouncilRevisionClausesV2,
  DesignCouncilPreviewConsentError,
  resolveDesignCouncilPreviewV2,
  type DesignCouncilRevisionRequestV2,
} from './designCouncilRevision';
import { DESIGN_COUNCIL_BUDGETS_V2, DESIGN_COUNCIL_ROLES_V2 } from './designCouncilRoles';
import { CREATIVE_STUDIO_SYSTEM_PRESETS_V1 } from '@/lib/automation/studio/presets';
import { parseDesignCandidateSpecV2, type DesignCandidateSpecV2 } from '@/lib/automation/studio/grammar/designSpecV2';
import { composeDesignCouncilSpecV2 } from './designCouncilReply';
import type { DesignCandidateArtifactV1, DesignCandidateSpecV1, StudioRoleV1 } from '@/lib/automation/studio/contracts';
import { digestCreativeStudioArtifactV1 } from '@/lib/automation/studio/contracts';
import {
  COUNCIL_BINDINGS,
  COUNCIL_PREVIEW_DIGEST,
  councilBrief,
  councilFindings,
  councilRevisionReplyText,
  councilSpecBody,
  type CouncilCompositionIdV2,
} from './__fixtures__/designCouncilFixtures';

const CANDIDATE_A = '7'.repeat(64);
const CANDIDATE_B = '8'.repeat(64);

function specFor(composition: CouncilCompositionIdV2): DesignCandidateSpecV2 {
  const parsed = parseDesignCandidateSpecV2(
    composeDesignCouncilSpecV2(COUNCIL_BINDINGS, 'e'.repeat(64), councilSpecBody(composition)),
  );
  if (!parsed) throw new Error('fixture specification must parse');
  return parsed;
}

function evidence(
  candidateDigest = CANDIDATE_A,
  composition: CouncilCompositionIdV2 = 'wide',
  preview: DesignCouncilCandidateEvidenceV2['preview'] = {
    byteLength: 40_000, digest: COUNCIL_PREVIEW_DIGEST, height: 1_697, width: 1_200,
  },
): DesignCouncilCandidateEvidenceV2 {
  return { candidateDigest, findings: councilFindings(), preview, spec: specFor(composition) };
}

interface AskedCritique {
  readonly role: StudioRoleV1;
  readonly sectionIds: readonly string[];
  readonly previewDisposition: 'withheld' | 'granted';
  readonly attempt: 1 | 2;
}

function cassette(reply: string | ((role: StudioRoleV1, candidateDigest: string) => string)): Readonly<{
  port: DesignCouncilCritiqueTurnPortV2; asked: readonly AskedCritique[];
}> {
  const asked: AskedCritique[] = [];
  const port: DesignCouncilCritiqueTurnPortV2 = {
    async ask(input) {
      asked.push({
        attempt: input.attempt,
        previewDisposition: input.previewDisposition,
        role: input.role,
        sectionIds: input.sections.map((section) => section.id),
      });
      return typeof reply === 'string' ? reply : reply(input.role, input.candidateDigest);
    },
  };
  return { asked, port };
}

function supportOf(role: StudioRoleV1, candidateDigest: string, round: 1 | 2 = 1): string {
  return councilRevisionReplyText({
    candidateDigest,
    disposition: 'support',
    items: [{ code: 'increase-contrast', elementId: 'hed', evidenceMetric: 'wcag-contrast-ratio' }],
    role,
    round,
  });
}

describe('a critique turn', () => {
  it('admits a closed revision request addressed to element ids', async () => {
    const turn = cassette((role, digest) => supportOf(role, digest));
    const outcome = await runDesignCouncilCritiqueTurnV2({
      evidence: evidence(), role: 'brand-accessibility', round: 1, turn: turn.port,
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error('unreachable');
    expect(outcome.entry.request.items).toEqual([
      { code: 'increase-contrast', elementId: 'hed', evidenceMetric: 'wcag-contrast-ratio' },
    ]);
    expect(outcome.entry.findingsShown).toBe(councilFindings().length);
    expect(outcome.entry.previewDisposition).toBe('withheld');
  });

  it('shows the reviewer the numbers before the picture', async () => {
    const turn = cassette((role, digest) => supportOf(role, digest));
    await runDesignCouncilCritiqueTurnV2({
      evidence: evidence(), role: 'brand-accessibility', round: 1, turn: turn.port,
    });

    const ids = turn.asked[0]!.sectionIds;
    expect(ids.indexOf('findings')).toBeLessThan(ids.indexOf('preview'));
    expect(ids.indexOf('rationale')).toBeLessThan(ids.indexOf('preview'));
  });

  it('refuses a critique addressed to an element the candidate does not contain', async () => {
    const turn = cassette(councilRevisionReplyText({
      candidateDigest: CANDIDATE_A,
      disposition: 'concern',
      items: [{ code: 'increase-contrast', elementId: 'no-such-block', evidenceMetric: null }],
      role: 'brand-accessibility',
      round: 1,
    }));
    const outcome = await runDesignCouncilCritiqueTurnV2({
      evidence: evidence(), role: 'brand-accessibility', round: 1, turn: turn.port,
    });

    expect(outcome).toEqual({ ok: false, refusal: 'unknown-element-id' });
  });

  it('refuses a critique citing a measurement nobody took on that element', async () => {
    // `wcag-contrast-ratio` was measured on `hed`, and says nothing about `panel`.
    const turn = cassette(councilRevisionReplyText({
      candidateDigest: CANDIDATE_A,
      disposition: 'blocker',
      items: [{ code: 'increase-contrast', elementId: 'panel', evidenceMetric: 'wcag-contrast-ratio' }],
      role: 'brand-accessibility',
      round: 1,
    }));
    const outcome = await runDesignCouncilCritiqueTurnV2({
      evidence: evidence(), role: 'brand-accessibility', round: 1, turn: turn.port,
    });

    expect(outcome).toEqual({ ok: false, refusal: 'uncited-metric' });
  });

  it('lets a whole-composition measurement be cited against any element, and lets an unmeasured concern be null', async () => {
    const turn = cassette(councilRevisionReplyText({
      candidateDigest: CANDIDATE_A,
      disposition: 'concern',
      items: [
        { code: 'align-to-grid', elementId: 'panel', evidenceMetric: 'optical-balance-offset' },
        { code: 'reduce-size', elementId: 'hero', evidenceMetric: null },
      ],
      role: 'production',
      round: 1,
    }));
    const outcome = await runDesignCouncilCritiqueTurnV2({
      evidence: evidence(), role: 'production', round: 1, turn: turn.port,
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error('unreachable');
    expect(outcome.entry.request.items[1]!.evidenceMetric).toBeNull();
  });

  it('refuses more revisions than the budget, whole, rather than truncating to fit', async () => {
    const codes = ['increase-contrast', 'reduce-size', 'align-to-grid', 'increase-spacing',
      'reduce-spacing', 'shorten-measure', 'remove-element'];
    expect(codes.length).toBeGreaterThan(DESIGN_COUNCIL_BUDGETS_V2.maxRevisionItems);
    const turn = cassette(councilRevisionReplyText({
      candidateDigest: CANDIDATE_A,
      disposition: 'concern',
      items: codes.map((code) => ({ code, elementId: 'hed', evidenceMetric: null })),
      role: 'production',
      round: 1,
    }));
    const outcome = await runDesignCouncilCritiqueTurnV2({
      evidence: evidence(), role: 'production', round: 1, turn: turn.port,
    });

    expect(outcome).toEqual({ ok: false, refusal: 'too-many-items' });
  });

  /**
   * The count is the refusal at ANY over-budget length.
   *
   * The parser used to read at `maxRevisionItems + 1`, which meant exactly one
   * over-budget length reported `too-many-items` and every larger one fell
   * through to `revision-grammar-refused` — the conflation the code's own
   * comment claimed to prevent. The test above happens to use that one length,
   * so it passed while the rule was broken for everything else.
   */
  it.each([8, 12, 40])('reports %i revisions as too many, not as bad grammar', async (count) => {
    const turn = cassette(councilRevisionReplyText({
      candidateDigest: CANDIDATE_A,
      disposition: 'concern',
      items: Array.from({ length: count }, () => ({
        code: 'increase-contrast', elementId: 'hed', evidenceMetric: null,
      })),
      role: 'production',
      round: 1,
    }));
    const outcome = await runDesignCouncilCritiqueTurnV2({
      evidence: evidence(), role: 'production', round: 1, turn: turn.port,
    });

    expect(outcome).toEqual({ ok: false, refusal: 'too-many-items' });
  });

  it('refuses a critique that answered about the wrong candidate, role or round', async () => {
    const wrongCandidate = cassette(supportOf('production', CANDIDATE_B));
    expect(await runDesignCouncilCritiqueTurnV2({
      evidence: evidence(), role: 'production', round: 1, turn: wrongCandidate.port,
    })).toEqual({ ok: false, refusal: 'candidate-mismatch' });

    const wrongRole = cassette(supportOf('art-director', CANDIDATE_A));
    expect(await runDesignCouncilCritiqueTurnV2({
      evidence: evidence(), role: 'production', round: 1, turn: wrongRole.port,
    })).toEqual({ ok: false, refusal: 'role-mismatch' });

    const wrongRound = cassette(supportOf('production', CANDIDATE_A, 2));
    expect(await runDesignCouncilCritiqueTurnV2({
      evidence: evidence(), role: 'production', round: 1, turn: wrongRound.port,
    })).toEqual({ ok: false, refusal: 'round-mismatch' });
  });

  it('refuses a revision request that smuggles prose alongside the codes', async () => {
    const turn = cassette(JSON.stringify({
      version: 'design-council-v2',
      kind: 'design-council-revision-request',
      round: 1,
      role: 'production',
      candidateDigest: CANDIDATE_A,
      disposition: 'concern',
      items: [{ code: 'reduce-size', elementId: 'hed', evidenceMetric: null }],
      notes: 'the hierarchy feels weak',
    }));
    const outcome = await runDesignCouncilCritiqueTurnV2({
      evidence: evidence(), role: 'production', round: 1, turn: turn.port,
    });

    expect(outcome).toEqual({ ok: false, refusal: 'revision-grammar-refused' });
  });
});

describe('preview consent', () => {
  const preview = { byteLength: 40_000, digest: COUNCIL_PREVIEW_DIGEST, height: 1_697, width: 1_200 };

  it('withholds by default and attaches only under a grant naming this preview and role', () => {
    expect(resolveDesignCouncilPreviewV2({ preview, role: 'production' })).toBe('withheld');
    expect(resolveDesignCouncilPreviewV2({
      grants: [{ previewDigest: COUNCIL_PREVIEW_DIGEST, role: 'art-director' }], preview, role: 'production',
    })).toBe('withheld');
    expect(resolveDesignCouncilPreviewV2({
      grants: [{ previewDigest: COUNCIL_PREVIEW_DIGEST, role: 'production' }], preview, role: 'production',
    })).toBe('granted');
  });

  it('refuses a grant that names a different preview instead of quietly withholding', () => {
    expect(() => resolveDesignCouncilPreviewV2({
      grants: [{ previewDigest: 'c'.repeat(64), role: 'production' }], preview, role: 'production',
    })).toThrow(DesignCouncilPreviewConsentError);

    expect(() => resolveDesignCouncilPreviewV2({
      grants: [{ previewDigest: COUNCIL_PREVIEW_DIGEST, role: 'production' }], preview: null, role: 'production',
    })).toThrow(DesignCouncilPreviewConsentError);
  });

  /**
   * A dead socket is not a bad reply, and must never be reported as one.
   *
   * `requireStructuredOutputV1` re-raises transport errors unwrapped, and the
   * parser's `lastRefusal()` is sticky across the two attempts inside one turn.
   * An untyped catch therefore took attempt 1's grammar refusal and pinned it on
   * attempt 2's dropped connection — reporting that the model addressed a
   * nonexistent element, about a model that never answered. That is a status
   * that says the wrong thing about the wrong party.
   */
  it('reports a dead transport as a failed turn, not as the model\'s bad reply', async () => {
    let call = 0;
    const port: DesignCouncilCritiqueTurnPortV2 = {
      async ask(input) {
        call += 1;
        // Attempt 1: a real, model-caused grammar refusal that sets lastRefusal.
        if (call === 1) {
          return councilRevisionReplyText({
            candidateDigest: input.candidateDigest,
            disposition: 'support',
            items: [{ code: 'increase-contrast', elementId: 'no-such-element', evidenceMetric: 'wcag-contrast-ratio' }],
            role: input.role,
            round: input.round,
          });
        }
        // Attempt 2: the transport dies. Nothing about this is the model's doing.
        throw new Error('socket hang up');
      },
    };

    const outcome = await runDesignCouncilCritiqueTurnV2({
      evidence: evidence(), role: 'brand-accessibility', round: 1, turn: port,
    });

    expect(call).toBe(2);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.refusal).toBe('turn-failed');
    // Specifically NOT the sticky refusal from the attempt that did answer.
    expect(outcome.refusal).not.toBe('unknown-element-id');
  });

  it('records what consent said, and never that the reviewer saw pixels', async () => {
    const turn = cassette((role, digest) => supportOf(role, digest));
    const outcome = await runDesignCouncilCritiqueTurnV2({
      evidence: evidence(),
      grants: [{ previewDigest: COUNCIL_PREVIEW_DIGEST, role: 'brand-accessibility' }],
      role: 'brand-accessibility',
      round: 1,
      turn: turn.port,
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error('unreachable');
    expect(outcome.entry.previewDisposition).toBe('granted');
    expect(turn.asked[0]!.previewDisposition).toBe('granted');
  });
});

describe('critique rounds', () => {
  const roles = [...DESIGN_COUNCIL_ROLES_V2].slice(0, 3);
  const subjects = [
    { authoredBy: roles[0]!, evidence: evidence(CANDIDATE_A, 'wide') },
    { authoredBy: roles[1]!, evidence: evidence(CANDIDATE_B, 'left') },
  ];

  it('never lets a role review its own direction', async () => {
    const turn = cassette((role, digest) => supportOf(role, digest));
    const round = await runDesignCouncilCritiqueRoundV2({ round: 1, roles, subjects, turn: turn.port });

    expect(round.code).toBe('completed');
    expect(designCouncilReviewersV2(roles, roles[0]!)).not.toContain(roles[0]!);
    for (const entry of round.entries) {
      const author = subjects.find((subject) => subject.evidence.candidateDigest === entry.candidateDigest)!.authoredBy;
      expect(entry.role).not.toBe(author);
    }
    expect(round.entries).toHaveLength(roles.length * subjects.length - subjects.length);
  });

  it('refuses a second round one, and a round two before round one finished', async () => {
    const turn = cassette((role, digest) => supportOf(role, digest));
    const first = await runDesignCouncilCritiqueRoundV2({ round: 1, roles, subjects, turn: turn.port });

    const repeat = await runDesignCouncilCritiqueRoundV2({
      prior: [first], round: 1, roles, subjects, turn: turn.port,
    });
    // A round that spent provider calls is closed, and the code says which
    // reason closed it: this one ran, it did not run out of budget.
    expect(repeat.code).toBe('already-run');

    const early = await runDesignCouncilCritiqueRoundV2({ round: 2, roles, subjects, turn: turn.port });
    expect(early.code).toBe('budget-exhausted');
    expect(early.entries).toHaveLength(0);
  });

  /**
   * A round that cost nothing must not close the council.
   *
   * `invalid-input` and `budget-exhausted` rounds carry zero entries and zero
   * refusals — they spend nothing. Treating them as "already run" meant a bad
   * first call locked round 1 out forever (this guard said it had run) AND
   * round 2 out forever (it requires a COMPLETED round 1), while the spend
   * counter sat at 0 and every refusal blamed a budget nobody had used.
   */
  it('lets a round that spent nothing be attempted again', async () => {
    const turn = cassette((role, digest) => supportOf(role, digest));
    const rejected = await runDesignCouncilCritiqueRoundV2({
      round: 1, roles, subjects: [], turn: turn.port,
    });
    expect(rejected.code).toBe('invalid-input');
    expect(rejected.entries).toHaveLength(0);
    expect(rejected.refusals).toHaveLength(0);

    const retry = await runDesignCouncilCritiqueRoundV2({
      prior: [rejected], round: 1, roles, subjects, turn: turn.port,
    });
    expect(retry.code).toBe('completed');
    expect(retry.entries.length).toBeGreaterThan(0);
  });

  it('stops at the critique budget rather than spending past it', async () => {
    const turn = cassette((role, digest) => supportOf(role, digest));
    const wide = [...DESIGN_COUNCIL_ROLES_V2];
    const many = wide.map((role, index) => ({
      authoredBy: role,
      evidence: evidence(`${index}`.repeat(64), index % 2 === 0 ? 'wide' : 'left'),
    }));
    // Five roles reviewing five directions is twenty turns; the cap is twelve.
    expect(wide.length * (many.length - 1)).toBeGreaterThan(DESIGN_COUNCIL_BUDGETS_V2.maxCritiques);

    const round = await runDesignCouncilCritiqueRoundV2({ round: 1, roles: wide, subjects: many, turn: turn.port });
    expect(round.code).toBe('budget-exhausted');
    expect(turn.asked).toHaveLength(0);
  });

  it('keeps refusals as refusals and finishes the round', async () => {
    const turn = cassette((role, digest) => (role === roles[2]
      ? 'not json at all'
      : supportOf(role, digest)));
    const round = await runDesignCouncilCritiqueRoundV2({ round: 1, roles, subjects, turn: turn.port });

    expect(round.code).toBe('completed');
    expect(round.refusals.length).toBeGreaterThan(0);
    expect(round.refusals.every((refusal) => refusal.role === roles[2])).toBe(true);
    expect(round.entries.every((entry) => entry.role !== roles[2])).toBe(true);
  });
});

describe('the ledger', () => {
  function entry(input: Readonly<{
    round: 1 | 2; role: StudioRoleV1; candidateDigest: string;
    disposition: 'support' | 'concern' | 'blocker';
  }>): DesignCouncilCritiqueEntryV2 {
    const request: DesignCouncilRevisionRequestV2 = {
      candidateDigest: input.candidateDigest,
      disposition: input.disposition,
      items: [],
      kind: 'design-council-revision-request',
      role: input.role,
      round: input.round,
      version: 'design-council-v2',
    };
    return {
      attempts: 1,
      candidateDigest: input.candidateDigest,
      findingsShown: 3,
      kind: 'design-council-critique',
      previewDisposition: 'withheld',
      request,
      role: input.role,
      round: input.round,
      version: 'design-council-v2',
    };
  }

  function round(entries: readonly DesignCouncilCritiqueEntryV2[], number: 1 | 2 = 1): DesignCouncilCritiqueRoundV2 {
    return { code: 'completed', entries, kind: 'design-council-critique-round', refusals: [], round: number, version: 'design-council-v2' };
  }

  /**
   * `score = supportCount - concernCount` was a difference between two units:
   * support was counted by distinct ROLE and concern by ENTRY. One role raising
   * two concerns therefore outweighed two roles supporting.
   */
  it('counts concern by role, not by entry, so the score compares like with like', () => {
    const ledger = foldDesignCouncilLedgerV2({
      candidateDigests: [CANDIDATE_A],
      rounds: [round([
        // One role, two concern items in one round is one dissenting voice.
        entry({ candidateDigest: CANDIDATE_A, disposition: 'concern', role: 'production', round: 1 }),
        entry({ candidateDigest: CANDIDATE_A, disposition: 'concern', role: 'production', round: 2 }),
        entry({ candidateDigest: CANDIDATE_A, disposition: 'support', role: 'art-director', round: 1 }),
        entry({ candidateDigest: CANDIDATE_A, disposition: 'support', role: 'layout-type', round: 1 }),
      ], 2)],
    });

    const standing = ledger.standings[0]!;
    expect(standing.concernCount).toBe(1);
    expect(standing.supportCount).toBe(2);
  });

  /**
   * V1's fold validates and returns null on a malformed vote set; this port had
   * dropped every check, so a duplicate silently deduped on one side of the
   * score and double-counted on the other. These entries are harness-authored,
   * so a duplicate is a producer bug and must be loud.
   */
  it('refuses a vote set it cannot fold honestly', () => {
    expect(() => foldDesignCouncilLedgerV2({
      candidateDigests: [CANDIDATE_A],
      rounds: [round([
        entry({ candidateDigest: CANDIDATE_A, disposition: 'support', role: 'production', round: 1 }),
        entry({ candidateDigest: CANDIDATE_A, disposition: 'concern', role: 'production', round: 1 }),
      ])],
    })).toThrow(TypeError);

    expect(() => foldDesignCouncilLedgerV2({
      candidateDigests: [CANDIDATE_A],
      rounds: [round([
        entry({ candidateDigest: CANDIDATE_B, disposition: 'support', role: 'production', round: 1 }),
      ])],
    })).toThrow(TypeError);
  });

  /** A candidate cannot be blocked by nobody. */
  it('keeps a sticky blocker visible as opposition after that role later supports', () => {
    const ledger = foldDesignCouncilLedgerV2({
      candidateDigests: [CANDIDATE_A],
      rounds: [round([
        entry({ candidateDigest: CANDIDATE_A, disposition: 'blocker', role: 'production', round: 1 }),
      ]), round([
        entry({ candidateDigest: CANDIDATE_A, disposition: 'support', role: 'production', round: 2 }),
      ], 2)],
    });

    const standing = ledger.standings[0]!;
    expect(standing.state).toBe('blocked');
    expect(standing.blockerCount).toBe(1);
    expect(standing.supportCount).toBe(0);
    expect(standing.opposingRoles).toContain('production');
  });

  it('reports a tie as a tie rather than inventing an order', () => {
    const ledger = foldDesignCouncilLedgerV2({
      candidateDigests: [CANDIDATE_A, CANDIDATE_B],
      rounds: [round([
        entry({ candidateDigest: CANDIDATE_A, disposition: 'support', role: 'production', round: 1 }),
        entry({ candidateDigest: CANDIDATE_B, disposition: 'support', role: 'production', round: 1 }),
      ])],
    });

    expect(ledger.standings.map((standing) => standing.state)).toEqual(['tied', 'tied']);
    expect(ledger.standings.every((standing) => standing.rank === null)).toBe(true);
    expect(ledger.selection).toBeNull();
    expect(ledger.requiresHumanSelection).toBe(true);
  });

  it('ranks only when the scores actually separate', () => {
    const ledger = foldDesignCouncilLedgerV2({
      candidateDigests: [CANDIDATE_A, CANDIDATE_B],
      rounds: [round([
        entry({ candidateDigest: CANDIDATE_A, disposition: 'support', role: 'production', round: 1 }),
        entry({ candidateDigest: CANDIDATE_B, disposition: 'concern', role: 'production', round: 1 }),
      ])],
    });

    expect(ledger.standings[0]!.rank).toBe(1);
    expect(ledger.standings[1]!.rank).toBe(2);
    expect(ledger.standings[0]!.state).toBe('ranked');
  });

  it('keeps a blocker sticky across rounds and keeps dissent visible', () => {
    const ledger = foldDesignCouncilLedgerV2({
      candidateDigests: [CANDIDATE_A],
      rounds: [
        round([entry({ candidateDigest: CANDIDATE_A, disposition: 'blocker', role: 'brand-accessibility', round: 1 })]),
        round([
          entry({ candidateDigest: CANDIDATE_A, disposition: 'support', role: 'brand-accessibility', round: 2 }),
          entry({ candidateDigest: CANDIDATE_A, disposition: 'support', role: 'production', round: 2 }),
        ], 2),
      ],
    });
    const standing = ledger.standings[0]!;

    expect(standing.state).toBe('blocked');
    expect(standing.stickyBlockerRoles).toEqual(['brand-accessibility']);
    // The softened vote does not become support; the blocker stays provenance.
    expect(standing.supportingRoles).toEqual(['production']);
    expect(standing.rank).toBeNull();
  });

  it('says uncertain when nobody spoke, rather than ranking silence', () => {
    const ledger = foldDesignCouncilLedgerV2({ candidateDigests: [CANDIDATE_A], rounds: [] });

    expect(ledger.standings[0]!.state).toBe('uncertain');
    expect(ledger.standings[0]!.supportCount).toBe(0);
  });
});

describe('the V1 critique port adapter', () => {
  const v1Candidate = {
    version: 'creative-studio-v1',
    kind: 'design-candidate-spec',
    briefDigest: 'a'.repeat(64),
    brandPolicyDigest: null,
    referenceBoardDigest: 'b'.repeat(64),
    source: { sourceDigest: 'c'.repeat(64), sourceRevision: 1 },
    directionDigest: 'd'.repeat(64),
    canvasWidth: 1_200,
    canvasHeight: 1_697,
    layout: CREATIVE_STUDIO_SYSTEM_PRESETS_V1['editorial-hero'].layout,
    elements: [],
  } as unknown as DesignCandidateSpecV1;

  it('answers null rather than inventing an unmeasured opinion when there is no V2 evidence', async () => {
    const turn = cassette('never used');
    const port = createDesignCouncilCritiquePortV1Adapter({ evidenceFor: () => null, turn: turn.port });

    const critique = await port.critique({
      artifact: {} as DesignCandidateArtifactV1,
      brief: councilBrief(),
      candidate: v1Candidate,
      role: 'production',
      signal: new AbortController().signal,
    });

    expect(critique).toBeNull();
    expect(turn.asked).toHaveLength(0);
  });

  it('runs the findings-first turn and projects a harness-composed rationale', async () => {
    const digest = await digestCreativeStudioArtifactV1(v1Candidate);
    const turn = cassette(councilRevisionReplyText({
      candidateDigest: digest,
      disposition: 'concern',
      items: [{ code: 'increase-contrast', elementId: 'hed', evidenceMetric: 'wcag-contrast-ratio' }],
      role: 'production',
      round: 1,
    }));
    const port = createDesignCouncilCritiquePortV1Adapter({
      evidenceFor: () => evidence(digest), turn: turn.port,
    });

    const critique = await port.critique({
      artifact: {} as DesignCandidateArtifactV1,
      brief: councilBrief(),
      candidate: v1Candidate,
      role: 'production',
      signal: new AbortController().signal,
    });

    expect(critique).not.toBeNull();
    expect(critique!.candidateDigest).toBe(digest);
    expect(critique!.disposition).toBe('concern');
    expect(critique!.rationale).toContain('increase-contrast on hed');
    expect(critique!.rationale).toContain('cites wcag-contrast-ratio');
    // The V1 evidence field carries closed clauses, never provider text.
    expect(critique!.evidence).toEqual([DESIGN_COUNCIL_REVISION_CLAUSES_V2['increase-contrast']]);
    expect(turn.asked[0]!.sectionIds.indexOf('findings'))
      .toBeLessThan(turn.asked[0]!.sectionIds.indexOf('preview'));
  });

  it('answers null when the candidate is not a V1 artifact it can identify', async () => {
    const turn = cassette('never used');
    const port = createDesignCouncilCritiquePortV1Adapter({ evidenceFor: () => evidence(), turn: turn.port });

    expect(await port.critique({
      artifact: {} as DesignCandidateArtifactV1,
      brief: councilBrief(),
      candidate: { nonsense: true } as unknown as DesignCandidateSpecV1,
      role: 'production',
      signal: new AbortController().signal,
    })).toBeNull();
  });

  it('reports each cited clause once, in a stable order', () => {
    const request: DesignCouncilRevisionRequestV2 = {
      candidateDigest: CANDIDATE_A,
      disposition: 'concern',
      items: [
        { code: 'reduce-size', elementId: 'hed', evidenceMetric: null },
        { code: 'raise-in-hierarchy', elementId: 'hero', evidenceMetric: null },
        { code: 'align-to-grid', elementId: 'panel', evidenceMetric: null },
      ],
      kind: 'design-council-revision-request',
      role: 'production',
      round: 1,
      version: 'design-council-v2',
    };

    const clauses = designCouncilRevisionClausesV2(request);
    // Two of the three codes are about hierarchy; the clause is named once.
    expect(clauses).toEqual(['brief.constraints', 'brief.hierarchy']);
    expect(projectDesignCouncilCritiqueV1(request, CANDIDATE_A)!.evidence).toEqual(clauses);
  });

  it('keeps the composed rationale inside what the V1 record admits', () => {
    const long: DesignCouncilRevisionRequestV2 = {
      candidateDigest: CANDIDATE_A,
      disposition: 'blocker',
      items: ['increase-contrast', 'reduce-size', 'align-to-grid', 'increase-spacing', 'reduce-spacing', 'shorten-measure']
        .map((code) => ({
          code: code as never,
          elementId: 'a'.repeat(24),
          evidenceMetric: 'measure-characters-per-line' as never,
        })),
      kind: 'design-council-revision-request',
      role: 'brand-accessibility',
      round: 1,
      version: 'design-council-v2',
    };

    const rationale = composeDesignCritiqueRationaleV2(long);
    expect(rationale.length).toBeLessThanOrEqual(512);
    // Still derived from the request, not a fixed apology.
    expect(rationale).toContain('increase-contrast');
    expect(projectDesignCouncilCritiqueV1(long, CANDIDATE_A)).not.toBeNull();
  });
});
