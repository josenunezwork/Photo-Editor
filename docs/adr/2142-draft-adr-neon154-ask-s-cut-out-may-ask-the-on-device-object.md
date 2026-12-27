# ADR 2142 — Draft ADR (neon154) — Ask's cut-out may ask the on-device object model

Status: proposed (lane neon154, 2026-12-26). Extends [ADR 0319](0319-the-look-model-downloads-only-on-the-person-s-yes.md).
Decided by the lane under the owner's delegation of product choices.

## Context

Ask's background edits ("remove the background", "make the background white", "put it on beige", "blur the background",
"add a shadow") previously relied only on the quick cutout path, which succeeded on 14 of 40 real photos and refused or
mis-cut the other 26. The app already ships an on-device object segmentation model (`isnet-general-use-1024-f32.tflite`,
176 MB, one-time download, cached locally, runs in `objectSegmentation.worker.ts`) used by Projects, Ask's marks and
Ask's hand turns.

## Decision

1. **Ask's cut-out may ask the object model.** When Ask computes a subject cutout and the object model is already stored
   on this device or the person has given their yes on this device, Ask runs the quick cutout and the object model in
   parallel and chooses between them via one pure function (`creativePartnerCutoutChoice.ts`):
   - A detected person keeps the portrait outline (hair) unless the quick path refused or asked on a minor figure.
   - Where the quick path refused (including contrast-only refusals or multi-product refusals), Ask takes the object
     model's outline when it is decisive (`>= 0.50`) and covers a sane share of the photo.
   - Where both answered, Ask takes the object model's outline when it is sure (`>= 0.72`) and they clearly disagree
     (`IoU < 0.80` or the quick outline holds `> 7%` extra backdrop/shadow); otherwise Ask keeps the quick outline for
     its finer edge.
   - "Remove the background" keeps everything in front; "cut out the product" keeps the multi-product question when two
     or more separate foreground things of similar size (`>= 20%` of the largest) stand in the photo.
2. **ADR 0319 holds without exception.** One more row for ADR 0319's table:

| Where | Started by | Without the model and without a yes |
|---|---|---|
| Ask: background cut-outs ("remove the background", white/color backdrop, background blur, floor shadow) | the person | runs the quick cut-out only, asks nothing of the network; on a refusal or a doubtful (`lowConfidence`) draft, shows the one-time download question in Ask's rail; after **Not Now**, does not ask again in the same visit |

3. **Auto-rerun once after the person's pressed download finishes.** Under ADR 0319's "What may go on without a new
   press", when the person presses **Download** on Ask's cut-out question and that download finishes while the same photo
   is still open (and the offer was not discarded or superseded by another wish), Ask steers the sent wish once in place
   so earlier unkept edits in a multi-step draft stay intact while the cut-out outline upgrades.
4. **Background warming never downloads or runs the object model.** Opening Ask on a light-backdrop photo
   (`warmLightCutout`), starter thumbnails, and non-cut-out requests (`settleLightCutout`) run quick-only even when a
   saved yes exists; only an explicit cut-out wish consults the object model. When Ask opens with a photo and the object
   model is already in this browser's cache, Ask calls `warmPageObjectSegmentation()` once in idle time (reads Cache
   Storage only).
5. **What still may not happen.** A model never does more than a person could: nothing changes the document without
   **Keep**, every kept cut-out is one History step (one **Undo** removes it), and no photo or prompt leaves the device.
