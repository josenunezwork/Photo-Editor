# ADR 2150 — Draft ADR (neon161) — Menu cut-outs share Ask's on-device object model choice and cache

Status: proposed (lane neon161, 2026-12-27). Extends [ADR 0319](0319-the-look-model-downloads-only-on-the-person-s-yes.md) and
[ADR 2142](2142-draft-adr-neon154-ask-s-cut-out-may-ask-the-on-device-object.md). Decided by the lane under the owner's delegation of product choices.

## Context

`neon154` lifted Ask's background cut-outs from 14/40 to 37/40 real photos by consulting the on-device object model
(`isnet-general-use-1024-f32.tflite`, 176 MB, one-time download, cached locally) in parallel with the quick outline.
Editor menu cut-outs (**Select ▸ Subject**, **Select ▸ Background**, **Select ▸ Replace Background…**, selection-bar
**Cut Out**, and **Layers ▸ Cut out subject**) still ran only the quick outline and used a separate cache key from Ask,
so a person got a different answer from the menu than from Ask and computed twice when switching between them.

## Decision

1. **One choice module and one orchestrator for both menu cut-outs and Ask.** `subjectObjectCutoutChoice.ts` and
   `subjectObjectFinder.ts` live under `src/ui/canvas/cutout-finder/` (`editor-ui`), where both menu cut-outs
   (`subjectSelectionCanvas.ts`, `layerSubject.ts`) and Ask (`creativePartnerCanvasHost.ts`) import them. Off-thread
   mask upsampling, choosing and ring cleanup run in `subjectCutout.worker.ts`. Portraits keep today's portrait outline
   (hair).
2. **One shared preparation cache key.** `creativePartnerCanvasHost.ts` drops the `:ask-finder` suffix from its version
   key so a cut-out computed by the menu is reused directly by Ask on the same photo without running the model a second
   time (and vice versa).
3. **ADR 0319 holds without exception.** One more row for ADR 0319's table:

| Where | Started by | Without the model and without a yes |
|---|---|---|
| Editor menus: Select Subject, Select Background, Replace Background (including Transparent / Remove Background), selection-bar Cut Out, Layers Cut out subject | the person | runs the quick cut-out only, asks nothing of the network; on a refusal or doubtful outline (never when the quick outline is sure of itself, and never on a portrait), offers the one-time download question via `ModelQuestionCard` (`objectModelAsk.ts`) at most once per visit; after **Not Now**, does not ask again in the same visit |

4. **Auto-rerun once after the person's pressed download finishes.** Under ADR 0319's "What may go on without a new
   press", when the person presses **Download** on the menu cut-out question and that download finishes while the same
   unchanged photo is still open (and the person has not painted manual strokes in **Mend Cut-Out**), the menu cut-out
   runs once with the stronger finder to replace the quick preview or selection.
5. **Idle warming never downloads or runs the object model.** `subjectSelection.ts`'s `warmPhoto` runs quick-only even
   when a saved yes exists; `warmModel` calls `warmPageObjectSegmentation()` only when the model is already present in
   Cache Storage.
6. **What still may not happen.** Nothing changes the document without the person's own action (**Keep** / command
   press), every kept cut-out is one History step (one **Undo** removes it), no photo or words leave the device, and no
   network request happens before the person presses **Download**.
