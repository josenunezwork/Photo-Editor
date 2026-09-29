# UX28 — Readable Adjustment Review

Date: 2026-09-29
Status: qualified on frozen ed026c30; documentation-only local landing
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

Independent source review is clear. Patch SHA-256 for
`git diff --binary 03c5bd62..f7c2afb7`:
`3ee9421af8f7535368f14d9d457da3df1cd9962b72a9482ccd6707cab7fb0392`.
The review confirms both registry uses, unchanged fallback/scalar formatting,
no production import change, and preserved raw arguments/History assertions.
The actual frozen-gate screenshot independently shows Radius: 0.9, contained
without clipping. Keep Edit and Undo Edit remain distinct; the verdict stays
advisory. No phone milestone or offscreen-control claim is made.

## Qualification and local landing

Frozen source: `ed026c30d958de1c92600e3552273d399f28ae99`.
Pinned Node 24.20.0 / npm 11.16.0 / zlib 1.3.2.1-motley-42c2f19.
Install passed with no tracked or lockfile changes. The full gate passed in
17m15s: verify 53s; unit corpus 3m20s (1,550 files, 19,735 passed and 32
existing skips); 200 editor browsers 3m35s; 272 Agent Run browsers 7m44s;
five-viewport census 1m41s; bundle check 1s. No gate was weakened or repriced.

Gzip kB: entry 214.64/340, boot 551.49/700, install 1123.67/1126,
Agent Run 641.75/642, other on-demand 349.76/356. WASM remains approved at
18,702.12 kB raw / 5,697.77 kB gzip. All 96 precache URLs pass residency rules.
The census covers desk1440, desk1280, tablet1024touch, phone375 and short1280x560.
Reported improvements against its older baseline are not attributed to this alias.

Standalone privacy inspection passed. The owned development server returned
HTTP 200 with 2,601 bytes, then stopped; port 5499 has no listener. All owned
test/server processes are stopped. The verifier released a clean frozen tree.
Durable logs, seven screenshots, census and review summary are under the primary
checkout's `.artifacts/test-results/ux28-qualification-ed026c30/`.
The gate log SHA-256 is
`c34d93ee148cc66cc68c240cba50f2f47b29967bb723be9c3dbb4732a14285da`.
Only this spec and PLAN.md change for closeout; executable-tree parity is checked
before local main fast-forward. Final refs and main quick evidence belong in
that artifact directory's landing.txt. No push, deployment or remote fetch.

## Next bounded candidate

Actual milestone frames show both edits as Add Non-destructive Adjustment,
while the plan distinguishes Brightness Contrast and Sharpen. A later slice can
make `proposalReviewDetails` headings distinguish closed operation names, with
the generic fallback retained. The shared title feeds immediate review and
persisted deferred cards. Verify operation validation at the presentation seam;
do not assume the proposal envelope alone validates arbitrary args.op values.
Avoid adding an engine dependency to obtain display labels, and preserve card
order, scalar values, verdicts, actions and all execution behavior. This candidate
is evidence-backed but unimplemented; the continuous-work heartbeat stays active.
No new engine or authority defect is claimed by the completed copy polish.
