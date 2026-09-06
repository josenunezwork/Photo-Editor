# CC3 — Continuous Canvas Experience

Program: [Creative Continuity](north-star-creative-continuity.md). Its wave schedule, shared ownership and central release gate govern this spec.

Status: The continuous request/correction/Keep experience, keyboard and phone presentation are implemented and mounted. Actual first-result, repeated correction, Compare and Undo/Redo evidence is recorded in CC8; the frozen full-wave gate passed at `e1469779`. Final artifact evidence and delivery limits are recorded in the program closeout.

## READ FIRST and merge order

Read `AGENTS.md`, `PLAN.md`, `docs/agents/spec-authoring.md`, and `docs/agents/e2e-discipline.md`. Read the CC0 CC-A adjudication, CC1 shared-type contract, CC2 region/proof contract, and CC9 integration plan before implementation. Falsify the source claims below against the implementation base. Record discrepancies in this spec; never silently implement a disproven premise.

CC1 types merge first. CC0 CC-A must settle consent and action terminology before behavior depending on either is exposed. CC3-A and CC3-B can then run concurrently in separate worktrees against frozen contracts; CC3-B additionally requires CC2's region view/intent contract. Merge and verify those packets serially. CC3-C follows both. CC9 alone connects the verified package to existing hosts after the runtime dependencies are ready. Unreachable production UI must remain on an on-demand boundary or wait to land with CC9; it cannot increase boot/install cost merely because the integration is scheduled later.

## Why this lane exists

These are source observations, not measured user timings:

- `src/ui/automation/agentRun/run/AgentRunIntakeRegion.tsx:466` dispatches different operations from the same submit gesture; `:581` displays Prepare Exact Preview. `run/AgentRunStreamRegion.tsx:325–375` retains an explicit checkbox in ordinary local Ask. The first interaction spans capture, consent, and run presentation.
- `run/AgentRunDecisionRegion.tsx:812` omits free-text proposal feedback for local planning. `AgentRunWorkspace.tsx:5987` clears the reviewed segment on Revise. Correction cannot simply be assumed to be a continuous local conversation.
- `AgentRunWorkspace.tsx:9969` restricts Canvas Reply to local planning. `workspace/AgentWorkspaceShell.tsx:581–584` already has one effective sheet/peek owner; `:859–899` controls modal semantics and the peek host.
- `workspace/copy.ts:1093`, `:1120`, `:1706` distinguishes Keep as a post-commit verdict from Approve. CC3 cannot casually relabel pre-commit mutation as Keep.
- `PLAN.md` lists selection-mask resources as open work. Region presentation is not proof that the matching pixel resource exists.

## Goal and boundary

Deliver an inspectable presentation package for one photo: ask → first visual audition → correction bound to the displayed revision → approved final Keep flow. Support only CC1's admitted local tone operations, one accepted region, and its complementary preserved background. Achieve continuity as far as those contracts honestly permit; report unsupported branches explicitly.

The first usable image must not require a preliminary mask-setup workflow. A whole-photo request can receive a whole-photo audition. A regional request may show a clearly provisional candidate outline/audition only where CC2 permits zero-authority presentation; otherwise show the whole-photo baseline and request one in-context region acceptance. Never claim an unaccepted candidate is an executable region. Do not fabricate semantic understanding or promise preservation before CC2's actual proof passes.

## Constraints

1. CC3 owns presentation only: no direct editor-store mutations, canvas-port execution, capability minting, document capture, provider selection, or grant creation. Render runtime facts; emit typed user intents.
2. CC1 alone owns NEW `src/lib/automation/agent/creative/creativeSessionTypes.ts`. Request additions there; do not create a second domain state machine. CC2 owns region membership/resources, complement rules, and preservation proof.
3. CC9 alone owns edits to EXISTING `AgentRunWorkspace.tsx`, Intake/Stream/Decision regions, `CanvasView.tsx`, `CanvasActionsContext.tsx`, `AppShell.tsx`, workspace shell/peek hosting, and related integration wiring. Submit requested deltas in the report, never edit these files.
4. Retain the ordinary default path until the entire new route is verified. Before CC-A approval, expose required existing consent via CC9's existing review host; no auto-check, hidden consent, or assumed local authorization. Keep must not cross the current pre/post-commit distinction until CC-A explicitly resolves it.
5. No second permanent modal, settings dashboard, or safety-configuration panel. Reuse existing Canvas Reply comparison/peek ownership through CC9. Controls use theme tokens, shared primitives, copy modules, and at least 44px touch targets.
6. Every correction refers to an opaque displayed-audition binding supplied by CC1, including document/revision/frame/region identity as its contract requires. Submission from a stale binding is visibly rejected; never retarget it to whichever photo is current. Typed text survives rejection and cancellation where safe.
7. Cancel dismisses a provisional audition through the runtime's restore path. Stop requests termination of ongoing work and reports actual committed state; neither promises rollback. Keep remains pending until acknowledgment. Hover, focus, comparison, and region outline inspection cannot Keep or accept a region.
8. No new editor command IDs or parity-tier changes in this UI lane. Any needed execution capability returns to its runtime owner for explicit parity and ADR decisions.

## Suggested design — deviate with evidence

Use a controlled root receiving CC1's discriminated view state and a typed intent callback. Suggested view facts: current phase; request/correction draft; displayed binding; accepted region summary; comparison availability; permitted actions with disabled reasons; terminal result. Suggested intents: submit request, submit bound correction, request/accept/remove region, compare, cancel, stop, and the adjudicated acceptance action. Names are proposals for CC1, not permission to duplicate its vocabulary.

Before an audition, show one outcome input and the currently authorized next action. Under CC-A, submitting a correction against the exact displayed whole-photo audition can also be the explicit choice of its reference; do not add a redundant reference-confirmation step. Region coverage still receives its actual required review. During work, keep the photo visible and show one cancellable status. On success, replace setup copy with the result sentence and correction input beside the actual displayed photo. Two or three admitted correction suggestions may seed text; selection must not immediately mutate. Preserve previous draft and focus across pending states. After final acknowledgment, retain a clear result/Undo affordance supplied by the host and enable a newly bound next correction.

When the person marks or accepts one region after seeing the result, show an inline region summary and complementary preservation status. Display “Background preserved” only on a witnessed success; use pending/unverified language otherwise. No numeric mask settings or segmentation ceremony before the first image. An unavailable region operation offers whole-photo tone correction or existing editor handoff without silently applying globally.

## Three implementation packets and exact ownership

**CC3-A: composer and correction.** Own NEW files only under `src/ui/automation/agentRun/creative/`: `CreativeSessionExperience.tsx`, `CreativeSessionComposer.tsx`, `CreativeSessionCorrection.tsx`, `creativeSessionCopy.ts`, and corresponding `<module>.test.tsx`/`.test.ts` files. Build controlled presentational states, preserved drafts, bound correction dispatch, disabled explanations, and acknowledged-result behavior. Root accepts a region-actions slot so CC3-B never edits A's files. Expose a focus-registration prop so C never patches A's components. Dependencies: CC1; CC-A before final consent/action copy. Test fixtures may model states; label them fixtures, not an operational route.

**CC3-B: region actions.** Own NEW `creative/CreativeRegionActions.tsx`, `creative/creativeRegionCopy.ts`, and co-located tests. Render candidate, accepted, stale, unavailable, and preservation-proof states from CC2; emit explicit acceptance/removal requests bound to the displayed frame. No mask computation or proof inference. Dependency: CC1 and CC2 frozen contracts; independent of A via the slot contract. Present an accessible named-region summary and explicit canvas-marking entry intent; actual canvas overlay belongs to CC9/CC2.

**CC3-C: touch and accessibility.** Own NEW `creative/CreativeSessionAccessibleHost.tsx`, `creative/creativeSessionFocus.ts`, their tests, and `tests/e2e/creative-session.agent-run.browser.spec.ts`. Compose A and B; supply focus registration, region slot, deduplicated announcements, and mode-change intentions to CC9. No independent modal/focus trap or viewport-inset owner. Dependencies: verified A+B; live tests await CC9's real route. Defects in A/B go back to their owners; C does not alter their file sets.

## Acceptance and commands

Packet checks: `npx vitest run src/ui/automation/agentRun/creative --no-file-parallelism`; `npm run typecheck`; `npm run lint`; `npm run ui:contract:check`; `git diff --check`. Require zero new warnings. Verify stale-binding rejection, no double dispatch, Cancel versus Stop, retained draft, pending Keep, region acceptance, and preservation-copy truth with meaningful interaction tests.

After CC9 integration, run `npm run test:e2e:agent-run -- tests/e2e/creative-session.agent-run.browser.spec.ts` against real Chromium. Use actual UI gestures and real canvas state, not DOM-evaluated click substitutes. At desktop and 390px phone width: ask, obtain a real audition, type a correction, accept a region, compare, Keep, Undo. Also rotate/resize while auditioning, open the software keyboard where available, verify controls remain reachable and the photo visible, tab through every action, use Escape, interrupt work with Stop, and change document mid-correction. Neither peek transitions nor repeated taps may mint duplicate actions. Verify actual outside-region pixels/proof through CC2's established oracle; screenshot appearance alone is insufficient. Record unavailable physical-touch evidence separately from Chromium emulation.

The orchestrator/CC9 runs the central `npm run verify:full` gate once on quiet integrated source, plus affected artifact checks assigned by CC8. Full serial coverage replaces a redundant ordinary unit sweep. New and retained default routes must both pass; record all bundle budgets without changing fences.

## Report and deviations

Return changed paths, exact base/head, contracts consumed, commands/results, live gesture evidence, measured request-to-first-audition and correction-to-audition timings, action count before the first image, mobile focus/visibility evidence, preserved-background proof, bundle deltas, and remaining unsupported states. Do not claim whole-route completion from component tests. Orchestrator owns PLAN/CHANGELOG/spec indexing; request these updates in the handoff.

Use a dated block: `> **DEVIATION (implementation, YYYY-MM-DD):** assumed …; observed … [file:line]; built …; consequence …`. Explicitly report any unresolved CC-A decision, missing resource, or absent runtime port. Leave the established route usable rather than substituting unsafe behavior.

## Implementation handoff — 2026-09-06

> **DEVIATION (implementation, 2026-09-06):** The root explicitly accepted pre-commit **Keep** for this new route only. Existing `workspace/copy.ts` and existing hosts remain unchanged. CC3 renders this route-specific action; the host still owns accepted CC-A authority and exact publication.

> **DEVIATION (implementation, 2026-09-06):** One CC3 writer implemented the nonoverlapping A/B presentation packets serially in `/private/tmp/cc-experience`, based on `811cc8c4` plus canonical CC1 schema `787c869f`. Region and session copy share `creativeSessionCopy.ts`; no second region-domain schema or authority model was added. The host/focus-ref seam is delivered directly on `CreativeSessionExperience`; a second wrapper or modal is unnecessary. CC3-C real-browser/peek proof remains an integration gate, not component evidence.

### Delivered package and exact host contract

All production files are NEW under `src/ui/automation/agentRun/creative/`: `CreativeSessionExperience.tsx`, `CreativeSessionComposer.tsx`, `CreativeSessionCorrection.tsx`, `CreativeRegionActions.tsx`, `creativeSessionCopy.ts`; interaction tests live in `CreativeSessionExperience.test.tsx`. No production consumer was added, so this commit is unmounted and earns no shipped-feature claim.

Mount `CreativeSessionExperience` inside the existing workspace/peek owner. Required props are `view: CreativeSessionViewV1`, `draft: string`, `onDraftChange(text, binding: CreativeDraftBindingV1 | null)`, and `onIntent(intent: CreativePresentationIntentV1)`. Optional `composerRef` supplies existing host focus handoff; optional `fallback` supplies existing Agent Run/History navigation; optional `regionActions` replaces the default region slot. The component does not capture frames, mark pixels, execute, own insets, create dialogs, or create session grants.

The host stores the supplied draft binding at first keystroke; subsequent edits retain it. On successful initial preview, clear the submitted initial text to make room for correction, retaining it in session intent if appropriate. Do not rebind a correction to an arriving preview. A mismatch in any source/candidate/reference/sequence/region field disables correction submission and offers explicit Clear Draft. CC1 ratified one explicit region-acceptance update: a retained draft with a null region ID may acquire the newly accepted region only when source, candidate, reference, and intent sequence still match exactly. Non-null prior region IDs and new frames never auto-rebind.

All contextual intents carry the displayed inert binding; correction text carries its original draft binding. The host independently revalidates these fields and owns opaque frame/head handles. It supplies truthful action availability and phase transitions, including rejection acknowledgment, before another exclusive action. UI suppresses duplicate exclusive gestures while awaiting a changed view; compare, Cancel, and Stop remain host-admitted intents. Initial whole-photo audition requires no region UI. Regional Less/More and correction require accepted coverage. Keep is disabled during pending, failed, or unverifiable preservation, stale/recovery/stopped phases, and pending work. Success copy appears only after `phase: kept`.

One region acceptance step is required. If the reused canvas ring provides the explicit final reviewed acceptance, the host proceeds directly to `regionStatus: accepted`. If ring input only supplies candidate coverage, show `regionStatus: candidate` and make Use This Region the sole final acceptance. Do not present both acceptance steps.

### Verification boundary

Focused interaction tests cover initial mask-free request, stable composer/focus, exact draft binding, stale rejection/clearing, IME and keyboard submission, explicit region acceptance, repeated Less/More, return from cancelled region review, all three non-proven preservation states, exact Keep and delayed success, Compare versus authority, Escape Cancel/Stop, and uncertain recovery/fallback. `npm run typecheck` and focused ESLint pass. Final exact counts and commands are reported with the lane commit.

No full suite/build/browser command was run in this isolated UI packet. Real GPU preservation, atomic Undo/Redo, real pointer/touch/phone keyboard, peek transitions, bundle deltas after mounting, and first-audition/correction timings remain CC9/CC8 integration evidence. Root owns the eventual CHANGELOG/PLAN/maps updates; the new route must remain unclaimed until mounted and verified.

Final isolated checks: 15/15 focused component tests; `npm run typecheck`; `npx eslint src/ui/automation/agentRun/creative --max-warnings 0`; `npm run ui:contract:check` (8 rules); `git diff --check`. All passed. No existing source host changed.

### CC3-C host review preparation — 2026-09-06

Read-only review of the in-progress `/private/tmp/cc-host` mount found three integration items, sent to CC9: `AgentWorkspaceShell.tsx:70–77` only recognizes the old goal/primary-action selectors; the new composer now offers `[data-creative-session-composer="true"]` for the existing host's focus owner. The coordinator's ordinary unavailable actions must not default to `stale-candidate` when the actual prerequisite is an unaccepted region. Its draft Compare and first-audition Keep paths require explicit disposition before claims; these observations concern an unfinished host, not released regressions.

Once CC9 declares the route ready, CC3-C performs a read-only actual-browser review alongside CC8's independent automated scenarios: enter through the real Agent Run goal; wait for the first photo audition; type a correction before region acceptance; mark and accept once; verify text/focus retained; use Less/More then Keep; move keyboard focus through Compare/Cancel/Stop; cancel a mark and mark again; change source while typing and confirm retained stale draft. Repeat at desktop and 390px portrait, resize during audition, and inspect the single effective peek owner and reachable controls. Check the size-limit fallback on a photo above 3,000,000 pixels, without automatic resizing or source mutation. Collect screenshots and actual observed focus/viewport behavior only from the mounted route. Software-keyboard and physical-touch evidence remain unavailable unless exercised on a supporting device; Chromium touch emulation is reported separately. No duplicate CC8 journey spec or fake runtime is added for this review.

> **DEVIATION (implementation, 2026-09-06):** Accepted decision `2652c677` limits the entire first Creative Session to 3,000,000 pixels. Canonical CC1 `a83ec45a` adds `photo-too-large`; CC3 maps it to “Creative Session supports photos up to 3 megapixels. Continue with this photo in Agent Run or the editor.” Generic `capacity-refused` retains its separate temporary-capacity explanation. No internal allocation terminology appears in this product copy. The refusal appears once, retains the draft/fallback, and adds no resize action. Focused checks after this follow-up: 16/16 component tests, typecheck, zero-warning focused ESLint, and diff check pass. CC3-C actual browser review still awaits CC9's ready notification.

### CC3-C actual phone failure repair — 2026-09-06

CC8's real 375/390px route reached accepted region and proven correction, but Keep remained below the visible peek surface. The inspected 375px screenshot is `/private/tmp/cc-execution/cc8-phone-203cde50/cc-first-correction.agent--b9f73-n-and-Keep-remain-reachable-chromium-agent-run/test-failed-1.png`: the panel starts at y421 and its unbounded composer/region content pushes Keep beyond y812. The source was integrated at `fc196957` for this isolated repair; all existing hosts remain CC9-owned.

`CreativeSessionExperience` now accepts `compact?: boolean` and `regionDrawing?: boolean`. In compact mode its bounded flex column contains an independently scrolling body and a non-scrolling 44px action footer with safe-area padding. Keep/Cancel and Mark/Use This Region remain outside the scroll body. Pending region marking or candidate review hides the body without unmounting the same composer; the host still owns canvas focus and viewport fitting. CC9 must pass compact for peek and let the existing peek host shrink/contain overflow; the CC3 package never creates another viewport or modal owner.

`onIntent` now returns `void | Promise<unknown>`. A settled returned promise acknowledges handling (including false/refused/cancelled results) and releases only its exact current exclusive dispatch latch. A late acknowledgment cannot unlock a newer action. Void hosts retain their existing changed-view acknowledgment contract. This is presentation acknowledgment only; no returned value grants mutation authority.

Isolated repair evidence: 20/20 component interaction tests and zero-warning focused ESLint pass, including same-frame false acknowledgment, stale acknowledgment, cancelled ring retry, preserved composer DOM/draft, and action placement outside the scroll body. Full typecheck at this integration baseline reports only two inherited readonly `binding` assignments in `regions/regionalCompositionProof.test.ts:54–55`; CC3 does not edit that owned CC2 test. CC8's 375/390 actual center-hit and screenshot rerun follows CC9 wrapper/prop wiring; no phone completion is claimed from jsdom.

### CC3-C mounted phone evidence — 2026-09-06

CC9 mounted `c99db302` with its `ccdb91b5` wrapper/Promise-return change. CC8's actual Chromium touch journeys passed at **375×812 (12.5s)** and **390×812 (9.1s)**, followed by a passing strict-stale case. Durable artifacts are under `/private/tmp/cc-execution/cc8-phone-compact-c99-ccdb/`; the 375px case uses directory `cc-first-correction.agent--b9f73-n-and-Keep-remain-reachable-chromium-agent-run`, and 390px uses `cc-first-correction.agent--f8383-n-and-Keep-remain-reachable-chromium-agent-run`.

CC3 independently inspected `cc-375px-keep-actionable.png`, `cc-390px-kept-composer-focused.png`, and both focus JSON files. After actual ring drawing/acceptance and a proven regional correction, the real Keep center hit was unobstructed and its tap produced exactly one Undo entry with two layers and no global selection. Keep occupies the visible bottom footer instead of falling below the 812px viewport. After Keep, the test explicitly tapped the same exposed correction control, typed a new draft, and proved the document stayed unchanged: focus is reacquired deliberately, not evidence of automatic focus transfer. Both focus records report `focused: true`, textarea height 64px, and document width exactly matching viewport width (375/390), with no horizontal overflow.

This establishes the mounted phone actionability repair. It is not physical-device software-keyboard proof or a broad phone-polish claim. The 384×240 fixture is currently fitted quite small (about 104×65 at 375px); CC3 and CC8 independently reported possible double-inset fitting to the host owner. Portal-mode caret/automatic focus transfer and physical keyboard/device behavior remain separately reportable evidence; no hidden assertion substitutes for them.

### Proof-kind presentation correction — 2026-09-06

CC8's actual reference journey exposed an overclaim: a checked whole-photo example displayed the regional background/soft-edge promise, and the same generic status would misdescribe two-region Light Balance. Canonical CC1 `79f2e7c8` adds required `view.proofKind`: `whole-photo-exact`, `preserve-complement`, `two-region-composition`, or null. CC9 alone maps actual evidence into that field.

CC3 now renders verification separately from region setup. Whole-photo evidence says “Whole-photo preview checked against the proposed edit.” Two-region evidence says “Both region treatments and their blend were checked. Either region may change.” Only `preserve-complement` carries the background-preservation/soft-edge statement. Pending and failed/unverifiable labels also use the matching kind; generic refusal messages no longer promise background preservation. Null kind makes no verification claim from a status alone. The accepted-region description for a two-region preview names its separate treatments rather than claiming only the inside can change. Execution/Keep authority and its existing gates are unchanged.

Universal browser signals are `data-creative-proof-kind` and `data-creative-proof-status`. The legacy `data-preservation` signal is retained only for actual `preserve-complement` evidence; CC8 was notified to use the universal signals for whole-photo/reference and two-region checks. Focused evidence: 25/25 component tests, zero-warning focused ESLint, clean diff check. Integrated typecheck awaits CC9's required `proofKind` mapping and the sibling planner fixture's newly required `lightBalance` field; there are no CC3 type errors. No existing host/coordinator files were edited by CC3.

Additional phone evidence received from CC8: actual Tab from the tapped post-Keep input to Show Correction, then Shift+Tab back to the same input, passed at both 375/390px with draft and document unchanged (13.0s/9.2s; test commit `9c80c7e5`). Durable artifacts: `/private/tmp/cc-execution/cc8-phone-keyboard-c99-ccdb`. This verifies browser keyboard focus traversal after deliberate input tapping, not automatic focus transfer or a physical mobile software keyboard.
