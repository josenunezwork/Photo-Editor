# UX67 — Procedure Reuse Feedback

Read AGENTS.md, PLAN.md and UX66 first. Start from clean local aeb38f66
in the attached agent-engine-ux worktree. Root is the sole writer; independent
GPT-6.1 Sol architecture, product and adversarial specialists are read-only.
The owner says not to test until the end. Defer all tests, quick/type/lint/docs
checks, builds, browsers, servers, smoke, installs and gates. Keep qualified
published main b2ddd3c1 unchanged. This is a local, unqualified candidate.

## Source evidence and goal

The terminal AgentRunDecisionRegion mounts SaveRunAsProcedure after deferred
results settle. At baseline aeb38f66, copyProcedure in SaveRunAsProcedure.tsx
awaits native clipboard work, then writes success/failure unconditionally.
Download remains enabled
during Copy and writes immediately to the same polite status paragraph. A slow
Copy can therefore replace the acknowledgment of a later Download. Save,
name edits and Review share that feedback area too. This is source evidence,
not a reproduced timing or announcement claim.

Keep the existing shared status with the latest admitted human action. A late
clipboard or storage completion may report only while it still owns feedback.
Keep real operations, factual saved-skill state and busy release independent
from that presentation rule. Add no visible control, copy or focus movement.

## Suggested design and constraints

Use one local latest-feedback ref with a fresh identity for each admitted
Copy, Download, Save or Review. Name edits, recording reset and unmount retire
it. Keep all existing hooks in relative order. A small publisher checks mounted
state, exact owner identity and the captured recording key. Record justified
design deviations here.

1. Claim and clear feedback after the existing action admission guards. Save
   claims before name validation; an admitted invalid attempt must retire an
   older acknowledgment but still refuse storage. Busy/ineligible returns
   remain inert. Blur validation keeps its separate nameError alert.
2. Fence only asynchronous status publication. Preserve the clipboard call,
   canonical JSON, Blob/MIME/fixed filename, admitted hydrate/saveNextSkill
   operation, storage payload and existing local-failure copy.
3. Preserve Save's existing mounted/recording/name result fences and factual
   savedSkill/name updates. A newer Copy or Download must not hide a valid
   persisted skill or its separate Review affordance.
4. Copy stays busy until its actual clipboard request settles, even after a
   recording change in the mounted owner. Its busy release checks mounting,
   not feedback ownership. Save's finally retains its existing operation-key
   guard and ignores feedback ownership. Do not add an execution mutex or
   broaden the current Save recording-reset behavior.
5. Review claims/clears feedback before its current synchronous dispatch.
   Preserve exact one-use handoff, digest/assignment data, refusal and workspace
   callback ordering. Selecting Review creates no new authority.
6. Recording reset preserves both current effect dependencies and all existing
   field/state resets. Cleanup permanently retires feedback ownership. This
   slice does not add cross-owner clipboard serialization or protection for
   repeatedly invoking a captured Copy handler before React commits.
7. Preserve eligibility, native disabled rules, status role/live politeness,
   terminal membership, Undo/Stop/provider/consent/resource boundaries and fixed
   bundle budgets. Add no dependency, runtime entry, store or persistence schema.

## Ownership and reader inventory

Root owns SaveRunAsProcedure.tsx, its existing fixture, CHANGELOG.md, this
spec/index, UX66's follow-up note and the appended PLAN entry. No other writer
or source move is authorized. The component is outside ADR 0068's seven large
files. Existing actions, copy and feedback role remain compatible with current
readers: the component fixture, DecisionRegion membership, StepsPauseWorkspace
identity and stepsFromThePrompt, and the colocation/legible-run browser suites.
Source review found no reader that pins the old feedback implementation.

## Prepared and deferred acceptance

Prepare meaningful held-operation cases in the existing fixture without running
them. Type the existing clipboard mock as Promise<void>. Cover Copy resolve and
reject after Download, exact admitted JSON/file requests, Copy staying locked
until settlement and fresh Copy afterward. Cover name/reset retirement, Copy
versus Save, and real held Save versus newer portable actions. Prove durable
storage, factual Ready to review and busy release despite superseded Save
feedback. Preserve separate successful/refused Review and exact one-use handoff.
Unmount and native lifecycle acceptance remain necessary even where source-only
review cannot demonstrate them.

At the authorized end, run the focused component acceptance and relevant
membership/identity/workspace/procedure/browser readers, then npm run
verify:quick and one npm run gate on the combined frozen tree under the
qualified runtime. Inspect real clipboard settlement, polite announcements,
repeated native gestures, recording/lifecycle retirement, real local storage,
Steps handoff/focus and fixed emitted fit. UX42's qualified Agent Run budget
had only 0.29 kB gzip headroom; current fit is unknown and limits stay fixed.
Record actual commands/results, independent actual-diff source review, files
changed and a staged product/changelog fingerprint. Do not claim qualification
from source clearance or prepared fixtures. Local commits bypass hooks under
the owner's testing deferral; main stays unchanged until the end gate passes.

## Local candidate and source review

The component adds one unconditional ref, a fresh-action claim and a guarded
feedback publisher. Copy and every asynchronous Save status branch use the
publisher. Download and Review claim before their existing synchronous work;
name edits, the current recording-reset effect and cleanup retire ownership.
Created/existing Save facts remain behind the original mounted/recording/name
fence. The clipboard/storage/file operations and their busy release retain the
specified independent settlement behavior. No new action, copy, public API,
dependency, provider path, persistence schema or execution authority is added.

Twelve held-operation cases are prepared in the existing fixture. They include
both late Copy outcomes after exact Download, valid/reserved name edits, same
and changed canonical recordings, real durable Save despite newer Copy or
Download, late storage rejection, older Copy versus completed Save, and both
claimed/refused Review outcomes with real consumption and replay refusal.
The storage rejection row enters the actual database method and throws after
its hold; successful rows call the original persistence implementation.
No prepared case ran. Existing fixture assertions remain, with the clipboard
mock explicitly typed and the ledger helper accepting a defaulted opacity.

Independent GPT-6.1 Sol architecture, product and adversarial actual-diff
source reviews are CLEAR. Root strengthened the same/changed recorder witness
and added the late storage rejection row following review. The adversarial
final-delta source review is CLEAR. No product correction was needed.

No tests, checks, builds, browsers, servers, smoke, installs or gates ran.
Typing and all fixture acceptance remain unverified. Source retirement keeps
the existing passive-effect timing and native admission; it establishes no
atomic render retirement, captured-handler or cross-owner serialization.
Unmount/StrictMode, real clipboard permissions/fallback, announcements, browser
Steps focus and combined emitted fit still require the authorized end round.
All resumed UX43–67 candidates remain local and unqualified. Qualified main
stays unchanged. The local commit bypasses hooks under the owner's deferral.

Product and changelog staged diff SHA-256:
651033779ebf7f9b635976f1b0f6445226234b02f9304aaa6ba72a0b8f8959ff.

## Follow-up selected

UX68 selects independent native-recovery discovery: current Working status
still inherits an alert role from the previous failed step. Its separate local
candidate aligns the role with the panel's existing current failed predicate.
UX67's feedback scope stays unchanged. All resumed qualification remains
deferred; source review and prepared acceptance are recorded in UX68.
