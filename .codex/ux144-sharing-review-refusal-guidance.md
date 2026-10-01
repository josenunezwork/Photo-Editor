# UX144 — Sharing Review Refusal Guidance

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
ux139-first-sharing-limits.md and cp2-runtime-and-capabilities.md.
Date: 2026-10-01. Source baseline: clean 4c4b664c98bd4c0fe8b7a3d42c6337e9eb40266a
in agent-engine-ux. Primary main remains b2ddd3c1. Owner says “also dont test
until end”. Source evidence establishes reachable paths, not runtime qualification.
Root owns records, commits and serial integration; one writer per checkout.


## Source evidence and goal

An approved retained agreement expires while a revised sharing review is open.
ProviderHost.approve at 95 retains that review and publishes failed with
failure='permission-required' after coverage refuses. ProviderControls at 110
maps every non-ready review to unavailable even though the key, recipient and
route need not have become unavailable. Approval already safely refuses.
Independent UX discovery and adversarial source design are GO.

## Ownership and suggested design

The sole isolated builder implements after UX143, owning only
src/ui/automation/agentRun/creative/partner/host/CreativePartnerProviderControls.tsx
and src/ui/automation/agentRun/creative/partner/creativePartnerSharingCopy.ts.
Within view.review, keep ready→ready; map only failed plus actual
view.failure==='permission-required' to stale; other mappings remain unavailable.
No allowance-ID condition: generic refused approval also covers failed source/
image/context validation. Change existing stale copy to:
“This sharing review can no longer be approved. Cancel to close it.”

Do not promise a new review/renewed grant. Existing host ready guard disables
repeat Send; existing Cancel clears review and dispatches Stop. Keep original
ledger identity/counts/expiry, key/recipient/image/content, controls/order/styles,
touch targets/focus, authority, dispatch, resource accounting and fixed budgets.
No host, store, schema or dependency change. Falsify and record justified deviations.
Root performs the required existing docs/manual/ask.md stale-copy quotation
migration after writer return. No fixtures/selectors/SHA reader change identified.
No new cases/assertions/fixtures. Rollback only presentation; never renew coverage.

## Deferred acceptance

`npm test -- src/ui/automation/agentRun/creative/partner/host/CreativePartnerProviderControls.test.tsx src/ui/automation/agentRun/creative/partner/CreativePartnerSharingReview.test.tsx`
is deferred. Witness real expiry/refused approval with unchanged route/key/recipient/
counts, disabled repeat Send, Cancel+Stop, successful current approval and actual
unavailable route. Existing fixture cases do not prove the complete path. Native
speech/focus, typing, source/docs and emitted fit remain unrun.
At the owner-authorized end, freeze the combined tree and run one shared gate:
`npm run gate`, covering typecheck, build, Vitest, both Playwright suites,
automation:check, automation:artifacts:check and docs:check. Relevant focused
commands below are also deferred; their inclusion does not authorize execution.
All tests/checks/scanners/type/lint/docs/build/browser/server/smoke/installs/gates
remain unrun. No new cases, assertions or fixtures now. Record source outcomes,
changed files, reader migrations, deviations and unrun witnesses honestly.
Local/unqualified; keep main unchanged until the authorized shared gate passes.

## Implementation outcome

The sole isolated builder maps only retained-review failed plus actual
permission-required failure to stale, preserving ready and other unavailable
states. Existing stale copy gives the Cancel instruction. Adversarial and
matching product actual-source reviews are CLEAR. Host approval gating, Send
disablement, Cancel/Stop, original coverage/accounting and focus remain unchanged.
Root migrates the existing manual quotation after writer return; adversarial
review confirms that quotation. No other migration or design deviation.
Root commits locally with hooks bypassed and imports isolated 33e53f24 as
2041c7a37 after UX143's 695b0f191, without further conflict. Original isolated
commits remain retained.
Real expiry/approval, native/typing/fit and all executable checks remain unrun.
Primary main unchanged; no coverage renewal, new cases/assertions/fixtures.
