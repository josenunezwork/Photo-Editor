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

## Qualification and local landing

Implementation 7eee793d is qualified in frozen candidate
c4726cf2c404627e823502ffca5739c6f68a3464. The shared standalone gate passes in
17m37s: 1,550 unit files / 19,773 passes / 32 existing skips, 200 editor browser
cases, 280 Agent Run browser cases and five census viewports. All four native
History cases pass, including both long-goal variants and their unchanged editor,
provider, receipt, keyboard and full-goal retention assertions. Independent gate
verification confirms runtime, live process cwd, clean candidate and final result.

Root and independent UX review clear the actual row captures. At 390px, the
bounded goal prefix wraps over three lines inside the card with the checkbox,
title, time and metadata contained. At 1280px it stays on one line. The phone
detail image ends before the stored-goal card; complete goal retention is proven
by the browser text assertion, not that image. Twelve final screenshots are
preserved in distinct case directories. The initial baseline image's framing
limit remains recorded above; its geometry failure is the original proof.

Every unchanged bundle limit passes: entry 214.69 kB, boot 551.54 kB,
install-precache 1123.63/1126.00 kB, Agent Run 641.37/642.00 kB and non-Agent
on-demand 349.73/356.00 kB gzip. Final startup inventory is 822.66 kB gzip;
WASM remains 18702.12 kB raw / 5697.77 kB gzip, with 96 precache URLs and clean
shape/path guards. Runtime stays Node24.20.0/npm11.16.0/zlib1.3.2.1-motley-42c2f19;
both build-mode flags are unset and package-lock.json is unchanged. Small emitted
byte differences are measurements, not an attributed optimization claim.

Privacy inspection passes. Owned dev smoke returns HTTP200 with 2,601 bytes;
its process group stops and all recorded qualification ports are absent. Only
this spec and PLAN.md change after the gate. Local landing requires exact
documentation-only parity, a clean main fast-forward and a main quick check.
Durable evidence, final refs and checksums live in primary
.artifacts/test-results/ux36-qualification-c4726cf2/. Publication remains local;
the continuation heartbeat stays active.

## Next engine question

A separate read-only audit identifies an untested compound-goal risk: “Apply an
invert filter to the whole image plus add a brightness contrast adjustment to
the whole image with brightness 0.2 contrast 0.1.” The closed segmenter leaves
plus unsplit and whole-goal matching favors Brightness-Contrast. The single-intent
path may therefore complete after that adjustment while omitting Invert. First
prove the full planner and policy sequence, with each standalone operation and
then as controls, before selecting any fix. Source reasoning is not an execution
reproduction; no engine change or expanded grammar is included in UX36.
