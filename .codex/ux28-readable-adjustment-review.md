# UX28 — Readable Adjustment Review

Date: 2026-09-29
Status: implemented; frozen qualification pending
Baseline: qualified UX27 local main and attached agent-engine-ux at
`903721e80b418cb81f5d0bf387bf3edf1287d63a`, both clean.
Read AGENTS.md, PLAN.md and UX27's acceptance and qualification record first.

## Evidence and scope

UX27's real milestone screenshot displays `stdDev: 0.9`. The adjustment
registry names that parameter Radius for both Sharpen and Unsharp Mask.
The shared `agentProposalParameterLabel` falls through to a formatter that
only replaces separators, leaving this internal camelCase name visible.

Add the exact stdDev-to-Radius display alias in that shared copy helper.
Keep the stored key, scalar value and formatting, arguments, receipts,
proposal grammar, operation registry and execution behavior unchanged.
Unknown keys retain their existing fallback. Gaussian Size X/Size Y and
other operation-specific parameter names are outside this bounded change.
No new dependency, UI control, unit conversion or execution authority.

## Ownership and verification

One writer at a time in the attached integration checkout. Root owns this
specification, its index, PLAN.md and landing. The intake builder owns the
shared humanization helper and existing mounted/browser caption expectations.
Reuse those behavioral tests; no new test suite or test that merely mirrors
the alias is needed for this reversible copy change. Import the shared label
helper in consumer expectations while retaining exact raw argument assertions.
Run the related existing checks and verify:quick before the implementation
commit. Reviewer checks the tiny diff and value preservation. Verifier owns
the shared frozen landing gate, privacy inspection and local startup smoke.
Existing bundle limits remain fixed; current Agent headroom is 0.28 kB.
Use the existing compound browser case's screenshot to inspect the caption.
Root integrates locally only after green qualification and records artifacts.

## Results

Implementation commit `f7c2afb7` changes one production line: the exact
stdDev display label becomes Radius. Mounted and native compound acceptance
read that copy through the shared helper; raw key, 0.9 value, registry defaults,
History and Undo assertions remain unchanged. The changelog records the visible
improvement. No scalar formatter, command, registry or dependency changed.

Pinned Node 24.20.0 focused checks pass: 62 tests across the helper and mounted
local planner. The final verify:quick passes 42 files / 753 tests. Evidence is
in `/private/tmp/ux28-qualification/`; root preserves it under the primary
checkout's `.artifacts/test-results/` at closeout. UX27's actual screenshot
already proves the previous raw label; this copy-only polish needs no synthetic
failure or additional test that restates its implementation.

Independent source review and one shared frozen full gate precede landing.
The gate's native compound case also captures the displayed Radius caption.
No new engine or authority defect is claimed by this presentation-only polish.
