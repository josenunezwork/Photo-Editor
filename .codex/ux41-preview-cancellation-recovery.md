# UX41 — Preview Cancellation Recovery

## Closeout status — 2026-09-29

The shared gate on 58a42fee passes after UX42 repairs stale preparing UI on document replacement and goal editing. Its two regressions were red before repair and green afterward; current-source recovery and genuine-failure checks also pass.
See [UX42](ux42-agent-closeout.md) for the frozen gate, evidence and scope limits.
The owner authorized main publication; the improvement heartbeat is PAUSED.
The original implementation record follows.

Read AGENTS.md, PLAN.md, UX40 and docs/agents/automation-contracts.md first.
Baseline: clean agent-engine-ux at c65cee17; main remains clean at qualified
5a941a46. No scoped test, build or server process is active. The owner's current
testing deferral overrides routine verification timing: no tests, builds, quick
checks, type/lint/docs checks, browsers, servers, installs or gates. Work stays
local and unqualified for main integration until testing is authorized.

## Source evidence and intended result

During fresh exact-preview preparation, source selection remains editable. The
source-change effect invalidates the generation, revokes consent and sets idle
with source-changed-recapture-required. When the old capture settles, its current
identity check rejects it, but prepareExactPreview's unconditional catch then
publishes stopped/exact-preview-unavailable. This misreports deliberate source
revocation as a renderer failure. Existing fences reject the stale preview and
consent; no execution-authority gap is claimed. Runtime reproduction is deferred.

Retire stale asynchronous preparation quietly while preserving the current
source's recapture state. Release the preparation lock when the old work settles
and make Prepare available again. A real failure for a still-current capture
must retain its existing failure and recovery behavior.

## Suggested boundary and ownership

Keep previewPreparationRef as the synchronous exclusion lock; never clear it
early from a source effect. Mirror preparation activity into state for canPrepare
so final cleanup rerenders even when stale work publishes no status. Use one
cleanup path for early releases and finally, clearing purpose as well as the
lock and render state. Do not let older work release a newer preparation.

Use a cheap captured-identity predicate for mounted state, generation, source
binding and exact document object. In the async catch, revoked identity returns
without publishing stage, timeline or renderer-recovery state. Preserve the
full status/document fence for successful preview admission. Review all provider,
post-commit and local-recovery callers before finalizing this design: retained
post-commit Stop capture must still publish local evidence when valid. Do not
change provider requests, consent, grants, budgets, accounting, undo or data.

Root owns this spec, index and PLAN. One engine builder owns AgentRunWorkspace,
the existing mounted preview/source test file selected by discovery, and
CHANGELOG. Architect, scout and reviewer remain read-only. Keep prepared tests
small and use existing delayed-capture helpers; execute none.

## Deferred acceptance

With a deferred capture, change source, settle the old capture, and require idle,
the source recapture status, no false capture failure, no preview/consent, and
enabled Prepare. Prepare again successfully for the new source. Retain genuine
same-identity capture failure, Stop during post-commit/local recovery, document
replacement, unmount and no overlapping capture controls. Inspect late caller
continuations for stale publication as well. Later run focused regressions and
one frozen combined landing gate with the pinned runtime and unchanged budgets.

## Accepted implementation and review

The render-only previewPreparationActive flag now drives canPrepare; all
synchronous exclusion, admission, source-change and Stop checks retain the ref.
Every early exit and final cleanup releases the Autopilot handle before clearing
purpose, ref and mounted render state. The owned post-commit token is retired
before final release. No invalidation path unlocks unfinished capture work.

The cheap identity predicate is checked before and after the bridge status read,
preserving protection against synchronous document/source changes during that
read. Successful admission still applies the existing status fence. The catch
uses only the nonthrowing identity predicate, silently retiring revoked work and
retaining all current-capture failure behavior. No Stop flag, controller or
Autopilot epoch predicate was added: Stop's exactly retained post-commit capture
can still finish locally, and budget settlement keeps its existing behavior.

Architect and independent design review agree no caller changes are needed.
Fresh provider preparation's null handler only focuses and returns; existing
post-commit and recovery callers retain their own failure/witness handling.
Source review removed an unnecessary extra bridge read at final construction and
changed the prepared test's resolver to the existing definite-assignment pattern.

The small unrun regression uses the existing localPlanner mounted harness: hold
a Gemini capture, switch to local planning, release the old capture, require
idle/recapture guidance, no stale preview/consent or provider/mutation call, an
enabled Prepare button, then a fresh successful local preview. The existing
genuine capture-failure fixture remains unchanged. No test, type/lint/docs check,
build, browser, server, install or gate has run. Native, budget, recovery and
combined qualification remain deferred; source review is the current evidence.

Final product/test/changelog diff SHA-256:
486763cd015e5926139368795f63d83486fb8fa072efd3d158e5047ae1db4889.
Main stays unchanged at 5a941a46. No publication or bundle qualification is claimed.
Independent final source review is clear at the recorded hash. Runtime Stop and
current post-commit/local-recovery failure cases remain explicit deferred checks.
