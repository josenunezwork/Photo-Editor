# ADR 2151 — Draft ADR (u5-lamaapp) — A larger fill model runs on the graphics card with shaders of our own

Status: proposed (lane u5-lamaapp, 2026-12-27). Follows the rule of
[ADR 0319](0319-the-look-model-downloads-only-on-the-person-s-yes.md). Decided by the lane under the owner's delegation
of product choices.

## Context

Content-Aware Fill copies from around the hole, and a 16 MB model gives it a start where the surround alone cannot say
what stood there. Taking a thing out in front of an edge, a railing or a pattern still often went wrong. A far larger
public model, Big LaMa, does this well, and its own soft look on large holes goes away when the photo's grain is laid
over it. No file in the format of our model runtime exists for it, and we host none.

## Decision

1. **The app reads the public weights file itself**: 204 MB from Hugging Face, at one pinned revision, checked by length
   and SHA-256. It is laid out anew with 16 bits a number, and 102 MB stay on the device in a store of their own.
2. **The model runs in our own WebGPU shaders**, in a worker, at a fixed 512 by 512. Its Fourier step is a sum with a
   fixed table. The work is cut into short turns, so that the screen gets its own in between.
3. **Its picture goes into the photo itself**, only inside the hole. Where it was drawn smaller than the photo, the fine
   detail of the photo beside the hole is laid over it. A long thin hole is walked along in several views.
4. **The question.** It comes up when somebody takes something out, the surround alone cannot say what stood there, and
   a short trial says that this computer needs three seconds or less for a fill. It names the size and the source. Only
   **Download** or **Try Again** starts the request, and the page passes that yes to the worker. Cancel stops it.
   A Not Now holds for a month; the smaller model is then offered as before, from the next day on.
5. **After the yes** every Content-Aware Fill, moving a thing and Ask's removals use it. A yes also covers a later
   download that a fill the person starts needs, with the same card and Cancel. Previews and brushes never download.
6. **Where it cannot run** (no WebGPU, too little memory, a card that is taken away, a damaged file) the fill is made as
   before, without a message. After a failure on the card it is not tried again until the page is opened anew.
7. **Two fills are made and the better one stays.** The fill that copies from the surround is made too. It is kept where
   the model went on with what a careless mark left standing; otherwise the model's is. After Content-Aware Fill and
   Move a Thing the notice offers **Other Version**, which changes the two about within one step of History. Ask's draft
   has the better one only: its picture is sealed with the draft.
8. **Erase local workspace** deletes the stored model with the yes, unlike the app's other model files.

## Consequences

- Nothing about what leaves the device changes: the request carries no photo and no project data.
- The connection policy names one more file. After its redirect the browser needs the content host to be the one that is
  allowed already; a new host would make the download fail and leave the fill as it was.
- The model holds about 180 MB of the graphics card's memory, and gives it back 90 seconds after the last fill.
- The command line's own removals and the engine's LaMa path are unchanged.
