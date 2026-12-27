# ADR 2135 — Draft ADR (`neon48`): Natural colorization in Ask's hand (`tint` with `natural`)

- **Status:** Draft (decided by `neon48`, 2026-12-26)
- **Context:** Coloring an old black-and-white photo well requires coloring one thing at a time with realistic material response (exact luminance preservation, cool deeper shadows, warm paler lights, subtle facial skin circulation, leaf-to-leaf variation, soft optical edges, and gentle bounce light). Whole-photo automated colorization models often wash out faces or tint whole scenes brown.
- **Decision:**
  - Extend the closed hand stroke contract (`src/lib/hand/contract.ts`) with an optional `"natural"` field on `tint` strokes, limited to the closed enum `'skin' | 'hair' | 'wood' | 'leaves' | 'grass' | 'sky' | 'brick' | 'denim' | 'wool' | 'paper' | 'metal' | 'wall' | 'water' | 'stone'`.
  - Expose `"natural"` in Ask's closed hand answer schema (`src/lib/automation/agent/creativePartner/hand/handAnswer.ts`), allow `thing`-only strokes in `readHandAnswer` matching `contract.ts`, document it in `src/lib/hand/guide.ts`, and route requests like `"color this old photo"` / `"colorize this photo"` in `handWords.ts` to Ask's hand.
  - In the window, the object finder that Select Subject uses outlines the clicked thing. Its one download (97 MB) starts only after the person's yes; without it the window takes what light and texture suggest.
  - The kept layers hold color alone (`lch-color`, at most 3072 px on the longer side); the light stays the photo's own at full size, so a 24-megapixel photo stays inside the memory limit.
- **What may now happen:**
  - When a person explicitly sends a request in Ask (such as "color this old photo") or uses the hand CLI, the model may emit `tint` strokes carrying `"natural"` from the closed 14-material enum so each touched/outlined thing is rendered as its own draft layer with natural material color physics and untouched luminance.
- **What still may not happen:**
  - No new tool authority, generic command string, shell, file, or network authority is granted.
  - Nothing modifies the document without the person's explicit **Keep** (one Keep = one History step; one Undo removes all colored layers; Cancel leaves nothing behind).
  - No photo or words leave the device except via the person's explicit visible Send in Ask; **Filter ▸ Clean Up ▸ Color an Old Photo…** runs on the device and uploads nothing.
