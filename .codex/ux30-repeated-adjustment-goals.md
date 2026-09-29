# UX30 — Repeated Adjustment Goals

Date: 2026-09-29
Status: qualified on frozen 5199225a; documentation-only local landing
Baseline: qualified main 0fdfe870; serial integration follows UX29 365bf98f.
Read AGENTS.md, PLAN.md, UX27's documented repeated-intent limit and the
verify-baseline/e2e-discipline playbooks. Use attached agent-engine-ux only.

## Source evidence and acceptance boundary

Architecture review initially predicted that this independently valid pair loses its
second edit when the Plan pace is armed:

> Add an Exposure adjustment to the whole image with exposure 0.2, then add an Exposure adjustment to the whole image with exposure 0.5.

The matched-compound classifier's all-same-intent shortcut precedes its duplicate
refusal. The direct builder selects the first binding. An approved one-edit plan
then authorizes that exact call; after its visual check, completion can omit the
second requested edit. Ordinary direct policy is expected to reject conflicting
bindings, so do not claim every pace has this defect. This began as source
inference; the reproduction below confirms it. UX27 explicitly left this
repeated-intent case outside its scope.

Before changing production, prove both clauses build separately and reproduce
the approved-plan partial-completion path with a real mounted coordinator and
checked executor double. Preserve the baseline output. If the prediction fails,
report that evidence without forcing the proposed change.

## Conservative repair, if reproduced

Refuse repeated independently bound numeric commands with the same intent
before the same-intent direct shortcut. Keep one supported anchor plus proven parameter
continuations direct; preserve different-intent compound plans. No new stacked
same-operation grammar, authority, operation, argument parser or provider route.
The goal must remain available for the user to revise; no mutation or misleading
successful completion should occur for the refused repeated command.

## Ownership and verification

One writer per checkout. Root owns this spec/index/PLAN. Engine builder owns the
classifier and focused planner/preflight tests, mounted localPlanner acceptance,
a bounded native browser refusal case in the existing legible-runs file, and
CHANGELOG. Preserve UX29's title edits and assertions. Reviewer independently
checks compatibility and false-completion prevention. Verifier owns one frozen
combined UX29/UX30 landing gate, privacy and local startup smoke. No edits during
that gate. Pinned Node 24.20.0; every bundle limit stays fixed. Run focused tests
and verify:quick before coherent commits; reuse native fixtures and keep original
approval, exact args, outcome, Stop and Undo checks. Report actual counts and
limits. Publication stays local. Evidence: /private/tmp/ux30-qualification/.

## Reproduction and corrected assumptions

Both exposure clauses independently build. A pure planner diagnostic reproduces
the one-edit plan and isolated completion. The first mounted probe supplied
only alpha coverage and became observation-unavailable, so its zero calls did
not establish a policy barrier. A corrected verifier probe proved a single
Exposure edit could execute, but its repeated-case predicate accepted a transient
requesting frame. That result also did not decide the execution outcome.

Root's strict mounted probe used valid luminance observations and awaited the
actual mutation, milestone Keep and result heading. It recorded exactly
inspect_image followed by add_adjustment exposure 0.2, two Canvas inspection
calls, and result-kept / finished. Exposure 0.5 never executed. This proves the
real coordinator's false completion with a checked executor double; it is not
a native GPU baseline claim. The full diagnostic source/log and compact JSON
are preserved under verification/root-strict-* in the evidence directory.
Temporary probes were restored byte-for-byte before implementation.

## Final repair and compatibility

Commit `924ef0f4` adds a guard using the existing normalized numeric binder,
registry parameters and bounds. Two clauses for the same intent refuse when
each adjustment clause binds at least one numeric field, or each effect clause
binds every numeric field, matching those builders' numeric shapes. The check
precedes the direct shortcut. The original downstream duplicate guard remains.

> **DEVIATION (implementation, 2026-09-29):** An initial broader guard also
> refused “Set brightness to 0.2 and brighten the image.” Its compatibility
> regression showed that a parameterless restatement is not another complete
> numeric command. The final guard retains that direct route, exact parameter
> continuations and distinct-intent plans. Parameterless repeated effects and
> repeated values inside one unsegmented clause remain outside this repair.

The original ordering fails four new checks on Node 24.20.0: classifier, planner,
preflight and mounted Plan pace. An earlier Node 26 diagnostic is preserved but
is not qualification. Final focused checks pass 302 tests across four files;
verify:quick passes 101 files / 1,641 tests. The native refusal case retains the
goal and exact editor mutation state for the shared frozen browser gate.
Independent review is clear, patch SHA-256
`255263a9f967d6944121de2e77b979e9263c3497041386ff430eabef67531603`.

Combined UX29/UX30 bundle preflight at 924ef0f4 passes on Node 24.20.0:
entry 214.66, boot 551.51, install 1123.63, Agent Run 641.93 and other on-demand
349.75 kB gzip. Existing byte limits, shape, WASM hashes and precache rules pass.
One shared frozen gate, privacy inspection, startup smoke and screenshot review
remain. All baseline failures and final logs will be preserved at closeout.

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
