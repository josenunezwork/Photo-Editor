# UX120 — Exact Job Verification Ownership

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
ux119-region-preparation-retirement.md. Baseline: clean codex/agent-engine-ux
at 2bc29c4d; qualified main remains b2ddd3c1. Date: 2026-10-01.
One builder owns one product, then returns ownership to root. Independent
GPT-6.1 Sol architecture, adversarial, product/accessibility and reader lanes
inspect source. All executable acceptance remains deferred under
“also dont test until end”.

## Evidence and bounded goal

AutomationWorkspaceHost clears a resolved exact job request while Jobs remains
mounted. An attention/critic event can replace it with a new request token.
AutomationJobsDialog retains openingRefreshState from the preceding request.
Its opening effect queues pending for the new token, but the sibling resolution
effect in that commit still sees the old scalar succeeded. An absent new target
can be declared missing and its critic notice consumed before its own refresh
settles. Existing asynchronous settlement guards do not bind the stored status.

Bind exact-target refresh evidence to its request token and verification
generation. Keep current exact rows, focus protection, Retry and one-use target
consumption under their existing rules. No copy or control change is needed.

## Suggested implementation and ownership

Falsify each seam before editing; report deviations to root for this spec.
Own only jobs/AutomationJobsDialog.tsx and necessary existing-reader migrations.

1. Replace private scalar openingRefreshState with a readonly record
   { requestToken: string; generation: number; status: pending|succeeded|failed }
   or null, initially null. Use the existing verification generation; no new
   shared state/counter/type API.
2. Opening refresh and explicit refreshHealth/Retry write pending and settlement
   records with their captured nonnull token and generation. Preserve existing
   active/current-token/generation guards for asynchronous settlement.
3. Derive openingRefreshState inside the exact-target resolution effect,
   immediately before automationJobsExactTargetResolution. Require record token
   matching the current exact request and record generation equal to the live
   exactTargetVerificationGeneration.current; otherwise pending. A render-only
   projection misses the generation advanced by the preceding opening effect
   in that same commit. Depend on the record in the resolution effect.
4. Clear the record on closed/no-target effect setup. Keep hydration behavior,
   ordinary open-without-target shared refresh, existing cleanup generation
   retirement and existing one-use/focus refs. Cleanup need not publish state.
5. Preserve exact-row-first resolution without an owned successful refresh;
   only missing/unverified refresh evidence gains ownership. Shared
   hydrationState===error stays the existing unverified path. Preserve escaped
   lookup, protected/nested focus, Retry's exact active-element/token/generation
   allowance, announcements, section/search behavior and one-use callback.

Existing reader AutomationJobsDialog.test.ts pins the local expression
openingRefreshState === 'succeeded'; retaining that effect-local name preserves
it. Inventory identifies no mandatory migration. Only necessary existing-reader
migrations are allowed; no new cases/fixtures during deferral.

The refresh wrapper currently reports successful promise settlement. The store
refresh method discards its internal snapshot-admission result, so this slice
does not establish visible-snapshot proof under overlapping background/mutation
refresh. A separate data-boundary source lane investigates that contract. Keep
store/Host/public props/durable jobs unchanged in this correction. Preserve
data/Undo, consent/Stop/provider boundaries, resource accounting and fixed limits.
This is a bounded existing correction, not a new feature/subsystem.

## Deferred acceptance

```sh
npm test -- src/ui/automation/jobs/AutomationJobsDialog.test.ts src/ui/automation/jobs/AutomationJobsDialog.focus.test.tsx
npm run verify:quick
npm run gate
```

Meaningful extensions remain unwritten/unrun until authorized end acceptance:

- Mounted request A succeeds/resolves, host clears A, absent B arrives with its
  refresh positively held: no premature consumption, missing/unverified claim
  or focus handoff. Cover same job with a new token as well as different jobs.
- B's own successful refresh exposes its row or current absent result; each
  resolves once. Own failure retains unverified/retry without consuming B.
- Current rendered exact B can resolve while its refresh is held under existing
  focus rules. Typing, moved focus and nested modal remain protected.
- Retry supersedes opening work for the same token; old-token/old-generation
  completions, hydration changes, Strict replay and close/reopen stay retired.
- Qualify native speech/focus, typing/source readers and combined fixed fit.

No tests, quick/type/lint/docs/source checks, builds, browser/server work,
installs or gates run now. Main stays unchanged until one authorized shared
gate passes on the frozen combined tree.

## Outcome

Source discovery and independent architecture, adversarial and product designs
are GO for the effect-local owned status. Reader inventory identifies no required
migration. The one-product implementation adds twenty lines and removes eight.
Final independent architecture, adversarial, product/accessibility and reader
actual-source reviews are CLEAR; no required correction, migration or new
cases/fixtures. No executable qualification implied. UX43–120 remain local/
unqualified and main stays unchanged. Snapshot admission and broader job
feedback or durable state semantics remain separate.

## Continuation

UX121 records the separate admitted-list API propagation design: return the
store's existing boolean from public refresh and preserve it in the Dialog
wrapper, with five mandatory existing mock/fixture migrations. Data-boundary
discovery and independent architecture/adversarial designs are GO; root source
reads corroborate the discarded result and wrapper. Implementation is pending.
False must not become verified absence or invented storage error, and true is
admission at publication time rather than continuing freshness. Healthy
supersession uses existing Close/fresh Review recovery; a dedicated exact-request
Retry and later atomic freshness remain separate proposals.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
a7428609dc1f6cf101f307e20063ad6d9d845ff3c1c8e4772495126f5f90232c
(one product file and CHANGELOG only). This is bookkeeping, not qualification.
The same commit records UX121's unimplemented next design. Hooks are bypassed
under the owner's testing deferral; no main integration, publication or
executable acceptance is implied.

UX121 now implements the separate admission-result propagation with final
independent data-boundary, architecture, adversarial, product/accessibility and
reader source clearance. Existing point-in-time freshness limits remain;
dedicated exact-request Retry is under separate design review.
