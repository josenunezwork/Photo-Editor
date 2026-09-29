# UX36 — Contained History Compare Rows

Read AGENTS.md, PLAN.md, ux35-responsive-run-history-header.md,
docs/agents/verify-baseline.md and docs/agents/e2e-discipline.md first.
The agent-engine program begins in ux16-agent-engine-and-intake.md.

## Baseline and evidence question

Primary main and the reused agent-engine-ux worktree are clean at
fd601e823f34a0883dd185698445e7868ffd9c11. No scoped Node test/server process
is active. UX35 qualifies standalone Agent output at 641.38/642.00 kB gzip.
Keep publication local and all existing limits and loading boundaries.

The next question is unproven: does a long unbroken stored goal force a phone
History Compare row outside its container? The row becomes flex in Compare mode,
its checkbox wrapper is shrink-0, and the w-full run button retains automatic
minimum width. The visible prefix is capped at 80 characters and uses break-words,
which does not reduce the flex item's min-content width during sizing.

First reproduce through native UI: submit a 120-character unmatched unbroken
goal with the local planner, reach its real terminal refusal and stored receipt,
then open History and enter Compare. Keep the existing ordinary-goal desktop
and phone refusal cases; additional long-goal variants may reuse their body.
Capture original-source screenshots and measured geometry before product edits.
If no overflow appears, record the negative result and make no product change.

## Suggested conditional design

If native geometry proves overflow, add only min-w-0 to the existing run-row
button in AgentRunHistoryPanel.tsx. Keep its existing goal break-words, full-width
ordinary presentation, checkbox target, DOM/focus order, selection semantics,
opened detail, receipt, goal persistence and all authority unchanged. No clipping,
extra truncation, JavaScript layout code, new component or dependency is needed.

## Ownership and acceptance

Root owns this spec/index, PLAN, qualification and local landing. One builder is
the sole checkout writer while it owns AgentRunHistoryPanel.tsx,
tests/e2e/legible-runs-and-looks.agent-run.browser.spec.ts and CHANGELOG.md.
Reviewers are read-only. The builder first owns only baseline browser acceptance;
product editing is contingent on a measured failure.

Preserve all existing UX34/UX35 oracles: exact refusal, retained goal, stored
detail, zero edits/provider turns, unchanged document/history, header geometry
and keyboard behavior. For long-goal Compare rows, measure row, checkbox wrapper,
button and text containment, no horizontal overflow or overlap, and unchanged
minimum target height. Exercise checkbox selection with the keyboard, then Tab
to the row; leave Compare and prove the full-width row remains usable. Open its
detail and prove the complete goal survives. Capture phone and desktop frames.
No classname-mirroring unit tests; run existing History behavior coverage.

Use pinned Node24.20.0/npm11.16.0/zlib1.3.2.1-motley-42c2f19, unset both
VITE_AGENTIC_BUILD and VITE_HOSTED_ACCESS_ENABLED. Scoped browser work uses the
supported private port band and one worker with no concurrent browser/gate job.
Save exact commands, collection proof, baseline failure and corrected artifacts
under /private/tmp/ux36-history-compare/. Collect independent review before final
verify:quick. Root commits the combined source and freezes exact clean SHA and
cwd in the gate launch, npm install, then one shared standalone gate. Follow with
privacy inspection, owned dev HTTP smoke/cleanup, screenshot review, documentation
parity, local main fast-forward and main quick. Copy durable evidence and hashes
into primary .artifacts/test-results/. No optional-agentic, live-provider,
native VoiceOver or physical-touch qualification is implied.

## Reviewed candidate

The native baseline at b5076b8e collects four cases: both ordinary-goal cases and
the long-goal desktop case pass; long-goal phone fails. The overflowing element's
right edge is 386px against a permitted History boundary of 362px (a position,
not its width). baseline-browser.log, baseline-product-head.txt and
baseline-artifacts/ preserve the original-source proof. The initial panel image
frames the header while the row is below the visible area; final acceptance adds
a row capture after native scrolling to make the fixed row inspectable.

Implementation adds only min-w-0 to the row button. Independent source/test review
is clear. Root then checks the final test-only additions for direct list/row bounds
and row capture, plus the changelog. Final diff SHA-256:
bda4ad440e495889f5ddc1c67d1200bc9ba901002691c76f0551a523d58c0374.
Existing History behavior passes 2 files / 44 cases; final verify:quick passes
20 files / 374 cases in 22.06s. No fixed-product native rerun is claimed before
the shared frozen gate. Baseline servers have stopped and the writer is released.
