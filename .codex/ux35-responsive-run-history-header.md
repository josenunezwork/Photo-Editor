# UX35 — Responsive Run History Header

Read AGENTS.md, PLAN.md, docs/agents/e2e-discipline.md,
docs/agents/verify-baseline.md and docs/agents/bundle-audit.md first.
The agent-engine program begins in ux16-agent-engine-and-intake.md; UX34
records the screenshot evidence for this follow-up.

## Baseline and bounded design

Main and the reused agent-engine-ux worktree are clean at
0d67bbe68959f8ef36a94d17ddbf72b7ab090a50. No owned test/server process or
qualification listener is active. Standalone Agent output is 641.38/642.00 kB.
Keep publication local and all existing limits and loading boundaries.

UX34's real 390px History capture shows the privacy description squeezed into
near word-by-word wrapping beside Compare/Refresh. AgentRunHistoryPanel uses
an unwrapped flex row; the action group cannot shrink. Its disclosure inherits
available panel width, so viewport-only breakpoints are insufficient.

Suggested class-only repair: let the header wrap; give the heading/copy wrapper
min-w-0 flex-1 basis-64; use flex max-w-full flex-wrap items-start gap-2 for the
action group. Keep each button's existing shrink-0 and 44px minimum height.
Desktop keeps inline right-side actions; narrow panels give the description
a full row and place actions below it. Preserve DOM order, all copy, accessible
names, aria-pressed, focus, refresh/compare, storage, receipt, execution and Stop
semantics. No new component, JavaScript layout handler, dependency or authority.

## Ownership and acceptance

Root owns this spec, its index, PLAN, qualification and local integration.
One builder owns AgentRunHistoryPanel.tsx, the existing two desktop/phone
refusal-history cases in legible-runs-and-looks.agent-run.browser.spec.ts,
and CHANGELOG.md. No overlapping writer. Reviewers remain read-only.

First extend the existing collected native cases with geometric acceptance and
save a failing phone baseline before editing product classes. Preserve all UX34
status, goal, zero-edit/provider, and document/history assertions. Assert useful
copy width, no overlap/overflow, contained 44px controls, and Compare then Refresh
keyboard order. Save header screenshots before opening a stored detail; retain
the existing detail screenshots. Check narrow container behavior in a wide
viewport if a bounded existing embedding permits it, and label synthetic sizing
as a component reflow probe rather than an ordinary editor interaction.
Do not add classname-mirroring unit tests. Run existing History behavioral tests.

Builder runs the two scoped baseline browser cases and existing focused tests;
collect review before final verify:quick. Root then commits the combined source,
freezes exact clean SHA and cwd in the same launch invocation, npm install, and
runs one shared standalone gate with unchanged ports/workers/budgets. Use pinned
Node24.20.0/npm11.16.0/zlib1.3.2.1-motley-42c2f19 and unset VITE_AGENTIC_BUILD and
VITE_HOSTED_ACCESS_ENABLED. Follow with privacy inspection, owned dev HTTP smoke,
process cleanup, visual review, documentation-only parity and local main fast-forward
plus main quick. Evidence starts in /private/tmp/ux35-history-header/ and is copied
to primary .artifacts/test-results/. Preserve original failures and exact hashes.
No optional-agentic, live-provider or native accessibility qualification is implied.

## Reviewed candidate

Implementation 725e6bab changes exactly the three approved header class strings.
No source behavior or copy changes. The final reviewed diff SHA-256 is
fb975a4976b32d33b1189e07b124d505fca0d30bae6c3d048e12b2d327db2d4d.
Source review clears intrinsic wrapping, unchanged semantics and the scoped native
acceptance. The final diff includes the verifier-requested pairwise button
nonintersection check.

The corrected original-product native run passes at 1280px and fails at 390px:
privacy copy is 76px wide inside a 245px header, below the 243px acceptance bound.
baseline-history-header-v2.log and baseline-artifacts-v2/ preserve that proof.
The initial log is a mixed diagnostic: its phone failure is real, while desktop
used the old Compare Runs locator after the button becomes Exit Compare. The
corrected locator passes on the original desktop product. The baseline used the
supported private port band and one worker; its port5414 server is confirmed gone.
No synthetic sizing or alternate narrow-desktop embedding is claimed.

Existing History behavior passes 2 files / 44 unit cases. Final verify:quick passes
20 files / 374 cases. The native additions remain inside the two existing UX34
cases and preserve exact refusal, retained goal, stored detail, zero edits/provider
turns and unchanged document/history assertions. They add full-row phone copy,
inline desktop controls, contained 44px buttons, nonintersection, keyboard order,
Compare activation/exit and header screenshots.

## Qualification and local landing

Frozen candidate 5c0d573b14f807c863621acbaffb72aab2c1aecf passes the shared
standalone gate in 17m30s. The launch binds the exact clean SHA and integration
cwd; independent verification also checks the running process cwd. Results:
1,550 unit files / 19,773 passes / 32 existing skips, 200 editor browser cases,
278 Agent Run browser cases and five viewport census checks. Both responsive
History cases pass their geometry, keyboard, refusal and unchanged-state oracles.

Root and independent UX review clear all four actual header/detail screenshots.
Phone copy now uses the panel width, with Compare/Refresh below it; desktop keeps
the actions inline. The phone detail extends below its captured frame, so the
image does not establish simultaneous full-text visibility or scroll behavior.
No alternate narrow-container desktop embedding was measured.

Every existing bundle limit passes: entry 214.69 kB, boot 551.55 kB,
install-precache 1123.73/1126.00 kB, Agent Run 641.38/642.00 kB and non-Agent
on-demand 349.75/356.00 kB gzip. Final startup inventory is 822.69 kB gzip;
WASM remains 18702.12 kB raw / 5697.77 kB gzip, with 96 precache URLs and clean
shape/path guards. Node 24.20.0, npm 11.16.0 and zlib 1.3.2.1-motley-42c2f19
remain pinned, both build-mode flags are unset and package-lock.json is unchanged.

Privacy inspection passes. The owned dev smoke returns HTTP 200 with 2,601 bytes;
its process group stops and all recorded qualification ports are absent. Only this
spec and PLAN.md change after the frozen gate. Local landing requires exact
documentation-only parity, clean main fast-forward and a main quick check.
Durable evidence, final refs and checksums live in primary
.artifacts/test-results/ux35-qualification-5c0d573b/. Publication remains local;
the continuation heartbeat stays active.

## Next evidence question

A read-only review identifies a possible narrow Compare-row overflow when a
stored goal contains a long unbroken token. The visible prefix is capped at
80 characters, but the flex row and its button lack an explicit shrinking floor.
This is a hypothesis only: no browser reproduction or additional fix is included.
First measure a native phone Compare row with an admitted long goal before
choosing another implementation slice.
