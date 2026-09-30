# UX47 — Candidate Apply Selection

Read AGENTS.md, PLAN.md and the current UX43–UX46 records. Reuse the attached
agent-engine-ux worktree at clean ae82cdb7. Root is the sole writer; independent
specialists are read-only and use GPT-6.1 Sol for Sol roles. The owner continues
tasteful UI/UX until Stop and says not to test until the end. Defer tests, quick,
type/lint/docs checks, builds, browsers, servers, smoke, installs and gates.
Keep published main b2ddd3c1 unchanged and commit only local candidates.

## Source evidence and accepted scope

AgentCandidateContactSheet captures selectedIndex, sets its existing busy state,
then awaits session.applySelected. Apply and Discard are disabled, but opacity
radios remain editable. Selecting another radio can show a different choice from
the exact candidate being applied. This source path has not been reproduced in
a rendered browser during the deferred-testing round.

Use native disabled={busy} on the opacity radios. Preserve the displayed choice
through the existing application transaction, then restore availability when it
settles. Reuse the current busy state and Applying label. Change no state, copy,
session disposal, revision checks, execution authority, resource accounting,
History, Undo or Stop behavior. Proposal-variant comparison only nominates a
proposal and remains unchanged. The component is outside ADR 0068's large-file
set, and no module or execution entry point is added.

## Ownership and deferred acceptance

Root owns AgentCandidateContactSheet's opacity input, the existing stale-session
discard fixture, changelog, this spec/index and PLAN. Independent UX discovery
supports the bounded repair; an adversarial source review follows implementation.

Hold applySelected after choosing one opacity. Attempt another choice by pointer
and keyboard; require the original choice to remain checked and one application
call for its exact index. All opacity radios, Apply and Discard stay inert while
the existing busy label remains visible. On success or stale/document-changed
settlement, retain exact feedback, restored availability and the discard path.
Keep host Stop and session release behavior intact. Confirm native keyboard,
focus, announcements and phone layout at the authorized end gate. All tests and
emitted bundle checks are unrun; the last qualified Agent Run headroom was only
0.29 kB, and no fit or runtime qualification is claimed.

## Local candidate and source review

The opacity radios now reuse disabled={busy}. The existing stale-session discard
fixture holds application, attempts a second selection, checks the original choice
and one exact application call, then checks restored availability and Discard after
document-changed settlement. Those assertions are prepared and unrun.

Independent adversarial source review is CLEAR. It traced checked application,
parent session cleanup, host Stop and release; it found no new execution or resource
authority. This is source clearance only. No tests, checks, builds, browsers,
servers, installs or gates ran, and the candidate remains unqualified.

Product, fixture and changelog staged diff SHA-256:
06187eb02035eb65e5bc459d98c93acdc005f8514186c5754a1f170d5c756239.
