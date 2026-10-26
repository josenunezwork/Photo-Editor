# GIA — Repair Continuity and Focused Task Review

## READ FIRST

Read AGENTS.md, PLAN.md, CLAUDE.md, docs/agents/spec-authoring.md,
docs/agents/automation-contracts.md, docs/agents/bundle-audit.md and
docs/agents/e2e-discipline.md. This is the first of two owner-requested additional
rounds after [requirement continuation](gia-requirement-continuation.md).

## Baseline and provenance

Primary main is 0d687de382362d3f5d6f74233efa3d5d54bb612a; only untracked
.artifacts/ exists and is preserved. Integration uses codex/image-repair-continuity
in /Users/josenunez/.codex/worktrees/general-image-agent/Photo Editor. Root is the
sole writer there. Every implementation lane uses a separate clean worktree and new
branch from this contract commit, preserving prior branches.

Fable 5.1 planned through Claude CLI with Read/Glob/Grep, plan permissions, empty
strict MCP, no Chrome or persistent session. Prompt, full plan and machine receipt
are retained at .artifacts/retained/general-image-continuity-20261026/fable/ in the
primary checkout. This consultation is advisory, not execution or quality proof.

Source-confirmed failures: plannerRequest describes an accepted incumbent and a
rejected latest candidate with the same ambiguous sentence; inspect and observation
branches overwrite critic issues with generic feedback. Candidate cards can have
identical summary/status while their working-result identity appears only later.
The progress card permanently exposes secondary telemetry above later review content.
Baseline agentic Agent gzip is 784674 bytes under the unchanged 785000-byte cap.

## Goal and bounds

Preserve a bounded repair objective through investigation, accurately distinguish
working-image evidence from latest code, and improve image-review hierarchy. No new
wire/view authority, model, dependency, worker runtime, publication operation or grant.
Original source remains the native/protected-pixel basis. No evidence union, automatic
Keep, new-task continuation, deadline/counter renewal, sharing escalation, live canary,
credential repair, push or deploy. ADR0094 stays reserved. Node24 is mandatory for proof.

## Accepted design and clarifications

1. Retain one bounded repair/intent brief, not an accumulated conversation, through
   observation-only inspect, measurement and plan bookkeeping. At most6000 characters
   for the brief,600 for transient notes,16000 total existing feedback; directions and
   exact request metadata remain intact. New candidate results/review replace the prior
   repair context. New intent invalidates obsolete repair context. Start and Continue
   Assignment clear it; same-intent Proceed and Hold preserve it. Operational failures
   without new pixels replace only the transient note.
2. Reference feedback is derived from the exact candidate used for previews and
   experiment previous-candidate bytes. Current incumbent is identified as accepted
   working result; latest noncurrent reference carries no current acceptance claim.
   Describe code correspondence only when lastProgram is nonempty; a reference from
   an image service does not acquire a generated method. Selection does not promote it.
3. New result-derived brief/reference information requires visual-evidence sharing.
   User instructions, same-provider generated-program resend and already admitted fixed
   operational diagnostics remain permitted with sharing off. Critic receives only its
   existing independent evidence; no brief/program/attempt history is added to it or
   experiment/image-edit payloads. Do not expand existing sharing by calling evidence
   an operational diagnostic.
4. Fence intent changes around asynchronous preview/crop preparation. A stale brief,
   crop/reference combination or unexecuted proposal must not be dispatched as current.
   Existing Stop, single-flight, model/inspection/experiment limits and deadline remain.
5. Node planner instructions explain preserving accepted work, treating other candidate
   edits as unverified, investigating uncertainty and using latest code as debugging
   context rather than proof. These are instructions, not live-model quality evidence.
6. Progress becomes a quiet status/request/time strip plus a native disclosure holding
   pace, meaning, factual usage, allowance and attempts. Hold reason and continuing time,
   final-minute warning,44px summary/control targets and one semantic live region remain.
   Move progress before setup summary. Use existing tokens; no new decorative subsystem.
7. Candidate cards have stable distinct identities derived from controller IDs, worker
   summary, and truthful working-result/selected-alternative labels. Acceptance is current
   only with passing hard checks, matching intent and no pending direction. Retain exact
   selected aria-pressed state. Keep applies selected; Keep Going uses incumbent.

> **DEVIATION (implementation, 2026-10-26):** Fable's proposed source test for brief
> sharing gates only local briefs. All newly retained result-derived context, including
> critic text, is gated defensively. Fixed permitted diagnostics and explicit user intent
> stay separate. A source string describing previousProgram cannot claim it reproduces
> the frame; it identifies only the candidate's recorded method correspondence.

> **DEVIATION (implementation, 2026-10-26):** Dead-code claims are hypotheses. Verify
> production, test and dynamic reads before deleting any copy member. No chunk relocation,
> budget change, feature deletion or weakened test is a byte-saving strategy. Reference
> strings may be concise; source/mask authority is already enforced and explained by the
> Node prompt. The candidate identity is retained if possible rather than silently dropped.

## Ownership

| Lane | Sole-owned files |
| --- | --- |
| Runtime | generalImageTaskController.ts and its continuation/controller/steering tests; bounded new co-located continuity tests if useful |
| Provider | scripts/generalImageWorker/provider.ts and provider.test.ts |
| Progress | GeneralImageProgress.tsx, generalImageSetupCopy.ts, GeneralImageProgress.test.tsx, generalImageCompareCopy.ts |
| Panel | GeneralImageTaskPanel.tsx, generalImageCopy.ts, GeneralImageTaskPanel.test.tsx |
| Browser proof | tests/e2e/general-image.agent-run.agentic.browser.spec.ts |
| Root | this spec/index, ADR0093 clarification, PLAN/changelog/manual, serial integration, emitted-byte proof and final qualification |

Lanes are not alone in the codebase; never revert sibling changes. No child fan-out.
Read-only architect/reviewer/UX and isolated mutation verifier operate independently.
Each lane runs verify:quick before its scoped commit; only root runs heavy/browser gates.

## Acceptance and closeout

- Critic issue sentinel absent from summary survives two inspections and a measurement;
  bounded feedback, exact counters/deadline, no duplicate issue accumulation.
- New intent during asynchronous inspection/preview drops stale context; newest direction
  reaches next request. New candidate review replaces old repair. No unshared evidence.
- Accepted A followed by failed B still supplies A's actual bytes as working reference,
  with B's code accurately distinguished; latest/stale/service/no-program cases covered.
- Independent critic and experiment/image-edit payloads remain free of repair history.
- Mutations remove brief retention, revision/privacy checks and reference-currentness;
  focused tests must fail, then original bytes restored.
- UI tests cover closed disclosure, visible held reason/time, pace controls, timer non-live,
  stable candidate IDs/current labels, and selection invoking only selectCandidate.
- Built agentic browser proof extends repair/investigation and candidate cases, opens
  progress disclosure for pace, retains active/held/ready/published images at1280x800,
  390x844 and720x400 with natural font/animation settling and reachable44px controls.
- Measure actual Node24 emitted agentic/standalone aggregates without cap/routing changes.
  Freeze combined tree; npm install && npm run gate, artifact privacy and dev boot.
  Run real OCI mock if controller/provider flow requires it; no live provider/image calls.
- Root records exact source hashes, counts, failures and remaining limitations; local
  main fast-forward only after qualification. Start the second round only then.

## Implementation and qualification

Pending. A submitted plan is not implementation or qualification evidence.

> **DEVIATION (implementation, 2026-10-26):** Independent review narrows the state to
> a revision-bound evidence brief and existing operational/user context. Same-intent
> Proceed retains current repair detail; Start, Continue Assignment and changed intent
> clear it. Syntax refusals and failed measurement do not replace the visual objective.
> Async writes bind their originating revision and request composition checks freshness
> after preview/crop preparation. A differing program has no claimed chronology.

> **DEVIATION (implementation, 2026-10-26):** The first complete agentic artifact
> exceeded the unchanged fence by about110 bytes. Root removes two independently
> verified unread ASK_COPY properties (user,copyOnly), reuses currentIncumbent for
> reference classification and removes an unreachable null-revision alternative from
> the private preview helper. No routing or feature changes are used for byte savings.
