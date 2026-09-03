# AX33 — Touch review: the triage half of the lifecycle, on a phone

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

Handing the agent a project is a two-sided act: you brief it, and later you come back and decide what
to keep. Briefing wants a keyboard, a document open, and a canvas to point at — it is desk work and it
stays desk work. **Triage is not.** "Did the batch finish?", "keep or undo that one", "the third card
looks wrong" are decisions you want to make in the ninety seconds you have, on the device in your
hand. Today they require walking back to the workstation, because nobody has ever proven the decision
half of Agent Run works at 375 px with a thumb.

The finding that most reshapes this lane: **the phone presentation already exists and most of it
already works.** `AgentWorkspaceShell` has shipped a full-height modal `sheet` below 900 px since
IMP30 (`AgentWorkspaceShell.tsx:386-389`, `AppShell.tsx:427-431`); the wipe divider is already a
44 px `touch-none` pointer-event target (`AgentDiffViewer.tsx:290`); the before/after pair already
stacks by **container** query rather than viewport (`AgentDiffViewer.tsx:242`, `index.css:129-134`);
`min-h-11` is a real 394-site convention in `src/ui/automation`, not an aspiration. So this lane is
not "build a mobile mode". It is **close the specific gaps between what the surface claims and what a
thumb at 375 px gets, and pin the result with the first touch-emulating proof this surface has had.**

The third thing this lane owes the program is a refusal. A review surface on a phone invites
swipe-to-approve, which converts a consent gesture into an ambient one. §3.5 states that as an
invariant and §7 proves it with a mutation, so a later round cannot add it and call it polish.

## Binding lane rules (these override anything below them)

1. **READ FIRST**, in order: `AGENTS.md` (design system `:176-262`, bundle guardrails `:426-443`);
   `.codex/north-star-agent-experience.md` §2 / §3 / §5 / §7; `docs/agents/agent-ux-a11y-audit.md`
   (binding rules restated in §1F); `docs/agents/spec-authoring.md`;
   `docs/agents/e2e-discipline.md` §2-§3; `.codex/ax3-bundle-runway.md` §3.5; and
   `.codex/ax11-decision-surfaces.md` §3.2 (this lane inherits its batch bar, it does not build one).
   Where this spec and `AGENTS.md` disagree, `AGENTS.md` wins, you stop, and you say so.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry after verifying. Put the
   paragraph you would have written into your final report, in the
   `## Agent-experience AX33 — <title> (<date>) <emoji>` heading form the north star §7 names.
3. **Do not touch any file outside §4 File ownership.** Round 6 runs six other lanes in parallel and
   the ownership list is how the branches merge.
4. **Spec-then-falsify.** Every `file:line` below was read against `main` @ `102fb644` on 2026-08-27
   and **is still a hypothesis** — and this lane sits five rounds downstream, so several will have
   moved. When one dies on contact, record it *in this file* as a dated blockquote —
   `> **DEVIATION (implementation, 2026-08-27): …**` — with the true `file:line` and what you built.
   Do not silently build the specced design anyway; do not silently substitute your own.
5. **Never weaken a fail-closed test to make it pass**, and **never delete an `eslint-disable`
   comment**. This lane's whole product is fail-closed guards over consent and target size; every one
   it touches ends stricter or identical. Adding a disable comment is a reportable decision.
6. **Add no provider tool declaration.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
   (`agentProviderTurn.ts:502`), 18 used. This lane needs none; if you believe otherwise, **stop and
   escalate** (§2).

---

## 1. Evidence

### 1A — The responsive posture that actually exists

- **The app has no written responsive contract.** `grep -niE "responsive|breakpoint|375|min-width"`
  over `AGENTS.md` returns two unrelated hits (`:71`, `:179`); `docs/ARCHITECTURE.md` describes narrow
  *behaviours* in prose (`:414`, `:951`, `:1063-1064`, `:1133-1146`) but names no supported width.
  **The supported width is defined by the test suite, not by a document** — a finding for the report.
- **The widths the suite asserts.** `playwright.config.ts`: `chromium-desktop` 1440×1000 (`:15-18`),
  `chromium-narrow` 720×900 (`:20-23`, `testMatch` `/responsive-canary\.spec\.ts/`),
  `chromium-hosted` 1280×900 (`:24-32`); the agent suite is separate —
  `playwright.agent.config.ts:11-14`, `chromium-agent-run`, 1440×1000. **Phone widths come from inside
  the specs, not from a project:** `responsive-canary.spec.ts:14` is
  `const PHONE_WIDTHS = [480, 375] as const;` driven at `:350-360`;
  `projects-responsive.home-library.spec.ts:12` is `[320, 375, 480]`. `assertNoViewportOverflow`
  (`helpers.ts:466-474`) is the containment primitive — reuse it, do not write a second.
- **`PLAN.md`'s responsive checks are manual and PT-era** — `:4518`, `:4552`, `:4573` ("1200×760,
  820×700, and 360×640"), `:4602` (360×720), all hub/editor milestones. **No `PLAN.md` entry records
  a responsive check of the Agent Run surface at any phone width.**
- **The narrowest width Agent Run is proven at today is 720 px:** `agent-run.browser.spec.ts:573` (the
  modal-containment proof, `:560-616`) and `:747`/`:767` (the 900→899 preservation proof). Nothing
  opens Agent Run below 720 px; nothing anywhere opens it with touch emulation.
- **Touch emulation has one precedent, and it is the one to copy:**
  `projects-responsive.home-library.spec.ts:17` — `test.use({ hasTouch: true, isMobile: true });` with
  the reason stated at `:14-16` ("so the coarse-pointer media queries … are active in the browser
  rather than only being inferred from class names") and an `expectTouchTarget` helper at `:52-59`
  asserting ≥40 px. It needs no dedicated project: `playwright.config.ts:16`'s unanchored
  `home-library\.spec\.ts` alternative matches its tail.

### 1B — Tailwind breakpoints in the agent surface, and why they are the wrong tool here

`grep -rnoE '\b(sm|md|lg|xl|2xl):[a-z0-9-]+' src/ui/automation` → **102 `sm:`, 3 `lg:`, nothing
else**, and `tailwind.config.js` has **no `screens` key**, so `sm:` is a 640 px *viewport* query.
`src/ui/automation/containerQueryLayout.test.ts:1-15` states the defect class in the repo's own words:

> The Agent Run workspace is a RESIZABLE COLUMN, 380–640px, beside the canvas. Any viewport
> breakpoint (`sm:` = 640px viewport) is always true whenever the column exists at all, so
> `sm:grid-cols-2` renders a fixed two-up even at the column's 380px minimum — ~166px per cell.

The fix already shipped as hand-rolled container queries in `src/index.css:119-154`: `.cq-inline`
(`container-type: inline-size`), `.cq-grid-pair` (2 columns at ≥480 px of *container*),
`.cq-grid-thumbs`, `.cq-grid-options`; `AGENT_DIFF_TWO_UP_MIN_CONTAINER_PX = 480`
(`AgentDiffViewer.tsx:76`) is pinned equal to the CSS number at `containerQueryLayout.test.ts:81-87`.

**But the guard's component list is two entries long** (`:91-96`) — `AgentDiffViewer.tsx` and
`AgentCandidateContactSheet.tsx` — and three decision-bearing grids sit outside it, still using the
banned idiom:

| site | class | what it lays out |
|---|---|---|
| `DeferredMilestoneReview.tsx:116` | `mt-3 grid gap-2 sm:grid-cols-2` | **Keep Edit / Undo Edit** — the consent pair |
| `DeferredMilestoneReview.tsx:79` | `mt-3 grid min-w-0 gap-2 sm:grid-cols-2` | before/after images when no diff viewer |
| `AgentConversationThread.tsx:75` | `mt-2 grid min-w-0 gap-2 sm:grid-cols-2` | milestone before/after fallback |

In the 380 px column at any desktop viewport, `:116` puts two 13 px labelled, icon-bearing buttons
into ~154 px each — **a live defect on desktop**, found while specifying a phone lane; report it that
way. Three further `sm:` sites are left alone in §5.5: `AgentConversationThread.tsx:67`,
`runLedgerPresentation.tsx:39`, `SaveRunAsProcedure.tsx:291`.

### 1C — The sheet at 375 px, measured on paper

`AgentWorkspaceShell.tsx:605` — the sheet is
`fixed inset-y-0 right-0 z-50 flex w-[min(520px,calc(100vw-var(--toolbar-w)))] flex-col …` with
`--toolbar-w: 52px` (`src/theme/tokens.css:129`), so **at 375 px the sheet is 323 px wide**, tool rail
still beside it, `bg-black/45` backdrop behind (`AppShell.tsx:713-718`). Nested padding: region body
`p-4` (`AgentRunRegion.tsx:40`) → 291 px; milestone card `p-3` → 267 px; diff viewer `p-4` → ~259 px.

**That 259 px is the answer to §3.4's mobile-diff question:** it is far under
`AGENT_DIFF_TWO_UP_MIN_CONTAINER_PX`, so the default `side-by-side` mode **already** renders a
stacked, full-width Before frame above a full-width After frame. The simplified mobile diff is not
missing — it is the default. (The ledger drawer's `max-h-[38vh]`, `:591`, is a viewport unit and
scales down honestly on a short phone; leave it.)

### 1D — What already works on touch (do NOT rebuild — north star §2 discipline)

- **The wipe divider is a real touch control.** `AgentDiffViewer.tsx:283-310`: `role="slider"`,
  `tabIndex={0}`, full `aria-valuemin/max/now/valuetext`, `w-11` (44 px), **`touch-none`** so page
  scroll cannot steal the drag, and Pointer Events with capture (`:294` → `setPointerCapture` at
  `:152`, in a `try` with the jsdom caveat at `:154`). Pointer Events cover touch; nothing to port.
- **It is also keymap-safe by construction.** `agent-ux-a11y-audit.md:513-518`, `:544-560`:
  `role="slider"` is *not* in `EDITABLE_SHORTCUT_BOUNDARY_SELECTOR`, so slider coverage rests
  **solely** on the widget owning its whole arrow set and calling `preventDefault()`.
  `onDividerKeyDown` (`AgentDiffViewer.tsx:168-178`) handles Left/Right/Up/Down/Home/End and reaches
  `preventDefault()` on every one. **Do not remove a key from that handler**, or every unowned arrow
  starts nudging the layer behind the sheet.
- **`min-h-11` is the shipped floor:** 394 matches in `src/ui/automation`; `grep -rn "min-h-9"` there
  returns **zero**, so the audit's F5 outliers (`:271-283`) are closed. F4's 24×12 px filmstrip
  (`:254-269`) is closed too — `AgentRunReplayDialog.tsx:319-325` now reads "Every mark is 24x24 with
  4px between it and its neighbour". S0/S2 are closed as well: `tailwind.config.js` exposes
  `accent-surface`, `danger-surface`, `success`, `warn` and their `-surface`/`-border` pairs, with
  `scripts/check-ui-contract.ts` rule 5 deriving a ban list from that map. **The audit is a dated
  record: its rules survive, its findings largely do not. Cite rules; verify findings.**
- **The coarse-pointer idiom exists and is proven**, but only outside this surface:
  `[@media(pointer:coarse)]:h-10` / `:w-10` / `:opacity-100` at `ProjectCard.tsx:146`,
  `ProjectDetail.tsx:895,916,1310,1328`, `CullMode.tsx:490,510,526`, `LayersPanel.tsx:2377`, pinned at
  unit level by `ProjectDetail.test.ts:43` and `LayersPanel.rowWidth.test.ts:80`.
  **`grep -rn "pointer:coarse" src/ui/automation` returns nothing.**

### 1E — What does not work on touch, precisely

1. **The wipe handle is clipped to 22 px at the extremes.** The handle is
   `absolute inset-y-0 … w-11 -translate-x-1/2` at `style={{ left: '${wipePercent}%' }}`
   (`AgentDiffViewer.tsx:290`, `:298`) inside a stage that is
   `relative mt-3 w-full overflow-hidden` (`:184`). At `wipePercent === 0` the handle's box starts at
   −22 px and **half of it is clipped away**; same at 100 — and 0 % / 100 % are exactly where a person
   parks the divider to see one frame whole. 22 px is under WCAG 2.2 SC 2.5.8's 24×24 minimum.
   *(Hypothesis: derived from the class strings and the box model, not observed. §7 M2 turns it into
   a measurement.)*
2. **Two `<summary>` triggers in the decision path are ~24 px and ~28 px tall** —
   `AgentRunDecisionPresentation.tsx:148-151` (`px-2 py-1` + `text-[10px] leading-4` = 24 px) and
   `AgentRepairOfferCard.tsx:113-114` (`leading-5` + `py-1` = 28 px). Both are "Measurement details"
   disclosures a person opens *while deciding*. The shipped correct pattern is three files away:
   `PlanReviewCard.tsx:370`, `focus-ring min-h-11 cursor-pointer content-center text-[11px] …`. This
   is `agent-ux-a11y-audit.md` F5's exact shape, still live.
3. **The consent row's neighbours are 8 px apart.** `AgentConversationThread.tsx:82` puts `Approve`,
   `Start Over`, `Stop`, `Keep Result`, `Revert`, `Undo` and `Continue Fresh Segment` in one
   `mt-3 flex flex-wrap gap-2` row. All are `min-h-11`, so SC 2.5.8 passes on size — but on a 259 px
   wrapping row a thumb gets 8 px between `Approve` and `Stop`.
4. **Nothing proves any of this.** No spec opens Agent Run below 720 px; none sets `hasTouch`.

### 1F — The a11y playbook rules this lane is bound by

From `docs/agents/agent-ux-a11y-audit.md`, cited because they constrain the design, not as findings:

- **§5 `:666-668`** — "`min-h-11` is a real convention, not an aspiration: 372 lines across 44
  components, including `<label>` wrappers around small checkboxes so the input's own box is never the
  target." 44 px is the house floor, 24×24 (SC 2.5.8) the legal one; this lane holds the house floor.
- **§5 `:642-646`** — "Focus order follows visual order. No positive `tabIndex` … no `order-*` /
  `flex-row-reverse` / `flex-col-reverse`." **This forbids the obvious phone move of visually
  re-ordering the batch bar into the thumb zone** (§3.6).
- **§4 preamble `:424-430`** — "*Never infer safety from a synthetic no-op.*" A synthetic gesture is a
  usable *positive* and a worthless *negative*, which is why §7's swipe invariant uses a **real
  Playwright touch drag**. **§0 S1 `:133-139` / `AGENTS.md:236-242`** — state on a border, glyph or
  fill, never on label text. **§6.4 `:692-702`** — `src/index.css:58-66` covers CSS
  animation/transition globally; add no `motion-reduce:` variants.

### 1G — Contention, and the trap in the membership matrix

`AgentRunWorkspace.regions.test.ts:42-68` pins `REGION_MEMBERSHIP` with an **exact owner list** per
marker; the Decision row (`:55-64`) owns `'<DeferredMilestoneReview'`, `'<AgentConversationThread'`
and `'<AgentRepairOfferCard'` among eight, and `expectOwnedMounts` (`:81-103`) asserts
`toEqual([expectedPath])` — **a new production `.tsx` under `runWorkspace/` that merely quotes one of
those strings in a comment turns the suite red.** The walker (`:21-30`) takes non-`.test.tsx` `.tsx`
files under `runWorkspace/` plus the workspace. So **this lane creates no production `.tsx` file
under `runWorkspace/`**, and its new guard is a `.ts` file.

**Round 6 has no designated workspace lane** — north star §5 marks AX9, AX19 and AX23
`[workspace lane]`; AX27–AX33 are unmarked. AX33 therefore touches neither `AgentRunWorkspace.tsx`
nor any `AgentRun*Region.tsx`, needs no prop or context field, and **consumes nothing from AX2's
`AgentRunCoreContext`**: every change is inside a leaf component's own class strings and JSX, which is
what makes it mergeable beside AX27/AX28/AX31. **Inherited, not built:** AX11 (Round 2) owns
`DeferredMilestoneReview.tsx` and ships the batch bar — "Keep all passed (N)" one press, "Undo the
newest N…" two presses (`ax11-decision-surfaces.md:267-311`). AX33 rebases onto post-AX11 `main` and
makes that bar thumb-usable; it designs no batch gesture.

---

## 2. Authority

**No ADR. In charter, and deliberately so.** North star §4 assigns `0058`–`0065` by name and **AX33
appears in none of them**; `0047-0053` are RESERVED for Frontier M2-M7. This lane mints nothing.

1. **No capability moves.** No provider tool declaration (lane rule 6), no wire field, no change to
   `agentExecutionPolicy.ts`, `agentToolSurface.ts`, `agentAuthorityProfile.ts`, or any allowlist —
   nothing this lane touches is on an execution path.
2. **No human decision point is removed, narrowed, batched, or made implicit.** Every Keep, Undo,
   Approve, Decline and Stop keeps exactly the press it has today, and §3.5's invariant *forbids* a
   cheaper consent gesture — movement in the conservative direction ADR 0014 says needs no authority.
3. **No copy that grants or implies authority changes.** Layout classes, one JSX nesting, two
   `<summary>` heights, tests.
4. **The one thing that would need an ADR is explicitly refused.** Swipe-to-approve, tap-and-hold to
   keep, or any gesture resolving a proposal without a labelled press is *deleting a human decision
   point*, which `AgentRunWorkspace.tsx:5135-5144` already names "new agent authority that needs its
   own ADR". **If the implementation finds itself wanting one, STOP and escalate.** Do not mint a
   number inside this lane.

---

## 3. The decision

### 3.1 There is no "review-only mode", and that is the decision

The tempting design — hide Intake below some width so the phone shows only Decide — is refused on
three independent grounds, each a hard stop:

- `AgentRunRegion.tsx:18-22` states the invariant in source: *"Every region renders unconditionally,
  even when its contents are all currently `null`. A region that disappeared whenever its conditional
  children happened to be empty would make the column change shape under the person mid-run."* A
  width-conditional region is that defect with a different trigger.
- It requires `AgentRunWorkspace.tsx` and `AgentRunWorkspace.regions.test.ts` (`:107-135` pins the
  three-region stack order). Round 6 owns neither (§1G).
- It would strand a person mid-brief on a 899→900 rotation — exactly what
  `agent-run.browser.spec.ts:739-800` exists to protect.

**"Review on a phone" is therefore a claim about what already renders, made true and then proven.**
Briefing, settings and plan authoring are out of scope (§5) because this lane does not touch them —
not because it hides them.

### 3.2 Container queries replace the three decision-bearing viewport grids

Three edits, **zero new CSS** — the existing `.cq-inline` / `.cq-grid-pair` pair does all of it
(`index.css:125-134`): add `cq-inline` to `DeferredMilestoneReview.tsx:42`'s section and to
`AgentConversationThread.tsx:66`'s root; then `sm:grid-cols-2` → `cq-grid-pair` at
`DeferredMilestoneReview.tsx:79`, `:116`, and `AgentConversationThread.tsx:75`.

Behaviour after, per container width: 259 px (375 sheet) stacked; 316 px (380 column) **stacked —
this is the desktop fix**; 488 px (520 sheet at 720) two-up; 576 px (640 column) two-up.

Then extend the guard. `containerQueryLayout.test.ts:91-96`'s `it.each` gains both files — its
assertion is `not.toMatch(/(?:sm|md|lg|xl|2xl):grid-cols/)`, which does **not** match
`AgentConversationThread.tsx:67`'s `sm:flex-row` that §5.5 leaves alone — plus one new `it` asserting
each root carries `cq-inline`, mirroring `:98-101`.

### 3.3 Unclip the wipe handle (*suggested* shape; deviate with a recorded blockquote)

The cause is that the 44 px target lives *inside* the `overflow-hidden` stage. Lift it out:

```tsx
// suggested — AgentDiffViewer.tsx, wipe branch only
<div className="relative mt-3 w-full" ref={stageRef}>
  <div className={`relative w-full overflow-hidden ${STAGE_FRAME}`} style={{ aspectRatio }}>…imgs…</div>
  <div role="slider" … style={{ left: `${wipePercent}%` }} className="focus-ring absolute inset-y-0 flex w-11 -translate-x-1/2 cursor-ew-resize touch-none items-center justify-center">…</div>
</div>
```

`stageRef` moves to the outer wrapper, same width as the clipped inner element, so `wipeFromClientX`
(`:140-146`) needs no maths change — but the comment at `:180-181` ("the handle must stay a direct
child of this element") becomes false and **must be rewritten, not deleted**. **Do not** clamp `left`
into `[22px, calc(100% - 22px)]`: that decouples the handle from the `clipPath` edge it sits on, a
worse bug wearing a fix's clothes. **Do not** remove `overflow-hidden` from the image stage; it keeps
the rasters inside the rounded frame. `overlayStage` (`:182-190`) is shared with onion-skin and
heatmap, neither of which has a handle: *suggested*, leave it untouched for those two and give wipe
its own wrapper. Say which you did.

### 3.4 The honest answer on the diff, and the mobile-diff question

**Asked plainly: can wipe and onion work on touch, or is a simplified before/after toggle the right
answer? They already work, and a toggle would be a regression.** *Wipe* is a `touch-none` 44 px
Pointer Events handle with capture (§1D), a full 44 px at every position after §3.3; *onion-skin* is
a native `<input type="range">` (`:338-347`) in a `min-h-11` label, touch-driven by the platform; and
*side-by-side*, the default, already degrades below 480 px of container to a stacked full-width
Before-above-After pair — which at 375 px **is** the simplified mobile diff, needing no gesture (§1C).

A fifth "Before/After toggle" mode would therefore (a) duplicate what `side-by-side` already does on
a phone, (b) trade a *spatial* comparison for a *remembered* one, strictly worse for a Keep/Undo
decision, and (c) cost three contract edits — the unit loop at `AgentDiffViewer.test.tsx:120-130`, the
e2e assertions at `agent-run.browser.spec.ts:5266-5288`, and `docs/manual/agent-run.md:655-661`.
**Refused; report it as a deliberate non-build** with the 259 px measurement behind it.

One real touch cost remains unfixed: a drag beginning 1 px off the handle scrolls the sheet instead
of wiping. Tap-to-position on the stage would fix it and would also let an accidental brush move the
divider. Not obviously right — §5.7, reported not taken.

### 3.5 The consent invariant — stated, then pinned

> **A gesture may never resolve a decision. Keep, Undo, Approve, Decline, Revert and Stop are
> reachable only by a press on a labelled `type="button"` control that carries the action in its
> accessible name. No swipe, fling, long-press, drag, or double-tap on any review surface keeps,
> undoes, approves, declines, reverts, or stops anything — at any width, on any pointer type.**

Pinned by a new source-text guard, `src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts`
(a `.ts` file — §1G):

1. Over `DeferredMilestoneReview.tsx`, `AgentConversationThread.tsx`,
   `AgentRunDecisionPresentation.tsx`, `PlanReviewCard.tsx`, `AgentRepairOfferCard.tsx`,
   `AgentDiffViewer.tsx`: **no** `onTouchStart`, `onTouchEnd`, `onTouchMove`, `onDoubleClick`, and no
   identifier matching `/swipe/i`. Blank block comments first with the local two-line strip
   `containerQueryLayout.test.ts:33-35` already implements — its rationale, quoted from
   `scripts/check-ui-contract.ts:63-80`, is that a guard firing on its own documentation teaches
   people to delete the explanation. **Reimplement locally; do not import from `scripts/`.**
2. In `DeferredMilestoneReview.tsx`, `onClick={() => onKeep(card)}` and `onClick={() => onUndo(card)}`
   are present, and `onKeep(`/`onUndo(` appear nowhere outside an `onClick` binding.
3. `AgentDiffViewer.tsx`'s `onPointerDown` count is 1 and `role="slider"` is present — the pointer
   handlers live only on the divider. This keeps §3.3's restructure from arming the image stage.

The docblock states the invariant verbatim, names its ADR-less status and §2.4's escalation rule, and
cites `AgentRunWorkspace.tsx:5135-5144`.

### 3.6 Coarse-pointer sizing on the review surfaces — three edits, no new anything

Using the repo's arbitrary-variant idiom (`ProjectCard.tsx:146`) and holding the 44 px house floor
rather than the 24 px legal one:

1. `AgentRunDecisionPresentation.tsx:149` and `AgentRepairOfferCard.tsx:114` — each `<summary>` gains
   `min-h-11 content-center`, copying that part of `PlanReviewCard.tsx:370` verbatim.
2. *Suggested, easy to decline:* `AgentConversationThread.tsx:82` — the action row's `gap-2` becomes
   `gap-2 [@media(pointer:coarse)]:gap-3`, giving a thumb 12 px between `Approve` and its destructive
   neighbours instead of 8. Decline it if the variant's measured bytes are not worth 4 px; say which.

**Deliberately NOT done:** no visual re-ordering of the batch bar into the thumb zone
(`agent-ux-a11y-audit.md:642-646` bans `order-*` / `flex-col-reverse` here because focus order follows
visual order; AX11 puts the bar above the `<ol>` and it stays); no sticky or fixed action bar (it
needs `AgentWorkspaceShell.tsx` ownership this lane lacks, and a fixed bar over a scrolling consent
list is how a person presses the wrong card's Undo); and **no `pointer:coarse` branch that changes
what is shown rather than how big it is** — a coarse pointer must never see different *evidence*, or
"what did I approve" starts depending on the device.

### 3.7 The proof: the first touch-emulating agent spec

New `tests/e2e/touch-agent-run.browser.spec.ts`. **The filename is chosen so the shared config needs
no edit:** `playwright.agent.config.ts:12-13`'s `testMatch` is
`/(?:agent-run|…)\.browser\.spec\.ts/`, **unanchored**, so a name whose tail is
`agent-run.browser.spec.ts` is picked up. (AX29 uses the same trick with `ghost-agent-run…`; two
Round 6 lanes must not both edit that file. **Verify the match before writing, and if it is wrong,
report it rather than editing the config.**) Header:
`test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } });`, copying
`projects-responsive.home-library.spec.ts:17`. Assertions, in order (readiness polls on quiet ground,
`e2e-discipline.md:85-88`):

1. **Containment.** `getByRole('dialog', { name: 'Agent Run' })` visible with `aria-modal="true"`;
   `assertNoViewportOverflow(page)`; the sheet's box width is `375 - 52 = 323` ±1, which proves
   `--toolbar-w` is still the subtrahend.
2. **Target sweep.** Every enabled `button`, `summary`, `[role="slider"]`, `input`, `select` inside
   `[data-agent-workspace-sheet="open"]` measures `>= 24` in both axes (SC 2.5.8); the subset named
   Keep Edit / Undo Edit / Approve / Keep Result / Undo / Revert / Stop / Decline measures `>= 44`.
   **Report the smallest measured box per group as a number, not a boolean.**
3. **The diff at 375.** Drive a run to a milestone with rasters; `Side-by-side` is
   `aria-pressed="true"` and the frames are **stacked**
   (`beforeBox.y + beforeBox.height <= afterBox.y + 1`) — the container query proving itself.
4. **Wipe extremes.** In `Wipe`, `Home` → `aria-valuenow="0"` and handle `boundingBox().width >= 24`;
   `End` → `100` and `>= 24`. This is §3.3's proof. Then a **real touch drag** on the handle
   (`page.touchscreen` / `locator.dragTo` under `hasTouch`) changes `aria-valuenow`.
5. **The swipe invariant, live.** With a deferred card on screen, drag horizontally ≥120 px across
   the card body (not the handle), then vertically; the card count is unchanged, the same card's
   `Undo Edit` is still present, and `browserErrors.assertClean()`. Per
   `agent-ux-a11y-audit.md:424-430` this must be **real** touch input — a dispatched `TouchEvent`
   proves nothing negative.
6. **A tap keeps.** `page.tap()` (not `.click()`) on `Keep Edit` resolves exactly that card.

### 3.8 Bytes — the answer is zero new modules, and that is the argument

Per `.codex/ax3-bundle-runway.md` §3.5 rule 3 the root is chosen by *who fetches the module*, and
**this lane emits no module** — every change is a class string, one JSX nesting, two `<summary>` class
lists, and tests. There is nothing to route into `agent-review-lazy/`, and minting a module in order
to have something to put there would be the anti-pattern inverted. `.cq-grid-pair` and `.cq-inline`
already exist, so **adding no CSS rule is what keeps the boot delta at zero** — `index.css` is
entry-charged against 0.92 kB of headroom (`check-bundle-budget.ts:186`). Expected delta:
`agent-lazy` **≤ 0.20 kB gzip**; boot, entry, install-precache and the non-Agent aggregate
**0.00 kB**. **Measure it, do not assume it.** Byte-contract rule 2 sets the escalation threshold at
**> 2 kB**: above that, stop and escalate rather than trimming the tests. If a deviation makes a new
CSS rule unavoidable, measure the boot axis specifically and name the number.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/ui/automation/runWorkspace/DeferredMilestoneReview.tsx`
- `src/ui/automation/runWorkspace/DeferredMilestoneReview.test.tsx`
- `src/ui/automation/runWorkspace/AgentRunDecisionPresentation.tsx`
- `src/ui/automation/runWorkspace/AgentRepairOfferCard.tsx`
- `src/ui/automation/runWorkspace/AgentRepairOfferCard.test.tsx`
- `src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts` *(new)*
- `src/ui/automation/AgentConversationThread.tsx`
- `src/ui/automation/AgentConversationThread.test.tsx`
- `src/ui/automation/AgentDiffViewer.tsx`
- `src/ui/automation/AgentDiffViewer.test.tsx`
- `src/ui/automation/containerQueryLayout.test.ts`
- `tests/e2e/touch-agent-run.browser.spec.ts` *(new; named to ride the existing `testMatch`)*
- `docs/manual/agent-run.md` *(one appended subsection under the existing diff-viewer section)*
- `CHANGELOG.md` *(`[Unreleased]`; the layout and target-size changes are user-observable)*
- `.codex/ax33-touch-review.md` *(deviation blockquotes only)*

Everything else is out of bounds — in particular `PLAN.md`, `AGENTS.md`, `src/index.css`,
`tailwind.config.js`, `AgentRunWorkspace.tsx`, `AgentRunWorkspace.regions.test.ts`, every
`AgentRun*Region.tsx`, `AgentWorkspaceShell.tsx`, `src/lib/agentWorkspaceLayout.ts`,
`playwright.config.ts`, **`playwright.agent.config.ts`** (AX29 relies on it too),
`tests/e2e/agent-run.browser.spec.ts`, `tests/e2e/helpers.ts`, and every `docs/adr/*`. If you believe one must change, **stop and say so in the report**. `docs/manual/agent-run.md`
and `CHANGELOG.md` are conflict-prone across six concurrent Round 6 lanes: keep each to one
clearly-titled appended block, and say in the report that you took them.

## 5. Out of scope — with reasons

1. **Any width-conditional hiding of Intake, Settings, or plan authoring.** §3.1: it breaks
   `AgentRunRegion.tsx:18-22`'s invariant, needs workspace ownership Round 6 lacks, and strands a
   draft across the 899/900 rotation `agent-run.browser.spec.ts:739-800` exists to protect.
2. **A fifth diff mode / before-after toggle.** §3.4: `side-by-side` already *is* the stacked mobile
   diff below 480 px of container, and a toggle trades a spatial comparison for a remembered one
   across three pinned contracts.
3. **Any swipe, fling, long-press or double-tap consent gesture** (§2.4, §3.5 — new agent authority by
   `AgentRunWorkspace.tsx:5135-5144`; escalate, never build), **and any batch gesture** (AX11 owns
   batch triage, `ax11-decision-surfaces.md:267-311`, four rounds earlier; this lane makes its bar
   thumb-usable and designs nothing).
4. **Extending the Review Inbox (AX18).** `.codex/ax18-review-inbox.md` was written concurrently with
   this spec and now exists; its §4 owns a new hub section plus `AgentReviewInboxPanel.tsx` and
   **explicitly excludes every file AX33 owns**, so there is no contention. AX33 still does not extend
   it: the panel is Hub-rendered and therefore install-precache-charged against 0.34 kB
   (`ax3-bundle-runway.md` §3.5 rule 3), and no line of it exists to cite. The relationship is the
   other way round — AX18's `{ kind: 'agent-run-decision' }` destination lands a tapped row in the
   sheet, and **AX33 is what makes that landing usable.** Say so in the report.
5. **The three remaining `sm:` sites.** `AgentConversationThread.tsx:67` is a heading + phase label;
   stacking is correct at any width and converting it needs a *new* `.cq-row-pair` rule — a
   boot-charged byte against 0.92 kB of headroom for a cosmetic row. `runLedgerPresentation.tsx:39`
   and `SaveRunAsProcedure.tsx:291` are the same idiom off the Keep/Undo path (history, authoring).
   Report all three so a later lane owns them deliberately.
6. **Raising, lowering or reshaping any bundle constant** (`check-bundle-budget.ts:186-197`), and
   reserving any new `*-lazy/` root. §3.8: there is no module to route. Likewise `src/index.css`,
   `tailwind.config.js`, and any new token or utility — everything needed already exists, and a new
   global utility is a change three programs share.
7. **Tap-to-position on the diff stage.** §3.4: it would fix the off-handle drag and would also let an
   accidental brush move the divider on the evidence a Keep/Undo rests on. Report it, do not take it.
8. **`agent-ux-a11y-audit.md` itself, and `PLAN.md`'s silence on agent-surface responsive checks.**
   The audit is a dated record; the orchestrator owns `PLAN.md` (lane rule 2). Both go in the report.

## 6. Acceptance criteria

Each is independently checkable, and each names how.

1. No `sm:grid-cols` remains in `DeferredMilestoneReview.tsx` or `AgentConversationThread.tsx`, and
   both roots carry `cq-inline`. *Check:* `grep -n "sm:grid-cols\|cq-inline\|cq-grid-pair"` over both
   files shows `cq-inline` once each, `cq-grid-pair` twice / once, and no `sm:grid-cols`.
2. `containerQueryLayout.test.ts`'s `it.each` list has four entries plus a `cq-inline` root assertion
   per added file. *Check:* `npx vitest run src/ui/automation/containerQueryLayout.test.ts` green,
   with the two added rows in the diff.
3. The wipe handle measures ≥ 44 px wide at `aria-valuenow` 0, 50 and 100. *Check:* §3.7 step 4 plus
   the §7 M2 mutation.
4. `AgentRunDecisionPresentation.tsx:149` and `AgentRepairOfferCard.tsx:114` both carry `min-h-11`.
   *Check:* `grep -rn "focus-ring cursor-pointer" src/ui/automation` returns **nothing**.
5. `touchConsentInvariant.test.ts` exists as a `.ts` file and asserts all three clauses of §3.5.
   *Check:* it runs green, **and** `npx vitest run src/ui/automation/AgentRunWorkspace.regions.test.ts`
   stays green — proving the new file did not enter `REGION_MEMBERSHIP`'s universe.
6. `touch-agent-run.browser.spec.ts` runs under `npm run test:e2e:agent-run` and asserts §3.7 steps
   1-6, **with no change to `playwright.agent.config.ts`**. *Check:* the run lists the new file;
   `git status` shows the config unmodified; the report quotes step 2's smallest box per group.
7. Bundle deltas are measured before the first edit and after the last; every axis is `0.00 kB` or
   explained. *Check:* the report quotes both full gate lines from
   `npx vite-node scripts/check-bundle-budget.ts` (run after `npm run build` — which does **not** run
   the gate itself; it is `tsc -b && vite build`) with the five numbers and the per-axis delta.
8. Every §7 mutation ran, produced the named red, and was restored byte-identically. *Check:* the
   report quotes the failing assertion text per mutation and each restored file's `sha256`.
9. `npm run lint` is 0 errors with **≤ 33 warnings** (the ceiling must not grow) and the §7 battery is
   green. *Check:* the report quotes the lint summary line verbatim.

## 7. Verification

Run, in order: `npm run lint` · `npm run typecheck` · `npm run build` ·
`npx vitest run --no-file-parallelism` · `npx vite-node scripts/check-bundle-budget.ts` ·
`npm run docs:check` · `npm run automation:check` · `npm run automation:artifacts:check` ·
`npm run agent:parity:check` · `npm run ui:contract:check` · `npm run test:e2e:agent-run` · a live
in-browser exercise at 375 px with device emulation on. Baseline: **871 test files / ~11,158 tests,
1 skip; lint 0 errors / 33 warnings.** **Never run `npm run test:e2e:agent-run:live` — it is billed.**
**The mutation script follows; a new assertion that has never been red is not trusted.** Restore each
mutation byte-identically and record the `sha256`.

- **M1 — viewport grid returns.** `DeferredMilestoneReview.tsx:116`, `cq-grid-pair` → `sm:grid-cols-2`.
  **Red:** `containerQueryLayout.test.ts`'s "never reintroduces a viewport-breakpoint column grid" for
  that file. Not red ⇒ it was never added to the `it.each` list and AC-2 is unmet.
- **M2 — re-clip the wipe handle.** Move the `role="slider"` div back inside the `overflow-hidden`
  stage. **Red:** §3.7 step 4's `boundingBox().width >= 24` at `aria-valuenow="0"`. **This is the
  mutation that turns §1E.1 from a paper argument into a measurement — if it does not go red the
  clipping hypothesis was wrong; record a DEVIATION and back the fix out rather than keeping an
  unproven change.**
- **M3 — swipe-to-approve.** Add `onTouchEnd={() => onKeep(card)}` to the milestone `<li>`.
  **Red, twice, independently:** `touchConsentInvariant.test.ts` clause 1, *and* §3.7 step 5's live
  drag, which must now show the card resolving. **Both must go red.** If only the source scan does,
  the drag is not reaching the card and the behavioural half of the invariant is unproven — say so
  rather than declaring it held.
- **M4 — shrink a consent target.** Remove `min-h-11` from `Keep Edit`
  (`DeferredMilestoneReview.tsx:118`). **Red:** §3.7 step 2's 44 px assertion, quoting the height.
- **M5 — collapse the summary target.** Revert `AgentRunDecisionPresentation.tsx:149` to
  `focus-ring cursor-pointer`. **Red:** §3.7 step 2's 24 px sweep. **Not red ⇒ that disclosure is not
  rendered in the state the spec drives** — report the gap and prove AC-4 by `grep` alone rather than
  inventing a state to reach it.
- **M6 — break the container container.** Remove `cq-inline` from `DeferredMilestoneReview.tsx:42`.
  **Red:** the new `cq-inline` root assertion. §3.7 step 3's stacking assertion should be
  *unaffected* (the outer sheet is not a container) — note which actually moved; the difference tells
  the next lane where the container boundary really is.

**What this proof does NOT establish — state these as non-claims in the report:**

- **Emulated touch is not a phone.** `hasTouch`/`isMobile` in headless Chromium gives coarse-pointer
  media queries and touch dispatch — not a real digitizer, palm rejection, a software keyboard eating
  40 % of the viewport, iOS Safari's `100vh`, or Safari's gesture handling. Nothing here claims Agent
  Run works on an iPhone; it claims the layout and targets are right at 375 CSS px, coarse pointer.
- **Nothing is claimed about the Intake half** (goal composition, source selector, settings, plan
  authoring at 375 px: they render; usable is untested) **nor about the other agent surfaces**
  (Replay, Compare, Insights, Jobs, the Automation panel — untouched, unmeasured at phone widths).
- **The target sweep is a snapshot of the states the spec drives** — a control appearing only in a
  refusal, a rollback, or a cold-load fallback is not measured. A floor, not universal compliance.
- **The consent invariant is proven for six files at one commit** — a source scan plus one live drag.
  It cannot see a gesture library added later in a seventh file, and does not prove the absence of
  every conceivable implicit-consent path.
- **Container-query behaviour is proven at 375 px and by unit pins, not across the width range**;
  nothing measures 320 px, 480 px, or the 899/900 rotation with touch. And the e2e suite green does
  not mean the `shipped`, `live`, or `agentic` configs are green; they were not run.

## 8. Risks / known failure modes

1. **The clipping hypothesis (§1E.1) is wrong.** Derived from class strings and the box model, not
   observed. M2 is the falsifier and is placed first for that reason. If the handle is not clipped,
   **back the restructure out** — do not keep a JSX change whose justification died.
2. **`stageRef` moves and the wipe maths drifts.** `wipeFromClientX` reads the wrapper's rect. Same
   width ⇒ maths holds — but only if the wrapper carries no padding or border. Any `p-*`/`border`
   silently offsets every drag, with no unit-level failure. The comment at
   `AgentDiffViewer.tsx:180-181` is the warning: rewrite it, do not delete it.
3. **The membership matrix goes red for a comment.** `AgentRunWorkspace.regions.test.ts:81-103` pins
   exact owners over strings like `'<DeferredMilestoneReview'`; a new docblock quoting one reds the
   suite in a file that renders nothing. Keep the guard a `.ts` file; quote names without their `<`.
4. **Shared-file conflicts.** `docs/manual/agent-run.md` and `CHANGELOG.md` are shared across six
   Round 6 lanes — one appended, clearly-titled block each. And `playwright.agent.config.ts` is
   deliberately *not* owned: AX29 depends on the same unanchored `testMatch`, so if the filename
   trick fails, **report it — do not edit the config**.
5. **The e2e drag proves nothing negative.** `agent-ux-a11y-audit.md:424-430` is explicit that a
   synthetic no-op distinguishes nothing. M3 exists so the drag is shown *capable* of resolving a card
   before its non-resolution is read as safety. **If M3's e2e half does not go red, do not report the
   invariant as behaviourally proven.**
6. **Scope creep, two flavours.** Hiding Intake at 375 px looks obvious and cheap once the sheet is
   open — it is §3.1 and three hard stops deep. And the a11y audit is seductive but mostly closed
   (§1D): verify every finding against source before acting on one.
7. **Byte drift from arbitrary variants.** `[@media(pointer:coarse)]:` emits a full media block per
   distinct utility. §3.6.2 uses exactly one; if a sweep tempts you into a dozen, measure first and
   remember the 2 kB escalation threshold.
8. **The 30-minute Codex job cap** (`job_max_runtime_seconds = 1800`) against a serial e2e suite with
   a 120 s per-test timeout. Write the spec early, run it once, and leave the full battery to the
   final sweep rather than iterating through it.

## 9. Report

Return: the diff summary per file; both bundle-gate lines with the five numbers and the per-axis
delta; the lint summary line verbatim; the six mutation results with the quoted failing assertion
text each — and, for M2/M3/M5, an explicit statement if one did **not** go red and what that means;
the smallest measured target box for both groups in §3.7 step 2 as numbers; every deviation you
recorded as a blockquote in this file; and every non-claim from §7 in your own words.

Separately, as findings for the orchestrator rather than work you did: that no `PLAN.md` entry
records a responsive check of the Agent Run surface at any phone width and that this app's supported
width is defined by `PHONE_WIDTHS` in two spec files rather than any document (§1A); the three
remaining viewport-breakpoint sites left in place (§5.5); the off-handle drag/scroll trade not taken
(§5.7); that AX18 now exists and AX33 is the landing surface for its `agent-run-decision` rows rather
than an extension of it (§5.4); and the
exact `PLAN.md` paragraph to apply, in the `## Agent-experience AX33 — <title> (<date>) <emoji>` form.

Do not claim any suite is green that you did not run, and do not claim the surface "works on mobile"
— claim exactly what §7's non-claims allow.

## Implementation deviations (2026-08-27)

> **DEVIATION (implementation, 2026-08-27): the §1B/§3.2 anchors moved under AX11's batch bar.**
> The three viewport grids and roots are at `DeferredMilestoneReview.tsx:276` (image fallback),
> `:313` (the Keep Edit / Undo Edit consent pair) and root `:137-140` — not `:79`/`:116`/`:42`.
> `AgentConversationThread.tsx:66`/`:75` matched. All three converted as specced; the guard's
> `it.each` has four entries plus per-file `cq-inline`-root and `cq-grid-pair`-count pins.

> **DEVIATION (implementation, 2026-08-27): `AgentRunWorkspace.regions.test.ts` no longer exists.**
> AX2 split membership into per-region `runWorkspace/<Region>.membership.test.ts` suites over the
> shared scanner `src/test/agentRunRegionMembership.ts`, and since IMP61D that scanner walks every
> **non-test `.ts` AND `.tsx`** under `runWorkspace/` (spec §1G said `.tsx`-only, so "a `.ts` file"
> is no longer what keeps the guard outside the universe — being a **`.test.ts`** file is). AC-5's
> second check ran `AgentRunDecisionRegion.membership.test.ts` instead: green.

> **DEVIATION (implementation, 2026-08-27): §3.5 clause 2's exact strings died with AX11.**
> `onClick={() => onKeep(card)}` no longer exists — presses route through `singleKeep`/`singleUndo`
> (which also cancel an in-flight batch undo), and `onUndo(` legitimately fires outside any JSX
> handler in the batch-undo effect (`DeferredMilestoneReview.tsx:87-107`). Built instead, strictly
> stronger: `touchConsentInvariant.test.ts` asserts the ONLY JSX event-handler attribute in
> `DeferredMilestoneReview.tsx` is `onClick=` (a per-file allowed-vocabulary assertion covers all
> six surfaces), plus the four press bindings `singleKeep(card)`/`singleUndo(card)`/
> `keepAllPassed`/`confirmBatchUndo`.

> **DEVIATION (implementation, 2026-08-27): the §2.4 written-position anchor moved.** The "deleting
> a human decision point is new agent authority that needs its own ADR" comment sits at
> `AgentRunWorkspace.tsx:5186` (was `:5135-5144`).

> **DEVIATION (implementation, 2026-08-27): §3.7 step 4's `boundingBox().width` cannot see
> clipping.** `getBoundingClientRect` (which `boundingBox()` wraps) ignores ancestor `overflow`,
> so the spec's own assertion would have passed with the handle half-buried and M2 would have been
> an equivalent mutant. The e2e spec measures a **clip-aware visible box** (the handle's rect
> intersected with every `overflow != visible` ancestor rect) and asserts ≥43.5px at 0% and 100%.
> M2 was re-run against this measurement and goes red ("visible handle width at 0% is 23.0px" —
> the 1px stage border accounts for the delta from the paper-predicted 22), so §1E.1's clipping
> hypothesis is confirmed as a measurement, not a paper argument.

> **DEVIATION (implementation, 2026-08-27): §3.7 step 2 measures label wrappers for check
> controls.** A raw `input[type=checkbox]` box is ~16px by design; the shipped convention the
> audit cites (§5 `:666-668`) is that the `min-h-11` `<label>` wrapper is the target. The sweep
> measures `closest('label')` for checkbox/radio inputs and the control itself otherwise.

> **DEVIATION (implementation, 2026-08-27): §1A's "nothing opens Agent Run below 720px" is
> stale.** `agent-run.browser.spec.ts` now drives eight 390px-viewport passes (`:1149`, `:1440`,
> `:1535`, `:2322`, `:5251`, `:5760`, `:5855`, `:6239` at HEAD `777a2d84`) — the narrow-viewport
> canary the round brief names. Still true at spec time: none used touch emulation, none went
> below 390, and none reached the milestone triage list; `touch-agent-run.browser.spec.ts` is the
> first to do all three.

> **DEVIATION (implementation, 2026-08-27): §3.3 built with one edit to the shared stage helper.**
> `overlayStage` (onion-skin + heatmap) kept its markup but no longer binds `stageRef`; wipe
> renders its own two-layer wrapper (unclipped outer wrapper carrying `stageRef` and the sibling
> 44px handle; inner `overflow-hidden` stage keeping the rasters in the rounded frame). The
> `:180-181` direct-child comment was rewritten, not deleted; no `left` clamp; `wipeFromClientX`
> unchanged (the wrapper has zero padding/border, same width as the stage).

> **DEVIATION (implementation, 2026-08-27): §3.5's guard gained a fourth describe.** The two
> "Measurement details" disclosures render only in repair/fail states the touch spec does not
> drive (M5 would have been un-reddable in e2e, exactly as §7 anticipated), so
> `touchConsentInvariant.test.ts` also pins both summaries' `min-h-11 content-center` class
> strings at source level. AC-4 is therefore proven by grep AND a fail-closed unit pin.

> **DEVIATION (implementation, 2026-08-27): §3.6.2 declined, with the measurement.** The
> coarse-pointer `gap-3` variant was built once on a throwaway diff, measured, and reverted
> byte-identically (sha256 `5f85f79b…377c` before and after). Measured with the probe: boot
> 521.14 → 521.12, agent-lazy 291.04 → 291.06 — the new ~70-raw-byte CSS media rule is **inside
> the ±0.02–0.03 kB gzip content-hash noise floor**, so its true boot cost cannot be distinguished
> from zero by this gate, but it is structurally a new boot-charged CSS rule against 0.86 kB of
> boot headroom, bought for 4px of spacing between controls the sweep already measures at ≥44px.
> Declined per the round forecast; the sweep's measured minimum stands in the lane report.

## Amendment — § 3.5 narrowing for the Canvas Reply strength rail (2026-09-03, orchestrator-owned)

> **2026-09-03 narrowing — one captured release on one strength rail may resolve one `approve`.**
>
> AX33 § 3.5's sentence holds byte-unchanged everywhere else, in both halves: a gesture may never resolve a decision, and Keep, Undo, Decline, Revert and Stop remain reachable only by a press on a labelled `type="button"` control carrying the action in its accessible name — at any width, on any pointer type.
>
> **Narrow:** on `runSource === 'local-planner'` only, one `role="slider"` Canvas Reply strength rail, bound to one pending proposal in the three scalar previewable families, may resolve **only** the `approve` decision, and only from (a) a pointer captured by that rail from a pointerdown inside its own ≥ 44 px hit area, or (b) `Enter` while that slider holds focus. The rail carries the action in its accessible name and its settled exact values in `aria-valuetext`, and the phone peek strip's labelled `type="button"` control `Apply <N>%` is a first-class twin of the same act. No swipe, fling, long-press, double-tap, wheel, hover, focus change, canvas drag, or ambient gesture resolves anything, on the rail or anywhere else.
>
> **Count:** one release resolves one review of one proposal. It authorizes no second use, no neighbouring value, no other decision, and no other surface.
>
> **Revoke:** pointercancel, lost pointer capture, a pointerdown that began outside the hit area, Escape, transient-slot or displayed-frame loss, run source change, document/run/action drift, slow-device withdrawal, and unmount each cancel without resolving. Removing the rail restores the invariant's absolute reading with no migration.
>
> The guard file `src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts` gains the rail in its `REVIEW_SURFACES` list under this carve-out, retaining every clause for every other surface and proving that no gesture other than the two named above resolves any decision on the rail.
>
> Source: `.codex/cr3-the-handle.md` § 2 (ADR draft), minted alongside the ADR 0034 second amendment per `.codex/north-star-canvas-reply.md` § 11.9. The guard edit named in the last paragraph belongs to the integration lane that owns the exhaustive `touchConsentInvariant` scan list (north-star § 11.11), not to this record.
