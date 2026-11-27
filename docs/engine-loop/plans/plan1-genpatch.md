# Lane Plan: `plan1-genpatch` — Smallest-Crop Masked Patch, Draft/Final Quality & Finished-Region Prompting

**Rank:** #3 · **Expected saving:** **30–62% paid USD saved** on exploratory, steering, and full-frame image edits (`$0.077–$0.087` full-frame → **`$0.033`** low-quality masked draft or **`$0.054`** tight high-quality final; eliminates paying full price on discarded/steered drafts, which drove 61% of N1 paid spend) plus **2–3× higher pixel density** on masked regions. · **Paid cap:** Hard cap **`$1.00`** total settled+reserved (≈8–12 masked dev edits at `$0.033–$0.054`), submitted via `sched.py bench-submit`.

## Goal as a Class

Make paid image generation strictly a **tight, masked, pixel-locked regional patch** across every request class that genuinely requires pixels absent from the photo (outpaint extension, missing contact/cast shadow on an existing scene, textured surface reconstruction where local inpainting fails, or new scene background behind a grounded product):
1. **Smallest useful crop instead of full-frame carriers:** Today `planGeminiFocusWindow` (`geminiFrameMapping.ts:158`) refuses focus cropping whenever the mask bounding box exceeds `68%` of the frame or yields `< 1.25×` linear scale gain, forcing full-frame padded uploads (`$0.077–$0.087`, e.g., `H09`, `N1 Framing`, `R2-decorative-mailbox`). Worse, `planOpenAIFocusWindow` (`openAIImageService.ts:143`) always picks the largest-scale carrier (`1536×1024`) even when `1024×1024` already exceeds `1:1` native crop resolution. Fix both:
   - Admit masked focus crops up to `maxBoxAreaFraction: 0.80` whenever a crop avoids full-frame padding/upscaling (`minLinearScaleGain: 1.05`).
   - Match the carrier aspect ratio (`1024×1024`, `1536×1024`, `1024×1536`) to the crop's aspect ratio and pick the **smallest carrier** that delivers `≥1.0×` native pixel coverage (saving input tokens on `1024×1024` and avoiding wasted upscaling).
   - Run `registerGeminiCarrierFrame` on OpenAI masked focus results before pixel-lock restoration (bringing OpenAI crop alignment to parity with `geminiImageService.ts` and reducing 1–2 px seam shifts).
2. **Low-quality draft (`$0.033`), then at most one high-quality final (`$0.054`):**
   - Look at `imagePrices.ts`: on `gpt-image-2.6-sunburst`, `low` quality costs **`$0.0330–$0.0337`** (`664–824` output tokens) vs `high` at **`$0.0542–$0.0617`** (`1,372–1,756` output tokens) and full-frame `auto` at **`$0.0774–$0.0866`**.
   - Add an explicit optional `quality?: 'low' | 'high'` field to `GeneralImageServiceRequest` (validated end-to-end; cost bound in `openAIImageCostBound` reserves for the exact requested quality instead of `auto`'s worst-case `max` tier!).
   - Policy: **First exploratory/steering paid patch in a task runs at `quality: 'low'` (`$0.033`)** whenever remaining task allowance covers a follow-up final pass (or when the edit is a soft shadow/lighting/plain-fill region where `low` already looks clean — zero second call needed if review passes!). Only when a reviewed/accepted draft needs fine texture/edge sharpness (or the person explicitly triggers a high-detail final inside their disclosed cap) does the engine issue **at most one** `quality: 'high'` (`$0.054`) pass on the exact same tight mask. Never run an unconsented second call on Keep.
3. **Finished-region prompt structure (positive visual description):**
   - Replace the negative-heavy framing boilerplate in `openAIImageService.ts:300-302` and raw command text in `generativeSource.ts` with a concise, positive **finished-region description**: state what the masked region looks like once complete (material, value/color, directional light, shadow falloff, grain/sharpness matching the unmasked border) and name the adjacent unmasked structures that must continue seamlessly across the mask edge — instead of negative command phrases ("remove X", "do not do Y").
4. **Product pixels stay byte-exact:**
   - Never weaken `enforceServiceCandidatePixelLock`, `clampGenerativeMatte`, `pasteGeminiFocusWindow`, or native Keep protection. Pixels outside the permitted mask (including product cores and protected people) stay byte-identical (`0/255` delta).

## Owned Files & Exact Changes (Strictly Disjoint from Lanes 1, 2, 4)

| File | Exact Functions / Changes |
|---|---|
| `src/lib/automation/generalImage/types.ts` | Add optional `readonly quality?: 'low' | 'high'` to `GeneralImageServiceRequest` (leaving all existing fields and `GENERAL_IMAGE_PROTOCOL` backward-compatible). |
| `src/lib/automation/generalImage/protocol.ts` | Parse and strictly validate optional `quality` (`'low' | 'high' | undefined`; reject any other value fail-closed) on `/v1/image-edit` requests. |
| `scripts/generalImageWorker/geminiFrameMapping.ts` | Add optional `limits` override on `planGeminiFocusWindow` (keeping default `GEMINI_FOCUS_WINDOW_LIMITS` untouched for Gemini) or widen masked focus-window selection cleanly so `planOpenAIFocusWindow` admits crops up to `maxBoxAreaFraction: 0.80` and `minLinearScaleGain: 1.05` while keeping `maxAspectDistortion: 1.06` and `minMarginPixels: 64`. |
| `scripts/generalImageWorker/openAIImageService.ts` | (1) Update `planOpenAIFocusWindow` to select the smallest carrier in `[1024×1024, 1536×1024, 1024×1536]` that best matches crop aspect and achieves `≥1.0×` native coverage (only using `1536×1024`/`1024×1536` when aspect or native pixel size genuinely benefits). (2) Honor `request.quality` (`'low'` or `'high'`) when setting `form.set('quality', ...)` and computing `openAIImageCostBound` (falling back to `focus ? 'high' : 'auto'` only when `request.quality` is omitted). (3) Run `registerGeminiCarrierFrame` on masked OpenAI results before `restoreGenerativeDetail` + `pasteGeminiFocusWindow`. (4) Replace the negative boilerplate wrapper at lines 300–302 with a tight positive finished-region wrapper describing seamless continuation of the surrounding unmasked crop pixels. |
| `scripts/generalImageWorker/service.ts` | Validate and forward optional `parsed.quality` on `/v1/image-edit` to `options.backend.imageEdit` without weakening any task-grant, mask-scope, consent, or reservation check. |
| `src/lib/automation/generalImage/sources/generativeSource.ts` | Add pure helper `formatFinishedRegionPrompt(prompt, context)` that structures a generative patch prompt into a concise positive target-region description (preserving all caller facts and staying under `maxGenerativePromptChars`). |
| `src/automationRuntime/generalImage/generalImageSpendLedger.ts` | In `dispatchImageEdit`: when `request.quality` is unset and `request.mask !== null` (a masked regional patch) and `state.taskImageCalls === 0`, attach `quality: 'low'` for the initial draft when `request.maxCostMicros` and task allowance can cover an optional `high` upgrade (or when explicitly configured via draft-first policy), and `quality: 'high'` on the follow-up refinement call (capped at 1 high final per task). Record `quality` in journal/diagnostics without altering reservation accounting or Stop settlement. |

*(Sibling test files owned: `geminiFocusWindow.test.ts`, `geminiFrameMapping.test.ts`, `openAIImageService*.test.ts`, `protocol.test.ts`, `generalImageSpendLedger.test.ts`, plus worker service image-edit tests.)*

## Invariants & Tests

- **Mandatory paid-path safety contract (break-and-restore + whole-folder run):**
  - Because this lane touches the paid image path (`openAIImageService.ts`, `service.ts`, `generalImageSpendLedger.ts`), it **MUST** run the entire `src/automationRuntime/generalImage` and `scripts/generalImageWorker` test folders via `slot run --class test` and report their exact totals.
  - **Deliberate break-and-restore required:** (1) break outside-mask pixel restoration in `openAIImageService.ts` / `pasteGeminiFocusWindow` and verify pixel-lock tests fail; (2) break `openAIImageCostBound` / allowance pre-check on `quality: 'low' | 'high'` and verify spending-cap tests fail; (3) break `protocol.ts` strict `quality` validation and verify invalid-input refusal tests fail — then restore all three and re-verify green.
  - Keep `AGENTS.md` #1, #2, #4: zero surprise paid calls on Keep; zero unconsented uploads; `overCapTasks` `$0.50` single-edit abort stays intact.
- **Unit tests (fail without the change):**
  - `geminiFocusWindow.test.ts`: verify a 72%-area masked patch now enters focus-window cropping instead of falling back to full-frame, and verify a small square 400×400 mask chooses `1024×1024` instead of `1536×1024`.
  - `openAIImageService.test.ts`: verify `quality: 'low'` sends `quality=low` and reserves the lower `low` cost bound; verify `quality: 'high'` sends `quality=high`; verify `registerGeminiCarrierFrame` corrects a 2 px carrier shift before pixel lock; verify outside-mask bytes remain `0/255` delta.
  - `generalImageSpendLedger.test.ts`: verify first masked patch uses `low`, second refinement uses `high`, and a third call never exceeds caps or leaks open reservations on Stop.

## Live Dev Proof (Capped at `$1.00`, via `sched.py bench-submit`)

Run a focused 6-request dev proof (the same 4 paid dev requests from `genesc1`/`repair2` plus 2 on-device controls: `D-paid-outpaint`, `D-paid-generate-texture`, `T2-composite`, `T3-mailbox-text-02`, `R2-local-frame`, `T10-upscale-02`) with real `openai/gpt-image-2.6-sunburst` and hard reservation cap **`$1.00`** (zero `heldout/` reads):
- **Targets:**
  - **6/6 delivered**; **0 paid calls** on both on-device controls (`R2-local-frame`, `T10-upscale-02`).
  - **100%** of masked paid edits use a focus-window crop (`frameMappingVersion === 2`, zero `$0.077–$0.087` full-frame charges).
  - First-draft masked calls settle at **`$0.033–$0.036`** (`quality: 'low'`), cutting initial paid draft spend by **≥35%** vs `genesc1`'s `$0.054–$0.077` per edit; any upgraded final settles at **`≤$0.055`**.
  - **0/255** pixel delta outside the permitted mask and inside independent product/person masks (verified on native crops at 1440×900 in Chromium, plus 1-entry Keep + exact Undo).
  - Total settled spend ≤ `$0.40`, `$0` open reservations, and single-edit abort threshold (`$0.50`) intact.

## Must Not Change

- Batch catalogue pipelines byte-identical.
- Default `imageServicesAllowed` / upload / consent posture unchanged (paid edits remain opt-in and disclosed).
- Product pixels remain byte-exact outside the permitted mask on both preview and native Keep (owner rule).
- Advisory measurements never veto a keepable draft.
