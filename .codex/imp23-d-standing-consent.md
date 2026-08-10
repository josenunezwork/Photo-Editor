# IMP23 Lane D — standing preview consent (plan-scoped)

**Read `.codex/imp23-common.md` first**, then ADR 0023. You own contract **C5**. You are the
UI-heaviest lane; nearly all of your work is in `AgentRunWorkspace.tsx` and its tests. Lanes A/C
also touch that file's plan-card region — keep your edits confined to the consent surfaces and
the plan-approval card's new checkbox row; do not restructure the plan card.

## Goal

One default-unchecked checkbox on the plan approval card lets an approved plan run click-free:
previews auto-consent for that plan's lifetime, a persistent chip shows it, one click revokes it.

## Scope

1. **Scope state**: introduce `AgentPreviewConsentScopeV1 = 'generation' | 'plan'` (in the
   workspace or a small `agentPreviewConsent.ts` module if the state machine is extractable —
   prefer extractable + unit-testable). Default `'generation'`; today's per-generation flow
   byte-identical when no plan grant exists.
2. **Grant**: checkbox on the plan approval card, label per ADR 0023 §Decision 2, default
   unchecked, no persistence of any kind (no localStorage, no profile, no URL). Grant is recorded
   with the approved plan's identity.
3. **Lifetime**: the grant dies on plan completion, drift teardown, revocation, continuation
   seam, and `AGENT_RUN_PLAN_MAX_AGE_MS` expiry — enumerate all five in code and tests. Reuse
   the plan state's own lifecycle signals; do not run a second timer if the plan's expiry can be
   observed.
4. **Auto-consent path**: under a live `'plan'` grant, the prepared-preview flow runs the FULL
   existing preparation pipeline (generation counter, sha256, bounds, consent-generation binding
   in `consentGenerationRef` semantics) and skips only the human click. The authority-match
   guards at `previewAuthorityMatches` must hold for auto-consented generations exactly as for
   clicked ones.
5. **Chip**: persistent, visible whenever the grant is live: "Sharing previews · Stop".
   Revocation immediate; in-flight observation completes; next preview asks per-generation.
   Accessible name + keyboard reachable; ui:contract:check clean.
6. **Receipts**: prove no shape change — extend the receipt/redaction tests with an
   auto-consented observation and assert byte-shape equality with a clicked one.
7. **Tests**: state machine (grant/deny/all five deaths), no-checkbox ⇒ no grant possible via
   any exported API, revoke mid-plan restores clicks, chip render/interaction, receipt shape.

## Out of scope

Plan step vocabulary, budgets, proof semantics, planner. If the plan approval card's component
API blocks a clean checkbox row, add the minimal prop and note it in the surface walk — lane A's
card edits are display-copy only, so a props conflict is unlikely but resolvable at merge.

## Predicted parity delta

Zero (408 · 198 · 131 · 79).
