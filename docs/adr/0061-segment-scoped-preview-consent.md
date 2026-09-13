# ADR 0061: Segment-Scoped Preview Consent

## Status

**Accepted 2026-08-27** by the AX round orchestrator under delegated authority. The
number is confirmed against sibling reservations: `docs/adr/` is contiguous through
0046 and then 0056–0057; 0019 was never minted and is a permanent gap; **0047–0053
stay reserved for the Frontier M2–M7 program**; 0054 is released and 0055 remains
conditionally assigned to the IMP61D spec; and 0058–0065 are assigned as one block
to the Agent Experience program by `.codex/north-star-agent-experience.md` §4. This
record takes 0061 from that block, and no sibling AX record claims it.

**Implemented 2026-08-28 by AX23** (`.codex/ax23-segment-consent.md`). All five
decisions below are shipped as written: the `'segment'` scope member, the counted
observation allowance (module constant `AGENT_SEGMENT_PREVIEW_CONSENT_MAX_OBSERVATIONS_V1
= 4`), the segment grant's own liveness predicate and revocation chip, the fork that
keeps a segment grant from ever setting `planConsentGenerationRef` (the marker that
makes an approved plan also skip the operator's own Review & Continue click), and the
per-`runId` lifetime with age bound `AGENT_SEGMENT_PREVIEW_CONSENT_MAX_AGE_MS`. No
Decision item was widened during implementation.

## Context

ADR 0023 created exactly two preview-consent tempos, and the implementation keeps
them closed (`src/ui/automation/runWorkspace/agentPreviewConsent.ts:3-4`):

```ts
/** The only two preview-consent tempos. Generation remains the default. */
export type AgentPreviewConsentScopeV1 = 'generation' | 'plan';
```

The `'plan'` grant is created by exactly one explicit path — "The checkbox is
intentionally an explicit argument. There is no exported implicit/default grant
path" (`agentPreviewConsent.ts:66-69`) — and lives only while its exact approved
plan lives (`:95-120`): completion, drift teardown, a continuation's new run id,
revocation, and `AGENT_RUN_PLAN_MAX_AGE_MS` age expiry all kill it.

A run that is not under an approved plan has no standing tempo at all: every
observation is a fresh click, even inside one coherent reviewed segment of an
assignment (ADR 0058). And the plan grant that does exist is **uncounted** — it
auto-consents an unbounded number of observations inside the plan's own
`maxVisualObservations` ceiling. Nothing displays how many auto-consents the
operator has left.

## Decision

The shared consent doctrine of the AX authority round applies: a decision may be
**narrowed, counted, and made revocable**; it may not be **deleted**. An operator
who could refuse a thing before must still be able to refuse it, with fewer
gestures, and must be able to see how many gestures the harness is spending on
their behalf.

1. **One new scope member.** `AgentPreviewConsentScopeV1` becomes
   `'generation' | 'plan' | 'segment'`. The default stays `'generation'` — ADR 0023
   Decision 1's shape, unchanged: per-preview clicks, byte-for-byte identical
   receipts.
2. **Exactly one grant surface, default-unchecked.** ADR 0023 Decision 2's sentence
   applies verbatim to the segment grant: "No other surface may create it; it
   cannot be pre-checked, persisted, or defaulted on by any setting." The one
   surface is the segment's first consent card. The grant function takes the
   checkbox state as an explicit argument, exactly as
   `grantAgentPlanPreviewConsentV1` does (`agentPreviewConsent.ts:70-88`); there is
   no implicit path.
3. **Lifetime.** The grant is bound to
   `{documentId, runId, segmentId, grantedAtMs}` and is dead at segment end, budget
   cliff, continuation seam (a new run id), Stop, drift teardown, and an age bound,
   modelled on `agentPlanPreviewConsentIsLiveV1` (`agentPreviewConsent.ts:95-120`).
   It is **never persisted**. ADR 0010's prohibition on persisted grants applies
   ("Bounded in-session lifetime; an abandoned tab must not hold a live grant" —
   `src/lib/automation/agent/agentOperationAllowlist.ts:99`), and ADR 0014's
   persistence argument — a stale persisted *policy* cannot resurrect authority,
   because a policy only tightens — cuts the other way for a grant: a grant
   relaxes, so it must die with its session.
4. **A counted observation allowance — the genuinely new part.** The grant declares
   a maximum number of auto-consented observations, chosen at grant time and never
   grown mid-segment. The revocation chip displays the remaining count. Reaching
   zero returns the run to `'generation'` scope without any further gesture — the
   next observation is a fresh click. This is **stricter than the grant it
   extends**: ADR 0023's plan grant is uncounted. The allowance is a consent
   counter, never a budget: it must be ≤ the run's own granted
   `maxVisualObservations` and it neither raises nor spends any ADR 0022/0025
   budget axis.
5. **Revocation.** ADR 0023 Decision 4's shape, verbatim in effect: "Revocation
   returns the run to `'generation'` scope immediately; an observation already in
   flight completes, nothing else auto-consents." The persistent chip with
   one-click revocation is mandatory while the grant is live.
6. **Capture pipeline unchanged.** Every auto-consented preview still runs the full
   preparation path — the ADR 0033 bounds (`MAX_AGENT_PREVIEW_EDGE_V1 = 1024`,
   `src/lib/automation/agent/agentRunProtocol.ts:133-134`), the same sha256
   fingerprinting, the same receipt redaction. The ADR 0033 parts sentence
   (`agentPreviewConsentPartsSentenceV1`, `agentPreviewConsent.ts:38-56`) is still
   rendered on the granting surface, because consent copy must name what rides.
   The only skipped thing is the click.

## Alternatives considered

**Session- or assignment-persistent standing consent.** Rejected, as ADR 0023
rejected it: consent to share pixels should never outlive the operator's view of
what they consented to. An assignment (ADR 0058) is durable precisely because it
carries no authority; parking a pixels-off-device grant on it would break that
record's load-bearing property.

**Reuse the `'plan'` scope for segments.** Rejected. The plan grant's identity is
`{documentId, runId, approvedAtMs}` of an *approved plan*; a segment has no plan
approval to bind to, and widening the plan grant's liveness rules would weaken the
existing tempo to serve a new one. A third member keeps both closed.

**An uncounted segment grant (symmetry with the plan grant).** Rejected. The plan
grant's implicit ceiling is the plan's own reviewed budget; a segment's ceiling
would be only the run budget, which the operator never reviewed as a sharing count.
Counting is what makes the wider scope honest — and displaying the count is the
doctrine's third clause.

**Auto-consent only the initial preview.** Rejected as the sole change, for
ADR 0023's own reason: the post-mutation reviews are where the clicks accumulate
(ADR 0022's `mutations + 1` relation).

## Consequences

- One consent gesture can cover one reviewed segment, with the remaining allowance
  always visible and one click away from revocation.
- The threat surface is unchanged in kind: same bytes, same bounds, same receipts,
  same digest chain. The new risk is confined to *frequency* of sharing during a
  window the operator explicitly opened, can see, can count, and can close.
- The segment grant is strictly narrower than the plan grant on the counting axis;
  no existing grant's semantics change.
- Tests must prove the negative space, as ADR 0023's did: no `'segment'` grant
  without the checkbox, no survival across segment end/continuation/Stop/expiry, no
  receipt shape change, count exhaustion restores per-generation clicks, and
  revocation mid-segment restores them immediately.
- **Shipped, AX23:** every one of `revokePlanPreviewConsent`'s eight pre-existing
  call sites now runs through one unified `revokePreviewConsentGrants`, plus three
  more (the two authority-profile transitions and the run-source invalidation
  effect) and the trust-dial change handler, so "everything that invalidates
  consent voids the segment grant" is a structural property of one function rather
  than a checklist. The primary consent checkbox's own un-tick handler was widened
  to recognize a segment-consented generation, not only a plan-consented one — a
  real gap the implementation caught by mutation (see the ADR's own verification
  boundary below).

## Verification boundary

Future lanes' tests must pin: the closed three-member scope union; the explicit
checkbox argument on the segment grant path; every liveness edge in decision 3; the
allowance ceiling (≤ granted `maxVisualObservations`), its never-grown property, and
the zero-returns-to-`'generation'` transition; chip visibility and count display
while live; and byte-identical capture receipts under all three scopes. A deliberate
mutation that lets the allowance grow mid-segment, or that grants without the
checkbox argument, must turn a test red. This document does not claim the segment
concept's UI or the assignment chain's shape (ADR 0058), and it does not change what
a preview may contain.

**AX23's mutation audit (`AgentRunWorkspace.segmentConsent.test.tsx`,
`agentPreviewConsent.test.ts`) additionally proved:** dropping the segment revoke
from the unified `revokePreviewConsentGrants` survives a shallow check (the chip
disappears either way, because `previewConsentScope` is shared state either revoke
function can reset) but is caught by re-consenting and driving one more mutation
through — a live-but-supposedly-revoked grant silently re-auto-consents the next
preview with no visible sign. Reusing `planConsentGenerationRef` in the auto-consent
fork (the exact wrong move §"The authority line" warns against) was not observably
red in this harness within one render/effect cycle; that gap is recorded, not
papered over, in AX23's own report and spec deviations.

## Rollback

Remove the `'segment'` member and its grant/liveness functions; the scope collapses
back to ADR 0023's two tempos and the default path is untouched. No persisted data
exists to clean up, by decision 3.

## Amendments

> **Amendment — keyless Instant sessions with restore-backed review windows (2026-09-03; Canvas Reply cr4, minted with [ADR 0070](0070-keyless-instant-sessions.md)).**
>
> **ADR 0023 and ADR 0061 — standing and segment-scoped preview consent.** Narrow preview-generation consent on the no-egress local-planner seat to the explicit Run Instantly gesture plus the exact restore/document/plan proof. Count it to one child window and at most four mutations. Revoke it on any fresh visual-preview requirement, document/source/policy drift, or window boundary. Provider, hosted-proxy, BYO-key, companion, and Ask paths retain the checkbox and current sentence byte-for-byte.
>
> Source: `.codex/cr4-undo-is-the-consent.md` § 2; program: `.codex/north-star-canvas-reply.md` § 5, § 11.9.

> **Reading — how the count and the revocation clause fit together (2026-09-04; Canvas Reply cr4-restore, under [north-star](../../.codex/north-star-canvas-reply.md) § 11.25).**
>
> The 2026-09-03 amendment above says both "count it to one child window and at most four mutations" and "revoke it on any fresh visual-preview requirement". Every one of those four mutations prepares a fresh post-commit exact preview, so on a literal reading of the second clause the count is dead text and the window is one edit — which is the defect north-star § 11.23 exists to fix. **The count governs.** A "fresh visual-preview requirement" means one the window did not itself arm: a requirement raised by anything other than the window's own next admitted step revokes the consent, and the window preparing the preview for its own next step does not. The consent is still bounded by the window's remaining slots and still dies with the window — exit, revocation, teardown, or exhaustion — and every provider, hosted-proxy, BYO-key, companion and Ask path keeps its checkbox and its sentence byte-for-byte.
>
> Source: the reading built and measured in `.codex/cr4-undo-is-the-consent.md` § "CR4-window implementation deviations (2026-09-04)"; recorded here by cr4-restore per north-star § 11.25.

> **Amendment — ADR 0087 Autopilot task preview grant (2026-09-12).**
>
> ADR 0087 adds a distinct `autopilot-task` preview grant: at most 12 visual
> observations and a derived maximum of 48 provider requests (24 turns × two).
> It binds one exact recipient, provider, model and task, spends before each
> asynchronous boundary, and revokes on Stop or task/recipient/source drift.
> It must not reuse or toggle ordinary plan or segment consent references.

## References

- [ADR 0010: Session Operation Allowlists](0010-session-operation-allowlists.md)
- [ADR 0014: Tighten-Only Agent Policy](0014-tighten-only-agent-policy.md)
- [ADR 0022: Plan-Scoped Budgets](0022-plan-scoped-budgets.md)
- [ADR 0023: Standing Preview Consent (plan-scoped)](0023-standing-preview-consent.md)
- [ADR 0025: Cost Budgets Are Not Authority Budgets](0025-cost-budgets-are-not-authority-budgets.md)
- [ADR 0033: Multi-Image Verify Turns](0033-multi-image-verify-turns.md)
- [ADR 0058: The Agent Assignment Record](0058-agent-assignment-record.md)
- [Automation and LLM Tooling](../AUTOMATION.md)
- [Project guardrails](../../AGENTS.md)
