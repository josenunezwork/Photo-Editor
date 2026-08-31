# IMP31 — The detail pass

Everything here is **measured**, not suspected. Each item cites how it was found. Items discovered
by the IMP30 lanes were deliberately left unfixed because they crossed a lane's ownership boundary;
they are not new work, they are deferred work coming due.

The historical section below records the original 19-agent discovery pass plus a 20-agent SOL
review across the user-facing workflows. It is retained as a dated method record, not as current
runtime proof; IMP31R rechecked the manual and recaptured the atlas against the 2026-08-31 product.
Its unverified claims and source/runtime disagreements form a defect catalog rather than being
smoothed over as documentation assumptions.

---

## Manual truth and workflow pass — 2026-08-12 (historical method record)

The documentation workflow slice now makes the current boundaries actionable through
`docs/manual/common-workflows.md` and cross-linked chapter corrections. It warns about the following
verified product behaviour without representing any of it as fixed:

- Dismissing **Restore previous tabs?** through **Discard**, Escape, the close control, or outside
  click deletes the listed recovery checkpoints; Restore is the safer first choice.
- Project batch delivery can assign planned `.png` names to original handle-backed JPEG or WebP
  bytes. Use **Export for Web…** or verify the downloaded type when output type matters.
- The Editor Handoff Pack payload can represent no document, but the Project Hub currently gates
  the command until a document is opened or continued.
- Exported diagnostics are local until shared, but are not pre-sanitized: page URL, raw browser
  errors and stacks, module filenames, build identity, and user agent may be present.
- **Done** is the reliable Preferences close route; when its initial close-control tooltip is open,
  the first Escape can dismiss only that tooltip.
- Accessibility documentation was revalidated against the merged sources. The old Jobs narration,
  Agent Run arrival, budget narration, replay target, preview-revoke target, and goal-description
  gaps are not retained as current defects; remaining gaps stay in the accessibility chapter.
- Agent Run's stale consolidated references now match the shipped split: the deterministic local
  planner ships in every build; only the optional loopback Gemini companion is local-development-only.
- Perspective quads are not yet consistently remapped by document crop/resize/flip/quarter-turn and
  several layer geometry paths; the manual no longer implies those combinations are reliable.
- Recent Notifications does not move focus inside when opened, and the narrow Agent Run sheet does
  not yet satisfy the modal semantics it declares.

These are product-fix candidates, not documentation fixes. No product source, authority, provider,
or hosted-upload behaviour changed in this pass. The screenshot harness now also requires byte-stable
whole-window frames, rejects stray raster assets, and restores the prior atlas if promotion fails.
The workflow documentation slice is complete:
`git diff --check`, `npm run docs:check`, and `npm run typecheck` passed on 2026-08-12. The
documented product fixes remain separately planned.

---

## P0 — Wrong, and visible to users

### 1. ~340 dead CSS classes app-wide
`border-accent/40`, `bg-danger/10`, `text-accent/70` and every other opacity modifier on a
**semantic token** emits **no CSS at all**. Tailwind 3 cannot apply a modifier to a bare
`var(--token)` colour. Verified against `dist/assets/*.css`: only the plain `.bg-accent`,
`.border-accent`, `.text-accent`, `.bg-danger`, `.border-danger`, `.text-danger` exist — no `/n`
variant of any of them. The element falls back to Preflight's `#e5e7eb`.

Three separate user-visible defects this session traced to this one cause: the milestone review's
"waiting on you" accent border, both rollback danger cards, and failed-run rows in history — all
rendering as plain grey with no state signal. Literal palette colours (`bg-yellow-400/10`) *do*
take modifiers, which is exactly why it went unnoticed for so long.

**Fix:** sweep every `-accent/`, `-danger/`, and any other token-with-modifier across `src/`, not
just the agent surface. Then add a build-time guard so the class cannot be reintroduced — a lint
rule or a `check-ui-contract` extension that fails on `(border|bg|text|ring)-(accent|danger|…)\/`.
The guard matters more than the sweep: without it this returns.

### 2. No `success` / `warn` tokens
~150 hard-coded palette classes exist because the token set has no semantic slot for them. Several
measure **1.03:1 on the light theme** — invisible. Add the tokens, with both theme values chosen
against measured contrast, then migrate the hard-coded classes.

### 3. `--danger` and `--accent` fail AA as text
Measured on the surfaces they actually sit on: `--danger` 4.00 / 3.59 / 3.28 and `--accent`
4.09 / 3.67 / 3.35 on panel / raised / hover. All below 4.5:1 for text; all above 3:1 for borders
and glyphs. ADR-worthy rule already recorded in the IMP30 contract: these tokens carry state as a
**border, icon or fill**, never as label text. Enforce it beyond the agent surface.

### 4. `text-muted` fails on raised and hover surfaces
4.27:1 on `panel-raised`, 3.91:1 on `hover`. Any explanatory line inside a card or a hoverable row
is sub-threshold. Audit every `text-muted` on a non-base surface; most want `text-secondary`.

---

## P1 — Correctness and leaks

### 5. `AgentExportRequestCard` leaks `pending` on unmount
Only `preparedRef.current` is released in the effect cleanup. Closing the card mid-review leaks
whatever resource a pending review holds. *(Found by Lane D, out of its scope.)*

### 6. `looksLikeOpaqueReceipt` proves almost nothing
It checks only that `version` is a non-empty string, yet `AgentRunHistoryPanel` dereferences
`receipt.counts.*` and `receipt.budget.*`. A malformed persisted receipt throws during render.
*(Found by Lane E.)*

### 7. `provenMutations` counts reverted attempts and their reverts
A three-attempt repair reports 5 "proven edits" where 1 survives. ADR 0026 says a receipt should
read "3 attempts, 2 reverted, 1 committed", but **no committed count is derived anywhere**. Lane E
correctly refused to synthesise one (`provenMutations − 2 × attemptsReverted` is unsound for
resource-restore reverts). Needs a real derivation in the receipt builder, not a view-side guess.

### 8. `agentRetryRegistry.ts` is dead code
Zero importers; the behaviour it declares is hardcoded at `agentProviderTurn.ts:167`. Two sources
of truth, one of which never runs. Wire it up or delete it.

### 9. `ReviewedProcedureWorkspace` lease test fails only under file parallelism
Passes alone, passes serially, fails in a parallel suite run. Cross-file state pollution — a shared
lease/permit singleton or a pending timer from another file's teardown. The suite is currently only
trustworthy with `--no-file-parallelism`, which is a bad property for a 645-file suite.

### 10. ~~`PanelDockResizeHandle` arrow-key gap~~ — FIXED, and it was live

Recorded here as "latent, not live" on Lane G's assessment. That was wrong, and the correction is
worth keeping because the reasoning error is repeatable.

Lane G searched `keymap.ts` and the `src/ui` panels **by key name**, found only element-scoped
Arrow handlers, and downgraded the finding. The actual consumer is
`useCanvasInteraction.ts:4737`, registered on `window`, with its key check ~200 lines above its
registration and nothing in either name suggesting "shortcut".

Lane A then measured it, and **both agents were wrong in different directions**. The owned axis is
already safe: a handle `preventDefault()`s the keys it handles, React's root-delegated listener
runs first, and the guard at `:4528` bails on `event.defaultPrevented`. The defect is the axis
neither had pressed — **ArrowUp on the dock width handle moved the active layer y 0 → −1, and
ArrowLeft on the pro split handle moved it x 0 → −1.** Live, in the shipping editor, unrelated to
the agent surface.

Fixed by giving both handles the boundary attribute rather than adding key cases, so it keeps
covering whatever keys those controls gain later.

**The transferable lesson, now in the a11y audit:** search for the *registration*, not the key —
`grep -rn "addEventListener('keydown'" src` returns 8 non-test hits and finds it in one step.
And a synthetic-event no-op proves nothing: a dispatched event does reach a plain window listener
(that is how Lane A reproduced this), so it is a usable positive result and a worthless negative
one. Never infer safety from a synthetic no-op.

**The refined rule** (Lane A, after measuring the narrow sheet with a positive control): the gap is
not "any focusable control that owns some keys" but "any focusable control **whose role is not in
`EDITABLE_SHORTCUT_BOUNDARY_SELECTOR`**". `role="dialog"` is in that list, which is why the sheet
was already safe and why `role="separator"` was the only real gap.

### 10a. `ScrubValue` and `Slider` — CHECKED, not affected

Lane A handed these off as *unmeasured* candidates rather than asserting them. Measured:

- Both carry `role="slider"` with `tabIndex={0}`, and `role="slider"` is **not** in
  `LOCAL_SHORTCUT_BOUNDARY_SELECTOR` (`keymap.ts:427`) — so they have the same shape as the bug.
- But `ScrubValue` handles **all four arrows plus Home/End** and calls `event.preventDefault()`
  on every one of them (`ScrubValue.tsx:133-147`). There is no unowned axis to leak, which is
  exactly what made the dock handles vulnerable — they owned one axis and leaked the other.
- `Slider` wraps Radix `SliderPrimitive`. My first pass relied on Radix's *documentation*; Lane G
  then read the **shipped handler** (`index.mjs:319-330`) and confirmed `preventDefault()` on
  `Home`, `End`, and `PAGE_KEYS.concat(ARROW_KEYS)`. Documentation describes intent; the shipped
  file is what runs. That closes the uncertainty I had flagged here.

**Strength of this claim, stated explicitly.** This is an argument from shipped implementations plus
an enumeration of consumers — Lane G enumerated all **8** non-test `window` keydown registrations
and found exactly one arrow consumer on the editor route. It is *not* a live measurement, unlike
the separator table in item 10. It is decisive for the arrow/nudge collision and claims nothing
about non-arrow keys reaching `useGlobalKeymap`, which by Lane A's finding cannot be probed
synthetically anyway.

**It expires if** either slider drops a key from its handler — that would satisfy the "owns some
keys but not others" clause and put it back in the affected population.

**The sharpened predicate** (why this matters beyond these two files): the gap requires all three
of — *focusable*, *role not on the boundary list*, and *owns some keys but not others*. A loose
version of this rule would send someone adding the attribute to dialogs, menus, listboxes and
comboboxes that `isEditableTarget` already covers by role (`keymap.ts:427-428, 475`). That is why
`role="separator"` and bare `div[tabindex]` were the entire gap.

Handing off an unmeasured candidate instead of asserting it is what made this cheap to resolve, and
labelling a construction argument as one rather than quietly upgrading it to a measurement is the
habit worth keeping.

---

## P2 — Consistency and duplication

### 11. Two near-duplicate `ReviewedProcedureWorkspace` versions
`ReviewedProcedureWorkspace.tsx` (2,688 lines) and `ReviewedProcedureWorkspaceV3.tsx` (2,309)
coexist. Decide which is authoritative and retire the other, or document why both must live.

### 12. ~24 user-visible status sentences hardcoded in `AgentRunWorkspace.tsx`
Not in any copy table, so no copy owner can reach them. After Lane F rewrote 132 strings around
them they are now the worst-written copy on the surface. Each needs a `STATUS_COPY` key; the codes
are load-bearing for the timeline table and its parity tests, so this is careful work, not a
find-and-replace.

### 13. Four unharmonized control idioms in the agent pre-run header
"Explore Local Planner", "Agent Operation Policy", the on-device status dot, and the
"Gemini Run | Reviewed Procedure" tab pair — four different control languages stacked in one
column. The last unfinished corner of IMP30.

### 14. Two motion curves on adjacent elements
The IMP30 contract specified `150ms ease-out`; the house curve everywhere else in `src/ui` is
`ease-pro` (`cubic-bezier(0.2, 0, 0, 1)`). Lanes followed the contract literally, so the agent
surface now mixes both. My error in the contract. Pick `ease-pro` and sweep.

### 15. `AgentConversationThread` duplicates `AgentSaysLiveStream` styling
A byte-identical "Agent says" block. Lane C improved only the one it owned, so the
live → finalized transition now shifts typography mid-run.

### 16. Duplicate `usePrefersReducedMotion`
`AgentRunBudgetHud` carries a verbatim copy of `src/ui/hooks/usePrefersReducedMotion.ts`. Lane C
left it deliberately — importing the shared one risked moving bytes onto a shared chunk while
precache had ~2 kB of headroom. Fix the headroom first, then dedupe.

---

## P3 — Accessibility (from `docs/agents/agent-ux-a11y-audit.md`)

17. **Live-region flood** — `AutomationJobsDialog` announces every completed target, per job card,
    in parallel. A screen-reader user gets an unusable stream.
18. **Silent arrivals** — plan consent, milestone review and the repair offer arrive with no
    announcement; narration covers proposals only.
19. **`budgetPressure` never passed** to the one narration channel, while the HUD runs a competing
    one.
20. **Replay filmstrip** — 24×12px targets 2px apart (fails WCAG 2.5.8), and "this step changed the
    image" is carried by yellow alone.
21. **Consent revocation is 36px**; five authority-bearing buttons are 40px. The floor is 44.
22. **Errors and preflight verdicts rendered beside their control**, not programmatically
    associated with it.

---

## Constraints on all of the above

- **Install-precache is at 1078.16 of 1080 kB — 1.84 kB of headroom.** Several items above add
  bytes. A `bundle-auditor` pass comes *first*, or the gate breaks on the first fix.
- **The suite is only fully green serially.** Item 9 blocks trustworthy parallel verification.
- No behaviour changes, no authority-gate changes, no ADR-governed semantics touched without an ADR.
- Every fix that removes a visible signal must replace it with a better one — several items above
  exist because a state was signalled by colour alone and the colour never rendered.

---

> **Historical import note (restored by IMP31R-b).** Everything below is the missing 2026-08-12
> method, audit, and live-evaluation record from `codex/live-gemini-manual`. Labels such as
> “runtime-verified,” “source-confirmed,” “current,” and “now” describe that dated revision, not
> the 2026-08-31 product or evaluator wiring. The IMP31R repair spec records current verification
> separately; no provider call was made during the re-land or repair.

---

## User-manual workflow evidence pass — 2026-08-12

This is the promised second section. Nineteen independent read-only audits covered first run, Project
Hub, core editing, History, Pixel Provenance, automation, responsive behavior, accessibility, manual
story, capture integrity, and source/runtime disagreement. The atlas itself is intentionally whole-window:
it teaches workflows while also exposing collisions and hierarchy failures that a cropped feature shot
would hide.

Evidence language is binding here:

- **Runtime-verified** means a mounted Chromium run or the generated full-window image showed it.
- **Source-confirmed** means the active implementation has the stated control or failure path; a failure
  scenario may still need mounted fault injection.
- **Planned validation** is an acceptance criterion, not a claim that the current app passes it.

### The evidence atlas

The documentation capture now defines twelve deterministic local states in
`tests/e2e/docs-screenshots.spec.ts` and `docs/screenshots/README.md`: clean Project Hub Start;
Essentials; contextual command center; Preferences; Pro with the selected layer visible; a real
Brightness-Contrast node in Inspector; Export for Web; a real GPU Pixel Provenance result; Agent
Run's keyless exact preview before acknowledgement; its local proposal review before approval; a real
two-step History timeline with a non-committing visual scrub; and a populated local Project Detail
using three bundled images and real review metadata.

Every capture has a semantic state assertion and a manual home. The read-only Provenance and Agent
states assert that revision and History did not change; History asserts that scrubbing did not change the
current revision or undo count. The adjustment scenario proves a real canvas-pixel delta, native
Undo/Redo, and exact pixel restoration. The local Agent scenario also observes every HTTP request from
workspace opening through capture and rejects any non-app origin. Capture writes go to Playwright output
first, and canonical files are not promoted until every scenario and browser-error assertion passes.
Promotion snapshots the previous files and restores them on a reported I/O failure, preventing either a
late scenario or handled copy failure from leaving a half-refreshed atlas. The success path is mounted and
green; an injected promotion-failure test remains useful hardening rather than claimed runtime evidence.

These images do **not** prove persistence failure handling, keyboard focus containment, screen-reader
announcements, cross-browser folder behavior, or phone geometry. Those are separate acceptance gates.

### P0 — Trust, persistence, and interaction contracts

#### 23. Project and Cull decisions can look saved when persistence failed

**Source-confirmed.** `ProjectPanel.tsx` dismisses create/rename/delete/remove flows before the
asynchronous Library operation has succeeded, and its visible Name text is not programmatically associated
with the create/rename inputs. `CullMode.tsx` sends rating and flag writes as unobserved promises and
auto-advances immediately; the grid path in `ProjectDetail.tsx` already catches the same class of failures.

**Why it matters:** a fast local IndexedDB path hides the defect until quota, browser-storage, or device I/O
fails. Then the UI appears to accept a keep/reject decision and moves on while durable state may be unchanged.

**Plan:** await Project Panel CRUD before dismissal; keep the dialog open and disable duplicate submission
while pending; associate real labels; focus an inline error on rejection. Serialize Cull writes per document
and advance only after success. On failure, keep the current image selected and provide Retry.

**Planned validation:** injected rejects preserve the dialog/current Cull image and original data; rapid
rating keys cannot reorder writes; retry writes once; successful metadata survives reload; hosted-backed
delete semantics are decided explicitly rather than inherited accidentally.

#### 24. A close-button tooltip consumes the first Escape meant for its dialog

**Runtime-verified.** In Preferences, Radix auto-focuses the shared close button; its portaled Tooltip becomes
the top dismissable layer. One real Escape closes the tooltip and leaves Preferences open; a second closes the
dialog. The shared construction is in `src/ui/primitives/Dialog.tsx`, not Preferences. Existing unit coverage
mocks Tooltip away or can send multiple Escapes inside a retry loop, so it missed the one-key contract.

**Plan:** coordinate the shared close tooltip with its dismissable Dialog so one Escape closes the owning
dialog when no nested Select/Popover is above it. Do not add a broad capture handler that closes a parent
before a legitimate nested layer. Add one real TooltipProvider test and one mounted Preferences test that
sends exactly one Escape after the tooltip is visible.

#### 25. Narrow Agent Run is visually a modal sheet but does not own modal focus

**Source-confirmed, with an existing mounted expected failure.** `AgentWorkspaceShell.tsx` presents the narrow
workspace as `aria-modal="true"` on a fixed `div`, without a focus scope, inert background, overlay, or reliable
return-to-opener contract. The 390 × 720 browser test also records that the primary action falls below the first
screen. `AppShell.tsx` lazy-loads the workspace behind a null Suspense fallback and no local error boundary, so a
slow load creates a blank column and an import failure can escape to the app-wide boundary.

**Plan:** use a Radix/focus-scope side sheet with overlay, focus containment, background inertness, and exact
focus return. Keep Goal → compact Plan Mode → primary action in the first screen; put supporting disclosure below
it. Add a workspace-scoped loading/error surface with Close and Retry while preserving the lazy bundle boundary.

**Planned validation:** 390 × 720 primary action fully visible; Tab and Shift+Tab remain inside; background is
not focusable; nested review/consent layers consume Escape first; close returns to the opener; rejected and slow
imports leave the editor usable; opening causes no provider request, consent grant, revision, History, or mutation.

#### 26. Fixed bottom-right controls compete for the same pixels

**Runtime-verified.** Jobs overlaps the Status Bar in Essentials, Pro, Provenance, Agent, and Export-underlay
captures. `AutomationWorkspaceHost.tsx` fixes it to viewport `bottom/right`; Canvas zoom, notifications, and the
contextual action bar have their own independent corner placement.

**Plan:** create one canvas activity/HUD host that owns corner stacking and Status Bar clearance. Portal the Jobs
launcher into it; keep the Jobs dialog global. A one-off status-bar offset is insufficient because it ignores the
other occupants.

**Planned validation:** zero intersections among Jobs, zoom, notification, contextual action, Inspector, and
Status Bar at 390 × 420, 360 × 640, 390 × 720, 699/700 px, and desktop; Jobs remains a 44 px target and restores
focus after its dialog closes.

#### 27. History scrub previews cannot yet support visual comparison

**Runtime-visible and source-confirmed.** The retained History image is capped at a 112 px longest edge in
`src/lib/historyVisuals.ts`. `HistoryPanel.tsx` reuses that row thumbnail as the scrub artifact, and
`CanvasView.tsx` enlarges it across the document presentation. The resulting blur is unmistakable in
`history-scrubber.jpg`: the timeline state is proven, but headline edges and the intended opacity comparison are
not readable enough for the feature's core review job.

**Plan:** keep the compact row thumbnail, but generate a separate bounded canvas-preview artifact on demand. Give
that artifact its own byte budget, cancellation, document/revision identity, and eviction policy; do not weaken the
existing non-mutating scrub contract or let capture work enter the synchronous history-push path.

**Planned validation:** at the documented 47% zoom, headline edges remain readable and the zero-to-full opacity
difference is visually distinguishable; leaving the row restores the live compositor; revision, dirty state, undo,
redo, and export bytes remain unchanged; unavailable-renderer and memory-pressure paths retain a clear fallback.

### P1 — Honest discovery and recoverable feedback

#### 28. Start's Create Project action is a two-step navigation disguised as creation

**Source-confirmed.** `StartSection.tsx` sends **Create a project** to Projects; the user must then activate
**New project** in `ProjectsSection.tsx`. The compact Hub section switcher is a labelled `div`, not a navigation
landmark, and several phone controls have 16–28 px hit areas. Header folder-import copy also promises "every
supported image" despite documented scan and eight-tab bounds; the manual now states those bounds honestly.

**Plan:** lift New Project dialog ownership to a shared Hub coordinator so Start opens it directly and returns
focus on Cancel. Use a real `nav` for compact sections and 44 px coarse-pointer hit areas. Align folder copy with
actual bounded behavior.

#### 29. Save Version exists after the user already knows where to look

**Source-confirmed.** The empty Versions state points to the Pro Project panel, but Save Version is conditional,
icon-led, and depends on an in-memory document-to-project link created after opening the exact snapshot.

**Plan:** add a text-labelled Save Version action for a linked active snapshot. In the zero-version state, provide
an action that opens the exact snapshot for editing and then reveals/focuses Save Version. Do not create a duplicate
version directly from unchanged Project Detail state.

#### 30. Invalid paint gestures fail silently at the point of work

**Source-confirmed.** `useDrawableTarget.ts` refuses group, adjustment, locked, and incompatible mask targets;
`useCanvasInteraction.ts` exits when `beginPaint` returns false. The reason can exist in a distant toolbar tooltip
or Status Bar hint, but there is no gesture-local feedback.

**Plan:** on the first refused gesture for a tool/target condition, show a short canvas-adjacent explanation such as
"Select an unlocked raster layer to paint," with an action that focuses Layers. Suppress repeats until tool or target
changes. Add mounted locked/non-raster refusal tests and keep revision/History unchanged.

#### 31. Review surfaces need stronger boundaries and honest state differentiation

**Runtime-visible plus source-confirmed.** Current screenshots make subtle input/card boundaries and dense secondary
copy hard to scan. Recents cards render similarly even though **Reopen** and **Pick again** have materially different
outcomes. Project/Cull phone actions remain below the 44 px coarse-pointer target. The design system has no
control-specific border token, so strengthening controls with the separator token would make all chrome heavy.

**Plan:** introduce a measured `--border-control` token for interactive primitives in both themes; preserve
`--border` for separators. Give Recents a visible retained-handle versus re-pick status. Raise coarse-pointer targets
for Hub/Project/Cull primary actions. Verify 3:1 control boundaries, forced-colors, 200% zoom, and both themes.

### P1 — Agent Run correctness and terminology

#### 32. Adjustment-layer authoring publishes a mutation, then rejects its own successor

**Runtime test evidence.** The checked-in browser case remains `test.fail()`: the adjustment layer appears in
Layers, then Agent Run stops with `document-changed-during-action`. Most local mutations publish their exact successor
through `onExactPublication`; `executeAgentLayerAuthoringV1` returns only a revision receipt and its caller reads the
store afterwards.

**Plan:** reproduce before editing; thread the exact published Document and History witness through layer-authoring
execution into the same checked-successor path. Never loosen stale-document, identity, ABA, uncertain-commit, or
witness guards. Promote the expected-fail browser test only when the second turn proceeds normally.

#### 33. Local proposal review borrows remote language and can contradict its exact target

**Runtime-visible plus source-confirmed.** The workspace can say **On-device** and correctly promise no network while
the mode tab still reads **Gemini Run**; local acknowledgement and provider transfer consent also share one internal
control identity. The canonical local-proposal capture now proves a sharper mismatch: the exact review region is an
**Add Non-destructive Adjustment** proposal targeting **Current document** with brightness and contrast 0.1, while the
conversation card summarizes it as **Adjust the active layer** and “Changes one active-layer setting.” That same local
card offers **Reject with feedback** copy that says it steers “the next Gemini turn” and sends text to Gemini.

**Plan:** use the source-neutral tab name **Interactive Run** and let source disclosure say Local Planner or Gemini.
After characterization, separate local exact-preview acknowledgement from provider-transfer consent while preserving
one-use invalidation and review gates. Derive the conversation summary from the already-validated proposal details so
target and operation cannot drift, and hide provider feedback or give local mode a genuinely local revision path. This
is terminology/state-model cleanup, not new authority.

### Ordered delivery plan

1. **Evidence owner — atlas and manual.** Maintain every canonical capture, exact caption and alt text, original-size review,
   references/dimensions/budgets, transactional promotion, and an exact no-stray-assets manifest.
2. **Library owner — persistence truth.** Project Panel labels/awaited CRUD, Cull serialized writes, fault-injected
   reload proof, and an explicit hosted-backed delete decision.
3. **History owner — useful visual comparison.** Separate the compact row thumbnail from a bounded higher-fidelity
   scrub artifact; prove readability, cancellation, memory accounting, and unchanged document/history state.
4. **Shell owner — dismissal and corner ownership.** Shared Dialog/Tooltip Escape, Notification focus entry, and one
   canvas activity host for Jobs/notifications/zoom/action chrome.
5. **Hub/Project owner — direct discovery.** One-step New Project, bounded folder copy, compact navigation semantics,
   coarse-pointer targets, Recents differentiation, and Save Version route.
6. **Agent workspace owner — resilience before cosmetics.** Exact layer-authoring publication, local lazy boundary,
   narrow modal sheet/first-screen hierarchy, then terminology; no authority expansion.
7. **Core editor/design owner — feedback and control token.** Refused-paint feedback and measured control boundary
   token, with bundle audit before adoption because install-precache headroom is tight.
8. **Independent verifier.** Short-height geometry, keyboard/focus, failure injection, cross-browser folder fallback,
   no-network Agent proof, bundle shape, typecheck, build, docs checks, serial Vitest, and focused Playwright.

The first round is documentation and capture infrastructure only. Product fixes should land as separately reviewable,
separately revertible slices; the atlas records the current app so later changes can be compared against real before-state
evidence.

---

## Twenty-agent SOL workflow and atlas review — 2026-08-12

Twenty independent SOL auditors traced first run, a single-photo delivery, file interchange, projects and Cull,
layers and masks, selections and cutout, paint and retouch, geometry, text and vector, adjustments and colour,
export, History and recovery, shell accessibility, responsive breakpoints, Agent Run, other automation lanes,
hosted privacy, atlas architecture, manual editing, and original-resolution visual quality. They were read-only;
none started a provider, used a credential, or modified product code.

### Bounded atlas policy

The original ten images remain the baseline evidence set. This documentation round expands the active atlas to
**twelve** by landing the adjustment and local-proposal states below; it may grow toward a **16-image active cap**,
not a screenshot for every button. Each image must teach a distinct user decision, have a primary manual home,
assert the semantic state that makes the pixels meaningful, and survive a one-in/one-out review once the cap is
reached. Whole-window composition remains binding because it exposed real collisions and hierarchy defects.

The first expansion tranche, in order, is:

1. **Landed — `non-destructive-adjustment.jpg`** — a real Brightness-Contrast edit at 0.1/0.1 with its editable
   Inspector controls, pixel delta, Undo/Redo, and exact pixel-restoration proof. Home:
   `docs/manual/adjustments.md`; reuse from Common Workflows.
2. **`selection-mask-cutout.jpg`** — a locally generated subject fixture, selection edge repair, active mask
   thumbnail, cleared live selection, and transparent result. Home: `docs/manual/selections.md`; reuse from Layers.
3. **`crop-preview.jpg`** — uncommitted crop rectangle, dimmed outside, exact X/Y/W/H, and Apply/Cancel while
   revision and History remain unchanged. Home: `docs/manual/transform-and-crop.md`.
4. **`retouch-clone-source.jpg`** — a deterministic source point and repaired region at 100%, with one native
   raster History command and Undo proof. Home: `docs/manual/painting.md`.
5. **Landed — `agent-run-local-proposal-review.jpg`** — exact local Brightness-Contrast proposal with goal,
   Approve, and Start Over; no mutation and zero non-app-origin requests. Home: `docs/manual/agent-run.md`.
6. **`narrow-inspector.jpg`** — native 390 × 720 Inspector drawer after the focus/overlay contract passes. Home:
   `docs/manual/overview.md`; phone dimensions require an explicit manifest profile rather than pretending the file
   is a 1280 × 720 desktop image.

`history-scrubber.jpg` is a replacement slot, not a seventh addition. Its current 112 px source enlarged over the
canvas is useful defect evidence but fails the actual comparison task. Recapture it only after row thumbnails and
the larger read-only scrub artifact are separated and fidelity, cancellation, eviction, and invariance are proven.

Secondary candidates remain planned, not promised: single-photo Vivid comparison and Save As; text inline editing;
Scopes Parade; populated Cull; session recovery; Canvas Size; local Plan review; Reviewed Procedure result review;
local Jobs ledger; AI Treatment canary; Local Region review; notification center; keyboard-shortcuts search; and a
forced-colors keyboard artifact. A candidate displaces a weaker active image once the 16-image cap is full.

### States that must not become canonical yet

- Recovery dismissal while Escape, close, or outside click deletes checkpoints.
- Cull success or auto-advance while its persistence promises are unobserved.
- Narrow Agent Run while its primary action is below the first screen and the background is not inert/focus-trapped.
- Perspective combined with document crop/size/flip/quarter-turn or layer crop/quarter-turn.
- Nested-group Merge Down until its parent/preview semantics have a real-pixel regression test.
- Agent adjustment-layer authoring while the checked browser case still rejects its own published successor.
- Agent local repair advertised as “Try Again” until a second attempt is actually possible, and local proposals with
  Gemini-only feedback controls.
- Hosted backup/delete success, provider-backed output, or seeded Jobs records presented as real remote execution.
- Busy spinners, tooltips, OS pickers, user files, credentials, private metadata, or nondeterministic model output.

### Product improvements, ordered by user trust

1. Await and serialize Project/Cull persistence; keep the current surface open on failure and provide one-write Retry.
2. Make recovery dismissal non-destructive and restore checkpoint UI only after the result is known.
3. Give perspective quads complete geometry propagation or explicitly refuse incompatible operations before mutation.
4. Give bottom-right canvas chrome one layout owner so Jobs, zoom, notifications, contextual actions, and Status Bar
   never overlap across 390 × 420 through desktop.
5. Make narrow Agent Run a real sheet with loading/error containment, first-screen action, overlay, inert background,
   focus scope, nested-Escape order, and opener restoration.
6. Make local Agent review source-neutral and derive its conversation target/operation from exact proposal details.
7. Repair the shared Dialog/Tooltip one-Escape contract and Recent Notifications focus entry.
8. Add gesture-local explanations for refused paint, invalid selection targets, Auto actions on invalid layers, and
   other currently silent no-ops.
9. Fix save/export truth: label Save As inputs, retain retry context until asynchronous completion, distinguish a
   requested browser download from verified persistence, and never rename original bytes as a different format.
10. Separate History row thumbnails from a bounded high-fidelity scrub artifact.
11. Make direct Project creation, Save Version, composite recipes, subject cutout, and common layer/text workflows
    discoverable before expanding advanced automation taxonomy.

### Harness acceptance

Every new capture uses bundled or generated local fixtures, fresh isolated state, stable semantic locators, and no
live provider. The capture subject must be fully inside the viewport, not merely `visible`. Desktop and phone profiles
declare their own CSS/raster dimensions. Read-only states pin revision and History; mutation states prove exact deltas
and recovery; automation states pin request allowlists, authority consumption, and receipts. HUD intersection checks
cover short phones and breakpoint edges. The canonical directory must stay byte-for-byte unchanged after any scenario
or promotion failure.

---

## Live Gemini evaluation addendum — 2026-08-12

Nineteen new SOL specialists independently audited the live harness, opacity, transforms, filters, adjustments, Plan
Mode, selections, layers, refusals, repair, privacy, protocol security, screenshot design, cost telemetry, scoring,
documentation, provider UX, responsive behavior, flake discipline, and artifact architecture. The root agent retained
the twentieth thread for synthesis and bounded live execution. This followed the earlier twenty-agent manual/atlas pass.

The dated final browser proof passed three fixed-fixture scenarios: opacity 42% (one upstream dispatch), whole-raster
horizontal flip (one), and non-destructive Gaussian Blur 2 px (two). Each stopped at proposal review before the
operator-authorized test driver approved one local mutation, then proved exactly one native revision/History change, a
receipt-recorded fresh local visual validation, and the privacy-safe receipt contract used for that run. Reviewers
then inspected all twelve whole-window evidence frames at original resolution. Those frames live
outside the canonical atlas under `docs/evidence/live-gemini/2026-08-12-evaluation/`. Provider-only command outputs
reported fourteen additional upstream dispatches; the four-route workflow canary failed closed on its first AI
Treatment proposal, which remains negative evidence.

### P0 — authority, renderer truth, and informed-consent gaps

#### 34. ADR 0021 needs an explicit retain-or-tighten decision before another live Plan claim

**Source-confirmed; live run deliberately withheld.** Approved-plan matching can admit parser-bounded parameters or
literal content that the composite goal did not name. That is not an accidental implementation bypass: ADR 0021
explicitly accepts the matched approved operation as intent proof and records the resulting authority increase.

**Decision and owner:** the protocol/security owner must decide **before the next Agent Run provider release or live
Plan evaluation** whether to retain that tradeoff or tighten it. Retaining it requires user-facing documentation that
Plan approval delegates parser-bounded parameter choice. Tightening it requires amending or superseding
`docs/adr/0021-plan-scoped-step-authority.md` before code changes, then deriving one canonical local argument projection.
Owned code is `src/lib/automation/agent/agentExecutionPolicy.ts` plus the Plan binding in
`src/lib/automation/agent/agentRunPlan.ts`; no other owner edits those contracts in the same slice.

**Binary gates:** add positive and adversarial cases for selection radius, text content/font size, opacity/blend,
effect/adjustment parameters, negation, and spatially qualified “background” goals. Run
`npx vitest run --no-file-parallelism src/lib/automation/agent/agentExecutionPolicy.test.ts src/lib/automation/agent/agentRunPlan.test.ts`.
Add a mounted provider-free Gemini-source/Plan-armed case proving preview and consent render, zero POST before consent,
and zero revision/History mutation before approval. The broad probe stays statically skipped and absent from the strict
wrapper allowlist until these gates pass. Only then add one exact proposal-only title to the wrapper and run that one
billed selector; a parser relaxation, deny-only-guard bypass, or goal/plan drift is a no-go.

#### 35. Layer-mask authoring can report metadata without a renderer mask

**Source and local-probe confirmed.** Provider declaration and response admission disagree; policy never consumes its
existing `layer_mask_goal_unproven` refusal; and the local executor can flip `hasMask` without allocation, byte
admission, upload, compositor visibility, or resource-real Undo/Redo.

**Decision and owner:** withdraw the advertised provider tool and Agent Run capability **before the next live harness
release** unless the mask/resource owner completes the resource-real path first. That owner exclusively controls
`agentProviderTurn.ts`, `agentExecutionPolicy.ts`, `agentLayerMaskExecution.ts`, local-tool dispatch, and their mask
tests. The provider declaration must be derived from or compile-locked to canonical response admission; do not add a
second allowlist.

**Binary gates:** run
`npx vitest run --no-file-parallelism src/lib/automation/agent/agentProviderTurn.test.ts src/lib/automation/agent/agentExecutionPolicy.test.ts src/lib/automation/agent/agentLayerMask.test.ts src/lib/automation/agent/agentLayerMaskExecution.test.ts`.
The positive path must prove pre-allocation admission, white/black/selection-derived bytes, compositor-visible alpha,
exact History and Undo/Redo resource restoration. Missing callbacks, allocation/upload failure, target drift, negated
or unrelated goals, and ambiguous publication must return a closed failure with no metadata-only success. No live mask
or cutout selector is admitted until a mounted pixel oracle passes; temporary tool withdrawal is the default if that
deadline is missed.

#### 40. Provider disclosure and Stop teardown need one canonical truth model

Goal text and feedback leave the device verbatim; checkpoint-diff fields are not named clearly; Stop cannot retract
already-sent content and may not revoke every standing Plan grant; local proposals can render Gemini-only feedback
copy; and the source-neutral surface still says **Gemini Run** in local mode.

**Owner and gates:** the privacy/UI owner must derive serialization, adjacent disclosure, and tests from one canonical
request projection in `agentRunProtocol.ts` and `AgentRunWorkspace.tsx`. Rename the stable tab **Interactive Run** and
show Local Planner or Gemini as source state. Before repair context is added, a provider-free mounted Stop matrix must
prove abort, late-response discard, no later POST, preview-consent and Plan-grant revocation, no mutation, and no
receipt/History contamination. Do not claim that `store:false` means zero retention; link provider terms and retain the
sensitive-imagery warning. Any undisclosed outbound field or late mutation is a release blocker.

### P1 — capability completion, responsive behavior, evaluator, and evidence quality

#### 36. Live outcome repair has no typed provider continuation contract

**Provider-free implementation present; live evidence unavailable.** The one-POST fuse cannot exercise repair, the
provider request does not teach the exact expectation grammar, and measured shortfall intentionally stays local.

**Owner and contracts:** after item 40 lands, the repair owner must amend ADR 0026 or add a protocol ADR, then update
`agentRunProtocol.ts`, provider projection/prompt construction, `AgentRunWorkspace.tsx`, and receipt accounting. Admit
only expectation fingerprint, closed metric/comparator, original tool/operation/target signature, attempt index, up to
six closed shortfall entries, observed basis points, delta, and signed shortfall after a proven revert/refund. Omit raw
provider text, local IDs/names/paths, and new image data beyond separately consented preview.

**Binary gates:** deterministic provider-free tests must cover first-pass success, proven revert/refund then success,
target drift, non-convergence, cancellation/late response, and three-attempt cap. Run the focused protocol, receipt, and
Agent Run mounted suites with `--no-file-parallelism`/one Playwright worker. A failed revert, target change, missing
fresh preview/consent, or authority beyond the original signature is a no-go. After all local gates pass, one exact
billed adjusted-proposal case is sufficient transport evidence; non-convergence and cap claims remain deterministic.

#### 37. Narrow Agent Run claims modal semantics it does not implement

**Mounted at 390 × 720 and 390 × 420.** The surface has `role="dialog"` and `aria-modal=true`, but background chrome is
not inert, opening focus can remain on the covered trigger, Tab can escape, and the 52 px toolbar remains exposed. The
goal/consent may also start below the first screen.

**Plan:** complete [item 25](#25-narrow-agent-run-is-visually-a-modal-sheet-but-does-not-own-modal-focus) before
further live responsive claims. Gate exact 899/900 breakpoints, 390 × 420/720, 360 × 640, 200% zoom, opener
restoration, focus containment, nested Escape order, and first-screen goal/primary-action visibility.

#### 38. The live evaluator drifted silently across four product contracts

The old evaluator used a retired launcher, stale 8/4 consent, a four-field receipt scorer, and an assertion window
shorter than the companion deadline. Capture also found automatic-source and Ledger-portal races.

**Landed here:** use **Open Agent Run**; require connected status and explicit Gemini selection; use 50-second
assertions; read the real Ledger; remove fixed sleeps; and score repair counters. The dated evaluator pins an explicit
20/4/12 contract separately from the product default, so drift now fails a focused test instead of silently changing
the evidence standard. The first title-environment guard was still caller-settable; the final wrapper now creates a
short-lived title-bound admission as an unlinked read-only descriptor. Playwright consumes and closes it once,
serializes only the admitted title through config metadata, and the test checks that metadata before navigation.
Broad/ambient-marker runs therefore fail instead of producing a false all-skipped success. The Plan probe is a static
skipped sentinel. The suite-wide environment skip is gone, so a direct config run with no admission also fails at the
pre-navigation metadata assertion. Keep
`npx vitest run --no-file-parallelism scripts/agent-run-live-admission.test.ts tests/e2e/agent-run-live-score.test.ts scripts/agent-run-live-browser-eval.test.ts`
and provider-free Playwright `--list` as preflight gates.

#### 39. Provider cost has ceilings but no exact redacted ledger

The runtime knows model/profile, companion count, latency, and upstream-dispatch header but does not retain Gemini
`usageMetadata`; any dollar figure would be an estimate.

**Plan:** add a closed local `live-provider-cost-v1` record with scenario, model/profile, companion POSTs, upstream
dispatches, input/output/cached tokens when supplied, latency, and explicit `costUnknown` unless a versioned price
source is present. Omit prompts, outputs, images, IDs, keys, paths, and raw headers. Missing usage means unknown, never
zero. This telemetry cannot widen mutation or network authority.

#### 41. Dated provider screenshots need an append-only lifecycle separate from the manual atlas

**Landed here:** default live Playwright remains screenshot/trace/video-free. An opt-in unused label buffers four
leak-scanned synthetic-fixture frames in memory and publishes them only after that scenario passes. It writes all four
exclusive frames and an auto-generated `capture.json` into a private sibling directory, flushes and verifies the set,
then publishes the complete scenario with one same-filesystem rename. Failure removes staging output; an existing
scenario or abandoned lock/`.staging-*` entry refuses before navigation. Trusted-root containment, symlink and
regular-file rejection, device/inode identity checks, duplicate-scenario locking, and post-rename byte verification
cover stale, crashed, and ordinary local harness writes. Distinct-scenario calls use distinct locks and must run
sequentially; a race fails closed rather than queuing or partially publishing. These checks are not a native
filesystem security boundary against an actively malicious local process racing the last syscall. Frame three is honestly named “result awaiting
decision,” because **Keep Result** / **Undo** is below the captured fold. The manual links selected dated evidence while
`docs/screenshots/` remains deterministic and keyless.

The run-level manifest now pins the exact committed revision/state, seven evaluator-source SHA-256 digests,
model/profile, fixture, exact test titles, result, companion-turn/upstream-dispatch counts, local witness summaries,
reviewer disposition, byte counts, and frame SHA-256. `docs:check` resolves the pinned source bytes with `git show`,
cross-checks each generated scenario capture manifest, and rejects unknown, staged, symlinked, or incomplete evidence
entries. Next, generate the run-level sanitized manifest from successful test output rather than hand-authoring it,
add receipt/state digests, and document retention/deletion for ignored raw test artifacts. Never retain raw prompt,
response, reasoning, key, path, or user content.

#### 42. Result review hides the decision and gives the wrong next-step guidance

**Visible in all three retained result frames.** At 1440 × 900 the changed canvas and **Review Result** heading are
visible, but **Keep Result** / **Undo** sits below the fold. The status banner still tells the operator to review what
will be sent and approve the next turn, even though the immediate task is to settle the mutation.

**Plan and gates:** the Agent UX owner should derive status copy from the actual run phase and keep the current
decision adjacent to the result, without hiding the goal/source context or consent boundary. Prefer a compact sticky
context header plus a result-local decision bar that does not cover dynamic content. At 1440 × 900, 390 × 720,
390 × 420, 360 × 640, and 200% zoom, the changed result, phase-specific guidance, **Keep Result**, and **Undo** must be
reachable and correctly named; focus order must follow the visual order, and no decision may become sticky across a
new preview, document change, Stop, or source change.

#### 43. “Provider requests” is companion telemetry, not provider cost

**Visible and harness-confirmed.** Every Ledger frame says **Provider requests 1** because the browser made one turn
POST to the same-device companion. The Gaussian Blur capture manifest records two upstream Gemini dispatches for that
one turn, so the current label conflates two different accounting boundaries.

**Plan and gates:** rename the existing counter **Companion turns** and, only when the companion returns validated
redacted telemetry, show a separate **Upstream Gemini dispatches** value. Missing upstream data must be **Unavailable**,
never inferred as one or zero. Keep token counts and price unknown until the typed redacted record in item 39 exists.
Unit and mounted tests must cover one-turn/one-dispatch, one-turn/two-dispatch correction, missing header, malformed
header, local planner, copied receipt, and Ledger/history views. None of these counters grants network or mutation
authority.

#### 44. Transfer consent loses the exact goal it authorizes

**Visible in all three retained consent frames.** The exact preview, transfer disclosure, and unchecked checkbox fit
at 1440 × 900, but the goal referenced by the consent copy is outside the captured viewport. The harness proves which
goal is bound to the preview; the operator should not need harness evidence to know what the checkbox authorizes.

**Plan and gates:** render a compact, read-only goal summary immediately beside the transfer consent, derived from the
same frozen preview binding rather than a second string copy. At 1440 × 900, 390 × 720, 390 × 420, 360 × 640, and 200%
zoom, the summary, provider disclosure, and checkbox must be visible together or reachable in one labelled consent
region. Editing the goal, changing source, changing document, stopping, or regenerating the preview must revoke the
old consent and update or remove the summary before any provider request.

#### 45. Provider narration exposes opaque layer handles

**Visible in the retained Gaussian Blur proposal.** The proposal explanation echoes `layer-1`, an internal target
handle that does not help an operator identify the intended layer.

**Plan and gates:** keep opaque handles in the checked proposal and receipt, but map them at the presentation boundary
to **active layer** plus the local display name when available. Never let this display mapping alter the underlying
target or become mutation authority. Unit and mounted tests must cover a named layer, renamed layer, duplicate names,
missing handle, stale proposal, copied receipt, and screen-reader output; ambiguous or stale bindings must remain a
closed review failure rather than being cosmetically relabelled.

### Revised delivery order

1. **Evaluation owner:** keep the Plan probe statically skipped; land the provider-free Gemini-source/Plan preview and
   zero-POST regression before any authority decision or billed Plan run.
2. **Protocol/security owner:** make the ADR 0021 retain-vs-tighten decision and own Plan/policy tests; no semantic
   change without the ADR update.
3. **Mask/resource owner:** withdraw the provider claim by the next live release or deliver resource-real masks with
   compositor and Undo/Redo proof.
4. **Privacy/UI owner:** canonical outbound projection, source-neutral copy, and complete Stop/late-result/grant teardown.
5. **Repair owner:** only after disclosure is green, add target-pinned typed shortfall continuation and deterministic
   convergence/refund/cap tests, then one billed transport case.
6. **Shell/accessibility owner:** implement the real narrow sheet, phase-correct result guidance, first-screen
   hierarchy, and decision visibility independently of protocol authority.
7. **Telemetry/evidence owner:** separate companion turns from upstream dispatches, then add generated immutable
   run-level manifests and redacted usage telemetry; preserve strict titles,
   one-scenario admission, one companion POST, at most two upstream dispatches, and append-only capture.
8. **Independent verifier:** run provider-free contract suites, mask pixel oracle, Stop matrix, short-phone focus,
   privacy/dist and bundle-shape checks, full serial Vitest, typecheck, build, docs checks, and evidence hash review.
