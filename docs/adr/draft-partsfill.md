# Draft ADR — Opt-in completion of hidden `cg.parts` layers behind real pixels (`cg.complete_parts` and `--complete`)

Decided by the owner, 2 January 2027 ("Add opt-in completion for hidden `cg.parts` layers behind real pixels", amended after consent/money review).

**What may now happen.**
- `cg.parts(...)` stays 100% on-device: large occluded areas remain clear holes marked `"hidden, not filled"` with zero outbound calls and `$0` cost.
- A new explicit Python desk tool, `cg.complete_parts(parts, ground=False, img=None)`, completes hidden areas of up to four non-background pieces on one `2048×2048` 2K sheet (`1 picture`) and optionally `"the rest"` as a second picture (`ground=True`) over Ask’s existing made-picture road (`createChainRoutes`, `chainPaint.ts`, `paidImageCall.ts`, `imageReservationLedger.ts`).
- Before anything leaves the device:
  - Any piece naming a person or body part, or overlapping an on-device `cg.find(img, "person")` mask (including a person visible in `"the rest"` when `ground=True`), is excluded and reported plainly. Mismatched `img` dimensions raise `WrongCall` instead of skipping person detection.
  - The gate computes the exact per-call upper bound using `geminiDirectPictureCostBound('gemini-nano-banana-3', width, height, textBytes)` and caps `createChainRoutes`’s `maxCostMicros` to the wish ceiling (never above the single-picture bound).
  - The disclosure states the exact picture count, what goes out (crops of named pieces and optionally the photo for the ground), the recipient (`Google (Gemini)` or `your Antigravity plan`), the expected cost, and the exact upper bound held (`mostUsd`).
  - **Consent on `npm run ask -- python`:**
    - At an interactive terminal, the person is ALWAYS asked `Complete hidden areas? (y/n)` before any picture leaves — even when `--yes` was passed on the command line, because the opening `--yes` covers small pictures for the writer rather than full-size crops or the whole photo going to Google’s image model.
    - Headless (`terminal === null`), completion is refused unless the person explicitly passed `--complete` together with `--yes` and `--most DOLLARS`, in which case the opening sentence already names Google (Gemini), full-size crops/ground, the maximum picture count, and the shared dollar ceiling before the run begins.
  - **Shared wish purse and single state:** One `WishPurse` and one `CompletePartsGateState` cover the entire wish across Claude/Helium writers, ladder steps, redos, and `--twice` tries (with serialized consent/holds). Every picture reserves its exact upper bound in both the gate state and the shared `WishPurse` before dispatch, settles at actual provider cost on return, and settles a lost or unconfirmed reply at the full bound (never `$0` or the usual price).
  - Successful completions are cached in the request’s `deskStore` so kernel replays (`bringBack`) and `handedBy` reuse them without re-prompting or re-spending; refusals, declines, cap stops, and errors are never cached (`isOpen: true`).
  - Returned pixels are aligned, checked against refusal thresholds (shift, scale, visible color/low-pass drift, silhouette recall), mended on soft border rims and made-side grain/sharpness only, and composited strictly behind bit-exact opaque real pixels (and preserving transparent/semi-transparent source borders on `ground=True`), with AI layer labeling (`"… (part made by AI)"`).
- A completed piece is whole by itself, and all layers together are still the photo. Both hold because the front part that covered it gets a second thin layer, `.seam`, with what the photo shows along its edge; in the PSD the two are one group, and `.save` writes it as a picture of its own. `.ok` and `.why` are measured anew against the photo after each completion. Colors that `cg.parts` worked out beneath a front part's soft edge may be mended in the completed piece; pixels of the photo stay equal to the bit.

**What still may not happen.**
- `cg.parts` never uploads anything or spends money.
- `--yes` alone never authorizes sending full-size crops or the whole photo to Google’s image model (at a terminal or headless).
- `--helium agy` never silently falls back to a Google API key in the environment for made pictures: in standalone CLI, Antigravity made pictures are unavailable and hidden areas stay clear with a plain explanation.
- No piece showing a person (foreground or in `"the rest"`) is sent for completion.
- Writer + picture spending and active holds never exceed the wish’s single ceiling (`--most`), and no second provider road or unjournaled paid image call is added.
