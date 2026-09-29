# UX29 — Distinct Adjustment Reviews

Date: 2026-09-29
Status: qualified on frozen 5199225a; documentation-only local landing
Baseline: qualified UX28 `0fdfe870dd650344c188e2a1b55d66b60a0ea7c6`.
Checkout: attached agent-engine-ux, clean; main remains at the qualified baseline.
Read AGENTS.md, PLAN.md, UX28's next candidate and docs/agents/spec-authoring.md.

## Evidence and intended change

UX28's actual compound-run milestone frames give Brightness-Contrast and
Sharpen the same Add Non-destructive Adjustment title. Users must inspect
lower parameter chips to distinguish their Keep/Undo decisions.
`proposalReviewDetails` creates the generic title that immediate review and
stored deferred cards reuse. Display the closed operation name in that title.

Suggested approach: a small copy helper in existing agentProposalHumanization,
with a type-only closed adjustment-operation map, called only for add_adjustment.
Use established labels and retain the generic title when no recognized operation
is available. A proposal envelope does not itself prove every operation argument;
never promote arbitrary provider text into an operation title. Avoid a new runtime
engine/catalog dependency. Keep all values, order, policies, receipts, execution,
consent, Stop, budgets, native History and Keep/Undo behavior unchanged.

## Ownership and acceptance

One writer at a time. Root owns spec/index/PLAN and local landing. Intake builder
owns the copy helper, proposalReview wiring, existing humanization/mounted/native
acceptance tests and CHANGELOG. Architect advises the dependency and fallback
choice; reviewer inspects the bounded diff; verifier owns frozen qualification.
Reuse the existing compound-run test to assert distinct card labels while keeping
exact parameters and native Undo checks. These labels currently render as
paragraphs; no semantic-heading or layout change is implied. The prior screenshots
prove the old copy. Test the closed fallback if a new display lookup is introduced;
avoid tests merely duplicating literal titles.

Run focused existing checks and verify:quick before commit, then one shared full
gate on the combined frozen tree, privacy inspection and local dev/HTTP smoke.
Use Node 24.20.0; keep every bundle limit (Agent Run has 0.25 kB headroom).
Inspect the actual native milestone screenshots for distinct, unclipped labels.
No push, deployment or remote fetch. Record deviations and final evidence here.

## Implementation and review

Commit `365bf98f` adds the closed five-operation display helper and wires only
add_adjustment titles. Plan spellings are used, including Brightness Contrast
without the registry hyphen. The type import emits no runtime dependency.
Unknown/missing/prototype keys retain the generic title. Existing mounted and
native compound acceptance now requires both distinct titles; exact values,
order, verdicts, execution, History and Undo assertions remain intact.
Focused checks: 63 passed. Quick check: 42 files / 754 tests passed.
Independent source review is clear, patch SHA-256
`eb538761a60c63287aae70904511b8251158e129accd2a04b528b7969aeb729f`.

The title-only bundle preflight passed at 641.84/642 kB for Agent Run.
Combined with UX30 it passes at 641.93/642 kB. All limits stay fixed.
One combined frozen gate and actual screenshot review remain before landing.
Evidence lives under /private/tmp/ux29-qualification/ until durable closeout.

## Shared qualification and local landing

Frozen commit `5199225a5702348e09991124ddd520f5f7fc0d5e` passes the full gate
on Node 24.20.0 / npm 11.16.0 / zlib 1.3.2.1-motley-42c2f19 in 17m31s.
Install leaves tracked files and the lockfile unchanged. Verification takes 53s;
1,550 unit files pass (19,739 tests passed / 32 existing skips) in 3m19s;
200 editor browsers pass in 3m36s; 273 Agent Run browsers pass in 8m01s;
the five-viewport census passes in 1m41s; bundle checks pass in 1s.

Gzip kB: entry 214.65/340, boot 551.50/700, install 1123.66/1126,
Agent Run 641.93/642, other on-demand 349.76/356. WASM stays approved at
18,702.12 kB raw / 5,697.77 kB gzip, with 96 valid precache URLs. Limits and
shape guards are unchanged. Census differences from its older baseline are
not attributed to these changes. The actual gate log records 19,739 passing
tests; a verifier summary's old 19,735 figure was corrected against that log.

The native compound case confirms both distinct review titles, exact parameters,
retained edits and Undo. The new repeated-command browser case confirms refusal,
retained request text and exact unchanged editor mutation state. Independent
visual review confirms Add Sharpen Adjustment and Add Brightness Contrast
Adjustment each fit on one line, with Radius: 0.9 and distinct Keep/Undo actions.
No offscreen-control or phone milestone claim is made.

Standalone privacy inspection passes. The owned development server returns
HTTP 200 with 2,601 bytes, then stops; port 5499 and all owned test/server
processes are clear. The verifier releases a clean frozen checkout. Durable
logs, baseline probes, seven screenshots, census and reviews live under the
primary checkout's `.artifacts/test-results/ux29-ux30-qualification-5199225a/`.
Gate log SHA-256:
`df41c22b7ae805ba7331e7e91f6b459091ce2522be92e8e0e324d20ce43d9ba6`.

Closeout changes only the UX29/UX30 specs and PLAN.md. Executable-tree parity
is checked before local main fast-forward; landing.txt records final refs,
clean state and main verify:quick. No push, deployment or remote fetch. The
continuous-work heartbeat remains active for further bounded discovery.
