# UX61 — Export Declaration Guidance

Read AGENTS.md, PLAN.md and UX60 first. Start from clean local 28a43862 in
the attached agent-engine-ux worktree. Root is the sole writer; independent
GPT-6.1 Sol architecture, product and adversarial reviewers are read-only.
The owner says not to test until the end. Defer tests, quick/type/lint/docs
checks, builds, browsers, servers, smoke, installs and gates. Keep qualified
published main b2ddd3c1 unchanged. This remains a local, unqualified candidate.

## Source evidence and suggested correction

AgentOutputWorkspace shows Filename pattern immediately but keeps its required
Filename prefix in Advanced limits. Changing only the visible basename from
gimpshop-{index}.{format} to portrait-{index}.{format} leaves the prefix unchanged.
createPendingAgentExportReview then refuses the declaration before snapshot.
parseAgentExportGrantDescriptorV1 requires an exact nonempty-prefix start,
exactly one {index} and {format}, and no other opening-brace token. The parser
also enforces safe strings and bounds; it does not normalize input. There is
no visible guidance describing the prefix or tokens. This is a source-supported
native-input path; no browser reproduction or execution is claimed.

The coordinator returns null for invalid declarations as well as missing
targets, unavailable previews and changed witnesses. prepare currently names
only document changes or unavailable previews. Count 9 and a changed pattern
are reachable refusals that contradict that cause attribution.

Suggested design: put one static, module-owned hint under Filename pattern
and connect it with aria-describedby using the component's existing id.
Explain the prefix in Advanced limits and the two once-only tokens. Preserve
the accessible field name and grid position; the hint adds intrinsic field
height and wraps. Static guidance avoids presenting an invalid empty or unsafe
prefix as a usable example. Make the null-result status say no review was
prepared and name the declaration and current document to check, without
asserting a particular cause. Record any deviation here.

Preserve frozen pending/prepared review declarations. Their exact values are
already displayed, approvals consume those values, and explicit Revise or
Discard retires them. Add no validation, automatic repair, parser change,
state, ref, effect, hook, resource, execution port or authority. Keep caught
errors, successful review/Download focus, transactions, release, History,
Undo, Stop, provider boundaries and fixed budgets unchanged.

## Ownership and deferred acceptance

Root owns the hint and null-result branch in AgentOutputWorkspace, their copy
in agentOutputWorkspaceCopy, changelog, this spec/index and PLAN. The component
is outside ADR 0068's large-file set. Keep the existing Filename pattern name,
route-effect markers/dependencies, callbacks and control readers compatible.
No new fixture is needed for this reversible copy/ARIA-only change.

At the authorized end inspect the associated native description, normal
keyboard order and narrow-container wrapping. Exercise changed-pattern refusal
before snapshot, matching changed-prefix success, missing/duplicate tokens,
invalid count, absent target, unavailable preview and changed witness. Check
truthful refusal copy and unchanged explicit approval/Download/release paths.
Run relevant Output Workspace/coordinator acceptance and npm run verify:quick,
then one npm run gate on the combined frozen tree under the qualified runtime
and unchanged budgets. All acceptance, typing and emitted fit remain unverified.
Report exact scope, independent source reviews and staged source fingerprint.

## Discovery retained for later selection

Independent product discovery identifies a middle pace whose accessible label
does not contain its exact visible Review plan phrase, and generic capability
action names that omit their card title. Independent correctness discovery
identifies missing focus handoffs in DeferredMilestoneReview's batch Undo
confirmation and repeated Keep/Undo names that omit their edit context. These
are separate source-supported candidates, not implemented or qualified here.
Reassess their exact production path and existing UX45/46 scope before choosing
a follow-up. No authority change or speculative review invalidation is admitted.

Adversarial source reassessment confirms UX45/46 changed RunRollbackControl
and RunCheckpointList, while DeferredMilestoneReview remains outside that
scope. Its confirmation focus and edit-action naming findings remain separate
candidates for a future bounded design.

## Local candidate and source review

The candidate adds two static strings to the existing sibling copy module.
Filename pattern retains its name, ref, value and grid position; its input
references a block span within the existing label through a useId-derived
description ID. The hint adds ordinary wrapping and intrinsic height, with
no new tab stop or focus action. The null-result branch reports an unprepared
review and what to check without diagnosing a particular cause.

The authoritative parser, frozen reviews, success/catch handling, callbacks,
route effects and resource/consent boundaries retain their existing behavior.
No state, ref, effect, hook, validation, module, port or authority is added.
Existing field-name and route-effect readers remain compatible; no reader
quotes the replaced null-result sentence. No new fixture is needed or added.

Independent GPT-6.1 Sol architecture, product and adversarial source reviews
of the actual diff are CLEAR. Each confirmed grammar, description binding,
reader compatibility and refusal honesty. No tests, checks, builds, browsers,
servers, smoke, installs or gates ran. The local commit bypasses
hooks under the owner's testing deferral. Native announcements, keyboard,
narrow wrapping/height, typing, acceptance and combined emitted fit remain
unverified. This candidate is unqualified.

Product, copy and changelog staged diff SHA-256:
22f46b940f177d9caa675cd6031eb661ff0c2034acbd6460d5047917ed067e84.

## Follow-up status (2026-09-30)

UX62 implements milestone batch Undo confirmation focus as a local candidate
with independent source clearance and seven unrun scenarios. It remains
unqualified. Milestone action names, capability action context and the Review
plan pace label remain separate candidates; this changes no naming decision.
