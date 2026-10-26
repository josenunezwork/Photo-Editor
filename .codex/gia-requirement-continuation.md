# GIA — Requirement Continuation and Refined Task Workspace

## READ FIRST

Read `AGENTS.md`, `PLAN.md`, `docs/agents/spec-authoring.md`,
`docs/agents/automation-contracts.md`, `docs/agents/bundle-audit.md` and
`docs/agents/e2e-discipline.md`. This follows the qualified
[steerable assignment](gia-steerable-assignment.md). Shared contracts land first;
implementation lanes start from that exact commit in separate clean worktrees.

## Request, baseline and provenance

The owner requests another round of better autonomy and a cooler, modern, tasteful UX.
The established workflow is Fable planning followed by Codex implementation. Baseline is
`9f54d438e13f4d62c27de5e608ef8e46109169a3` on local main; tracked files are clean and
untracked `.artifacts/` is preserved. Integration is `codex/image-autonomy-refinement` in
`/Users/josenunez/.codex/worktrees/general-image-agent/Photo Editor`. Root alone writes
that checkout. Reused lane worktrees start new branches without resetting prior branches.

Fable consultation completed through Claude Code 2.1.258, model `claude-fable-5-1`, with
Read/Glob/Grep only, plan permission mode, an empty strict MCP configuration, no Chrome,
no persistent session and no slash commands. Receipt: 97 turns, 1,015,090 ms, success;
reported USD 9.58558475 is a list-basis estimate, not an invoice. The prompt, returned plan
and receipt are retained in `.artifacts/retained/general-image-autonomy-20261025/fable/`
in the primary checkout. Codex independently falsifies the proposed design below.

Source evidence: every critic accept ends the current task despite the critic allowing
partial progress; zero-change candidates consume review before Keep refuses them;
`lastCandidate` supplies rejected attempts as the next working reference; `lastProgram`
is independent of the candidate actually kept. Candidate currentness, source binding,
protected-pixel checks, fixed budgets and explicit Keep already exist and remain binding.

Settled browser baseline: initial setup at 1280 × 800, 390 × 844 and 720 × 400 is retained
under the same artifact directory's `baseline-ui/`. Fonts and finite animations settle
naturally; errors are empty. At 720 × 400 the body is 134 px high. The focused goal partly
underlaps the action bar initially, but ordinary scroll reveal recovers it; this is not
proof of permanently inaccessible content. The default narrow comparison stacks Source
above Candidate. Setup and completion use many equally weighted nested bordered cards.

## Accepted clarifications to Fable — 2026-10-25

> **DEVIATION (implementation, 2026-10-25):** Fable describes reopening previously kept
> requirements as a bug and proposes preserving them unless a critic explicitly reports
> regression. That would turn missing evidence into current proof. Current satisfaction
> remains attributable only to the displayed fresh accepted whole candidate, with omitted
> or contradictory requirements open. `view.steps` retains immutable historical receipts;
> claims from different images are never combined. Existing compound proofs must not be
> weakened to count req-1 as currently met when a later critic attributes only req-2.

> **DEVIATION (implementation, 2026-10-25):** All new planner attempt feedback, including
> browser counts, no-change/equality findings and result-dependent streaks, requires the
> existing visual-evidence opt-in. The complete local ledger is browser-only. With sharing
> off, a zero-change candidate ends locally without critic or another planner request;
> private findings are not sent as a retry instruction. Same-provider code resend and the
> previously admitted fixed operational diagnostics remain unchanged.

> **DEVIATION (implementation, 2026-10-25):** Generic Continue after `failed` is excluded.
> A missing notice does not prove a failure is independent of native publication or stale
> source evidence. Existing published/stopped/expired continuation admission remains.

> **DEVIATION (implementation, 2026-10-25):** Narrow review defaults to a single shared
> image frame with Swipe, rather than forcing two tiny images side by side. Comparison
> modes remain accessible. Pace uses a compact labeled selector plus its selected meaning,
> not three permanent rows. Layout targets are measured, not inferred from class names.

## Goal and non-goals

Finish more of a compound request inside one bounded task while retaining a recoverable
accepted result. Make the outcome, image and next action easy to see. Fit the existing
785 kB agentic on-demand cap or report the measured shortfall and scoped reductions.
No new provider, runtime, protocol, OCI image, dependency, export, native publication,
Cloud or filesystem authority. No automatic Keep or automatic new task. No live canary,
credential repair, push or deployment. ADR 0094 stays reserved.

## Runtime contract

1. Add opt-in `until-complete` pace, labeled **All requirements**. Default remains
   `until-accepted` (**First accepted candidate**); `each-candidate` (**Each candidate**)
   preserves its hold-before-critic behavior. Pace can be chosen before Start and changed
   during the task without changing any limit or sharing choice.
2. A retained accepted candidate (the incumbent) is current only when hard checks pass,
   review is accepted at the current intent revision, and no direction is pending. First
   acceptance establishes it. Later acceptance replaces it only when its explicit met set
   strictly contains the incumbent's set. Nonzero changed pixels are required. Equal/incomparable coverage does not establish
   superiority. All accepted alternatives remain selectable while retained. Full coverage
   can finish the task; empty/unknown attribution cannot imply completion.
3. Original captured source remains the native/mask proof basis. Planner previews,
   close-ups of `previous-candidate`, and local experiment working reference consistently
   use the same incumbent when current, otherwise the latest admitted candidate. Reference
   bytes never silently replace source. Changing intent clears incumbent authority.
4. Retain at most six full candidates. Evict the oldest non-incumbent when necessary;
   method associations are pruned with candidates. No hidden seventh retained buffer.
   Restore incumbent selection and its own requirement evidence after a rejected/revised
   attempt and terminal partial/unsupported/ready outcome. A manually selected alternative
   always displays its own evidence, never the incumbent's claims.
5. Under All requirements, partial acceptance returns to the normal before-planner boundary
   in the same task. Hold, Stop, intent revision, deadline, model and experiment limits,
   image reservation rules and independent critic requests remain unchanged. Exhaustion
   leaves the incumbent available for explicit Keep within the existing deadline.
6. `canProceed` is browser-only controller-derived eligibility. `proceed()` rechecks it and
   claims running synchronously before awaiting: ready/partial, live input/abort, current
   incumbent, open requirements, remaining model/work capacity, original deadline, no
   running/Keep/transition/hold/pending direction/publication uncertainty/disposal. It never
   advances intent, captures, retires, resets counters, renews a grant or changes assets.
7. Reject hard-valid zero-change candidates locally before critic. Under shared evidence,
   feed a bounded factual reason to planner; with sharing off end locally as described
   above. Exact repeats of revised/rejected candidates skip critic only at the same source, requirement-ledger shape
   and intent revision; equality is full admitted RGBA equality after equal measurements.
   Changed intent requires fresh review. Never retry an uncertain image-service call.
8. Local attempt records contain bounded sequence/time, operation kind, requirement ids,
   outcome, candidate/repeat ids, optional measured counts, verdict and note. Keep at most
   16 records and 240 note characters. Shared planner projection contains at most eight
   lines/2,400 characters within the existing total 16,000-character feedback limit, no
   timestamps, receipts, hold/revision state or authority keys. Critic receives no ledger,
   prior verdicts, program or report. Experiment/image-edit wire payloads are unchanged.
9. Retain generated-method provenance per candidate. On successful Keep, continuation's
   prior program belongs to that selected candidate; an image-service result has none.
   Failed later experiments cannot replace the kept method. New assignment clears it.
10. Historical Keep receipts remain immutable. Current requirements are recalculated for
    each displayed candidate; subsequent Keep records only that candidate's actual claims.
    A finish claim or aggregate attempt count never supplies semantic completion evidence.

## View and component contracts

`types.ts` adds the pace, attempt type/limits, incumbent id, attempt records, no-progress
streak and canProceed to the view, plus proceed to the controller. New activity events:
no-change, repeat, incumbent, proceed. They are not worker wire fields.
`SetupProps` adds pace/onPaceChange; `ActionBarProps` adds onProceed; `LedgerProps` adds
incumbentCandidateId. Initial compatibility stubs have no execution behavior.

Shared visual grammar: quiet dark background, one strong result frame, hairline section
separators, text hierarchy and restrained accent on active selection/primary action.
Notices retain state frames. State hues never color sentence text. All controls retain
44 px minimum targets, visible focus, wrapped accessible names and keyboard operation.
No new tokens, libraries, broad shell redesign or decorative gradient/glow. One semantic
live region; ticking time stays outside it. Empty/held/error/finished states are deliberate.

Setup leads with desired result, then connection/assets/sharing as flat numbered sections;
existing explicit payload/cost disclosure stays legible. Run content leads with outcome
and candidate, then compact progress, requirements and quiet historical receipts. The
selected pace and remaining budget stay inspectable. Attempts/activity use disclosures.
Ask's task-mode header compacts without removing View Photo, editor-panel escape or Close.
Persistent actions use a wrapping compact form; same-task Keep Going uses canProceed and
is separate from Continue Assignment, which creates a new bounded task.

The candidate strip is a compact thumbnail sequence with current review status. The main
comparison uses one shared coordinate frame, Swipe by default, and all existing modes plus
full-resolution inspection. No source/candidate distortion or unequal registration.
At 720 × 400 aim for a body at least 160 px high with held controls visible and unobscured;
measure the actual tradeoff if this cannot coexist with accessible controls. At 390 × 844
the candidate must be visible without first scrolling past a large source-only image.

## Ownership and integration

Each writer owns one clean worktree and exact paths. No child fan-out. Root owns this spec,
index, ADRs, PLAN, changelog, manual, glossary, shared contract integration and final proof.

| Lane | Sole-owned implementation files |
| --- | --- |
| Contract | types, workspace props, minimal compile stubs/copy seeds/fixture defaults; lands first |
| Runtime | generalImageTaskController.ts and its controller/steering unit tests |
| Compare | GeneralImageCompareView, LocalImageReview, their copy and tests |
| Setup | GeneralImageSetup, GeneralImageProgress, generalImageSetupCopy and tests |
| Actions | GeneralImageActionBar, generalImageActionCopy and test |
| Panel | GeneralImageTaskPanel, GeneralImagePreviewImage, generalImageCopy and panel tests |
| Ledger | GeneralImageAssignmentLedger, GeneralImageActivityTimeline, generalImageLedgerCopy and tests |
| Host | AskHeader and its test only |
| Proof | built-agentic General Image browser spec; provider planner sentence/test; focused qualifier assertions |

Lanes may not edit shared docs or siblings' files. Root integrates serially and resolves
cross-component compatibility. Every report contains SHA, exact files, tests and remaining
risks. Root checks claims and uses independent runtime/privacy and UX reviewers after merge.

## Acceptance

Node 24 with own node_modules in each checkout; no symlinked dependency directories. Every
commit runs `npm run verify:quick` and relevant focused tests. No parallel browser suites.

- Same task/deadline: two attributed acceptances, one whole result covering all requirements,
  original source and exact incumbent reference, no autoKeep; default pace unchanged.
- Regressing/incomparable candidate does not replace incumbent or union claims. Six-slot
  retention and method provenance verified, including older selected and image-service Keep.
- Proceed double-submit, Keep/running/pending direction/deadline/Stop/held/dispose fences;
  no counter/grant reset and no new capture. Hold at continuation boundary spends no call.
- No-op and exact-repeat skip critic; changed intent forces fresh review. Off-sharing local
  findings/ledger/measurements never reach planner. Notes/feedback/records bounded; actual
  outbound critic, experiment and image-edit payloads exclude local ledger state.
- Native explicit Keep, Undo/Redo, protected pixels and source-currentness remain covered.
- Browser uses actual intake and controls; assert semantic state plus requests and pixels,
  not merely mocked component snapshots. Retain setup/active/held/ready/published screenshots
  at relevant desktop/phone/short viewports after fonts and finite animations settle.
- Independent review and targeted negative controls/mutations test the load-bearing branches.
- Frozen combined tree: `npm install && npm run gate` once, including unit, build, both
  Playwright suites, automation, artifacts, docs, UI census and budget checks; built-agentic
  General Image arm, both artifact privacy inspections, existing real OCI mock, dev boot.
  Avoid repeating a complete passing gate without a material source change.
- Official budget check uses 1 kB = 1000 bytes: agentic Agent <=785 kB; standalone/hosted
  Agent <=735 kB, non-Agent <=510/511 kB and every entry/boot/precache/shape fence unchanged.
  Baseline agentic Agent is 782,321 bytes. Measure combined output and attribution; estimates
  are not qualification. No budget relocation or limit change.

Live-model quality remains unqualified. All tests in this round use local/deterministic
providers; the earlier owner-deferred canary stays deferred.

## Status

Implementation and combined qualification are complete. The round is ready for local landing.


## Integration findings and falsification — 2026-10-25

Independent review and eleven continuation-boundary tests exercise strict coverage,
incomparable candidates, retention, method provenance, deadline/Stop/single-flight admission,
changed intent and changed ledgers, independent local/image capacity and outbound privacy.
Review found and implementation corrected selected-alternative evidence leaking into Proceed,
a dangling selection after seventh-slot hard failure, false image capacity after eight calls,
and critic failure leaving a recoverable incumbent unavailable for further work.

Six targeted mutations cover continuation, strict promotion, zero-change review bypass,
incumbent retention, incumbent evidence restoration and planner-feedback sharing. The initial
sharing-gate mutation survived: the test stopped before a subsequent planner request. An
independent explicit-correction retry test closes that gap; the final 89-test baseline passes
and removing the sharing gate fails that test. Original survival evidence is retained.

> **DEVIATION (implementation, 2026-10-25):** The prior browser and OCI fixtures repeatedly
> supplied identical pixels after a critic requested revision. This no longer reaches the
> critic because exact-repeat rejection is intended behavior. Repair fixtures now need a
> genuinely distinct first result followed by the original exact final oracle. Updating the
> fixture must preserve malformed-response repair and rejection evidence, not skip them.

The first combined browser pass exposed a real short-window body-height defect. Compact
wrapping action controls preserve 44 px targets and a useful direction input. Follow-up
browser evidence passes held geometry at desktop, phone and 720 × 400. Setup now places
explicit photo capture immediately after the goal. Settled setup body heights are 528,
680 and 236 px at 1280 × 800, 390 × 844 and 720 × 400 respectively, compared with baseline
410, 534 and 134 px. Goal and source controls no longer overlap the action bar.

The first official combined agentic budget measured 785.89 kB against the unchanged 785 kB
fence. Removing 58 unused presentation-copy members reduces the final output to 784,674
bytes, 326 bytes below the cap. No routing, dependency, runtime guard or budget changes are included.


## Qualified requirement-continuation milestone — 2026-10-25

This round lets one bounded General Image Task make further progress on a compound request without making publication automatic. **All requirements** is an opt-in pace: after a partial accepted result, the task returns to its existing before-planner boundary and may make another bounded attempt within the original deadline, capacity, sharing choices, worker grant, and image-service allowance. **First accepted candidate** remains the default, and **Each candidate** retains its existing held review behavior.

Current completion comes from one current accepted candidate, never a union of claims across images. The controller retains that candidate as the incumbent only when hard checks, current-intent review, and no queued direction remain true. A later result replaces it only when it strictly expands the attributed requirement set and has nonzero measured changes. Equal, incomparable, zero-change, rejected, or stale alternatives remain inspectable but cannot displace current evidence. Retention stays bounded to six candidates, preserves the incumbent through eviction and recovery, restores its requirement evidence after an unsuccessful attempt, and keeps generated-method provenance with the selected candidate used for a later Keep. An image-service candidate has no generated method; a later failed experiment cannot replace a kept method.

Attempt records provide a compact local history. Under visual-evidence sharing, a bounded factual projection can inform the next planner request. With sharing off, local no-change, measurement, and ledger findings stay in the browser and do not become a planner retry instruction; critic, experiment, and image-edit payloads remain free of this state. The worker protocol, OCI image, native publication authority, capture flow, provider choice, and cost rules do not change.

The task workspace now puts the outcome and current candidate first, uses one shared Swipe comparison frame on narrow screens, keeps comparison modes and native inspection available, exposes a compact pace selector and budget, and moves attempts/activity behind disclosures. Setup places the desired result first and flatly groups photo/assets and sharing. Persistent actions wrap while preserving 44 px controls, visible focus, and explicit Keep Going versus new-task Continue actions.

Fable 5.1 was consulted through Claude Code 2.1.258 as `claude-fable-5-1`, read-only plan mode with Read, Glob, and Grep under an empty strict MCP configuration. The retained receipt records 97 turns, 1,015,090 ms, and a USD 9.58558475 list-basis estimate, not an invoice. Codex implemented the accepted scope through isolated contract, runtime, comparison, setup, action, panel, ledger, host, and proof lanes, then incorporated independent runtime/privacy and UX review. The accepted clarifications in this specification control where Fable's proposal would have treated historical receipts as current proof, shared local findings without visual-evidence consent, continued a failed task generically, or forced narrow side-by-side comparison.

### Evidence and recovery record

- **Runtime, privacy, and mutation review:** the initial six continuation mutations covered the continuation boundary, strict incumbent promotion, zero-change local rejection, incumbent pinning, incumbent-evidence restoration, and planner-feedback sharing. Five were killed; the sharing-gate mutation initially survived because the focused test stopped before a later planner request. A new explicit-correction retry test closed that gap: removing the sharing gate then produced one failure and 88 passes in the 89-test focused baseline. The harness restored its temporary source after every mutation. The receipt intentionally identifies the earlier source revisions and must not be represented as full final-source coverage.
- **Independent review corrections:** the integrated controller prevents a selected alternate from lending evidence to Keep Going, removes a dangling selection after seventh-slot hard failure, accounts for failed local and image-service capacity, and keeps a recoverable incumbent available after critic failure. These are implementation fixes, not claims that a model completed an image request.
- **Actual OCI mock qualification:** the first final fixture run correctly exposed an outdated expectation (`partial` observed where the fixture expected `ready`). The fixture was corrected to send a genuinely distinct revision candidate while preserving rejection and malformed-response repair evidence. The final run at source `0827c9f41fe830c4bb45dec33be952f9b9c58673` passed in 7,274 ms: six single fixtures and both compound steps passed their oracles with zero protected-pixel errors; the compound task published two native-admission steps, and the mechanical stop control ended stopped. The labeled namespace was empty before and after cleanup, the dedicated profile stopped, its socket absent, and Docker context stayed `default`. The OCI canvas stub proves controller publication admission only; browser/GPU/history proof remains separate.
- **Agentic bundle budget:** final measured Agent Run on-demand output is 784,674 bytes against the fixed 785,000-byte cap, a 326-byte headroom. The prior baseline was 782,321 bytes. This followed removal of dead presentation copy; no routing, dependency, runtime guard, or budget limit was changed.
- **Measured workspace geometry:** settled setup-body height increased from 410 to 528 px at 1280 × 800, 534 to 680 px at 390 × 844, and 134 to 236 px at 720 × 400. In the retained captures, the goal and 44 px Start action are visible and hit-test as themselves; the 720 × 400 body is 236 px with a 73 px persistent action bar. These captures support the specified setup geometry, not the final behavioral browser proof.
- **Final built-agentic browser proof:** `0bae4149db7fed0cd9edf221578bd7017206c99f`, `npm exec playwright test -- --config=playwright.agentic.config.ts tests/e2e/general-image.agent-run.agentic.browser.spec.ts`: 12 passed in 43.3 seconds, with native Keep/Undo/Redo, same-task continuation and independent review, retained under `browser-final/` with `gia-autonomy-browser-qualified-final.log`.
- **Frozen combined Node 24 gate:** `npm install && npm run gate` is GREEN at `0bae4149d` under Node 24.19.0 in 17m25s: 1,623 unit files, 20,787 passed and 32 existing skips; 212 editor browser cases; 282 Agent Run browser cases; all five UI-census contexts; build, contracts, automation and bundle/shape/precache/WASM gates. Log: `gia-autonomy-gate-final.log`. The dedicated 12-case agentic arm brings browser coverage to 506 cases across separate suites.
- **Artifact privacy inspections and loopback dev boot:** both standalone and agentic inspections pass at the frozen source. Loopback development port 5317 returned HTTP 200, New Document created a 1600 × 1000 document, and the browser reported no page or console errors. The temporary server stopped and its port was free.

The implementation and OCI/bundle receipt use `0827c9f41`; only the browser proof changes between that revision and frozen `0bae4149d`. Later closeout edits are documentation only. Retained logs and `qualification.json` live under `.artifacts/retained/general-image-autonomy-20261025/` in the primary checkout. Final setup screenshots were refreshed at `0bae4149d`; all three geometry measurements are unchanged and no browser errors were observed.

The owner-deferred live canary remains deferred. Deterministic browser, OCI, and local-provider evidence establishes bounded mechanics, containment, and review/UI behavior; it does not establish paid-provider quality, actual provider cost, or success on arbitrary visual tasks. No push, deployment, credential repair, cross-platform worker qualification, collection/batch processing, reusable method library, native layered composition, or GIA4 collection/reuse/delivery work is included.
