# UX39 — Continuation and Plan Clarity

## Closeout status — 2026-09-29

Changed-source and same-source continuation plus Plan Steps checks pass in the shared gate on 58a42fee. Direct new-provider wire omission remains source-reviewed; no extra wire harness was added.
See [UX42](ux42-agent-closeout.md) for the frozen gate, evidence and scope limits.
The owner authorized main publication; the improvement heartbeat is PAUSED.
The original implementation record follows.

## Scope and evidence

The owner says “start now” after resuming with testing deferred until they say
done. Read AGENTS.md, PLAN.md and UX38 first. Reuse the clean agent-engine-ux
checkout at 40927d5d; main stays at qualified 5a941a46. No tests, builds, browser
checks, type/lint/docs checks, quick checks, dependency installs or gates run.
Source review and coherent local commits continue; publication stays local.

Independent architect discovery traces startContinuation through the existing
segment-source-changed rejection in AgentRunWorkspace. That rejection clears
segmentHandoff but leaves continuationSeed. The next click is intended to start
a fresh run, yet its first request still receives the prior segment's closed
revision and mutation context. Clear both carry values at this exact rejection.
Leave the general source-change effect intact because continuation deliberately
restores its source there. Keep fresh preview/consent, source binding, accounting,
Stop, budgets, document history and same-source continuation unchanged.

Independent UX review finds PlanReviewCard labels its ordered list “What will
change” even when a listed step is read only. The existing mixed-step fixture
demonstrates the contradiction in source. Use the neutral heading “Plan Steps”
from workspace/copy.ts, retaining its heading, labelled list, row order, focus,
consent and existing controls. No new chrome or authority is needed.

## Ownership and implementation

One builder owns AgentRunWorkspace.tsx, AgentRunWorkspace.segmentTrain.test.tsx,
plan/PlanReviewCard.tsx, plan/PlanReviewCard.test.tsx, workspace/copy.ts and
CHANGELOG.md. Root owns this spec, index, PLAN and serial integration. No other
writer runs in this checkout. A few existing assertions may be updated for later
execution; avoid new harnesses. Independent review remains read-only.

## Deferred acceptance

When testing is authorized, check the existing changed-source continuation case:
first Run rejects without a request or mutation and retires continuation details;
the next Run uses the new source and omits continuation context. Same-source
continuation still carries the closed context with fresh preview and consent.
Check the mixed read/edit plan list uses its copy constant as accessible name
and retains per-step mutation markers. Run appropriate focused checks followed
by one frozen combined landing gate with pinned runtime and unchanged budgets.
No dynamic, native, bundle or full qualification is claimed in this round.

## Implemented candidate

The existing recipient-mismatch rejection now clears continuationSeed beside
segmentHandoff before returning. Same-source continuation, the general source
effect, fresh preview/consent, Stop and accounting are unchanged. PlanReviewCard
imports AGENT_PLAN_STEPS_HEADING_COPY for the existing h4; list labelling, row
order, consent and controls retain their existing structure.

Source review caught a prepared assertion aimed at the terminal offer card,
which already disappears after Continue. It now checks that the carried seed
exists after Continue and disappears after the mismatch. Existing same-source
coverage still inspects the closed context. The changed-source fixture switches
Gemini to the local planner; it does not inspect a new provider wire payload.
Direct wire omission proof therefore remains deferred, with no new harness added.

The final product/test/changelog diff SHA-256 is
f701211987fee44b1a875619084d9549e1fbac49348c84c47b2203c4294542c0.
Prepared assertions have not run. Only source and whitespace inspection are
performed; all execution and combined qualification remain deferred.
Independent final source review is clear at this hash with no remaining material
findings. Main remains at the last qualified UX36 baseline; heartbeat stays active
with testing deferred and no publication authorized.
