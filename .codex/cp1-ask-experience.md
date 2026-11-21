# CP1 — Ask interaction, UI and UX specification

**READ FIRST:** `AGENTS.md`, `PLAN.md`, [CP program](north-star-creative-partner.md), [CP0](cp0-contracts-and-decisions.md), [e2e discipline](../docs/agents/e2e-discipline.md). This is target behavior, not a description of a shipped feature. CP04 owns controlled presentation; CP19 alone integrates shared hosts. Domain ownership and wave edges are in [CP4](cp4-execution-and-verification.md).

## 1. People and tasks the design must serve

| Person/situation | What they want | Design consequence |
|---|---|---|
| Casual editor with an imperfect photo | Ask normally and get a useful first result | No workflow/provider/recipe wizard before useful local work; honest capability-aware suggestions |
| Person with a strong taste but little editing vocabulary | Show what feels right and refine it | Real comparisons, pointing, Neither/Too Similar, revisable choices |
| Experienced editor | Stay in control, use ordinary tools, preserve existing edits | Explicit graph admission, manual reconciliation, native History, optional explanations |
| Busy photographer editing a set | Establish direction once, review exceptions | Exact set scope, genuine adaptation, complete outcomes and Activity |
| Returning project owner | Resume a recognizable direction | Named saved context, explicit preferences and unresolved decisions; no fabricated resumed conversation |
| Privacy-conscious/offline user | Understand what works locally | Local route remains usable; model assistance requires explicit recipient/content review |
| Keyboard/touch/screen-reader user | Complete the same task without a mouse | Equivalent region/comparison controls, stable focus, restrained announcements and reachable canvas |

Primary success is a result they want to keep with little rework. Fewer clicks that hide choices or produce a poor photograph are not improvement.

## 2. One workspace and one runtime

Ask is the stable editor/Library entry. It opens or focuses an existing assignment; it does not start work, select unseen targets, approve sharing, or publish. Entry payload contains origin, requested scope, optional draft text, compatible legacy-route hint and focus-return identity only.

The header contains **Ask**, scope, a compact involvement selector, **Context**, **Activity**, and collapse/close. This is one panel with different bodies, not three columns. Context/Activity preserve composer text, caret and conversation scroll. The canvas remains the principal result surface.

Scope labels: **This Photo**, **Reviewed Area**, **Project · N Photos**. A normal editor selection is only available context until copied/reviewed into the assignment. Changing active document never retargets an assignment silently. Show the original assignment thumbnail and an explicit switch/return option.

Proposed components under `src/ui/automation/agentRun/creative/partner/`:

| Component | Responsibility |
|---|---|
| `AskWorkspaceFrame` | Stable header/body/composer/action geometry; responsive presentation |
| `AskHeader` | Scope, involvement, Context/Activity and collapse; no execution effects |
| `AskConversation` | Human requests, working interpretation, meaningful choices and settled outcomes |
| `AskComposer` | Multiline draft, attachment/region actions, scope, Submit/Change Direction |
| `AskDecisionSlot` | One current necessary decision: sharing, region, taste, Keep, set approval or recovery |
| `AskCanvasStatus` | Actual draft/progress/reference state and compare; no independent state authority |
| `AskContextPanel` | Included brief/references/constraints, provenance, exclusions and sharing summary |
| `AskActivityPanel` | Live work, saved jobs, attention, outcomes and exact review navigation |
| `AskAdvancedDetails` | Recipes, capability details, provider management and technical receipts |

Readonly view models and specific intent callbacks are mandatory. Component visibility, open state, button labels and mode values cannot authorize operations. Keep a single composer instance across layout/phase transitions.

## 3. Geometry, density and styling

Use existing dark pro tokens, 12–13px chrome, crisp borders, theme radius and 150ms transitions. State colors belong on icons/borders/fills; text stays primary/secondary. No animated token stream, giant empty hero, decorative agent avatars, beauty meters or multi-agent council UI.

Start from existing Agent workspace dimensions: 380px minimum, 460px default, 640px maximum; current narrow boundary is 899px. Validate these rather than adding another independent breakpoint system.

- Desktop: Ask replaces the right dock while open. Header/composer/active decision stay visible, body scrolls independently. Preserve at least a useful 360px-wide canvas region; first reduce the panel toward its minimum, then use sheet presentation when layout cannot satisfy that constraint. Existing user panel widths remain respected when space permits. **Amended 2026-09-07 (R72):** that sheet presentation is chosen by layout viewport height as well as width — at or below the 640px short-viewport threshold the chrome already compacts at, the column cannot hold the compacted header, one decision and the composer together (measured 132px of header band against a 167px header at 1440 × 500), so the workspace presents as a sheet there too. **Amended 2026-09-07 (R94):** the height at which that chrome compacts is a separate and higher threshold than the sheet one, because between them the column is kept while the uncompacted 248px header only fits from 775px (measured 133px of header band at 1440 × 660, with Show Editor Panels reported covered by other chrome), so the header, body floor, decision cap and composer compact at or below 800px while the workspace still presents as a column.
- Manual tools: a single Show Editor Panels action restores Layers/Properties and collapses Ask to its persistent status/composer affordance without ending the assignment. Returning to Ask restores its body, draft and focus. Qualify this lifecycle before promising work continues while the dock is restored.
- Tablet: explicitly test 900–1100px and portrait/landscape. Do not stack the original dock, Ask and Context beside each other. Reflow does not remount the assignment or discard a pending operation.
- Phone: full review sheet for text/detailed choices; nonmodal peek for image inspection, marking and comparison. Peek exposes labelled Open Ask, current state and relevant action; the canvas remains operable. No essential gesture-only navigation.
- Virtual keyboard: use visual viewport and safe-area data; focused text and submit stay visible. Avoid repeated whole-canvas relayout as keyboard metrics change. Collapse to peek restores a usable image without losing the typed request.
- Target size: at least 44×44 CSS pixels for touch actions. Space Keep and discard/Stop so a misplaced tap cannot select its neighbor.
- Candidate choice: desktop side-by-side only when both remain meaningfully inspectable; phone uses one synchronized viewport with A/B tabs. Maintain zoom/pan and region reference when switching.
- Narrow chrome prioritizes task identity/scope; involvement is secondary, and Context/Activity share an accessible view switcher. Show one real stage sentence and one necessary decision. Fold settled interpretations/receipts, while unmet required clauses remain visible in a partial-result card.
- Loading optional chunks: preserve entered text and a local status; failure offers retry or supported local/manual route. A cold offline unavailable module is not an empty screen.

## 4. First-use journey

### No photo yet

Ask opens without a tutorial wizard. Copy: **Open or create a document to preview an edit**. The composer accepts draft text. Submit with no subject preserves it, presents Open Photo…/Create Document as applicable, and announces the missing subject once.

Cancel a file dialog: return focus to its opener, retain words. Open a photo successfully: show its thumbnail/name and inspect source eligibility. Do not auto-submit a previously blocked request. The user chooses Show Me once the source is ready.

Example suggestions fill the composer; they never submit, request a provider, or mint authority. Generate them from available capabilities and current source, not from five privileged routing phrases.

### Photo already open

Display “What would you like to change?” with an optional short example set. Default scope is This Photo; default involvement is Work With Me once that behavior is implemented. No mandatory provider choice for local work.

Check source shape/resource admission before costly capture. For an unsupported existing graph, say which part is unsupported and offer a real editor/legacy route within the same assignment. Do not strip layers/effects, clear selections, flatten, resize or create a reduced copy silently. A reduced-size copy is a separate explicit action naming its dimensions; it does not qualify the original for final Keep.

## 5. Request interpretation and partial work

For “Editorial summer evening, natural skin, remove the car,” show a compact working interpretation: warmer light; natural skin objective; remove car. The capability layer separately classifies these clauses. Warming may be supported, skin may require a reviewed area and subjective judgment, car removal may need a guided local workflow.

Do not make every clause an approval checkbox. Display only uncertainty that changes the result. One specific question is preferable to a generic “clarify” dialog. If useful independent work exists, present a supported partial draft with the unmet clause visible; do not claim the whole request complete.

Before an on-device brief exists, a refused single-clause request stays in the conversation. It does not carry an unmet clause into a later, independent draft. A compound request still records unmet clauses in its brief so they can be seen and withdrawn. [ADR 0166](../docs/adr/0166-ask-keeps-an-initial-refusal-in-the-conversation.md) records the decision.

Local unknown wording remains in Ask. Offer relevant bounded controls or **Use a Model…** with reviewed sharing. Never map an unknown aesthetic adjective to the only available warming operation. Never make a provider request because local parsing failed.

Provider preparation must show recipient, selected text/images/references, derived-image sharing scope and bounded request allowance. Details can expand, but the recipient/content/consequence cannot be hidden solely in Advanced. Cancelling leaves the original request/local draft intact. See CP0/CP2 for exact covered-request admission.

Corrections update clause identity deliberately: “less warmth everywhere” refines global warmth; “keep this face lighting” adds an applicable constraint; “ignore the dress constraint” removes only that clause. Preserve source wording and prior decisions for this live session, but do not persist raw conversation by default.

Conversational repair is required: “that one” resolves only to a uniquely inspected candidate; “same but less” resolves to the last single discussed property or asks which quality; “no, I meant the background” revises scope through reviewed targeting; “actually leave it” dismisses the pending change after identifying its scope; “why did you do that?” explains the current result without starting work. A plain “yes” may answer a pending aesthetic question, but never means Keep, Send, export or set approval. Ambiguous short replies retain their text and useful state instead of weakening every parameter.

## 6. The continuous editing journey

The required core story is:

1. Submit a supported whole-photo request and see a checked draft.
2. Say “a little less, everywhere”; update the global owned treatment with no region prerequisite.
3. Mark a face area, inspect/refine it, and request an admitted local change.
4. Compare to the named reference. Keep exactly the checked selected draft.
5. Say “now a little more contrast overall”; continue in the same assignment after the regional Keep.
6. Keep again; Undo and Redo traverse the two complete kept edits correctly.

The composer after a draft says “What would you change next?” Default scope is whole photo unless explicitly selected/pointed region context says otherwise. A visible removable scope chip makes that choice inspectable. Choosing Whole Photo changes the correction target, not unrelated protected-area constraints.

Progress never steals focus. People can type while planning/rendering/checking. Cmd/Ctrl+Enter submits Change Direction when supersession is supported. Multiple rapid submissions leave one latest successor; no hidden render/provider fan-out. A late result cannot replace the newest draft or re-enable old Keep.

During atomic Keep, keep the composer editable and retain the newest submitted successor. Copy: **Keeping this edit. Your next direction is ready.** Start it only after proven settlement and rebinding. Stop cancels the queued successor. Uncertainty blocks it while preserving its words.

## 7. Screen and action state table

| State | What the user sees | Primary/secondary actions |
|---|---|---|
| No subject | Preserved draft and subject explanation | Open Photo…; Create Document where applicable |
| Checking source | Thumbnail, words, Checking this photo… | Cancel check/return; no Keep |
| Ready | Labelled composer, scope and optional mode | Show Me; attach/mark |
| Needs interpretation | One concrete question or supported route | Answer/select; preserve original |
| Needs sharing | Exact recipient/content/allowance | Send Reviewed Request; Cancel |
| Planning | Last settled image, truthful stage | Change Direction; Stop |
| Progressive render | Labelled Draft Preview; last settled reference | Change Direction; Stop; no Keep |
| Exact checking | Checking Draft… with current visual | Change Direction; Stop; reason Keep unavailable |
| Checked draft | Actual checked candidate and named compare reference | Keep; Another Direction; correction |
| Region mode | Boundary, polarity/reference and retained words | Use This Area; Refine; Cancel |
| Taste decision | Real A/B views and question | Prefer A/B; Neither; Too Similar |
| Publishing | Keeping This Draft… | No duplicate Keep; successor words and Stop remain available |
| Kept | Brief receipt and current editable result | Continue asking; native Undo; optional Save Direction… |
| Source changed | Human's current photo and historical draft status | Continue From This Photo; inspect old view when safe; Dismiss Draft |
| Paused | Last checked draft and actual pause state | Continue; Stop; inspect |
| Stopped | Truthful completed/not-started outcome | Continue From Here; review; separate Undo |
| Limit reached | Best retained draft and specific exhausted dimension | Review Draft; explicit Continue Refining allowance |
| Partial draft | Useful result plus unmet clauses | Keep Supported Changes; guided next action |
| No change recommended | Original/current photo plus reason | Use Current Photo (no history command); Another Direction |
| Recovery required | Known versus unknown outcome, persistent status | Supported inspect/reconcile/revert actions only |

Use a single current primary decision slot. Do not stack region acceptance, provider consent, final Keep and recovery as competing bright buttons. Runtime determines valid next actions; disabled primary actions include a concise reason.

## 8. Involvement selector and behavior

The normal header shows the chosen mode, with an optional three-choice popover. Do not ship permanently disabled aspirational tiers. During the local pilot expose only implemented behavior; expand choices after CP03/07/08 qualification.

- **Guide Me:** “Help me make the important decisions.” It asks before typed meaningful creative changes. Mechanical substeps serving one visual purpose run together. Use This Direction advances a draft, not native History.
- **Work With Me:** “Make progress and bring me the choices that matter.” Recommend one coherent result, accept steering and ask about material aesthetic conflicts.
- **Finish for Me:** “Prepare your best editable result for me to keep.” Resolve reasonable taste ambiguity within explicit constraints; return a checked result and all unmet clauses. First-use explanatory copy stays inline. If usability work finds the label misleading, use Prepare a Finished Draft.

The selected mode and effective timing must agree. If switching during a stage, show Applies after this step. Mode change retains source, draft and valid unchanged sharing; it never widens operations, images or request allowance. Reducing involvement at a pending taste choice may release the already-covered next stage of that submitted work. It cannot resolve missing permission, target or protection decisions. Switching on a ready final draft does not restart work. Stopped/recovery state remains stopped/recovery.

Keep mode understanding distinct from confidence/trust/boldness. No automatic graduation. A contextual Stay Close/Explore Further updates the creative brief, subject to current scope.

Common non-warmth exemplar: **Make this indoor portrait feel natural; keep the window atmosphere.** Guide presents a useful supported draft and a visible subject-area/window tradeoff; Work recommends a composed treatment and asks only if those goals materially conflict; Finish resolves the supported tradeoff, checks and optionally revises, then returns the draft and any unresolved concern. The subject area is explicitly reviewed, never implied face detection. In a study with mode labels hidden, people should identify these behavior differences. A result with an unresolved required clause is always **Partial Draft**, even in Finish mode and after Keep Supported Changes; Activity retains that disposition. Budget exhaustion cannot turn partial work into finished success.

## 9. Regions, protection and refinement

Mark Area enters a detached region workflow. Preserve text/caret/tool. Pointer-up stages a ring; it never accepts it. The drawn ring is the default proposed boundary. Show one primary **Use This Area**, plus optional Find Local Match, Refine Boundary and Cancel. Choosing a model candidate changes the proposed boundary; the same Use This Area action accepts it. There are not two acceptance clicks for the same ring. Find Local Match is explicit and cancellable, and failure leaves the usable ring.

Candidates are proposed boundaries. Labels remain honest: Subject, Background, Skin Estimate, experimental Sky Estimate where actually available. Skin is not a face class; the bundled local model is not arbitrary-object recognition. Matching percentages describe overlap, not model confidence.

Use This Area binds mask/source/reference/polarity and returns focus to the composer. It does not alter ordinary editor selection or History. Cancel restores previous view/words/tool unless the person deliberately chose a different tool themselves. One active target can change while prior treatment masks and the explicit protected area remain. CP0 defines the final three-region bound; show an actionable limit instead of deleting earlier edits. The accepted area remains described in the phone peek strip.

Refinement has Add/Subtract, size, edge softness, Undo/Redo Boundary Change, Reset Boundary, Use This Area and Cancel. Boundary history is local until acceptance. Overlay distinguishes hard interior and feather transition; color alone does not convey polarity.

Protect This Area means edit the accepted mask's complement. Caption: **Keep this area as shown in [reference thumbnail]**. Show exact unchanged support separately from blended edges. The reference cannot silently advance. Update Protected Appearance requires showing and accepting a new reference.

Keyboard alternatives include existing-selection copy, a numeric rectangle and a polygon cursor. Arrow keys move the document cursor, Shift increases step, Space adds a point/dab, Backspace removes the last polygon point, Enter closes geometry; final acceptance remains a button. During refinement Escape cancels the unfinished stroke first, then the mode. Two-finger touch navigation cancels an unfinished one-finger mark while preserving completed strokes.

## 10. Taste comparisons, borrowing and vetoes

Comparisons appear when requested or useful, not as compulsory onboarding. Initial deterministic local questions vary exposure or temperature while holding the other coordinate fixed. Labels describe real changes, not praise such as professional/cinematic when only a scalar differs.

Desktop equal previews share zoom/pan. Phone A/B tabs change the viewed candidate only; swiping or hovering never records preference. Explicit Prefer A/B, Neither and Too Similar actions have different semantics. Current favorite stays available. Done Comparing returns the favorite to Ask without publishing.

Prefer chooses a branch and allows refinement. Neither asks what should change or returns to the current draft; it creates no inferred directional preference. Too Similar may widen one bounded comparison once, then report no clear difference. Revisiting a decision invalidates its dependent proposals and generates a fresh branch rather than rewriting recorded choices.

First borrowing controls are **Use This Warmth** and **Use This Exposure**. Chips identify A/B and open the source comparison. A new compatible graph combines exact admitted parameters; text says that, rather than promising full color/lighting transfer. Richer property bundles appear only as CP06/09 qualifies them.

Avoid This opens a scoped veto: Too Warm/Cool/Bright/Dark or written reason. Generate one supported counterexample and ask whether it is closer. Only confirmation creates the local bound. Unsupported “waxy skin” remains a semantic concern; do not fake its solution with global exposure. Conflicting vetoes offer revisiting choices. Remember for This Project is a separate explicit save path.

## 11. Keep, compare, manual edits and failure

Keep binds the selected exact checked displayed frame. During Original or another view-only comparison, return to the selected draft before Keep becomes actionable; never commit a frame the user is not reviewing. Reference labels distinguish Original at Assignment Start, Last Kept and a named retained candidate. Releasing an old reference produces an honest unavailable state.

One Keep creates one native command. Subsequent auditions create none. A no-change result creates no artificial history entry. Keep never saves a taste preference automatically. Receipt: **Kept. You can continue from this version.** Show meaningful change summary, not internal witness accounting.

Manual revision makes dependent drafts historical. Copy: **You changed the photo in the editor. Continue from this version?** Continue From This Photo rebuilds source/region/proof bindings while preserving the user's edit. Compare Previous Draft is view-only if valid resources remain. Dismiss Draft does not revert manual work. Follow This Edit is a separate explicit demonstration route.

Before-publication proof/render failure can truthfully say the photo is unchanged only after that is established. Offer a smaller supported change, boundary adjustment or appropriate editor route. No generic retry button for an unsupported action.

Stop first says Stopping… until settlement. Then distinguish unchanged, kept edits remain, draft available, unfinished set or uncertain result. Never imply rollback. Uncertain publication stays prominent and blocks mutation; friendly copy cannot bypass quarantine. Put Back and Undo use their established exact current-head checks.

## 12. Keyboard, focus and assistive behavior

- Enter sends; Shift+Enter inserts a newline; Cmd/Ctrl+Enter also sends. IME composition never submits or dismisses. Updated 2026-11-14 to match the shipped composer keyboard behavior.
- Reopening Ask focuses the current blocking decision when one exists, otherwise the composer/prior meaningful control. It does not create another assignment.
- Completion announces politely once and never steals focus from typing. Use one shared live status source; do not announce every slider tick or streamed token.
- Escape acts on the innermost gesture/dialog/disclosure, never bubbles into a second destructive action. Explicit Stop remains reachable.
- Modal review traps focus and makes unrelated UI inert. Desktop panel and nonmodal peek do neither. Portalled controls retain automation shortcut-boundary markers.
- Region acceptance restores caret; provider dismissal returns to its invoker; Context/Activity return restores body scroll and draft.
- Resize supports the existing keyboard separator, arrows and Home/End with values. Pointer cancellation ends resize cleanly.
- Focus styles, labels, selected states and non-color indicators meet existing UI contracts. All icon-only controls have names and useful tooltips.
- Test 320/375/390/736/900/1024/1440 CSS-pixel widths, 200% text zoom, narrow landscape, virtual keyboard and reduced motion. Do not remount live subtrees at breakpoints.

## 13. Acceptance stories and measured comprehension

CP18 owns real mounted scenarios; screenshots alone do not prove behavior:

1. Type before opening a photo, cancel file selection, reopen, choose a source; no lost draft or automatic submission.
2. Several supported paraphrases, an ambiguous phrase and an unsupported request remain in Ask with faithful dispositions.
3. Global → global correction → accepted local edit → Keep → global continuation → Keep produces exactly two native history commands and reversible frames.
4. Supported plus unsupported clauses produce a partial result with unmet work still visible after Keep.
5. Cancel sharing review; prove zero transport and retained local state. Authorize once; prove exactly covered transport.
6. A/B/C rapid steering with reversed completion order displays/keeps only C.
7. Keep races with Stop and successor text; record zero/one commit truthfully and block uncertain continuation.
8. Manual effect edit during preview survives reconciliation and next Keep; Undo/Redo never revives stale draft authority.
9. Phone keyboard → mark → cancel → mark → refine → accept → Keep retains input, reachable actions and correct pointer ownership.
10. Compare, Neither, Too Similar, borrow, revisit a decision and confirmed veto retain correct meanings and no native history until Keep.
11. Switch involvement in every CP0 state; users predict next stopping point and no request/scope change occurs merely from switching.
12. Source refusal for every unsupported graph/size is actionable and performs no destructive conversion.

A task-based user pilot measures finding Ask, understanding scope, choosing a mode, distinguishing preview/Keep and edit/project preference, and returning to work. Proposed comprehension gate is at least 80% correct on each critical meaning with denominators and uncertainty reported; any observed severe unintended publication/sharing is a release blocker regardless of averages. CP18 pre-registers the real study before examining outcomes.

Also measure cold first use with participant-authored requests for mixed light, flat tonal separation and excessive sharpness: first worthwhile visual result, clarifications, reformulations and abandonment, separately from first rendered frame and exact-Keep readiness. Include Neither twice, a short explanation request with no new work, ordinary editor-panel access, and local face-area correction → Keep → protect face area → mark sky. Later composed alternatives must express distinguishable supported priorities, such as subject prominence versus window atmosphere; scalar probes alone do not establish creative partnership.
