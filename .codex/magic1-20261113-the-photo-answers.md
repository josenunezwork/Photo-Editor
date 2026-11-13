# MAGIC1 — the photo answers

READ FIRST: `AGENTS.md`, `PLAN.md` (Open work), `.codex/cp0-contracts-and-decisions.md`, `.codex/cp1-ask-experience.md`,
`.codex/ask6-uncluttered-ask.md`, `.codex/ux10-20261113-calm-by-default.md`, and
[ADR 0097](../docs/adr/0097-engine-connection-for-the-tab.md). Lanes in `src/lib/automation` or `src/ui/automation`
also read `docs/agents/automation-contracts.md`.

Owner direction, 2026-11-13: "focus on making experience feel magical to user at least on ai side we want this to
become the best feeling editor that integrates ai amazingly" — on desktop. Earlier rounds removed clutter. This round
is about feel: **a person says what they want and the photo answers, at once, in a way they can see and steer.**

## Why (measured: a reconnaissance of the on-device path with CPU profiles over 30 timed runs, and two live engine requests through the app with an API planner; 1440×900)

On-device (no engine):

- Clicking a starting point (**Warmer**) only types "Make it warmer" into the box; nothing happens until **Show Me**.
- The draft reaches the photo in about 10 ms on a repeat request but about 310 ms on the first, because the whole
  photo is read back and hashed when **Show Me** is pressed rather than when the photo opens. **Keep** then waits for
  a second full read-back and hash, about 330 ms on every request: roughly 120 ms in a JavaScript SHA-256, 120 ms in
  `gl.getError` calls around each tile, 56 ms in `readPixels`, and 100 ms of repeated currentness checks.
- The change cannot be seen: "Warmer" moves the mean pixel by 2.3 of 255, nothing on the photo marks a draft except a
  small "Ask Draft Preview" chip, and there is no before/after and no strength control.
- The panel speaks process: "Checked Draft", "Request 1", **Use as Draft**, "What I Understood", "Review This Draft",
  **Keep** with a sentence. Ask never writes a reply of its own. After **Keep** there is a sentence about History
  but no **Undo**.
- Follow-ups fail unless they name the property: "less", "more", "a bit less", "too much", "undo that", "go back",
  "half as much" are all refused, though CP1 §5 requires "same but less" to resolve. "Add some warmth" needs
  clarification; "make it pop", "make it moody" and "give it a vintage look" are unsupported although the editor
  ships 24 looks.

Engine (model-backed), with the engine connected by its link:

- A request the quick edits cannot make is answered with a sentence and **Open in the Engine**; that opens a form
  (the request quoted and repeated in a box, **Use Current Photo**, options, **Start**): four clicks before work begins.
- With "Share previews of your photo" unticked (the default) the model cannot see the photo: the request "Make the
  tote bag forest green and keep the label as it is" came back after 30 s asking the person to "provide a mask
  selecting the tote bag but excluding its label". With previews shared the same request produced an accepted result
  in about 90 s.
- For those 90 s the photo is still; one pill says "Planning". The engine had found seven regions.
- After **Keep This Result** the panel shows "Attempt 1 · Accepted working result", "Comparison mode", "Result side".

## What does not change

Nothing changes the document until the person chooses **Keep** (CP0, CP1, ADR 0076, ADR 0080). **Keep** stays one
explicit gesture on the exact frame being shown, after its check, and creates one native History command. No
automatic Keep. ADR 0097 stands: no engine connection without its token; a first engine request needs the person's
own send with the sharing choice in view. What is sent to a model, and when, changes only by the person's explicit
choice. Persisted records, the worker protocol and command ids do not change.

This round supersedes one earlier boundary: ASK1 recorded that a starting point "sends nothing". On the device a
starting point sends nothing anywhere; it now shows its draft. The draft is a preview, not a Keep.

## Wave 1 (parallel) — the engine room

| Lane | Work | Owns |
| --- | --- | --- |
| **S — speed and ports** | below | `src/ui/canvas/agent/creativePartnerCandidateAdapter.ts`, `src/ui/canvas/agent/creativePartnerNativeProof.ts`, `src/ui/canvas/agent/partner/creativePartnerCanvasHost.ts` and `creativePartnerCanvasTypes.ts`, `src/resources/nativeSourceDigest.ts`, `src/engine/gl/creativePartnerTileReadback.ts`, the lines these need in `src/engine/Compositor.ts` |
| **L — language** | below | `src/lib/automation/agent/creativePartner/intentCompiler.ts`, `treatmentMapping.ts`, `src/automationRuntime/creativePartner/assignmentCoordinator.ts`, `assignmentEvents.ts` |
| **E — engine path** | below | `src/ui/automation/agentRun/generalImage/**` |

### S — speed and ports

1. The photo is admitted (read back and identified) when Ask has a photo — on open, on photo change — in the
   background, not on send. A first request shows its draft as fast as a repeat one. Target: photo changed within
   30 ms of send, first or not (median of ten, 1.6 MP sample).
2. The check that unlocks **Keep** costs under 120 ms on that sample (it is about 330 ms): hash with WebCrypto or
   an equivalent that is not interpreted JavaScript, drop per-tile `gl.getError` in favour of one check per pass
   where the GL contract allows, and compute currentness witnesses once per check, not once per tile. The proof's
   meaning does not weaken: the same bytes are covered and a mismatch still refuses Keep. Report measured before and
   after, and what bounds the rest.
3. Ports for the surface lane, exported from the canvas host and typed in `creativePartnerCanvasTypes.ts`:
   a render-only **audition** (show a graph in the speculative slot and clear it, no assignment, no History, no
   proof — the Looks hover is the precedent, ADR 0072) and a **before image** (a bitmap of the photo without the
   draft at display size) for an on-photo before/after. Unit-test both; an audition never enables Keep.

### L — language

1. **Relative follow-ups resolve to the last change** (CP1 §5): after a draft or a Keep, "less", "more", "a bit
   less", "a little more", "too much", "not so much", "more please", "half as much", "twice as much", "even warmer",
   "not so warm" adjust the most recent property by the small or default step in the right direction; "undo that" and
   "go back" return the draft to the state before the last change (they never undo a Keep — that is History's).
   When there is no last change the reply says what to ask instead.
2. **A strength input.** One new coordinator input that sets the current draft's values to a multiple of what the
   request asked (0–200 %), reusing `applyCreativeAssignmentOperationValuesV1` and the direct-graph entry, so the
   surface can offer − / + and a slider without composing sentences. Each change goes through the normal render and
   check before Keep.
3. **Visible defaults.** The default step for a bare request produces a change a person can see on an ordinary
   photo: raise the defaults so the mean pixel change on the sample is at least 6 of 255 for each of the five
   starting points (measure with the planner's own values through a test render if the lane can, otherwise by
   proportion from the reconnaissance: Warmer 2.3 at 180 ‰, Brighter 5.8 at 250 mEV). "A bit", "slightly" keep a
   small step.
4. **More ways to say it.** "Add some warmth", "cool it down", "brighten it up", "punchier", "more pop", "make it
   pop" (vibrance and contrast), "softer", "crisper", "black and white", "moody", "vintage", "cinematic", "faded"
   resolve — the named looks to the editor's shipped look presets where one matches (find the Looks registry; a look
   is applied as its effect graph through the same draft path), the rest to the sliders. An unmatched request still
   says so, in one sentence, with two examples of what it can do.
5. **A reply line.** The interpretation produces a short plain-language description of what the draft does
   ("Warmer, +18 %", "Brighter and more contrast", "Vintage look"), carried on the assignment view for the surface
   to show. Deterministic, from the graph; no model.

### E — engine path

1. **One confirmation, then none.** When a request needs the engine and the engine is connected but has no kept
   choices for the tab, the reply is one card in Ask's conversation, not a form: the request, a thumbnail of the
   photo that will be sent to the engine on this computer, one sentence saying which model service gets the words
   and the spending limit, and two buttons — **Send, and Let It See the Photo** (primary; says in a short line that
   results are much better when the model can see the photo and that previews go to the named provider) and **Send
   Without Showing It**. Either is the person's explicit choice; neither is pre-selected; the choice is kept for the
   tab exactly as ADR 0097's kept choices are today and can be changed from the engine's options. The full form
   (reference, mask, edit area, limits, what is shared) stays one step away as **More Options**. Pressing a send
   button captures the photo then (ADR 0091: the source image is visible before submission — it is the photo on the
   canvas and the thumbnail in the card) and starts.
2. **The wait is alive.** While a request runs, the photo shows what the engine is doing: the regions it has found
   outlined over the photo as they arrive, the current step in plain words, and elapsed time; the newest attempt
   appears over the photo as soon as it exists (ASK4). No fake progress: only what the worker reports.
3. **Blind requests say so.** When the model asks for something only because it cannot see the photo (previews not
   shared), the question is followed by one line and a button: "The model cannot see your photo. **Let It See the
   Photo and Try Again**".
4. **After Keep** the panel says "Kept." with **Undo** (the existing History undo for that one command), **Do the
   Same to Other Photos** (ASK4) and the box for the next request; the comparison and attempt detail stay in
   **Details**.
5. The request is shown once in the engine panel (today it is quoted and repeated in the box when it arrives from
   Ask).

## Wave 2 — the surface (after S and L merge)

| Lane | Work | Owns |
| --- | --- | --- |
| **A — Ask** | below | `src/ui/automation/agentRun/creative/**` |

1. **A starting point acts.** Hovering a starting point for 120 ms auditions it on the photo and leaving restores;
   clicking it shows its draft (no **Show Me**).
2. **The photo marks the draft.** When a draft lands, the before image wipes away once (about 400 ms, none under
   reduced motion) so the change is seen; a bar over the photo names it with the reply line and carries strength
   (− / +, with a slider between), **hold to see Before**, **Keep** and **Discard**. **Keep** is disabled while
   Before is held and while the check runs; its place does not move.
3. **The panel is a conversation.** The person's words, then Ask's reply line, then chips for the likely next
   words (**A bit more**, **A bit less**, **Undo that**) that send through the same box path. "Checked Draft",
   "Request N", "Review This Draft" and the Keep sentence go; **Use as Draft** and **What I Understood** move into
   **More Options**. After **Keep**: "Kept." with **Undo**.
4. Enter in the empty box, right after a draft lands, does nothing; **Keep** is never a default action.

## Constraints for every lane

1. Desktop first: measure at 1440×900 and 1280×720 with a fine pointer; existing narrow-layout specs keep passing.
2. Work only in your worktree (outside the repo folder; `pwd` first). Never run `git stash`. Do not edit `PLAN.md`,
   `.codex/**`, the census baseline, `scripts/check-bundle-budget.ts` or
   `scripts/featureProjects/workingSet/editor-source.json`.
3. Each lane proves its own work: unit tests in both directions for every rule, mutation-audited for new guards; a
   real-browser measurement on a private Vite server in your port band (stop it when done); repair and run the
   `tests/e2e/**` files that pin only your surface; list shared files with the exact change needed. No full suites,
   no census, no gate.
4. Bundle: install-precache is over budget and a separate lane is reducing it. Add no dependency or icon set; delete
   what you orphan; report your before and after for the chunks you touch.
5. Spec-then-falsify: where the code disagrees, build what is true and report the deviation with file:line. If a
   written rule (CP0, CP1, an ADR, a contract test) forbids an item as specified, stop on that item, quote the rule,
   and propose the nearest thing it allows.
6. Commit on your lane branch with explicit paths after `npm run verify:quick` is green.

## Report (each lane)

Commits; what changed per item; measured before and after (times, pixels, clicks, words); deviations with file:line
and any rule that stopped an item; spec files repaired and run, shared ones left with the change needed; what the
next lane needs to know (exported names and their contracts); anything left undone.

## Integration (orchestrator)

Merge wave 1; typecheck, lint, the unit folders touched; one live walk of both paths in the browser with a timer
(on-device starters and follow-ups; an engine request through the new card with the API planner); then wave 2 and
the same walk; record ADR amendments the lanes show are needed; re-pin; PLAN entry.
