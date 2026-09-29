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
acceptance. Root adds the verifier-requested pairwise button nonintersection check.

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
Compare activation/exit and header screenshots. Source is ready for the shared
frozen gate; final browser, visual and bundle qualification remain pending.
