# IMP rounds 48–61 and Frontier-agency M1

> Archived from `PLAN.md` on 2026-09-02. Entries are verbatim, oldest first; status markers
> are as of the archive date and a few carry a dated *Status note* where the old marker had
> gone stale. The live plan is [`PLAN.md`](../../PLAN.md); the archive index is there too.

Photoshop-parity rounds (Blend If, PSD effects, Channels, Smart Objects), the enforcement and quality-debt rounds, BYO-key providers, and the agentic-weakness and carry-forward rounds.

---

## IMP48 — Blend If (2026-08-19) ✅

First milestone of the **Photoshop-parity program**, opened after a capability review named the three
absences a compositing retoucher feels on day one: no Channels panel, no Smart Objects, no Blend If.
Spec: `.codex/imp48-blend-if.md`. Planned order: IMP48 Blend If → IMP49 PSD layer-effects import →
IMP50 PSD layer-effects export → IMP51 channels view/paint → IMP52 Smart Objects.

**What shipped.** A per-layer `blendIf` property — This Layer / Underlying Layer bands, four stops
each in 0-255 display values, split halves for a feathered cut, over Gray or one RGB channel —
editable from a new **Inspector ▸ Blend If** disclosure, persisted, undoable, and round-tripping
through PSD in both directions.

**Why it was small.** The composite fragment shader already samples `uBase` and `uLayer` in one
fragment and already funnels every coverage input through one term,
`clamp(uOpacity * mask * clipBase, 0, 1)`. Adding one factor there means all 61 blend modes honour
Blend If for free, including the five structural modes that return early inside `blend_rgba` — each
computes `layer.a * opacity` before returning. `linear_to_srgb` was already injected, so the
sRGB-encoded comparison space Photoshop uses needed no new helper.

**The four traps, all found by adversarial recon before they shipped.**

| Trap | Why it bites | Fix |
| --- | --- | --- |
| `drawClippingRun`'s `isolatedBase` | Applies the property against the *empty run buffer*, then again at the real backdrop | `blendIf: undefined` joins `blendMode`/`opacity` in the strip list; `runLayer` re-applies once |
| `LayerStyleRenderer`'s `sourceLayer` | Draws onto a buffer cleared to transparent, where every backdrop texel reads black — a non-default Underlying band annihilates the drop shadow | Strip it; Blend If belongs to the final composite |
| `groupEffectSourceKey` | Hand-lists layer properties because `document.revision` alone is insufficient there; omitting one renders a stale frame with no visible cause | Added to the key |
| `drawAdjustmentLayer` | Uses a *separate* `adjustmentMixProgram` that never reaches `blend_rgba`, so the property would silently no-op on adjustment layers | Shared `blendIfGLSL` injected into both shaders |

Also: `passThroughGroupIsolationReasons` gained `has-blend-if` (a pass-through group has no composited
result to test against), and `pixelProvenance`'s `canonicalStageLayer` gates it on `blend` exactly as
it gates `blendMode`.

**Compile-time guards that earned their keep.** The exhaustive
`Record<PassThroughGroupIsolationReason, string>` in `layerMeta.ts` caught the missing label
immediately, and `Compositor.layerQuad.test.ts`'s exact uniform-name-sequence pin turned red the
moment a uniform was added. `blendIf?` being *optional* means TypeScript flags none of the IO
omissions — those were found by recon and by tests, not the compiler.

**Persistence.** `.gimpshop` gained `BLEND_IF_PROJECT_VERSION = 5`, claimed **conditionally** — only
when a layer actually carries a non-default value — following the `runs`/`paragraphs` doctrine rather
than `quad`'s silent-additive one, because a pre-IMP48 reader enumerates layer fields and would drop
the property while silently changing how the document composites. `normalizeLayerBlendIf` is composed
into `createDocument`/`replaceLayers` for the IndexedDB surfaces that carry a `Document` with no
manifest and no version to gate on.

**Fidelity, stated rather than hidden** (`GIMP_ALGORITHMS.md` §1.6, renumbering the dispatcher to
§1.7 and blend-mode caveats to §1.8):

1. Gray is Rec.709 LUMA on encoded values — what `histogram.ts` plots — not Photoshop's ~0.30/0.59/0.11
   composite gray. Stops round-trip byte-exactly; a saturated-colour *result* can differ.
2. PSD stores a gray band *and* one per channel and multiplies them all; one selector here, extra
   bands reported lossy.
3. On a clipping-run base, This Layer tests the flattened run.
4. Layer styles are not attenuated.

**Verified.** `npm run typecheck`, `npm run build`, `npm run test`, `npm run docs:check` all green;
bundle gate green (boot 513.93 → **516.04 kB** of 520.00 — headroom is now **3.96 kB**, which the rest
of the program has to fit inside). GLSL is runtime-only, so it was exercised in a real browser: both
programs compiled, a black→white ramp with This Layer `0→160` faded to transparency with a visible
feather, a pointer drag produced **one** history entry, undo restored the exact pre-drag stops in one
step, Reset returned to open and self-disabled, and the console stayed clean.

**Deliberately not shipped:** independent per-channel ranges rendering simultaneously, Knockout, and
"Blend Interior/Clipped Effects as Group".

## IMP49 — PSD layer-effects import (2026-08-19) ✅

Second of the Photoshop-parity program. Spec: `.codex/imp49-psd-layer-effects-import.md`.

**What shipped.** Photoshop effects stop being discarded. Drop shadow, inner shadow, outer/inner
glow, bevel, stroke, colour overlay, and gradient overlay rebuild as ordinary editable layer styles
on raster layers, in Photoshop's paint order, with multiple instances of one effect becoming
multiple styles. The capability row moves `import: 'none'` → `'partial'`.

**Why it was a mapping, not a feature.** `LayerStyleRenderer` already draws all eight styles and
`render()` already iterates every enabled one, splitting into a below-layer pass (drop-shadow,
outer-glow) and an above-layer pass. ag-psd already parsed `layer.effects`; the adapter just warned
and threw it away. Nothing new is drawn — the risk was entirely in the units.

**The angle is three different conversions, and two lanes of recon disagreed about it.**

One recon lane asserted "the angle is already correct — copy `effect.angle` straight through". That
is wrong, and it was settled by rendering rather than by argument:

| Param | Renderer's meaning | Conversion | How it was verified |
| --- | --- | --- | --- |
| drop-shadow / inner-shadow `angle` | direction the shadow **falls**, clockwise from east | `180 − a` | the app's own 135° renders lower-**left**; Photoshop's 135° renders lower-**right**. Setting 60° (= convert(120)) renders lower-right, matching Photoshop's default |
| bevel-emboss `angle` | a **light vector**, `uLight = (cos a, −sin a)`, highlighting edges whose outward normal is `(cos a, sin a)` screen-y-down | `−a` | at 135° the app highlights left+bottom; Photoshop highlights top+left |
| gradient-overlay `angle` | `(cos a, +sin a)` in y-up UV — already counter-clockwise from east | unchanged | direction matches at 0° and 90° |

The app is internally inconsistent by 180° between its own shadow and bevel conventions. That is
pre-existing and deliberately **not** changed here: altering it would silently move the shadows in
every existing document. The importer absorbs the difference instead.

**Other traps recon caught.**

- **Group effects render nothing.** `Compositor.hasActiveStyles` requires `layer.type === 'raster'`,
  so styles attached to a group inspect correctly, save correctly, and draw nothing. Groups keep a
  dedicated `group-layer-effects-not-imported` refusal rather than a silently inert model.
- **`size` is not one quantity.** Gaussian σ = size×0.5 for drop-shadow/outer-glow, a ring-sample
  radius for inner-shadow/inner-glow/stroke, a normal-probe half-width for bevel. Only the first
  family is a true match; the rest are documented approximations.
- **Measurements are `UnitsValue`, not numbers.** `Number(effect.size)` is `NaN`, which the renderer
  silently turns into its clamp floor. Physical units resolve through document DPI (hoisted above
  the layer walk for this); non-lengths are refused with a warning.
- **`opacity` is already 0..1** — ag-psd's `parsePercent` divides by 100 and returns 1 for absent.
  A second divide would have made every effect nearly invisible; a copy assuming 0..100 would have
  clamped every effect to fully opaque. A second recon lane got this wrong too.
- **CMYK carries a `k` field**, so the existing `psdColorToHex` renders CMYK as near-black. This
  milestone uses a dedicated converter that handles RGB/FRGB exactly and refuses the ambiguous
  spaces; the text-path bug is filed separately.
- **Style ids need their own counter** — `nextLayerId` doubles as the fallback name index, and
  `gimpshop.ts` throws on a duplicate style id at save time.
- **Paint order is semantic**, and ag-psd's key order is not it.
- **No style cap existed anywhere.** Effect arrays are unbounded and bypass every byte gate, so a
  hostile PSD could queue thousands of full-document GPU passes per frame. Capped at 32 per layer.

**Verified.** `typecheck`, `build`, `test`, `docs:check` green; 24 new tests. In a real browser, an
app angle of 60 — exactly `psdShadowAngleToEditor(120)` — renders the shadow lower-right, matching
Photoshop's default, with a clean console.

**Not in scope:** export (IMP50), and approximating anything in the refused list.

## IMP50 — PSD layer-effects export (2026-08-19) ✅

Third of the Photoshop-parity program, and the inverse of IMP49. A PSD written here now reopens in
Photoshop with real, editable Layer Style entries instead of nothing. Capability: `export: 'none'`
→ `'partial'`, so the row is now `import: 'partial', export: 'partial'`.

**Why it was cheap.** Two of the three angle conversions established in IMP49 are self-inverse
(`180 − a`, `−a`) and the third is the identity, so the same functions serve both directions. ag-psd
writes effects through `serializeEffects`, choosing `lfx2` for single instances and `lmfx` when any
kind has more than one — so the multi-instance arrays IMP49 imports also survive the way out.

**The design decision worth stating: export reproduces what this renderer DREW.**

Photoshop's convention is Multiply for a drop shadow and Screen for a glow. `LayerStyleRenderer`
composites shadows, glows, and overlays with plain src-over. Writing Multiply would make the file
look *different in Photoshop than it looked here*, which is the failure this program exists to avoid,
so Normal is written and the divergence from Photoshop's convention is reported as
`layer-style-blend-mode-normalized`. Bevel is the exception: its screen-highlight/multiply-shadow
pair genuinely matches, so those are written as-is.

**Writer details that had to be right.**

- `unitsValue` **throws** on a bare number, so every measurement is built as `{units:'Pixels', value}`.
- `unitsPercent` multiplies by 100 on the way out exactly as the parse divides on the way in, so
  opacity stays the 0..1 fraction the model already holds — no conversion in either direction.
- `serializeEffectObject` only writes keys present on the object, so omission is safe rather than
  producing an invalid descriptor.
- ag-psd's write loop emits **every** handler whose predicate matches, and `lrFX` (legacy),
  `lfx2`, and `lmfx` all key on `effects` — so a legacy section is written alongside the modern one.
  The legacy writer is defensive (missing colour and blend mode are handled, only the first of each
  array and six of the kinds are written), so this is redundant rather than harmful. Noted, not
  worked around.
- Photoshop keeps one slot each for Outer Glow, Inner Glow, and Bevel. A second instance is dropped
  with `layer-style-singleton-dropped` rather than silently overwriting.
- Groups are not exported, matching IMP49's import refusal, because group styles never rendered.

**A test caught a real bug.** The full editor → PSD → editor cycle test compares every param of all
eight style types for byte-identical equality; it failed on gradient overlay because the export
payload omitted `opacity`. A probe against ag-psd directly confirmed the library round-tripped it
fine, so the loss was ours. That assertion is the reason this milestone is trustworthy.

**Verified.** `typecheck`, `build`, `test`, `docs:check` green; bundle gate green. 31 tests in
`layerEffects.roundTrip.test.ts` now, covering both directions.

## IMP51 — Channels panel (2026-08-19) ✅

Fourth of the Photoshop-parity program. Spec: `.codex/imp51-channels-panel.md`.

A Pro-workspace **Channels** panel: RGB composite, Red/Green/Blue, and the composite's Alpha.
Selecting a row views that channel as greyscale and restricts painting to it; the eyeball column is
independent. Spot channels and channel duplication are declared out of scope.

**Three decisions worth keeping.**

1. **The view lives in the present shader.** No readback path calls `present()` — export, thumbnails,
   the histogram, Scopes, the Navigator, clone/heal sources, and agent inspection all go through
   `composite()` → `CompositorReadback` — so a present-shader uniform is view-only *by construction*.
   Masking during compositing would have needed a new composite-cache-key term and would have leaked
   into every export.
2. **Visibility and paint target are two fields.** The first draft derived the write mask from the
   view, so hiding Blue silently stopped you painting Blue. Photoshop separates the eyeball from the
   row selection exactly so you can watch the full-colour image while painting one channel.
3. **Channel-restricted painting is done in the shader, not with `gl.colorMask`.**
   `applyCoverageToDrawable` draws into a **pooled** framebuffer and copies the whole thing back;
   `FboPool.acquire` does not clear, so masked components would carry the previous tenant's garbage.
   And `withGlState` does not save/restore `COLOR_WRITEMASK` with no per-frame GL reset anywhere, so
   a leak would corrupt every later draw including `copyTexture` — which backs every undo snapshot.
   One line in the paint shader, `mix(dst, outColor, uChannelWrite)`, is exact and leaks nothing.

**Traps handled:** the rAF loop's `dirtyRef`/`latestRef` pair (a toggle that never redraws); a stale
Before/After capture (`effectComparisonCaptureKey` has no channel term, so `setChannelView`
invalidates it like `setBackdrop` does); alpha being the *document composite's* coverage rather than
the active layer's; an exclusivity guard that fired before it could clear alpha; rows that had to
report what the canvas actually shows; `PRO_ONLY_PANEL_DOCK_PANEL_IDS` and `MenuBar`'s hand-copied
`proOnlyPanelIds` Set, neither exhaustive-checked; the byte-for-byte command-catalog pin and the
agent parity decision table for two new command ids; and resetting channel state in the
session-restore path, which `quickMaskActive` skips and therefore leaks across a tab switch.

**Verified.** All gates green. In a browser, red/green/blue bands under the Red channel render
white/black/black — the raw component, not a luma — the layer thumbnail keeps full colour, and
restoring the composite eyeballs returns the canvas to colour with Red still the paint target.

## IMP52 — Smart Objects (opened 2026-08-19) ✅

*Status note (2026-09-02): stages A, B and C each carry their own ✅ below; nothing remains open under this heading.*

Fifth and last of the Photoshop-parity program. Owner authorized "build it all, raise the budget".
ADR: [0045](../adr/0045-smart-objects.md). Spec staging follows the ADR's three stages.

**The scoping finding, which changes the milestone.** The obvious reading of "no Smart Objects" is
"this editor transforms destructively". That is false here, and checking it first was worth more than
any amount of implementation planning:

| Photoshop reaches for a Smart Object to get… | Already true here? |
| --- | --- |
| Transform without degrading pixels | **Yes.** `sourceSize` is the texture; `size` is the *display* size. `resetLayerTransform` restores one from the other without touching the texture, and `commitDocumentChange('Free transform', …)` is model-only. Scale to 10% and back and the pixels are pristine |
| Filters that stay editable | **Yes.** `effects: AdjustmentNode[]` per layer, each with a permanent Fade |
| Warp / perspective without baking | **Yes.** `Layer.quad`, ADR 0012 |
| Knowing where placed art came from | **Partly.** `RasterSourceProvenance` already records name, type, byte size, modified time, and a fingerprint |

So the genuinely missing capabilities are **Replace Contents**, **Edit Contents** (a source that is a
whole layer stack — the only part that makes the model recursive), and a **destructive-edit guard**.
Two of the four stages originally planned turned out to be redundant with what already ships.

This matters beyond scheduling: the capability matrix must **not** claim Smart Objects add
non-destructive transform here, because they do not, and a Photoshop user converting layers for a
benefit they already have would be misled by the claim.

**Stages:** A — Replace Contents (no nesting). B — smart-object identity and the destructive-edit
guard. C — Edit Contents, where the recursion, not the editing, is the risk: a `Document` inside a
`Layer` is seen by `createDocument`, `replaceLayers`, the normalizer chain, the `.gimpshop` writer
and parser, recovery metadata, and byte admission.

### IMP52 stage A — Replace Contents ✅ (2026-08-19)

**File ▸ Replace Contents…** swaps the selected raster layer's pixels while preserving its displayed
size, position, rotation, perspective quad, mask, layer styles, effect nodes, blend mode, opacity,
clipping, and stack position. One undo step.

**No embedded source, no nesting.** Because `size` is already a display transform over a texture
stored at `sourceSize`, dropping a new source into the existing box is exactly what Photoshop's
Replace Contents does — and it needs neither a second pixel buffer nor a recursive document. That
keeps the whole class of recon-flagged hazards (byte admission blind to sidecars, the 4 MiB recovery
metadata cap, `cloneDocumentMetadata`'s shallow spread, double-billing history against the document
estimator) out of this stage entirely; they belong to stages B and C.

**Reused rather than added.** The first draft added a `replaceLayerPixels` primitive to the
compositor — then `ResourceManager.ensureLayerTexture` turned out to already recreate the texture on
a size mismatch, so `uploadImageToLayer` had done the job all along. The addition was reverted rather
than shipped as duplicate surface.

**Details that mattered.** Admission is probed with `probePlacedImageSourceSize` *before* decoding,
because this is the one gesture that genuinely grows an existing document (open/place paths are
deliberately excluded from admission, and `after <= before` is always admitted). Undo is a texture
pair via `copyLayer`/`replaceLayer` rather than a retained bitmap, so redo restores from a texture
instead of re-decoding a file that may no longer be reachable. A differently sized source resamples
the mask so the two keep sharing a pixel grid. Text and shape layers are refused, because they
re-rasterize from their own sidecar and would silently overwrite the replacement.

**Verified.** `typecheck`, `build`, `test` (10,526), `docs:check` green; command-catalog pin and
agent parity decision updated. In a browser the app boots clean and **File ▸ Replace Contents…**
appears under Place as Layer…, enabled for an unlocked raster layer. A console `ReferenceError` seen
mid-session was chased down and proved to be a stale HMR generation, not a defect.

**Not verified:** the file-picker round trip itself, which opens a native OS dialog that cannot be
driven from here. The decode, admission, upload, mask resample, and commit path is covered by
typecheck and the suite but has not been exercised against a real chosen file.

### IMP52 stage B — Smart-object identity and the destructive-edit guard ✅ (2026-08-19)

**Layer ▸ Smart Object ▸ Convert to Smart Object / Rasterize Smart Object.** A `smartObject` marker
on a raster layer; while set, every destructive pixel tool refuses the layer and says why. Both
commands are model-only single undo steps that never touch a pixel.

**A marker, not a container — and that is the honest shape.** ADR 0045 established that this editor
already transforms, warps, adjusts, and filters every raster layer non-destructively, so a Smart
Object here cannot sell non-destructive editing; that would be selling something the user already
has. What it sells is the **contract**: the placed pixels stay the placed pixels.

**One seam, with a message.** The guard sits at the pointer-down tool dispatch rather than inside
`getDrawableTarget`, because returning no target would refuse *silently*. `SMART_OBJECT_REFUSED_TOOLS`
extends the existing Quick Mask refusal set with brush/pencil/eraser, and the toast names the layer,
what still works, and the way out. The layer's **mask** stays paintable — the check is on
`kind === 'layer'` — which matches Photoshop and keeps masking a smart object possible.

**No version bump**, by the project's own discriminator: an older reader that drops the marker
renders the document identically and only loses the guard. That is the `vector`/`quad` case, not the
`blendIf` case where appearance depends on the field.

**PSD import now marks them.** A smart-object layer arrives with the marker set and Photoshop's
rendered preview as its pixels, and its warning says plainly that the embedded source is not readable
here — Photoshop stores it as a PSB, which `readPhotoshopHeader` rejects outright, so contents
editing through PSD is a separate ADR rather than a stage.

**Verified in a browser, which is the only place this could be proven.** The identical brush drag
that painted the layer before conversion leaves it untouched after, and the notification reads:
*"Smart probe.png" is a Smart Object, so its pixels are protected. Transform, adjust, mask, and style
it freely, or use Layer ▸ Rasterize Smart Object to paint on it.* An earlier attempt looked like a
guard failure and was not — the palette Return had never run Convert, and the history panel showed
no entry for it. Worth recording: "the guard didn't fire" and "the command never ran" look identical
from a screenshot.

`typecheck`, `build`, `test` (10,541), `docs:check`, bundle gate green; command-catalog pin and both
agent parity decisions updated.

### IMP52 stage C — Edit Contents ✅ (2026-08-19)

**Layer ▸ Smart Object ▸ Edit Contents** opens a Smart Object's pixels as their own document tab —
the whole editor, layers and all. **Commit Contents** flattens that tab back into the parent layer as
one undo step and closes it.

**The recursion turned out to be avoidable.** ADR 0045 assumed stage C meant a `Document` nested
inside a `Layer`, and recon priced that: the byte-admission gate counts sidecars as zero bytes, four
4K sources is exactly 1 GiB, history transitions are non-reentrant, and recovery metadata mis-measures
typed arrays. Opening the contents as an **ordinary document tab** delivers the workflow while the
model stays flat, so none of those four had to be settled. The persisted nested layer stack is
explicitly deferred and the ADR now records why.

**The link lives on the child tab**, not the parent, because the child is what needs to know where to
commit back to — and because a parent can be closed while the child is open, at which point the
commit must refuse rather than write into whatever tab took its place. Every field is re-verified at
commit: the parent tab still exists, its document id still matches, the layer still exists, it is
still a Smart Object, and the contents are still the expected size.

**Bundle budgets did not need to rise.** The owner authorized a raise; none was spent, because this
reuses machinery that already ships. Worth recording — an authorization is not a licence.

**Two bugs the tooling and the browser caught, respectively.** A memoization dependency audit failed
because the menu captured `editingSmartObjectContents` without listing it, which would have frozen
Commit Contents' enabled state. And the first working commit ended with a *"Close document? Unsaved
changes will be lost"* prompt on a tab whose changes had just been committed — the contents tab is
now marked clean before closing, which is what it actually is.

**Verified in a browser end to end:** convert → Edit Contents opens a second tab holding the pixels →
paint a stroke there → Commit Contents → the parent canvas and its layer thumbnail carry the stroke,
the contents tab closes with no prompt, and the parent layer is still a Smart Object that still
refuses the brush.

`typecheck`, `build`, `test` (10,541), `docs:check` green; bundle gate green with no constant raised.

### PSD text colour — CMYK read as an inverted grey ✅ (2026-08-19)

Found while writing IMP49's effect-colour converter and deliberately deferred rather than folded in.

`psdColorToHex` tested `'r'`, then `'fr'`, then `'k'`. **CMYK also carries a `k`**, so every CMYK text
colour was read as a grey — silently, with no warning. Worse, the two `k` axes are **inverted**:
grayscale `k` is a luminance (255 = white) while CMYK `k` is ink coverage (255 = black). Plain black
CMYK text therefore imported as **pure white**, which is about as visible as a colour bug gets.

The fix is a dispatch order plus a real conversion rather than a refusal. ag-psd's text `decodeColor`
produces exactly three shapes and scales all of them to 0..255 — grayscale `{k}`, RGB(A), and CMYK —
and throws on anything else, so the ink fractions are known and a profile-free conversion is a real
answer. It is still an approximation (a faithful one needs an ICC transform, out of scope per
ADR 0017), so it reports `text-color-approximated`. The HSB/Lab fallback is unreachable from a real
PSD but kept as defence, and is pinned by an existing fixture.

**The regression test was checked against the old code before being trusted** — and that is what
corrected the write-up: the first draft claimed pure-K "came out accidentally right". It did not. It
came out inverted. A regression test that has never failed on the defect proves nothing.

## IMP53 — Single-source tool registry (2026-08-19) ✅

Spec: `.codex/imp53-tool-registry.md`. Not a Photoshop-parity feature — this closes the structural
debt the codebase audit ranked as the worst thing about the tools layer: adding a tool was a
documented 14-file shotgun edit, and `021e8f0` (Magnetic Lasso) proved it, touching 14 `src/` files
of which only three carried behaviour.

Every per-tool *fact* now lives once, in `src/model/toolRegistry.ts`: id, canonical label, status-bar
label, paint-chip label, shortcut-help copy, shortcut binding, toolbar group, and behavioural family.
`ToolId` is derived from that array (`EditorValueTypes.ts` re-exports it, so ~16 import sites were
untouched), and nine consumers now read the registry instead of keeping a copy. Net −214 lines across
the consumers.

**The duplication was not theoretical. It had already shipped three defects, all fixed here.**

1. **Drift.** `TOOL_LABELS` existed twice — `keymap.ts` and `statusBar.ts` — and disagreed: `bucket`
   was `'Bucket Fill'` in one and `'Bucket'` in the other. Both compiled, both were exhaustive
   `Record<ToolId, string>`, and nothing noticed. Resolved by *declaring* the divergence rather than
   picking a winner: the status bar is width-constrained, so `statusLabel` is a registry field and
   the bar still reads `Bucket` while menus read `Bucket Fill`.
2. **Dead code that was still being maintained.** `DEFAULT_TOOL_OPTIONS` existed twice; the
   `editorStore.ts` copy was never read (`grep -c` = 1, the definition), yet `021e8f0` dutifully
   added two magnetic-lasso fields to it. Deleted, 81 lines.
3. **A shortcut that did nothing.** `TOOL_SHORTCUTS.directSelect = 'A'` and the help-dialog row
   shipped, but `toolForKey()` had no `'a'` branch. Now wired — and verified with a real key event in
   a browser, not a synthetic dispatch.

**Two decisions worth keeping.**

1. **Type exhaustiveness cannot catch this class of bug, so the guard reads source.**
   `Record<ToolId, …>` forces a copy to stay *complete*; it never notices the copy *exists* — which
   is exactly how two `TOOL_LABELS` drifted with every test green. `toolRegistry.contract.test.ts`
   scans `src/**` for any `Record<ToolId, …>` literal or `new Set<ToolId>([…])` outside the registry,
   with a one-entry allowlist (`Toolbar.tsx`'s `toolIcons` — icons are React components the model
   layer must not import) that carries its reason inline. Proven to fail closed by injecting both
   forms into a real source file: it named the file, line, binding, and the registry field to use.
2. **The registry reproduces old behaviour rather than tidying it.** `toolForKey` was never uniform:
   keys with a Shift sibling matched exactly, keys without one fired regardless of Shift, and `clone`
   alone was `key === 's' && !shiftKey`. That last is now the `exactShift` flag, and Shift+S stays
   unbound. An equivalence test proved all 26 labels, all 26 shortcut strings, all 52 key/shift
   dispatch pairs, the six family sets, and the toolbar arrays identical *before* any consumer was
   rewritten, so the one intended behaviour change stood alone.

**Bundle: boot budget raised 520 → 521 kB, with the measured argument the gate demands.**
Consolidation *relocates* bytes: the metadata previously shipped twice (editor-core, boot; and
EditorChrome, lazy) and now ships once, but in boot, because `keymap.ts` needs `toolForKey` at
startup. Boot 519.62 → 520.05 kB; total shipped JS +0.09 kB with one duplicate copy eliminated.
Shaving attempts and their numbers are recorded in `scripts/check-bundle-budget.ts`. The identified
follow-up is logged there too: `KEYBOARD_SHORTCUT_SECTIONS` is ~1 kB of help-dialog copy sitting in
boot whose only non-test consumer (MenuBar) is lazy — moving it would put boot back *under* the old
520 fence. It was left out because it restructures the shortcut-help surface, which has nothing to do
with the tool registry.

**Verified in a browser end to end:** `A` selects Direct Selection; Cmd+A still selects all without
changing tool; the status bar reads `Bucket (Shift+G)` while the palette reads `Bucket Fill`; a
second `M` still cycles the marquee shape; Shift+S is still unbound and `S` still selects Clone; the
shortcut-help Tools section lists all 26 rows in toolbar order. Console clean.

`typecheck`, `build`, `test`, `docs:check` green; the editor-command catalog pin is unchanged.

**Docs:** `docs/ARCHITECTURE.md`'s "When adding a tool" checklist rewritten — step 1 is now one
registry entry, and steps 2-6 are the irreducible per-tool code. `docs/USER_GUIDE.md` gained the
missing Direct Selection row.

## IMP54 — God-component decomposition, and what the render-cost claim actually is (2026-08-19) ✅

Spec: `.codex/imp54-god-component-decomposition.md`. Structural debt, not a feature. An audit named
the three biggest `src/ui` files and claimed MenuBar's whole-`document`/`history` subscriptions made
every mutation expensive. Two of those claims survived measurement; one did not, and this entry says
so rather than shipping churn to satisfy it.

**Measured first, in a real browser, before anything was changed.** MenuBar was instrumented with a
render counter and a synchronous timer around the menu memo:

| scenario | renders | menu-tree rebuilds | ms per rebuild |
|---|---|---|---|
| 5 × duplicate layer | 22 | 14 | 0.31 |
| 8 × select all | 26 | 20 | 0.28 |
| 5-notch wheel zoom | 16 | 0 | — |

A rebuild costs **a third of a millisecond**. An earlier reading of 62 ms was an artefact of timing
with `queueMicrotask`, which measures to the end of the whole task; it was re-run synchronously
before any conclusion was drawn. **The size and churn claims did hold**: CanvasView 8,687 lines /
137 commits in 2026, MenuBar 4,962 / 117, AgentRunWorkspace 8,911 / 90 — and 77 commits touched two
or more of them. Zero `React.memo` in all of `src/ui` was exactly true.

**The real hot path is slider drags, not commands.** `withTransientRevision`
(`editorStore.ts:1224`) returns `{ ...document, revision }` — a new Document object — on **every
pointermove tick** of an effect or opacity drag, so every whole-`document` subscriber re-renders per
frame: MenuBar, `PanelDock`, and through it eight unmemoized panel bodies.

**Three decisions worth keeping.**

1. **A pin was built before a single line was moved.** `commandCatalogPin` covers command *ids* and
   side-effect class — the automation fingerprint — and is blind to everything an operator sees.
   `MenuBar.menuTreePin.test.tsx` renders the real component across four surfaces and pins **1,230
   rows**: labels, separators, nesting, shortcuts, checked state, and every `disabled` flag and
   reason. All four surfaces were verified to genuinely differ, and the pin was proven to fail
   closed by deleting one `-` separator. The MenuBar extraction then landed with that pin
   **unchanged and not regenerated**, which is the actual proof it was behaviour-neutral.
2. **Only the seams where a mistake cannot be silent.** CanvasView lost 915 lines to three
   module-scope, zero-closure modules (`overlay/overlayPainters.tsx`, `exportRegions.ts`,
   `snapshotEncode.ts`). Every moved line is byte-identical to HEAD — machine-verified by
   reconstructing each module from `git show HEAD` at the original ranges — and CanvasView's diff is
   36 insertions, all of them imports, against 951 deletions. Nothing inside the component body
   moved, so no effect order, ref identity, or transient `getState()` read could change. MenuBar
   lost 253 lines the same way (`paletteDisabledReason`, a pure title→reason dispatcher that lived
   inside the memo for no reason).
3. **The negatives are recorded, because they are the expensive part to rediscover.** `LayerRow`'s
   call site passes **sixteen inline arrow functions**, so `memo(LayerRow)` would compare a fresh
   identity every time and never bail out — it is pure cost until every callback is stabilised.
   `EffectRow` has the same shape with eleven. And `visiblePanelIds` *looks* like a fresh array in
   the memo's dep list but `visiblePanelDockPanelIds` returns one of two module-level constants — it
   was checked before being "fixed".

**Honest scorecard on the memo dependency work.** The 1,551-line memo listed `document` and
`history` among ~203 dependencies while using exactly three facts from them (`guides.length`, the two
stack lengths). Those are now scalars and the objects are gone from the array. **Rebuild counts are
identical before and after** — eight `*Meta` values in the array come from lib helpers returning
fresh object literals keyed on `document`, so they carry the dependency transitively. It is right
that a computation of that size no longer claims to depend on a whole document to read one array
length, but it is hygiene, not a measured win. The one measured win is smaller and separate: the
size-draft effect now keys on `[documentId, documentWidth, documentHeight]` instead of `[document]`,
so it stops firing eight `setState`s per frame during a slider drag — and stops resetting a
half-typed Canvas Size draft under the operator mid-drag.

**Render waste actually removed.** `ColorPanel` and `ChannelsPanel` are the first two `React.memo`
uses in the repo, chosen because they are rendered with zero props and subscribe to nothing on the
hot path, so the eliminated work is provably total. `PanelDock` narrowed from six whole-object
subscriptions to eleven primitive selectors, each verified to return a string/number/boolean so
`Object.is` does real work. That lane **added 101 net lines and reported it as a negative number**
rather than manufacturing a line-count win; its `PanelDock.badgeParity.test.tsx` recomputes every
badge from the original in-render derivations and was falsified before being trusted.

**Not done, deliberately.** CanvasView's *component body* stays intact: commit `8e03623` already took
this file 10,991 → ~6,100 by extracting hooks, and that extraction **shipped a production
regression** (PLAN.md:5479-5484) where a lifetime-scoped Proxy froze `DocumentTabStrip` because React
context propagates by identity; IMP17 then declined further splitting (PLAN.md:6140). What remains
inside is bound to the WebGL2 lifecycle, two rAF loops whose registration order is load-bearing, and
the `dirtyRef`/`compositorRef`/`latestRef` triad. **AgentRunWorkspace stays intact for the opposite
reason** — its view-model extraction already happened: 291 imported symbols from 111 modules, ~10,040
lines already under `runWorkspace/`, and what is left is an authority spine with 93 refs across 949
read/write sites, refs read during render on purpose, and observable effect ordering. It is big
because the surface is big. **The slider-drag path is diagnosed, not fixed** — the two candidate
fixes are stabilising eight `*Meta` memos across transient revisions, or giving whole-document
subscribers an equality function that ignores transient ticks, and the second risks freezing the very
previews the transient revision exists to drive. That wants its own milestone with frame timings.

**Net:** CanvasView 8,687 → 7,772, MenuBar 4,962 → 4,727. 1,168 lines out of the two god-components,
into four modules that are unit-testable for the first time.

**Verified in a browser end to end:** editor boots and composites; rulers and marching ants — both
moved painters — draw correctly; dock badges stay reactive (layer count 7 → 8 on duplicate, history
badge updating); the memoized ColorPanel still swaps foreground/background on `X`; and the extracted
dispatcher renders "Rasterize Text Layer unavailable · Select an editable text layer first" in the
palette. Console clean apart from stale HMR transients, confirmed stale by re-fetching the module.

`typecheck`, `build`, `test` (10,606), `docs:check` green; both MenuBar pins unchanged; bundle gate
green with no constant raised (boot 520.63 kB against the 521 kB fence).

## IMP55 — The audit remainder: budget truth, GPU truth, lossless project pixels, and two structure claims (2026-08-19) ✅

Spec: `.codex/imp55-audit-remainder.md`. Five findings survived the audit that produced IMP53 and
IMP54: two correctness bugs, one verification hole, and two structural claims about size. They share
nothing but provenance, so each is its own stage with its own proof. **Every claim was re-verified in
this repo before any code was written**, and where a claim needed a correction the correction is
recorded rather than quietly applied.

### A — Selection masks were invisible to the 512 MB undo budget ✅

Verified, and **wider than claimed**. `Selection.data` is a `Float32Array` — 4 bytes per pixel, 96 MB
on a 6000 × 4000 document — and `applySelection` / `setSelectionDirect` hand `executeCommand` a
before/after document pair with no `memoryBytes`, so `estimateStackMemory` counted them as zero. The
second place, not in the finding: `estimateDocumentMemoryBytes` *did* count the live selection, at
`MASK_BYTES_PER_PIXEL = 1` — right for a layer mask (whose only full-resolution copy is its R8
texture), **4× under** for the selection, whose authoritative copy is the CPU array. The repo already
had the right answer twenty lines away: `documentTabs.ts`'s `estimateDocumentRetainedBytes` reads
`selection.data.byteLength`, so the app was showing two different figures for the same document. The
agreement is now pinned instead of left to two independent constants.

The accounting rule is the substance. Commands *chain* — `after_i` is the same object as
`before_{i+1}` — so billing `before`, or billing both, charges the same mask twice on every ordinary
paint command. The rule that is right in both directions is **bill the mask a command introduces**:
`after.selection` when it differs from `before.selection`. A selection op pays once; a paint op pays
nothing; after an undo the command still owns `after` in the redo stack, where history is its only
owner, so the number stays correct with the stacks reversed. One mask is deliberately unbilled and
the reason is written down.

It is billed at the **two central push points**, not the fourteen call sites, so a new selection op
cannot forget to opt in. `selectionMemoryBilling.contract.test.ts` fails closed on a third push
point, on a push point that stops billing, and on billing *after* the push (which would let an
over-budget push through untrimmed) — all three proven by injecting the defect.

### B — `.gimpshop` and `.ora` save was lossy for semi-transparent pixels ✅

Verified in Chromium **on the encoded bytes**, by decoding the produced PNG's IDAT directly so the
readback could not be blamed: **25 of 33 straight-alpha samples came back wrong**, and
`(200, 100, 37, 1)` came back as `(255, 0, 0, 1)`. The cause is that `encodePixelsToBlob(…, 'png')`
goes `putImageData` → `convertToBlob`, and a 2D canvas backing store is premultiplied 8-bit. The
error is bounded by ≈ `255 / (2α)`: one code value at α 128, four at 32, sixteen at 8, total colour
destruction below that — exactly where soft brush edges, feathered masks and anti-aliased text live.
The finding's correction holds: decode is clean (`createImageBitmap` with `premultiplyAlpha: 'none'`
straight to WebGL), so the loss was one-time on save, not compounding.

`src/lib/export/pngWriter.ts` is now an exact 8-bit RGBA PNG writer — IHDR/IDAT/IEND, adaptive
per-scanline filtering, fflate's `zlibSync`, no canvas anywhere on the path. Both project writers use
it. **The seam the finding called untested is now tested against the production encoder with no test
seam at all**: every existing project test passes an `encodePixels`/`encodePng` seam, which is
precisely how it went unnoticed that the production encoder was a canvas.
`projectPixelFidelity.test.ts` decodes the archive entry with pngjs and compares bytes, and first
asserts that the pixels it is testing *are* ones a premultiplied encoder would have damaged —
otherwise the comparison proves nothing. Re-running it against a deliberately premultiplying encoder
turns it red.

**Beyond the finding, flagged as such:** the same encoder serves PNG *export*, so unscaled
transparent exports had the identical defect. That path now uses the same writer (scaled exports
still go through the canvas, where the premultiplied step is intrinsic to the resample). Verified in
a real browser: 0 of 36 pixels changed, and the file came out **smaller** — 106 bytes against the
canvas encoder's 207 on the same input.

### C — GPU-truth verification gap ✅

Verified. The blend and Blend If parity canaries are carefully built — the epsilon is modelled term
by term and asserted from both sides — but their pixel assertions sat behind
`describe.skipIf(parityGl === null)` in a suite that runs under `environment: 'node'`, which has no
WebGL. **They had never executed.** The files even exported their tables "so a browser-side runner
can drive them"; that runner was never written.

The harness now lives in shipped modules (`blendParityHarness.ts`, `blendIfParityHarness.ts`) that
nothing in the app imports — confirmed by the build: neither appears in any chunk. The Node tests
keep the source pins and the epsilon model; `tests/e2e/blend.parity.browser.spec.ts` runs the pixels
in real Chromium and **fails rather than skips** if no float-renderable context exists.

Coverage went from 4 modes to **18**, admitted by a stated test — closed form, no `safe_div`, no
discontinuity a sample could land on — with the exclusions pinned so a later sweep cannot quietly
inherit an epsilon built for other modes. The four piecewise additions (Overlay, Hard light, Linear
light, Pin light) have their branch-point continuity *checked*, not assumed.

**Running the never-run assertions immediately found a bug in the epsilon model.** It set
`OUTPUT_QUANTIZATION = 2 ** -12`, half a binary16 step, assuming the RGBA16F write rounds to nearest.
It does not: Chromium returned `0.735840` where the reference had `0.736310`, and `0.735840` is the
*lower* neighbour — `0.736328` is nearer by a factor of 26. The write truncates toward zero, so the
term is a **full** step and the model had been 2× optimistic for as long as it went unrun. Corrected
to `2 ** -11`, with `EPSILON_HEADROOM` lowered 3 → 1.5 because the dominant term is now measured
rather than estimated. A magnitude-aware `parityTolerance` was added for the unclamped modes whose
composited value leaves [0, 1], where binary16's step doubles per binade — identical to the flat
epsilon for every displayable value, and the browser spec additionally requires every in-range case
to clear the unscaled epsilon on its own. Measured across 90 cases: worst delta 7.55e-4 (linear
light, a result of 1.2595), worst in-range 4.72e-4, median 4.8e-5, against a 1e-3 epsilon. A 0.001
drift injected into the pin-light shader turns the spec red.

### D — `recipes.ts` was a 3,123-line god module ✅

Verified: types, the built-in recipe table, stats and labels, markdown rendering, validation, four
JSON parsers, `localStorage` persistence, eleven JSON wire schemas, the agent command schema and its
examples, the designer-loop task packs, the agent playbook, the capability table and the LLM tool
manifest — read by **42 non-test value importers**, every one of which pulled the whole body.

A pin came first, because "nothing changed" had to be checkable rather than asserted:
`recipes.surfacePin.test.ts` captures every wire schema, the capability table, the tool manifest, the
rendered playbook and per-recipe markdown, and the *exact* validation and parse error strings —
831 kB of pinned contract. It was proven to ignore a no-op edit and to catch a one-character change
to the mint tag. The module then split into **13 modules named for what they hold**, and the pin went
through **byte-identical**. All 65 importing files were repointed at the specific module they need;
**zero files import the barrel** now.

Two consequences, both handled rather than absorbed: the bundle gate's `recipes.` entry-fence would
have been left guarding an orphan while the catalog walked into the entry chunk under any of the new
names, so all 13 are now fenced by name; and the split cost **+2.06 kB gzip** of install-time bytes
for zero new code. That cost was chased down before it was priced in — it is *not* per-chunk overhead
(naming the catalog back into one chunk took the build 66 → 62 chunks and moved 0.03 kB) and *not*
the ten small internal symbols the split had to promote to cross-module exports. It is the module
boundaries themselves. Precache repriced 1116 → 1118 kB with that measurement written down.

### E — "The automation subsystem has become a second application" ✅

Every number in the finding is exactly right: `src/ui/automation` is 228 files / 84,900 lines —
**51.8% of `src/ui`** and **2.7× `src/ui/canvas`** — beside 556 files / 168,223 lines under
`src/lib/automation`.

**But proportion is a measurement, not a defect, and this milestone did not manufacture one.** The
subsystem costs no install-time bytes it has not already paid for: Agent Run ships as an on-demand
segment under its own fence, and the entry chunk is forbidden by name from reaching
`automation/provider/`, `procedure/`, `project/`, and the whole recipe catalog.

Where the proportion *does* cause a real defect is the test gate, and the size of that defect was
measured rather than assumed:

| glob | files | statements | branches | functions |
|---|---:|---:|---:|---:|
| `src/ui/**` | 261 | 46.15% | 78.48% | 55.55% |
| `src/ui/automation/**` | 115 | **60.81%** | 78.32% | **70.92%** |
| everything else in `src/ui` | 146 | **34.24%** | 78.74% | **42.60%** |

`vitest.config.ts` gated `src/ui/**` as one aggregate at 15% statements / 40% functions. Automation
is nearly **twice as well covered** as the editor's own UI and outweighs it, so the aggregate is
carried by it: canvas, panels, layout, dialogs and hub could fall from 34% to the 15% floor and the
gate would stay green. The threshold now splits `src/ui/automation/**` (60/78/70/60) from
`src/ui/!(automation)/**` (34/78/42/34), each at its own measured floor rounded down. Neither is
lower than the aggregate it splits, and the aggregate is kept as a backstop. The negation glob was
verified to be honoured by vitest — by setting it to an impossible value and watching the run name
it — rather than assumed to work. `docs/ARCHITECTURE.md` records the measurements and names
automation as its own application boundary, so the next audit compares against a number instead of
re-deriving one.

### Also fixed in passing

The bundle gate carried a recorded follow-up claiming `KEYBOARD_SHORTCUT_SECTIONS` (~1 kB of
help-dialog copy in boot) could be moved out because "its only non-test consumer is MenuBar, which is
lazy". **It is not lazy** — `dist/assets/index-*.js.map` lists `MenuBar.tsx` among the entry chunk's
own sources. The split was implemented, measured at **0.12 kB worse**, and reverted; the note is now
a withdrawal with the measurement, so nobody spends a day on it again.

**Verification.** `typecheck` clean; `build` clean; full suite **826 files / 10,640 tests passed,
1 skipped**, run under coverage so the two new thresholds were evaluated on real numbers (exit 0, no
threshold errors); `docs:check`, `automation:check`, `ui:contract:check` and `agent:parity:check`
clean; Playwright `chromium-desktop` **106 passed**, including both new GPU parity specs. Bundle gate
green: entry 298.88 kB, boot 521.22/522, install-precached 1117.10/1118, on-demand 272.17/300, shape
guard clean. The editor-command catalog pin, the MenuBar menu-tree pin and the new recipes surface
pin are all unchanged.

**Verified in the app, not only in Node.** On a 900 × 700 blank document the memory readout goes
5,040,000 B → 10,080,000 B on Select All (document 5,040,000 + live mask 2,520,000 + billed history
mask 2,520,000, exactly) and +2,520,000 for the next selection command — one mask per selection
state, matching the rule. Before this it would have read 5,670,000 B. `A` selects Direct Selection
from real keyboard input (IMP53's fix, re-verified after it had to be rebuilt mid-milestone). A full
`.gimpshop` save → reopen round trip through the real `createGimpshopArchive` — which now reaches the
writer through a dynamic import, a failure mode Node cannot see — returned **0 of 36 pixels changed**
across the alpha sweep.

Every guard added here was proven to fail closed by injecting the defect it exists to catch: the
selection billing (three separate defects), the project fidelity test, the recipes surface pin, and
the GPU parity spec.

## IMP56 — Convention becomes enforcement (2026-08-20) ✅

Spec: `.codex/imp56-convention-becomes-enforcement.md`. Structural debt, not a feature. Three
stages, run serially: **A — the lint tier** ✅ · **B — one guard vocabulary, and a layer lookup** ✅ ·
**C — the dead surface the marker count hides** ✅ · **D — the anti-drift rule** ✅ (added after review
asked the obvious question: what stops copy 26?) · **E — the V2/V3 array-hardening claim, settled** ✅.

An audit of code quality found this repo's idiom is excellent and **entirely unenforced**: 14 `any`
across 1,669 files, zero `@ts-ignore`, zero empty catches out of 1,286, ten `console.*` calls in all
of `src` — held by convention, with no ESLint, no Prettier, and `strict: true` without
`noUncheckedIndexedAccess` or `noUnusedLocals`. The 94 gate scripts guard **contracts**; nothing
guarded **idiom**, and it had already begun to drift.

### Stage A — the lint tier ✅

ESLint 9 flat config + `typescript-eslint` + `eslint-plugin-react-hooks`, **devDependencies only**,
so the stage has zero bundle impact by construction. `npm run lint` / `lint:fix` added (additive
siblings, per the AGENTS.md rule), wired into `.github/workflows/ci.yml` ahead of `Type-check`.

**Measured before it was configured.** A candidate-rule pass over the whole repo produced the
counts the final rule set was chosen from: **38,127 quote violations (100% autofixable)**, 385
`no-unused-vars`, 132 `no-console`, and a thin tail. Two of those counts were misleading and were
run down rather than acted on: `no-console` is almost entirely `scripts/**` and the generated
`automation-agent-kit/**` — CLI tools that print for a living — so the rule is scoped to `src/**`
non-test code, where it finds exactly **3**. And the "2 parse errors" were **stale
`eslint-disable` directives**: this codebase was already written *as if* it were linted, including
five `// eslint-disable-next-line react-hooks/exhaustive-deps` comments for a plugin that had never
been installed. That is why the plugin is now installed rather than those lines deleted.

**The autofix, and the proof it was safe.** 38,040 quote fixes across 298 files, plus 11
`prefer-const`. Safety was *proven*, not asserted: a normalized diff (both revisions with all quote
characters stripped) showed the only non-quote changes were the `prefer-const` rewrites; `avoidEscape`
means no string value changed, confirmed by evaluating the two escape-affected literals — 
`"…[type=\"hidden\"]…"` and `'…[type="hidden"]…'` are the same string; and all three byte-exact
surface pins (`recipes.surfacePin`, `MenuBar.menuTreePin`, `MenuBar.commandCatalogPin`) went through
unchanged.

**A full Prettier reflow was considered and rejected**, with the reason recorded in `AGENTS.md` and
in `eslint.config.js`: reformatting ~311k production lines would destroy `git blame` repo-wide,
produce an unreviewable diff, and put those pins at risk for zero behavioural gain. The drift that
actually happened is quote style, and one autofixable rule closes it.

**The config's own first draft was wrong, and the correction is the load-bearing lesson.** ESLint 9
enables `reportUnusedDisableDirectives` **by default** in flat config, and `--fix` then *deletes* the
directive. On first contact that removed **six hand-written justifications**, including a two-line
note explaining why a hook dependency was safe to omit — whose second line was left behind as an
orphaned fragment — and the whole-file `/* eslint-disable */` on `text.legacy.fixture.ts`, a fixture
whose entire value is being character-for-character unchanged. The option is now set to `'off'`
**explicitly**, because omitting it re-enables the default, and the six files were restored and
re-fixed. A directive for a rule the config does not enable is a record of intent, not litter.

**The 323 remaining errors were fixed across 8 parallel lanes** partitioned by *file ownership*
rather than by rule (120 error-carrying files; only 11 carried more than one rule class), so no two
lanes could collide. Every added `eslint-disable` carries a written reason — verified by grepping the
diff — and several are better judgements than a mechanical fix would have made: six `no-sparse-arrays`
sites were silenced because **the array hole IS the test subject** (writing `undefined` makes the
array dense and tests a different rejection path), and unused-symbol sites were disabled-with-reason
rather than deleted, deferring removal to Stage C's per-symbol protocol instead of overstepping the
milestone boundary.

**Four findings the tier produced on day one.**

1. **21 `rules-of-hooks` violations were naming collisions, not hook bugs.** `useText` is a *parser
   helper* called in loops; `useAsGoal`, `useComparisonSummary`, `useTreatmentHandoff`,
   `useReviewSummary` are *"apply this" button callbacks*. In a React codebase `useX` means "hook" to
   every reader and every tool, so all five were renamed (`takeText` — not `consumeText`, which would
   have shadowed an existing local — and `applyAsGoal`, `applyComparisonSummary`,
   `applyTreatmentHandoff`, `applyReviewSummary`). Zero stale references survive. The exported
   `onUseAsGoal` prop was deliberately left alone: ESLint does not flag it and renaming it is an API
   change.
2. **One real latent defect, confirmed by an adversarial reviewer that tried to refute it.**
   `withRevertedDocumentState` (`useDocumentIO.ts`) threw `new Error('Automation lost its source
   document tab.')` from inside a `finally`, which by plain JS semantics **discards any exception
   already propagating out of the `try`** — including the store's `CleanupAggregateError`, i.e. the
   diagnosis naming the failing work and whether a variant branch was left quarantined. The `finally`
   now records the verdict and the throw happens after it, so an in-flight rejection survives. The
   *second* `no-unsafe-finally` site (`saveProject`) was the opposite verdict and is left as-is behind
   a documented disable: its enclosing `catch` converts every save failure to `return false` before
   the `finally` runs, so that `return` can only downgrade a result, never report a failed save as
   saved. Same rule, two sites, opposite correct answers — which is why the brief forbade guessing.
3. **7 of 8 claimed "real bugs" were refuted** by independent skeptics prompted to disprove them —
   the strongest argument for the adversarial pass. Two claimed a component was "rendered nowhere"
   and were simply wrong: `AgentTrustDial` is rendered at `AgentRunSettingsDisclosure.tsx:305` and
   `AgentCandidateContactSheet` via `AgentCandidateComparisonPanel`. Others (`billingReturnUrl`
   ignoring its `intent`, `exactQuotedContentInGoal` "never running", `detachedKeyCopy` as a missing
   guard) were shown unreachable or superseded. None was reported as a defect.
4. **`editorStore.ts`'s 53 unused bindings were all unused *imports*, and they have one cause**:
   the `workspaceSlice` / `presetSlices` extraction **copied** imports and helpers into the new
   slices without removing the originals, leaving the store carrying a dead shadow copy of its own
   workspace/preset layer. This is why the entry chunk got *smaller*.

**Five tests broke, all one mechanism, and the repair made them stronger.** Source-reading guards
(`readFileSync` + `toContain`) assert on source *text*, so quote-normalisation broke them even though
every value was preserved. Each was made **quote-agnostic** rather than re-pinned to the new
spelling, because their false-negative direction is the dangerous one: `copy.checkpoint.policy` would
have reported live UI copy as dead (inviting someone to delete a rendered sentence), and
`AgentRunHistoryPanel.replay` would have reported a still-lazy import as eager. Every repaired
matcher was then **proven not to be vacuously true** by testing it against the wrong spelling as well
as the right one, and the dead-copy guard was proven to still return `false` for a key the workspace
does not read. Notably `agent-run-live-browser-eval.test.ts` already used `["']` in three assertions
directly above the three that were pinned to double quotes.

**Also fixed: CI was red on `main` before this milestone opened.** `npm audit --audit-level=high` is
a CI step, and the committed lockfile carried `nanoid@3.3.16` (GHSA-2v37-7h3g-55p8). Closed by an
in-range transitive bump to **3.3.18** — lockfile only, no `postcss` change, no `package.json`
change. That nobody noticed a red CI step is the same thesis this milestone is about.

**Verification.** `npm run lint` **0 errors** (134 warnings, all `react-hooks/exhaustive-deps`,
deliberately warning-level — see below) · `npm run typecheck` clean · `npm run build` clean ·
`npx vitest run --no-file-parallelism` **827 files / 10,642 passed / 1 skipped, zero failures** ·
`docs:check`, `ui:contract:check`, `agent:parity:check`, `automation:check`,
`automation:artifacts:check` all pass · `npm audit --audit-level=high` clean.
Bundle green and slightly *better*: entry **298.87 → 298.05**
(−0.82 kB, the editorStore import removal), boot 521.22 → **521.20**, install-precached 1117.06 →
**1117.08**, on-demand Agent Run 272.17 → **272.14**, non-Agent on-demand 214.33 → **214.34**; shape
guard clean, WASM and precache gates clean.

**Deferred, explicitly.** `react-hooks/exhaustive-deps` is a **warning**, not an error: 134
pre-existing cases are real debt, but they are not lint fixes — adding a dependency changes when an
effect re-fires. The largest clusters are `CanvasView.tsx` (22, nearly all deliberately-omitted
stable `*Ref` objects) and `useDocumentIO.ts` (33). Promoting the rule to `error` is its own
milestone.

> CORRECTED 2026-08-26: the "134 pre-existing cases" figure above was true when measured and is left
> in place as the record of what was believed then, but it is **superseded** — IMP59 R2 took the
> backlog 133 → 33. The measured state as of 2026-08-26 is **33 warnings / 0 errors**;
> `CanvasView.tsx` and `useDocumentIO.ts` now emit **zero**, and the clusters are
> `AgentRunWorkspace.tsx` (10), `HistoryPanel.tsx` (3), `FullProjectRequestWorkspace.tsx` (3),
> `AgentOutputWorkspace.tsx` (3), then a 1–2 long tail. The reduction was achieved via 53 reasoned
> `eslint-disable-next-line react-hooks/exhaustive-deps` directives, 40 of them in those two files.
> See "IMP59 R2–R7" below. Do not cite the 134 as current.

Also deferred to Stage C, each currently disabled-with-reason rather than deleted:
`restoreRuntimeFrames` (78 lines, superseded by `replayCheckpoint`), `thumbnailFragmentShader` in
`Compositor.ts` (a dead duplicate of the shader `CompositorReadback.ts` actually compiles — confirmed
dead, and confirmed *not* a defect), and the staged evidence-ladder scaffolding in
`scripts/agent-run-evidence-ladder.ts`.

### Stage B — one guard vocabulary, and a layer lookup ✅

Two shared surfaces, **156 call sites repointed**, across 7 lanes partitioned by disjoint file
ownership. Every behaviour-changing edit was audited by an independent reviewer prompted to refute
it; **both audits came back clean**.

**B1 — the guards had already drifted into a hardening gap.** The audit reported `isRecord` copied
13× beside the exported one. Reading all 23 relevant definitions (13 `isRecord` + 10 `isPlainRecord`)
showed they had drifted into **six distinct semantics under two names**, and the drift had already
produced a real defect: `provider/structuredOutcome.ts` declared a function **named `isPlainRecord`
whose body performed no prototype check at all**. A reader trusting that name got a guard admitting
`Object.create({ polluted: 1 })`.

Two tiers now live in `src/lib/automation/guards.ts` — automation-side, because `src/lib/guards.ts`
is entry-chunk-resident and boot had 0.78 kB free:
`isPlainRecord` (prototype is `Object.prototype` **or null**) and `isExactDataRecord` (+ no own
symbols + every own property an enumerable **data** property). 20 table-driven tests pin every tier
against an adversarial corpus (inherited prototype, class instance, accessor, non-enumerable, symbol
key, `Proxy`, and a `JSON.parse`d own-`__proto__` payload), assert the tiers stay strictly nested,
and prove the accessor case is rejected **without invoking the getter**.

**Neither tier rejects a null prototype, and that was measured rather than chosen.**
`Object.create(null)` appears **214 times** in `src` as the house idiom for an opaque DTO, and
`src/test/agentWireFixture.ts` deliberately feeds null-prototype objects to wire parsers. A tier
rejecting them would reject values the app builds on purpose.

23 copies became **6 deliberate outliers plus one rename**, each now carrying a comment saying
exactly why it differs:
- Five files in `automation/project/` require `Object.prototype` **exactly**, so they are *stricter*
  than the shared tier. Repointing them would **weaken** them, which the milestone forbids. Kept.
- `runWorkspace/hostedProviderTransport.ts`'s copy omitted the array check, so **arrays passed it**.
  The defect was the misleading name, not the predicate: renamed to **`isObjectLike`**, predicate
  untouched.

**A second realised instance of the drift, found by a lane rather than by the spec.**
`agent/agentRunPlan.ts` and `agent/agentRunProtocol.ts` are two halves of one ADR 0013 contract over
the same bytes, and they were enforcing **different tiers** — `agentRunPlan` had no descriptor check.
A test asserting the two agree was passing only because its corpus contained no accessor or
non-enumerable shape. Repointing `agentRunPlan` at `isExactDataRecord` restores the invariant that
test claims to hold; the audit confirmed the weakening set is empty. `Object.freeze`d literals still
pass (a frozen property remains an enumerable data property), and an explicit assertion now pins
that, because the codebase's pervasive `freeze({...})` idiom depends on it.

**A 24th copy exists and is deliberately kept.** `agent/agentProtocolJson.ts`'s `ownRecord` admits
exactly the same values as `isExactDataRecord` but is built from primordials captured at module load
and walks keys with an index loop, because that module refuses to depend on mutable
`Array.prototype` methods while canonicalizing an untrusted procedure. The shared tier reaches
through live `Object.values`/`every`, so repointing it would be a **weakening**. It now carries a
comment saying so by name, so a later sweep cannot mistake it for a missed dedup.

**B2 — `findLayerById` / `activeLayerOf`.** `document.layers.find((c) => c.id === someId)` was
written out **186 times** (140 in production code) — the audit's "19+" was a substantial undercount,
and 53 of them were specifically *"find the active layer"*. Both helpers went into the existing
`src/model/Layer.ts` rather than a new module: IMP55 measured module boundaries alone at **+2.06 kB
gzip**, and `Layer.ts` already carries 44 runtime exports, imports **only types**, and is already
value-imported by 122 files.

**The helper was not a hypothesis — the codebase had already invented it.** `PanelDock.tsx` carried a
module-scope `activeLayerOf(document)` whose body was character-for-character the shared one, and
`recipe/mintedSteps.ts` and `state/slices/presetSlices.ts` each had their own `activeLayer` copy.
All three were deleted and repointed.

**The signature was widened after the first version proved wrong at the call site.**
`findLayerById` originally required a definite array, and twelve sites had to write
`doc ? findLayerById(doc.layers, id) ?? null : null` or `doc?.layers ?? []` around it. Accepting an
optional array collapsed **33** such workarounds. The lesson is recorded in the helper's own doc
comment.

**Two repoints that the obvious reading would have got wrong**, both caught by lanes rather than by
tests: `LayersPanel.tsx:874` and `PropertiesPanel.tsx:320` read the **store-level** `activeLayerId`
mirror (`editorStore.ts:307`), which is populated separately from `document.activeLayerId` —
collapsing them to `activeLayerOf(document)` would have silently swapped the id source. And seven of
MenuBar's ten sites had **no** trailing `?? null`, so they must keep yielding `undefined`;
`activeLayerOf` would have changed their shape to `null`.

**Verification.** `npm run lint` 0 errors · `npm run typecheck` clean · `npm run build` clean ·
`npx vitest run --no-file-parallelism` **829 files / 10,675 passed / 1 skipped** · all five contract
gates pass · all three surface pins byte-identical.

**Deduplication made the bundle smaller on every class**, which is the argument against the fear
that shared helpers cost bytes — 23 guard bodies and 156 inline arrow predicates collapsed into two
functions and two calls:

| class | IMP55 baseline | after Stage A | after Stage B | budget |
|---|---:|---:|---:|---:|
| entry | 298.87 | 298.05 | **297.81** | 340.00 |
| boot | 521.22 | 521.20 | **520.79** | 522.00 |
| install-precached | 1117.06 | 1117.08 | **1116.54** | 1118.00 |
| on-demand Agent Run | 272.17 | 272.14 | **272.01** | 300.00 |

Boot headroom went from **0.78 kB to 1.21 kB** and precached from 0.94 to 1.46.

### Stage C — the dead surface the marker count hides ✅

**The headline is that the finding was mostly wrong, and saying so is the result.** A reference scan
over every tracked file found **446 exported symbols referenced nowhere outside their defining
file** — 72% of them in automation. Read as "446 pieces of dead code", that number would have
licensed a large, confident, and destructive deletion. Reading the symbols instead changed the
conclusion three times, and each narrowing is recorded because the next audit will hit the same
trap.

**First narrowing — delete vs un-export.** Counting each symbol's uses *inside* its own file splits
the 321 automation candidates into 31 referenced nowhere at all and **290 that are live code with an
over-broad `export`**. Only the first population is dead code; for the second the correct action is
dropping a keyword, which deletes nothing.

**Second narrowing — what kind of thing they are.** **255 of 321 (79%) are CONSTANTS**: per-module
version tags (`DELIVERY_CATALOGUE_V1`, `DESIGN_LAB_SEED_V1`), tunable limits
(`PROJECT_VISUAL_ANALYSIS_MAX_ENCODED_BYTES`, `SPATIAL_MASK_UNREFERENCED_RETENTION_MS`), and
reason/outcome tables. This subsystem's style is to **declare** its versions, limits and enumerations
as a named surface whether or not anything imports them today, and `BRAND_KIT_LEGEND_V1` says so in
its own doc comment — *"the legend that must accompany any model-facing rendering of a kit"*, a
contract that is unrendered because Creative Studio is pre-release, which is not the same as unused.
**29 of the 31 "dead" symbols were Creative Studio version tags.** Deleting or un-exporting these
would hide documented values from the next reader and from any test that wants to assert them.

**Third narrowing — the real target.** 53 unreferenced **functions** outside Creative Studio, run
through the four-check protocol individually across 6 lanes.

**Result: 5 deletions (111 lines), ~30 un-exports, and 15 candidates deliberately kept.** Every
deletion was then handed to an independent reviewer told to assume it was wrong; **all five were
cleared, none refuted**. The deletions:
`restoreRuntimeFrames` (81 lines — supersession by `replayCheckpoint` was *verified* rather than
trusted: `replayCheckpoint` is stricter in every dimension including the empty-receipt-chain case,
so removing the weaker parallel restore is a small hardening as well as a cleanup),
`thumbnailFragmentShader` (24 lines of GLSL — a dead duplicate of the shader `CompositorReadback.ts`
actually compiles, worth removing precisely because an editor of that copy would change nothing
while believing they had), and three evidence-ladder scaffolds.

**Why the kept ones were kept matters more than the count.** Guards, parsers and validators were held
to a higher bar than ordinary functions, because a validator nobody calls *yet* is a different thing
from dead code — `parseAgentProcedureCheckpointV1` is named by ADR 0005's declared module surface,
`parseAiTreatmentNdjsonEnvelope` is the sole fail-closed gate on companion NDJSON, and
`isMcpInboxOutcomeV1` narrows a type that crosses the process boundary into `scripts/mcp-companion.ts`.
Two `ProjectMissionWorkspace` draft validators were kept exported because that module's convention is
to export admission logic for its colocated test — these two are the members that never got the test,
and un-exporting them would have cemented the gap instead of recording it.

**A systematic blind spot in the scan, worth knowing before the next audit.** Two candidates *are*
referenced in a tracked file, and a `\b<name>\b` grep could not see it: `.codex` specs habitually
elide shared prefixes when listing a symbol family —
``aiTreatmentProjectMissionScopeIsFrozen`/`...ScopeForHandoff`/`...HasMaterialChange`` — so only the
first member matches. The passage in question was a dated deviation record concluding those exports
were kept *on purpose*. Every remaining candidate was re-checked with loose prefix/suffix patterns
and the ellipsis form.

**Two Stage A hand-offs were already resolved.** `detachedKeyCopy` and `exactQuotedContentInGoal`
were deleted outright by Stage A rather than deferred, so this stage re-ran check 4 against those
upstream removals instead of re-deleting: `appendArrayItem` is still live at 12 call sites, and the
quoted-content gate still runs through the strictly stronger path at `agentExecutionPolicy.ts:606-633`,
which additionally rejects content containing quote characters and a second quoted phrase.

**`immer` removed** from `dependencies` — a declared runtime dependency with zero imports. Verified
three ways: the only five `immer` matches in `src` are the word *immersive*; nothing imports
`zustand/middleware/immer`; and zustand declares `immer` as an **optional** peer, so no installed
tree changes. `package-lock.json` lost its entry entirely.

**Verification.** `npm run lint` 0 errors · `npm run typecheck` clean · `npm run build` clean ·
`npx vitest run --no-file-parallelism` **829 files / 10,675 passed / 1 skipped** · all five contract
gates pass. Bundle: entry **297.81**/340 · boot **520.80**/522 · install-precached **1116.53**/1118 ·
on-demand Agent Run **272.01**/300 · non-Agent on-demand **214.30**/220; shape guard clean.

### One finding deferred out of IMP56, with a task chip

`ReviewedProcedureWorkspace.tsx:1771` documents a UI-wide rule — *"V2 admission deliberately
detaches Array.prototype. Never call instance methods or rely on iteration for the immutable
procedure IR in this UI"* — and its sibling helper's comment names **"V2/V3"** explicitly. But
`ReviewedProcedureWorkspaceV3.tsx` imports neither helper and defines no equivalent, while calling
`.join(', ')` at line 2148.

Checked before filing rather than reported as alarming: that array is **not** raw untrusted IR — it
is built locally at `ReviewedProcedureWorkspaceV3.tsx:332` with `Object.freeze` over a closed enum
(`AgentProcedureCheckedLocalInvariantKindV3`). So the exposure is far narrower than "V3 renders
untrusted IR unhardened", and this is likely a stale comment rather than a live vulnerability.
Settling it needs the actual threat model — whether `Array.prototype` method replacement is reachable
at all given that the parsers already reject `__proto__`/`constructor`/`prototype` keys — which
decides both whether V2's hardening is load-bearing and whether V3 needs it. That is its own piece of
work, not a drive-by edit inside a lint-and-dedup milestone.

### What IMP56 changed about the audit that prompted it

Three of the audit's four quality claims survived contact with the code, and one did not:

- *"Two god-components plus a god-store"* — **stands**, untouched here. `CanvasView` is still a
  ~6,900-line function body; IMP54 already measured why extraction is a program, not a cleanup.
- *"Systematic copy-paste of small primitives"* — **stands, and understated it.** The copies were not
  redundant; they had drifted into six semantics and had already produced a hardening gap.
- *"186 hand-written layer lookups"* — the audit said "19+". **Understated by an order of magnitude**,
  and the codebase had independently re-invented the helper three times.
- *"483 dead exports"* — **the measurement was right and the interpretation was wrong.** Four fifths
  are a declared-surface convention. The actionable remainder was 5 symbols.

### Stage D — the anti-drift rule ✅

**Stage B consolidated the guard vocabulary; nothing stopped it drifting again.** A milestone titled
"convention becomes enforcement" that fixes 25 copies and adds no rule has done half a job — the 26th
copy would have landed silently, exactly as the first 25 did. `eslint.config.js` now carries a
`no-restricted-syntax` pair banning local declarations of `isRecord`, `isPlainRecord`,
`isExactDataRecord`, `isPlainObject`, `isPlainRecordContainer` and `ownRecord` across `src/**` and
`scripts/**`, exempting only the two modules that *are* the vocabulary. Both the
`function foo()` and `const foo = () =>` forms are banned, because the arrow form is the obvious way
around a rule that only matched declarations.

`isObjectLike` is deliberately **absent** from the ban list: IMP56 chose that name for the one guard
that lets arrays through, precisely so it reads as "not a record guard". Banning it would punish the
fix.

**Turning the rule on immediately found five more copies that Stage B's scan had missed** — the scan
searched `src` for two names, and these were in a third name or outside `src`:

| site | what it was | action |
|---|---|---|
| `agent/agentRunContinuation.ts` | a **25th** copy named `ownRecord`, using *live* `Object.*` — exactly `isExactDataRecord` written longhand | repointed to a narrowing wrapper, renamed `asExactDataRecord` |
| `scripts/openai-automation-smoke.ts` | plain `isRecord` | repointed to `../src/lib/guards` |
| `scripts/local-ai-companion-plugin.ts` | plain `isRecord` | repointed |
| `scripts/local-planning-harness-contract.ts` | plain `isRecord` | repointed |
| `scripts/mcp-companion.ts` | **a third instance of the mis-naming defect** — named `isPlainRecord`, body did no prototype check | repointed to the shared `isRecord`, call sites renamed |

**A documented constraint turned out to be overstated, and the correction is worth keeping.**
`mcp-companion.ts` claimed it "may take only `import type` from application code" because Vite's
config loads it before the `@` alias resolver exists. The binding constraint is the **alias**, not
the import kind: a relative runtime import is fine provided the imported module and its whole
transitive graph avoid `@/`. `src/lib/guards.ts` qualifies — it is a leaf with **zero imports** — and
`local-ai-companion-plugin.ts` was already doing exactly this. Proven empirically by building with
the new import in the config load path. `@/lib/automation/guards` does **not** qualify, because it
reaches its base tier through the alias; that is now recorded in the file's own header.

Seven sites keep local guards and carry an `eslint-disable` naming the precise difference: the six in
`automation/project/` that require `Object.prototype` **exactly** (so they reject a null-prototype
bag the shared tier accepts — folding them in would be a *weakening*), and `agentProtocolJson.ts`'s
`ownRecord`, built from primordials captured at module load.

**The rule is proven to fail closed.** `src/lib/automation/guards.lint.test.ts` runs ESLint's own API
over synthetic sources: 17 assertions covering every banned name in both declaration forms, the
`scripts/` scope, both exempt modules, a legitimate import, a call site, and two names that must NOT
trip it. Disabling the rule turns **16 of the 17 red** — the survivor is the negative test, correctly.

**Verification.** `npm run lint` 0 errors · `npm run typecheck` clean · `npm run build` clean ·
`npx vitest run --no-file-parallelism` **830 files / 10,692 passed / 1 skipped** · all five contract
gates pass. Bundle improved again as five more copies collapsed: entry **297.81**/340 · boot
**520.79**/522 · install-precached **1116.47**/1118 · on-demand Agent Run **271.98**/300.

**True copy count, for the record:** ~29 across `src` and `scripts`, not the 23 Stage B measured.
The gap was methodological — Stage B searched `src` for two names. Any future vocabulary audit should
search every plausible name (`ownRecord`, `isPlainObject`, …) across `scripts/` as well as `src/`.

### Stage E — the V2/V3 array-hardening claim, settled ✅

Stage C deferred this with a task chip rather than fixing it inside a lint milestone. Settled here,
and the investigation changed the explanation twice.

**The inconsistency.** `ReviewedProcedureWorkspace.tsx` (V2) documented a UI-wide rule — *"V2
admission deliberately detaches Array.prototype. Never call instance methods or rely on iteration for
the immutable procedure IR in this UI"* — with a sibling helper naming **"V2/V3"** explicitly. But
`ReviewedProcedureWorkspaceV3.tsx` imported neither helper while calling `.join(', ')`.

**First correction: the helpers could not simply be shared, because V2 already imports V3**
(`ReviewedProcedureWorkspace.tsx:93` — V2 is the single mounted entry point and hands off to V3 by
version). Exporting them from V2 for V3 to consume would have closed an import cycle. They moved to
`src/ui/automation/reviewedProcedureArrays.ts`, which both import. V3's single `.join` now uses the
helper, so **V3 has zero raw `Array.prototype` calls over the IR** and the inconsistency is gone
rather than merely explained away.

**Second correction, and the interesting one: the documented rationale was backwards.** Running the
first version of the regression test against a deliberately naive implementation turned only *one* of
eight assertions red, which is a finding rather than a weak test. Measured directly:

| how the array is built | intercepted by a numeric setter on `Object.prototype`? |
|---|---|
| `arr[index] = value` | **yes** |
| `arr.push(value)` | **yes** |
| `items.map(project)` | **no** |

`Array.prototype.map` writes through `CreateDataPropertyOrThrow` (`[[DefineOwnProperty]]`), which
bypasses inherited setters entirely. So a plain `.map()` was never exposed to the setter vector, and
**the helper's own hand-rolled `output[output.length] = …` loop is what introduces that exposure** —
the null-prototype window closes a hole the manual loop opened.

That does not make the helpers pointless; it means their real justification is the *other* vector.
A replaced `Array.prototype.map`/`.join` returns whatever an attacker wants, and hand-rolling calls
no `Array.prototype` method at all. **Method replacement is the only vector that distinguishes these
helpers from the built-ins**, and it is what the tests now pin. The module comment says all of this
explicitly, including the counter-intuitive `.map()` fact, so the next reader does not re-derive it
backwards.

**11 tests, each poison paired with a CONTROL proving it would otherwise land** — a control-free
version of this test would pass just as happily in an environment where the attack never worked.
Injecting naive implementations turns exactly the two discriminating assertions red. One incidental
lesson worth keeping: a numeric setter parked on `Object.prototype` in an `afterEach` **took the test
runner itself down**, because it intercepts every array write in the process; the poison window has
to be a few synchronous statements wide, restored in a `finally`.

**Scope, restated honestly.** The rule is *"do not build an array from untrusted procedure IR with
`Array.prototype` attached, and do not render one through an `Array.prototype` instance method"* — a
rule about array construction and rendering, not about a file. V3 performs **zero** array-constructing
operations over the IR, which is why it needs only the `join` helper; V2 has four and uses both. The
old "V2/V3" wording was aspirational, and the pre-existing note calling the helpers *"retained as an
export with no out-of-file consumer"* is now simply false — they have two.

This is **defence in depth and is not justified by a live exploit**: thirteen parser sites in
`src/lib/automation` already reject `__proto__`/`constructor`/`prototype` keys. Second walls on a
consent surface do not need a reachable attack to earn their place — but they should not be described
as more than they are, which is the whole point of this stage.

**Verification.** `npm run lint` 0 errors · `npm run typecheck` clean · `npm run build` clean ·
`npx vitest run --no-file-parallelism` **831 files / 10,703 passed / 1 skipped** · all five contract
gates pass. Bundle: entry **297.81**/340 · boot **520.80**/522 · install-precached **1116.53**/1118 ·
on-demand Agent Run **271.99**/300. The new module boundary cost **+0.06 kB gzip** — three orders of
magnitude below IMP55's 13-way split, because it is one small leaf rather than a fan-out.

## Frontier-agency M1 — BYO-key browser provider transport (2026-08-20) ✅

**Program:** `.codex/north-star-frontier-agency.md` (owner decisions) · plan for all seven milestones in
`.codex/north-star-frontier-agency-plan.md` · this milestone's spec in
`.codex/fa1-browser-provider-transport.md` · the decision in
[ADR 0046](../adr/0046-byo-key-browser-provider-transport.md).

**What shipped.** A third build artifact, `agentic` (`npm run agentic:build`), in which the operator
pastes their own OpenAI or Gemini API key and Agent Run calls the provider directly from the page —
no backend, no companion, no vendor account of ours. `npm run build` still produces the standalone
artifact unchanged.

**Why it needed almost no new wire code.** The harness already speaks one internal wire and each
vendor already has a pure request translator, a pure bounded response normalizer, and a
`fetch`-seamed responder; `hostedAgentTurnCore.ts` already proved the turn core environment-neutral
by running the identical bytes under Node and Deno. The browser responder swaps exactly two things:
the `fetch` seam and the credential source. Wire parity is proven by driving the same request
through the Node responder and the browser responder with capturing fetchers and asserting the URL,
method, headers, and body **string** are identical — falsified by injecting a hand-rolled fetch that
differs only in header casing.

**The architectural finding that decided the shape.** A Content-Security-Policy is baked in at build
time, so **no per-user consent gesture can widen one**. "Opt-in egress" therefore cannot be enforced
by CSP at all; CSP either permits an origin for everyone holding that artifact or for no one. The
repo had already solved this shape once — `CspBuildMode` with per-mode `connect-src` — so the answer
was a third mode rather than a widened default.

**The cost, recorded rather than discovered later.** In the `agentic` artifact CSP stops being the
privacy backstop for those two origins: today its value is that an endpoint the build-time scan
missed would still be blocked by the browser, and there that second wall is gone. The app's consent
gate is the only enforcement. Bought deliberately, confined to an artifact a user must choose to run.

**The gate that got stronger in the same change.** As the provider-endpoint rule became mode-scoped
(a failure in `standalone` and `hosted`, permitted in `agentic`), a new **key-shaped-literal rule was
added that fails in EVERY mode, `agentic` included** — because a credential compiled into a bundle is
readable by anyone who can read the bundle. A shipped key stays forbidden absolutely; only a
*user-supplied* key is permitted, and only there. Both halves are pinned by tests.

**Consent: storing is not authorizing.** Three independent conditions, none inferable from the
others — compiled in (`__AGENTIC_PROVIDERS__`), stored (the key), consented (the run's own arming
gesture). The gesture mints a one-use, process-local grant bound to run + document + provider that
buys a bounded number of outbound turns, spent before each request and never refunded; changing the
run, document, or provider **revokes** it rather than merely refusing the call. `auto` can never
resolve to a browser source. Authority is unchanged: these proposals collapse onto the same six
closed companion failure codes, so every downstream budget, review, witness, and receipt surface is
untouched.

**The key never leaves.** IndexedDB in the client-only `gimpshop-library` scope, cleared by
account-level erase and by an explicit Forget. A dedicated suite proves a sentinel absent from all
five serialized surfaces — project file, run report, Agent Run receipt, export, cloud-backup payload
— each with a **positive control** feeding the same sentinel through an operator-controlled field of
the *same* serializer, so an absent-sentinel pass cannot come from a scanner pointed at the wrong
bytes.

**Two cross-lane defects caught in review, worth recording.**
1. The grant was first minted before the run's canonical id existed, so the id was overwritten
   moments later and every grant would have been bound to a dead run — failing closed on turn one.
   Minting moved to the point where run id and document are both final.
2. Building the `agentic` and `standalone` artifacts into one `dist/` while other work ran in the
   same checkout produced a mixed artifact whose two CSP projections disagreed. A clean repro shows
   mode-switching is fine; it was a concurrent-build race, and **the privacy inspector caught it** —
   the gate working, not a defect. The agentic Playwright config builds to its own `dist-agentic`.

**Four defects the real-browser pass caught that unit tests could not.** All four were invisible to
`tsc`, lint, and 10,800 unit tests, and three were only reachable in the *built* artifact.

1. **The whole capability was unreachable.** A render-time readiness predicate still measured a
   BYO-key source against companion/hosted readiness — neither of which exists in that artifact — so
   **Prepare Exact Preview was permanently disabled**, with a dangling `aria-describedby` pointing at
   an element that never rendered. `run()` had the correct rule written out 2,700 lines away; the
   render path had not been taught it.
2. **The consent card named the wrong company.** An `openai-browser` run asked the operator to
   approve sending their preview to *Google Gemini* while the bytes went to `api.openai.com`. A
   consent surface that names the wrong recipient is worse than none, because the person believes
   they decided. Fixed by deriving the recipient from the bound source through one shared label, with
   a regression test that also forbids reintroducing an inline company name in that copy.
3. **"Not sent to Google"** was a reassurance about bytes that never left — so it must not name a
   company at all. Now provider-agnostic in all three places.
4. **An enabled button that silently did nothing.** Un-armed, the primary action passed its own
   gate and `run()` returned early, which reads as broken. The arming gesture is now part of
   `canRun`, so the action is visibly disabled and states why.

Two of my own fixes then over-corrected and had to be walked back: rewriting `Ask Gemini For A
Proposal` into `Ask Google Gemini…` changed copy that was never wrong, and broke 61 unit tests. The
lesson is recorded because it is the same shape both times — **when a second case appears, fix the
case that is wrong; do not rewrite the case that was right.** Hence two labels: a full legal name for
consent prose, a short one for chrome.

**Verification.** `npm run lint` **0 errors** · `npm run typecheck` clean · `npm run build` clean ·
`npx vitest run --no-file-parallelism` **837 files / 10,806 passed / 1 skipped** (baseline 10,703;
+103) · `docs:check`, `automation:artifacts:check`, `ui:contract:check`, `agent:parity:check` all
clean · `privacy:inspect:dist` passes and the standalone dist contains **zero** provider-endpoint
strings, while the agentic dist **does** contain them — the elimination is proven in both
directions, so it cannot be hiding a feature that is dead at runtime · `agentic:build` +
`agentic:inspect:dist` pass with `connect-src 'self' https://api.openai.com
https://generativelanguage.googleapis.com` in both `_headers` and the meta tag · agentic + hosted
together fails the build loudly · **no bundle budget raised**: entry 297.82/340 · boot 520.82/522 ·
install-precached 1116.51/1118 · on-demand Agent Run 273.68/300 · non-Agent on-demand 214.28/220.

**E2E: 101 browser tests across three artifacts.** `test:e2e:agent-run:shipped` **7/7 with zero spec
edits** (the standalone-parity proof) · `test:e2e:agent-run` **87/87** · the new
`test:e2e:agent-run:agentic` **7/7**, which drives a real armed run against an intercepted
`api.openai.com`, asserts the exact `Authorization: Bearer <the operator's own key>` header, and
pins the fail-closed half: the same wire with a malformed body lands on `invalid-plan` from the
existing six-code taxonomy. Its "no request before arming" negative carries a positive control in
the same test — the only thing that changes is the arming tick.

**Not claimed.** No provider-quality claim. Whether a frontier model produces good photo edits is
unmeasured; that is what the program's benchmark milestone is for.

## IMP58 — The five findings the module report card ranked worth doing (2026-08-21) ✅

Spec: `.codex/imp58-report-card-remediation.md`. A full grading pass over 32 modules scored the
repository **B+**, with an inverted profile: the automation subsystem is the best-engineered code
here and the photo editor's own React surface is the weakest. Five findings were ranked worth
acting on; all five are done. Seven file-ownership lanes, implemented by Codex (gpt-5.6-sol,
effort `ultra`) in seven isolated worktrees, each audited by mutation before merge.

**1 — The 0%-coverage editor UI.** Eleven plain-React files had never been loaded by a unit test.
Every one of them now sits between **82.76% and 100%** statements:

| file | lines | before | after (stmts) |
|---|---:|---:|---:|
| `ui/panels/LayersPanel.tsx` | 2,460 | 0% | 86.18% |
| `ui/layout/ToolOptionsBar.tsx` | 2,039 | 0% | 91.29% |
| `ui/dialogs/ExportDialog.tsx` | 1,215 | 0% | 82.76% |
| `ui/panels/ProjectPanel.tsx` | 665 | 0% | 85.24% |
| `ui/panels/NavigatorPanel.tsx` | 481 | 0% | 93.26% |
| `ui/layout/Toolbar.tsx` | 360 | 0% | 98.46% |
| `ui/layout/StatusBar.tsx` | 241 | 0% | 93.93% |
| `ui/dialogs/TextLayerDialog.tsx` | 240 | 0% | 100% |
| `ui/panels/ScopesPanel.tsx` | 157 | 0% | 91.45% |
| `ui/layout/DocumentTabStrip.tsx` | 143 | 0% | 98.40% |
| `ui/layout/AutosaveProtectionIndicator.tsx` | 50 | 0% | 100% |

**These are behaviour tests, and that was verified rather than asserted.** Each lane was audited by
mutating the *source* — inverting the drop-indicator midpoint, collapsing a Shift-range to a single
row, dropping the busy guard from the tab strip, inverting `DEG_TO_RAD`, sending 8-bit when deep
colour is on — and requiring the new tests to go red, then restoring byte-identically. Every
mutation was caught by a specifically named test.

**The tests found a real shipping bug.** `ToolOptionsBar`'s fallback is the else-branch of a
hand-maintained exclusion list, and `liquify` was never added to it: it is in neither
`isSelectionTool` nor `isPaintTool`, so selecting Liquify rendered its mode/size/strength controls
**and** a stray "Ready" underneath them. Fixed, and pinned by the general invariant — the fallback
appears for exactly the tools whose branch family is `null` — because the drift that actually
happens is the next tool, not this one.

**2 — The three ungated coverage globs.** `vitest.config.ts` instrumented `src/engine`, `src/tools`
and `src/app` and gated none of them, carrying `TODO(owner): set measured floors after the next
coverage run`. Measured and set, rounded DOWN as the existing gates were: **engine 64/82/55/64**,
**tools 92/85/94/92**, **app 76/79/58/76**. Every instrumented glob is now also gated.

`src/engine/**` reads low and is not: the uncovered half is GL-bound (Compositor 43%, ops/executor
18.8%, LayerStyleRenderer 17.4%) and is proven by the browser parity specs on a real GPU. The
config now says so, so nobody chases the number with jsdom stubs.

The UI floors were re-measured and ratcheted rather than left stale: `src/ui/**` **15 → 54**,
`src/ui/!(automation)/**` **34 → 49**, `src/ui/automation/**` **60 → 61**. The gap IMP55 split
these globs to expose — automation nearly twice as well covered as the editor's own UI — has
narrowed from **26 points to 12**.

**3 — `AgentRunWorkspace.tsx`.** **9,203 → 8,744 lines** (−459, −5.0%), five presentational
regions extracted to `runWorkspace/`. IMP54 examined this file and declined to split it; that
refusal was half right and this entry supersedes only the half that was wrong. Its finding holds —
the file is a 446-line preamble plus **one 8,577-line component body**, so no module-scope code
remained to lift — but the trailing JSX return is a different risk class from `run()`'s ref spine,
and that is the only part touched.

Behaviour-neutrality was verified structurally, not assumed: **135 hook calls in identical
sequence** before and after, **zero** user-visible string literals lost across the extraction,
**zero** `aria-*`/`role`/`data-testid` values lost, and no hook, state, effect or `React.memo` in
any of the five new modules. `npx vitest run src/ui/automation` 116 files / 1,064 tests before and
after; **`test:e2e:agent-run` 87/87**, matching its baseline exactly.

**Why the reduction is 5% and not more, established rather than guessed.**
`AgentRunWorkspace.regions.test.ts` reads the file as **text** and lexically pins primary actions,
plan/proposal review, rollback and ledger mounts *inside it*. **The file is pinned in place by its
own source-scanning tests, so decomposing it further is a milestone about those tests first** —
which is a different piece of work from this one, and IMP30 R1 stays open above rather than being
marked done on a technicality.

> **Correction (IMP59 recon, 2026-08-21).** This paragraph originally also named
> `providerRecipientCopy.test.ts` as a blocker. That was wrong, and the error is instructive rather
> than cosmetic: that test is **fail-open**, not fail-closed. It applies five offender regexes as
> `expect(workspace).not.toMatch(...)` over a `readFileSync` of `AgentRunWorkspace.tsx`
> (`providerRecipientCopy.test.ts:47-65`), so once the consent copy moves out of that file the
> assertions pass **vacuously** — it goes green while protecting nothing. It never blocked
> extraction; it silently stops guarding after one. Two further scanners that IMP58 never identified
> — `copy.checkpoint.policy.test.ts` and the human-gesture-isolation block in
> `agentRunRollback.test.ts:659-745` — are the real additional constraints. See
> `.codex/imp59-the-remainder.md` §5.

**4 — The layering inversion.** `lib/automation/recipe/editorCommands.ts` imported
`photoActionCommandParameters` from `@/ui/canvas/pixelOps/` — the only production file in the
repository breaking AGENTS.md:121's UI-neutrality rule. The table moved to
`src/lib/wholeLayerFilterParams.ts` as a pure rename (0 content changes) plus seven import lines.

**Not `src/lib/automation/recipe/`, deliberately.** `MenuBar.tsx` imports
`WHOLE_LAYER_FILTER_PARAMS` eagerly and `check-bundle-budget.ts` forbids the entry chunk from
reaching every module of the recipe catalog; that destination would have traded a layering
violation for a bundle-gate failure. `grep -rn "from '@/ui" src/lib` over production files now
prints nothing, and the entry chunk is unchanged at 297.81 kB with the shape guard clean.

**The rule now fails closed.** The move left an `eslint-disable-next-line no-restricted-imports`
guarding an edge that no longer exists. Pruned deliberately, with the reason recorded, as
`eslint.config.js` asks. **No `no-restricted-imports` suppression remains anywhere in the repo**, so
the inversion cannot return the way it arrived.

**5 — `ui/hosted` had no unit test at all.** Five files, 1,488 lines, 1.13% statements / 0%
branches / 0% functions — the only module in the repository with no test of any kind, and its two
Playwright journeys run only in `chromium-hosted`, which is not part of the default e2e run. Now
**37 tests across all five files**: `HostedAccessGateImpl` 84.88%, `HostedAccountButton` 98.33%,
`ProjectSyncController` 98.21%, the other two 100%.

The two highest-value tests are the fail-closed ones: an unopted local snapshot is never fetched,
serialized or uploaded (AGENTS.md's cloud-backup guardrail), and a stale claim that resolves after
the signed-in identity changes never grants access. **The identity-guard audit is worth recording
because it corrected itself:** neutralising any single one of the twelve
`sessionIdentityMatches(currentIdentity(), expected)` checks leaves the tests green, which reads as
an unprotected behaviour — but neutralising all twelve turns the stale-claim test red. The guards
are layered defence-in-depth, so a single-guard mutant is *equivalent*, not surviving. Mutation
testing over redundant guards always reads this way; the conclusion was checked before it was
believed.

**Measured evidence.** `npm run typecheck` clean · `npm run build` clean · `npm run lint` **134
warnings / 0 errors**, byte-identical to the entry baseline — seven lanes added **zero** new
warnings · `npm run test:coverage` **853 files / 10,944 passed / 1 skipped** (baseline 10,806;
**+138**), every threshold green including the three added this milestone ·
`npm run test:e2e:agent-run` **87/87**.

Coverage moved **71.53 → 75.43 statements**, 84.44 → 84.47 branches, 82.17 → 82.00 functions
(functions dips 0.17 because the newly instrumented components contribute many small handlers).
`src/ui/!(automation)/**` moved **34.24 → 49.45 statements** and **42.60 → 49.13 functions**.

**No bundle budget raised:** entry 297.81/340 · boot 520.82/522 · install-precached 1116.50/1118 ·
on-demand Agent Run 275.02/300 · non-Agent on-demand 214.28/220; shape guard clean.

**Reported, deliberately not fixed here** — found by lane A while writing LayersPanel tests, both
real, both outside the five and both carrying a test blast radius that makes them a copy decision
rather than a bug fix. **Both were resolved in IMP59 below, and the first one only after the rule
itself was corrected:**
- `layerMeta.ts` uses **"Create or open a document to …"** in five places while the same file uses
  **"Open or create a document to …"** in others. This entry originally called AGENTS.md's binding
  form "Open or create a document before …" — which turned out to be the wrong rule for this
  surface, not the wrong copy. IMP59 re-scoped the convention (`before …` for toasts and errors,
  `to <do X>` for labels, tooltips and empty states) and fixed only the word order.
- `layerDelete.ts:47` and `layerMerge.ts:46` build quoted layer names with **straight ASCII quotes**;
  AGENTS.md requires curly quotes for every quoted name. Three sites in `layerDelete.ts`, not the one
  named here. Fixed in IMP59.

**Not claimed.** No claim that `AgentRunWorkspace.tsx` is now a reasonable size — it is 8,744 lines.
No claim that the editor's UI coverage is good; 49% is merely no longer 34%, and `ui/canvas`
(26.1%) was out of scope for this milestone and remains the weakest module in the repository.

## IMP59 — The remainder: ui/canvas, the copy violations, and the god files that are left ✅

Spec: `.codex/imp59-the-remainder.md`. **Draft plan, not started. Four owner decisions gate R0.**

The three things IMP58 named and did not fix. Scoped by a seven-investigator recon at `ff8cda3`
plus a completeness critic that re-derived every coverage aggregate independently and spot-checked
nine claims, **refuting two of them**.

**The recon changed the shape of the work, twice.**

**The binding constraint is function-coverage headroom, not line count.** v8's function denominator
grows with execution, and the gates have **5** net-uncovered functions of headroom on
`src/ui/!(automation)/**` and **4** on `src/ui/**`. `CanvasView.tsx` reports `fn 11/40` while holding
91 `useCallback(` sites. So mounting it — the recon's own flagship proposal, priced at ~2,137
statements — **reddens the build on its own**, as do the three component tests, both PropertiesPanel
sections, and AutomationPanel's handlers. R0 buys headroom (~57 functions from seven pure canvas
modules whose scope is already loaded, plus ColorPanel's 89-function hole) and everything else is
sequenced behind it. No floor is lowered.

**The lint backlog was hiding two real user-visible defects.** The 101 `exhaustive-deps` warnings in
`src/ui/canvas` triage to 2 bugs / 13 intentional / 86 mechanical no-ops. The Liquify brush ring is
drawn from a stale `toolOptions` (`CanvasView.tsx:3089` omits `liquifySize` from a twelve-field dep
array), and Enter commits a pen path with pre-change vector colours (`useCanvasInteraction.ts:5284`
holds a stale `commitPenPath`). Neither has any test coverage; both need `[Unreleased]` CHANGELOG
entries per AGENTS.md.

**The copy fix rests on a premise that is false at the render site.** The recon committed to "word
order only, these are a different surface"; the critic refuted it — `LayersPanel.tsx:1922-1923`
renders those strings as the label and tooltip of a `<PanelButton disabled={!document}>`, which makes
them disabled reasons. And `Toolbar.tsx` uses the same "…to use this tool." form in a field literally
named `disabledReason`. **Either AGENTS.md:245-246 is violated ~20 times and `layerMeta.ts` is not
special, or the rule needs re-scoping.** That is an owner ruling, and it comes before any edit. The
blast radius itself is far smaller than this file previously implied: 16 occurrences on 13 lines for
violation 1, 15 lines for violation 2, and **zero e2e locators** either way — violation 2's quoted
name reaches `aria-describedby`, never an accessible name.

**Eight source-text scanners bind `AgentRunWorkspace.tsx`, not the two IMP58 named.** Rewriting them
unblocks nine JSX blocks worth 1,180 lines (8,743 → ~7,860, −10%), and the ordering guarantee is
already carried by a browser canary that follows the code wherever it lives.

> **CORRECTED 2026-08-21 (IMP60B).** This paragraph said "Four", and said "the most dangerous one
> fails *open*" in the present tense. Both are now wrong. The reader set was determined empirically
> rather than by grep — `chmod 000` on `AgentRunWorkspace.tsx`, then every candidate test file run
> individually, keeping those that failed with `EACCES` — and the real number is **eight**. The three
> this file never named are `src/app/creativeStudioReviewFence.test.ts`,
> `src/lib/automation/spatial/localSegmentationAcceptedStore.test.ts`, and
> `scripts/check-ui-contract.test.ts`; each was confirmed by introducing a deliberate violation,
> watching it go red, and restoring byte-identically. The fail-open clause is stale: the scanner it
> refers to is `providerRecipientCopy.test.ts` (named at PLAN.md:9556-9566, not the one IMP60B's spec
> first guessed), and **IMP59 R3 already closed it** by rewriting it as a recursive walk over every
> production `.tsx` under `src/` — see PLAN.md:9750-9756. Verified: injecting the offender sentence
> into `AgentRunWorkspace.tsx` now turns that test red. A separate nuance worth keeping:
> `agentRunRollback.test.ts`'s *allowlist* assertion is fail-open for this file by design, since it
> lists `AgentRunWorkspace.tsx` among allowed files — but a sibling assertion in the same file pins
> exact occurrence counts and does bind it. The file is bound, just not by the assertion one would
> first assume.

**Three honest negatives, recorded so nobody re-derives them.** `editorStore.ts` has exactly one
extraction worth doing (the pure prelude, `:358-1394`, 1,037 lines → ~5,300); slicing further action
groups is net +40 lines each and "split it to reduce the merge-conflict tax" is impossible as framed.
`src/lib` flatness is worth one prerequisite — making the 30 source-path pins in `vite.config.ts` and
`check-bundle-budget.ts` fail closed — and probably nothing else. And `src/ui/canvas` will still be
the worst module afterwards: its three monsters are **97.7% of the gap**.

### IMP59 R0 + R1 + the copy ruling — delivered 2026-08-21 ✅

Five lanes, implemented by Codex (gpt-5.6-sol, `ultra`) in five isolated worktrees, each audited by
source mutation before merge. **R2, R3, R4 and R5–R7 remain ⬜.**

**R0 did what it existed to do, and the number that proves it is not a percentage.**
`src/ui/!(automation)/**` functions went **49.13% → 56.11%** and `src/ui/**` **58.07% → 62.21%**.
In absolute terms, which is what the constraint is actually about, headroom went from **5 and 4
net-uncovered functions to 140 and 139**. Seven pure modules whose functions were *already* in the
denominator (`overlayPainters`, `exportRegions`, `pixelOps/coverage`, `rectTransform`,
`snapshotEncode`'s Node half, `quickMaskOverlay`'s wrappers, `useDrawableTarget`) plus ColorPanel's
89 dark handlers — 2,511 test lines, **+79 tests**, no component newly mounted.

**The floors are ratcheted by a rule that now differs per axis, and that is the milestone's real
finding.** Statements, lines and branches are floored at measured-rounded-down as always, because
their denominators are fixed by the source. **The function denominator is not** — under v8 it grows
with execution, so flooring functions at measured would have put the glob back to *two* functions of
headroom and re-blocked R4 the moment it landed. IMP58 set that trap by following the normal
convention; IMP59 names it and sets the function floor deliberately **below** measured (53 against
56.11), leaving a stated ~62-function budget for the next round to spend on mounting something worth
mounting. It still ratchets, 49 → 53; it must never be lowered.

**R1 — two real user-visible defects the lint backlog was hiding, both fixed.** The Liquify brush
ring drew from a stale `toolOptions` (the effect passes the whole object to `brushCursorMetrics`,
which reads `liquifySize`, while the dep array enumerated twelve individual fields and omitted it —
so the string `liquifySize` appears **nowhere in `CanvasView.tsx`**, which is why no review would
find it). And Enter committed a pen path with pre-change vector colours, because the keydown effect
omitted `commitPenPath` from its dep array. Both one line; both in `CHANGELOG.md`.

**Recorded correction:** the milestone's own acceptance criterion said both lint warnings must
disappear. Only one did (134 → 133). The CanvasView warning stays because the rule sees the whole
`toolOptions` argument and wants the object, and broadening the dependency that far would restart a
**load-bearing rAF loop** on unrelated option changes. The behaviour is fixed; the warning belongs
to R2. `brushCursorMetrics` is a pure exported function, so the Liquify contract the dep array must
honour *is* pinned by a test — the dep-array edit itself is proven by review, and this entry says so
rather than implying otherwise.

**The copy ruling — the rule was wrong, not the copy.** A recon round argued the `layerMeta`
strings were "a different surface"; the critic refuted it at the render site
(`LayersPanel.tsx:1922-1923` renders them as the label and tooltip of a disabled `PanelButton`) and
found `Toolbar.tsx` using the same form in a field literally named `disabledReason`. The owner ruled
**re-scope**: `before …` for toast and error text, `to <do X>` for aria labels, tooltips and
empty-state bodies, "Open or create" in both. AGENTS.md amended, word order and curly quotes fixed
(three `layerDelete` sites, not the one previously recorded), and a **`check-ui-contract` rule** now
bans `Create or open a document` repo-wide — verified fail-closed by reintroducing the phrase. No
repo-wide straight-quote rule: ~120 candidates with false positives that are parsers, not copy.

**Measured.** `typecheck` clean · `lint` **133 warnings / 0 errors** · `docs:check`,
`ui:contract:check`, `automation:check` clean · `test:coverage` **860 files / 11,023 passed / 1
skipped** (baseline 10,944; **+79**), statements **75.43 → 75.93**, functions **82.00 → 83.25**.
Every lane's tests proven to fail closed by mutation.

### IMP59 R2–R7 — delivered 2026-08-21 ✅

Six file-ownership lanes, implemented by Codex (gpt-5.6-sol) in six isolated worktrees, each audited
by source mutation before merge. **IMP59 is now complete.**

**R2 — the exhaustive-deps backlog: 133 → 33 warnings, and the interesting part is what it did NOT
do.** 48 `eslint-disable` directives, each naming *what would break* rather than saying
"intentional", plus 44 dependency additions. Every added dependency was verified to be a stable
identity — 25 refs, 8 `useState` setters, 10 module-scope helpers, 1 Zustand action selector — so
none can change an effect's teardown frequency. The overlay rAF effect was deliberately left as a
documented disable: *"whole canvasSize/toolOptions objects would restart the load-order-sensitive
overlay rAF"*. That is the judgement the lane existed to make, and getting it wrong would have put a
per-frame teardown on the canvas hot path. **No further stale-closure bugs were found**, which the
lane reported plainly.

**R3 — `AgentRunWorkspace.tsx` 8,743 → 7,736** (−1,007), ten presentational region modules. Verified
structurally: **135 hook calls in identical sequence**, zero `aria`/`role`/`data-testid` values lost,
no hook, state, effect or `React.memo` in any new module, `src/ui/automation` 1,064 tests green
before and after.

**The scanner rewrite is the real deliverable, and one of the four was actively dangerous.**
`providerRecipientCopy.test.ts` applied five offender regexes as `not.toMatch` over a single file —
so the moment consent copy left `AgentRunWorkspace.tsx` it passed **vacuously**. It is now a
recursive walk over every production `.tsx` under `src/`, and that was proven by injecting offender
copy into an *extracted* module — the exact case that used to pass silently — and watching it go red.
`regions.test.ts` became a file-membership matrix; `copy.checkpoint.policy.test.ts` unions the parent
with the extracted modules; `agentRunRollback.test.ts`'s allowlist gained the new modules with
written justifications.

**R4 — the two panels, and a coverage gap the mutation audit caught.** `PropertiesPanel` effect stack
and `AutomationPanel` agent commands, 438 test lines. The seven dark sub-components were dark for a
mechanical reason: every Inspector disclosure ships closed (`panelDock.ts:55-65`), so their children
never mount. One mutation survived the lane's own tests — replacing the panel's
`.filter(effect => effect.enabled)` with a bare `.length` — because `effectMeta.test.ts` pins the
*helper* while nothing pinned the panel passing it a correctly filtered count. A test for that wiring
was added at integration and the mutation now goes red.

**R5 — `editorStore.ts` 6,308 → 5,308.** The pure module-scope prelude split into four modules
(`layerStateHelpers`, `effectStateHelpers`, `textStateHelpers`, `selectionMemoryBilling`); no slice
imports `editorStore`. **The fail-closed guard came out stronger than it went in**:
`selectionMemoryBilling.contract.test.ts` now reads *both* the store and the new billing module,
pins the contract at its new home, and applies its negative regex to the **union** of both sources —
where the obvious move, re-pointing the assertion at the new file, would have quietly stopped
guarding `editorStore.ts`.

**R6 — the source-path pins fail closed.** `vite.config.ts` binds 27 `src/lib` root files by exact
path and `check-bundle-budget.ts` three more; a file move silently voided a ban and nothing noticed.
The check now asserts every pinned path exists, and **imports the pin list from `vite.config`**
rather than duplicating it — a second hand-maintained copy being the bug it is fixing. Proven by
pointing a real pin at a missing file: *"manualChunks 'lut-picker' has a dead exact source pin …
Restore the source or update/remove the pin in vite.config.ts."*

**R7 — AGENTS.md's directory tree, gated.** The block told contributors to keep it aligned and
nothing enforced it. `docs:check` now reports **46 documented source directories** alongside the 45
mirrored design tokens, and fails naming the specific directories when they drift.

**The `interactionTypes.ts` coverage exclusion, and why it buys nothing.** 279 lines of `import
type` / `export interface` with zero executable code, which v8's untested-file backfill reported as
0/279 raw source lines — uncoverable by any test that could ever be written. Excluding it corrects a
measurement artifact. It gave back **0.29 points** on `src/ui/!(automation)/**`, and that glob's
statement floor was ratcheted **51 → 52**, a 1.14-point rise, so the gate now demands *more* covered
statements than it did before the exclusion.

**Functions were deliberately NOT ratcheted, and R4 proved the rule right.** `src/ui/!(automation)/**`
functions went **56.11 → 55.86** across this round — *down*, despite R4 covering both panels well —
because mounting grows the v8 denominator. Holding the floor at 53 against 55.86 measured preserves
~58 net-uncovered functions of budget, which is precisely what `LayerStylesSection` (~68 closures)
and `LayerPositionSection` (~45) were deferred to spend. Ratcheting to measured would have re-blocked
them and undone the reason R0 was run.

**Measured.** `typecheck` clean · `build` clean · `lint` **33 warnings / 0 errors** (from 133) ·
`docs:check`, `ui:contract:check`, `automation:check`, `agent:parity:check` clean ·
`test:coverage` **863 files / 11,041 passed / 1 skipped**, statements **75.93 → 76.31** · editor
canaries **26/26** · **no bundle budget raised**: entry 298.09/340 · boot 521.09/522 ·
install-precached 1116.76/1118 · on-demand Agent Run 276.90/300 · non-Agent on-demand 214.27/220,
shape guard clean.

**Still not claimed.** `src/ui/canvas` remains the weakest module. Its three monsters —
`CanvasView.tsx`, `useCanvasInteraction.ts`, `useDocumentIO.ts` — are still ~97% of its coverage gap,
and the spec's §9 reasoning for not chasing them with jsdom stubs is unchanged.

---

## IMP60 — The agentic-weakness round: measure what was never measured, and stop the four quiet failures (2026-08-21) ✅

*Status note (2026-09-02): FA7 stage A, FA1a, IMP60B, IMP60C and IMP60D are each ✅ below; the remaining bullets are findings, not open work.*

**How this round was chosen.** A 15-agent audit ranked the agentic stack's subsystems by maturity and
then adversarially verified the top eight weakness claims (7 confirmed, 1 confirmed-with-correction).
The weakest point was not a missing feature: it is that **nobody measures whether the agent's edits are
good**, which `.codex/north-star-frontier-agency-plan.md` §M7 and `.codex/imp57-…md`'s non-claim both
admit in writing. A 5-agent scoping round then took each candidate fix to implementation grade, and
**two scopes overturned their own premise before a line was written** — recorded below, because a round
that only reports what it built hides the most useful half of what it learned.

Five lanes ran in parallel worktrees (Codex `gpt-5.6-sol`, effort `ultra`), each audited by mutation
afterwards. `PLAN.md` was written by the orchestrator alone, per `docs/agents/spec-authoring.md` §3.

### What the planning rounds got wrong, and how it was caught

- **IMP57 Stage B's starvation premise is false.** It proposed raising `maxTurns` 20→32,
  `maxVisualObservations` 12→20 and `MAX_AGENT_PLAN_TURNS_V1` 16→20 because an 8-step plan "derives
  `2×8+2 = 18` turns and is currently truncated to 16". Exhaustive enumeration of **all 42 legal plan
  shapes** (N = 2..8 steps × M = 0..N mutating) shows every one fits: real cost is `requiredTurns =
  N + M` against `min(16, 2N+2)`, tight only at N=8,M=8. **No constant was raised.** The spec is
  corrected in place at `.codex/imp57-on-device-cognition-and-autonomy.md`.
- **The keyless vendor wire-shape gate the cassette lane was scoped to build already exists** —
  `geminiNodeTransport.test.ts` (1,116 lines, 20-case `it.each` over the closed terminal taxonomy) and
  `responsesProtocol.test.ts` (1,869 lines), plus two-vendor wire parity at
  `agentBrowserProviderTurn.test.ts:173`. Building it would have duplicated ~3,000 lines of stronger
  coverage. Dropped before implementation.
- **Three orchestrator errors, each caught by a lane and fixed here.** (1) Every spec required
  deviations to be recorded in itself while leaving that file out of its own ownership list — two lanes
  refused to start rather than edit an unowned file, which is the correct reading. (2) Two lanes'
  ownership omitted `CHANGELOG.md` though `AGENTS.md:282` requires an `[Unreleased]` entry for
  user-visible change; the blur lane cited the contract over the spec and stopped. (3) Every spec's
  acceptance section claimed `npm run build` runs the bundle-budget gate. **It does not** — `build` is
  exactly `tsc -b && vite build` and `vite.config.ts`'s `closeBundle` only rewrites the CSP header and
  stamps the service worker. Three lanes found this independently. `PLAN.md:9666`'s "four source-text
  scanners" claim was likewise wrong (the number is **eight**) and its "fails open" clause stale; both
  are corrected above.

### Lanes

- ✅ **FA7 stage A — task-success benchmark.** *(Landed on `main` 2026-08-26 by IMP61A as a
  fast-forward, `efbcc33c`/`3ee963c2`/`f6f90086`, so the tree that was gate-swept is byte-identically
  the tree that shipped.)* The harness can now *measure* an agent edit, not just prove it obeyed its
  budget. Stage A is the pure half: 12 seeded in-memory RGBA8 fixtures bounded at 128×96, 28 closed
  tasks across 8 families — **4 of them refusal-honesty rows that a correct agent must decline** — a
  6-arm predicate union, and a versioned scoreboard grammar, all under
  `src/lib/automation/benchmark/`. **Predicates delegate to shipped product contracts rather than
  inventing a benchmark-only DSL**: image outcomes go through the existing `AgentOutcomeExpectationV1`
  grammar, perceptual change through the existing checkpoint-diff CIEDE2000 sampler, layer/effect
  claims through the parsed provider-safe document graph; selection coverage is host-supplied and
  **fails closed when absent**. `AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1` is pinned to the shipped
  `AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations`, so a task can never be recorded as an agent failure when
  it is a suite-design error. **What stage A deliberately does NOT include: any score.** No scoreboard
  row is committed, no test asserts a pass rate, there is no runner script and no npm script (stage B
  owns the browser harness), no provider or network code (stage D), and no ADR — 0049 stays reserved
  for stage E, and its number stays provisional under the plan's next-free rule. The directory is
  forbidden from every source-bearing emitted Rollup chunk by a new whole-dist sourcemap scan in
  `scripts/check-bundle-budget.ts`, which this round gave its own unit test.
  **The previous entry here was a bare ✅ next to "(in progress at time of writing)" with a "see
  below" that pointed at nothing** — the FA7 lane correctly declined to edit `PLAN.md` per its spec's
  rule 2 and handed its paragraph back, and the orchestrator never applied it. IMP61A removed the
  authorship step that failed: the spec pre-wrote this paragraph with placeholders, and the lane
  returned it filled in. Gate evidence, run serially at landing: vitest **871 files / 11,131 tests
  green, 1 file / 1 test skipped** (the live-provider-gated `agent-run-live-score.test.ts`; 872 files
  on disk); lint 0 errors / 33 documented warnings, typecheck, build, `docs:check`,
  `automation:check`, `automation:artifacts:check`, `agent:parity:check`, `ui:contract:check`,
  `hosted:check` all green; bundle entry `298.10`/340 kB, boot `521.10`/522 kB (0.90 kB headroom),
  install-precached `1117.43`/1118 kB (0.57 kB headroom), on-demand agent-run `276.92`/300 kB, with
  the benchmark directory absent from every measured chunk. **Orchestrator verification** (not the
  lane's own claim): the new shipped-source guard was mutation-audited in both arms — neutralising the
  offender check and neutralising the empty-inventory fail-closed path each turned
  `scripts/check-bundle-budget.test.ts` red (1 of 58), and the file was restored byte-identically
  (sha256 `ecfb5fe4…`). **This entry claims a working instrument and zero measurements. Nothing here
  says the agent is good at anything.**
- ✅ **FA1a — the BYO-key dispatch deadline.** Every agentic browser provider turn now carries one
  45-second **whole-turn** deadline (`AGENT_BROWSER_PROVIDER_TURN_TIMEOUT_MS`), at parity with
  `TURN_TIMEOUT_MS` and `HOSTED_TURN_TIMEOUT_MS`. Expiry settles onto the **existing** closed `timeout`
  code; no taxonomy, consent seam, or downstream consumer changed. **The scoping recommendation against
  an explicit `Promise.race` was falsified by the lane and the falsification was verified:**
  `runAgentProviderTurnV1` awaits an AbortSignal-unaware WebCrypto fingerprint at
  `agentProviderTurn.ts:985` *after* the provider answers, so abort-alone would let a turn succeed past
  45 s. Late results are quarantined — they cannot become a success and cannot start a corrective
  dispatch. **Retry was deliberately refused**: `AgentRunSettingsDisclosure.tsx:383` and
  `docs/AUTOMATION.md:709` tell the operator "there is no automatic transport retry", so adding one is a
  consent-model change requiring an ADR first. Audit killed 7 of 10 mutants and found 3 material
  survivors on the caller-abort arm, all now pinned by a follow-up commit.
- ✅ **IMP60B — turn-budget exhaustion, said out loud.** Two exits that ended a run without ever naming
  turn exhaustion now record the existing `turn-budget-exhausted` status, cause before consequence, so a
  successfully prepared final preview still owns the banner while the receipt tail carries the cause.
  **Zero constants moved** (verified sha256-identical against base across five modules). The audit ran
  the real cap-15 mutant on production `agentRunPlan.ts` that the lane could not, confirming the
  arithmetic, and confirmed the new tests assert the **receipt-tail row, not the banner** — the
  equivalent-mutant trap the spec warned about.
- ✅ **IMP60C — the vacuous cassette green, made legible.** CI's two cassette steps stay green by
  design, but now say `(0 recorded, wire-shape UNGATED)` and append a `GITHUB_STEP_SUMMARY` notice, and
  a **bidirectional** honesty pin makes the corpus, both CI step names, `tests/cassettes/README.md` and
  `docs/AUTOMATION.md` unable to disagree in either direction. The audit proved the seeded direction is
  live by generating a genuinely digest-valid cassette and watching the guard name all four stale
  claims. A re-seed runbook records the three billed commands; re-seeding stays owner-gated on a live
  key. Follow-up closed three gaps, including a real hole: a cassette under a dot-prefixed directory
  evaded both halves of the guard **and** silenced the UNGATED summary.
- ✅ **IMP60D — Regional Blur admits the photograph people actually have.** The fixed source bound
  rises 8,388,608 → **12,582,912**, admitting every standard 4:3 12 MP phone source, and the refusal now
  arrives **before** Preview instead of after the person marked regions and possibly pulled the ~26 MB
  segmentation model. The bound was tested and found not load-bearing: perf is linear with no cliff at
  2²³, the per-side GPU limit is enforced separately and earlier, and
  `Compositor.regionalGaussianBlurReviewedMask` already accepted double. The decisive evidence was
  inconsistency — the two sibling treatments have no source bound at all. ADR 0003 amended in place,
  dated; four doc echoes updated. The audit verified the Background-mask trap is **triple**-guarded:
  three mutations each killed a *different* test.

### Deliberately not done, with reasons

- **The 50 % mask-coverage cap stays.** It measures the *stored subject* mask, so a close-up portrait
  whose subject fills >50 % still cannot have its *background* blurred even though the treated region is
  under 50 %. Real defect, but fixing it changes a capability-mint invariant stated verbatim in
  ADR 0008:71 — new-authority territory needing its own ADR and lane. Raising the pixel bound was
  necessary but **not sufficient** for that user; both bounds bite and only one was in scope.
- **No cost-budget raise.** ADR 0025 permits tuning cost budgets to *verified* provider capacity without
  a new ADR, but the instrument has never been *consulted*. It is fully wired:
  `agentRunInsights.ts:853` computes `runsAtTurnBudget`, and `:990`–`:995` renders it to the operator
  as a `turn-budget-pressure` observation ("N of M stored runs (X %) used every turn their budget
  allowed") once the share clears `AGENT_RUN_INSIGHTS_TURN_PRESSURE_SHARE_BP`. The gap is **human,
  not mechanical**: nobody has yet looked at what that number says on real runs — the value is not
  dead, so do not "fix" it by wiring it again.
  *(CORRECTED 2026-08-26: previously read "**nobody has read it**", which reads as an unwired dead
  value and would send a lane to build what already exists.)*
  Raising before reading the instrument is what ADR 0025 exists to prevent, and
  `north-star-frontier-agency-plan.md:285-286` commits the flat default to staying byte-identical
  through M5 anyway.
- **A new finding not in any spec, recorded for the owner:** the tight axis is
  `maxVisualObservations`, not turns. Flat worst case needs `1 + 4 + 8 = 13` against 12; on an approved
  plan `deriveAgentRunPlanBudgetV1` gives `min(M+1, 9)` and the admission preview has already spent one,
  so an M-mutation plan has exactly M left and **cannot afford a single ADR 0026 repair attempt**.
  Deliberate for ADR 0022, unintended for ADR 0026, which landed later. Pinned as a test, not changed.
- **Provider-side cancellation is not claimed.** The deadline is client-side cancellation and local
  settlement; it is not proof that provider generation or billing stopped.

## IMP61 — The carry-forward round: land what was stranded, close the silent cliffs (2026-08-26) ✅

*Status note (2026-09-02): IMP61A/C/E/F landed, IMP61B was falsified and backed out, and IMP61D was closed by decision rather than executed (ADR 0068, deliberate largeness, 2026-09-01).*

**IMP61A, IMP61E and IMP61F landed; IMP61C landed Half A and split Half B; IMP61B was falsified and backed out; only IMP61D remains unstarted.** This round was opened by a
documentation-honesty pass that found several load-bearing claims measurably wrong — the lint backlog
(134 → **33 warnings / 0 errors**), the Vitest counts in `README.md` and `docs/CAPABILITY_MATRIX.md`,
a `runsAtTurnBudget` note that read as if a wired instrument were dead, and a ✅ on FA7 stage A that
no file on `main` supports. Those corrections are annotated in place above, each stamped
`CORRECTED 2026-08-26`, so the record of what was previously believed survives alongside the fix.

Six specs were authored for this round, each implemented by Codex (`gpt-5.6-sol`, effort `ultra`) in
a dedicated worktree, one lane at a time, gate-swept once serially. **IMP61A is ✅** — landed as a
fast-forward and independently mutation-audited by the orchestrator. **IMP61B is ⚠️ — its spec was
falsified by the implementation and no product change landed**; the lane proved the fix would not
work and backed it out, which is the outcome the spec-then-falsify rule exists to produce. Its
replacement folds into IMP61C. The remaining four are ⬜: **written, none started, none verified.**

A note on IMP61B for anyone reading this round as a template: **two of the three lanes so far
corrected the orchestrator's spec against source, and one of them killed its own premise.** Specs in
this repo are hypotheses. The rule that makes that safe is that reality wins and the deviation is
recorded in the spec file, not worked around in the code.

### Lanes

- ✅ **IMP61A — resolve the stranded FA7 task-success benchmark.** Spec
  `.codex/imp61a-fa7-benchmark-landing.md`. Owner ruling: **land it**, since demotion is the repair
  for a false claim over *absent* work and this work was present and complete. Landed 2026-08-26; the
  FA7 stage-A entry above is now ✅ and checkable line by line. The lane recorded three deviations
  against the spec in the spec file itself (the shipped-source arm was not untested; six production
  modules, not seven; the bundle gate cannot run before a build because it reads `dist/`) — reality
  won each time, which is the outcome the spec-then-falsify rule is for.
- ⚠️ **IMP61B — Plan Mode repair reachability. Spec superseded 2026-08-26; no product change landed.**
  Spec `.codex/imp61b-plan-observation-budget.md`. The scoped `min(M + 2, 9)` budget edit was built,
  proven, and then **backed out** — because runtime falsification showed the observation budget was
  never the binding constraint. `agentRunProtocol.ts:959-966` gross-counts journal rows
  (`sideEffect === 'mutation' && outcome !== 'skipped'`), so a failed mutation **and its proven
  revert** count as `M + 1` against a grant of `M`; `parseAgentTurnRequestV1` returns `null` and the
  run dies **before provider dispatch**. `interactiveRunCheckpoint.ts:328` carries the same net/gross
  mismatch, and the already-advanced plan cursor normally drops a retry to the ordinary `20/4/12`
  budget. A spare observation buys nothing against any of that. The lane proved the `+2` arithmetic
  pin bound in both directions (rejecting `+1`, `+3`, and ceiling `10`), restored both files
  byte-identically, and declined to commit a green pin whose title would claim reachability the
  runtime does not have. **That refusal is the deliverable.** Two orchestrator errors are corrected in
  the spec: ADR 0022:35-37 adopts `maxVisualObservations = maxMutations + 1` as an *exact* formula,
  not merely ADR 0020's floor, so a change amends ADR 0022; and the "exactly three call sites" count
  was wrong. Restored-baseline gates green: lint 0 errors / 33 warnings, typecheck, build, bundle
  boot `521.08`/522 kB (0.92 kB headroom) and install-precached `1117.23`/1118 kB (0.77 kB), 871 test
  files / 11,131 tests passed with 1 file / 1 test skipped, `docs:check` clean. **The replacement work
  is checkpoint-and-ledger territory and should be scoped with IMP61C, not as a standalone budget
  lane** — it must own proven-revert gross/net accounting across the request and checkpoint parsers
  and plan-cursor identity across a revert *before* anything claims ADR 0026 repair reachability.
- 🔵 **IMP61C — Frontier M3 run-level undo net. Half A ✅ landed; Half B ⬜ remains.** Spec
  `.codex/imp61c-undo-net-scale.md`, widened 2026-08-26 by spec §0 to absorb IMP61B's replacement.
  The lane **split on evidence**, which was authorised in its brief and is the right call.
  **Half A (landed, `2296aca1`) — proven-revert accounting.** Provider requests, receipts, live repair
  paths and durable Jobs checkpoints now share one strict accounting derivation
  (`deriveAgentRunMutationAccountingV1`, `agentRunLimits.ts`). An exact system-proven repair revert is
  exempt from mutation authority; the first eight paired failed attempts also get their unit back;
  **ordinary, operator-requested, asserted, failed, malformed, orphaned, cross-turn, wrong-revision,
  wrong-tool and unpaired reverts get no relief.** Provider dispatch enforces both current use *and*
  the historical prefix peak, so a later revert cannot erase an earlier budget violation. Durable
  checkpoints store the monotonic peak. Live repair refunds now require the existing opaque one-use
  mutation checkpoint rather than revision arithmetic plus redo-label identity, and a reverted Plan
  step restores only its **exact pre-advance plan object** — a structural clone, changed
  action/run/document binding, or a moved cursor closes the plan fail-closed.
  **Authority: no new ADR, and ADR 0047 was deliberately NOT minted.** ADR 0026 already decides this —
  `0026:44-55` authorises refunding a mutation-authority unit "under proof and under a cap", with
  `MAX_AGENT_REFUNDED_ATTEMPTS = 8`. Half A makes that existing decision consistent at four boundaries
  that disagreed; it adds no command class, budget, or consent change. 0047 stays reserved for the
  snapshot consent downgrade that did not ship — the lane refused to burn a reserved number on
  undelivered authority, which is the correct instinct.
  **Orchestrator verification** (not the lane's claim): removing the system-produced repair-marker
  requirement from the pairing condition — so any aligned revert would earn relief — turned 3 of 38
  accounting tests red, including the case where an **operator-requested** revert wrongly earned it.
  File restored byte-identically, sha256 `5242d872…`. The lane itself ran 17 deliberate-red mutations
  and, unusually, **listed seven guards it did not prove** (mounted plan-cursor mismatch, repair-token
  refusal, workspace↔database save/hydrate integration, the 48-row journal truncation refusal, real
  Web Lock contention, real GPU resource restoration, browser-reachable checkpoint resume). Treat
  those as the known edge of the proof.
  **A late authority review found a post-gate ordering defect** — terminal and plan-refusal branches
  could omit already-proven reverts from the audit — so the full sweep was re-run rather than trusting
  the earlier green. Gates: lint 0 errors / 33 warnings, typecheck, build, `docs:check`, the affected
  Playwright case at one worker; Vitest 871 files / **11,158** tests, 1 skip.
  ⚠️ **Bundle watch:** install-precache measured `1117.66`/1118 kB — **0.34 kB of headroom, now the
  tightest budget in the repo** (boot unchanged at `521.09`/522, Agent on-demand `280.40`/300). The
  next lane touching the eager or precached path must measure before assuming room, and the fix if it
  trips is to keep the module off the graph, not to raise the budget.
  **Half B (⬜) — the durable net**, deferred with reasons that are themselves a finding: the current
  Automation Canvas port has neither exact whole-document source capture nor atomic installation,
  recovery remaps document and layer identities, and `Document` has no durable lineage field, so a
  byte-exact same-document restore cannot be proven without either editing the read-only
  Canvas/recovery boundary or recreating the autosave hazard. It still owes provisional ADR 0047, a
  Canvas-owned capture/atomic-restore port, a durable lineage witness surviving recovery, per-layer
  first-touch IndexedDB copy-on-write (256 MiB per run / 512 MiB aggregate), snapshot GC and
  counter-snapshot downgrade protection, the 32-entry non-authority rewind net with coded no-offer
  reasons, and a scalable answer to the 48-row journal boundary. Storage arithmetic stands: a
  4000×3000 RGBA8 layer is 48 MB, eight layers 384 MB before masks, float16 double that.
  **Not claimed:** ADR 0026 repair reachability. Fixing the accounting is necessary and not
  sufficient, and nothing here says the repair loop now runs end to end.
- ⬜ **IMP61D — decompose `AgentRunWorkspace.tsx`, scanner-first.** Spec
  `.codex/imp61d-workspace-decomposition-scanner-first.md`. IMP30 R1: rewrite the source-text guards
  before any UI code moves.
- ✅ **IMP61E — the three silent provider-path cliffs.** Spec `.codex/imp61e-provider-cliffs.md`.
  **Cliff 1 (cap overflow):** a derived CI invariant now asserts `fixed.length + 1 ≤
  MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1`, and at runtime an armed Plan Mode that cannot fit emits
  one persistent, **non-terminal** `agent-plan-declaration-capped` receipt (`skipped`, not `rejected`
  — the run continues under ordinary settings). The generated agent kit now reports
  `planDeclarationHeadroom`, currently **2**. **Cliff 2 (429):** automatic retry stays **refused**;
  ADR 0056 (accepted) records the refusal and the conditions a future change must satisfy *together*
  before it is revisited. The key correction is mine to own: `rate-limited` is a **shared** outcome
  code also covering hosted quota/admission and local companion pacing, so a 429-keyed retry would
  retry conditions that are not transient. The copy is now origin-neutral, request-scoped, and
  promises no further automatic request. **Cliff 3 (deadline):** `docs/AUTOMATION.md` now states
  plainly that the 45 s deadline is client-side cancellation and local settlement only and cannot
  establish whether provider generation or billing stopped. **A fourth, unasked-for fix:**
  `browserProviderArmed` could survive a terminal run and mint a fresh run-bound BYO-key grant without
  a new checkbox gesture — a consent-lifecycle hole against ADR 0046. Withdrawal now happens inside
  `setStage` on both `finished` and `stopped`, so it is fail-closed by construction rather than by
  per-call-site discipline. **Orchestrator verification** (not the lane's claim): narrowing that
  withdrawal to `finished` only turned the stopped-path test red in `AgentRunWorkspace.test.tsx`
  (1 of 64); file restored byte-identically, sha256 `365d4513…`. The lane recorded **thirteen** dated
  spec deviations, including that my claimed pre-M6 cap overflow was wrong. **Recommendation adopted:
  do not pull the cap raise forward from M6** — M2 reaches 18, M4 reaches exactly 20, M6 is both the
  first real overflow and the owner of the raise, so keep those changes atomic; the new CI assertion
  is the signal if an unplanned declaration lands sooner. Gates green: lint 0 errors / 33 warnings,
  typecheck, build, `docs:check` (93 files), `automation:check`, `automation:artifacts:check`,
  `agent:parity:check`, `ui:contract:check`, dev boot; Vitest 871 files / 11,139 tests, 1 skip; bundle
  boot `521.09`/522 kB, install-precache `1117.30`/1118 kB. **Not claimed:** that any provider accepts
  18–20 declarations, that a downstream consumer cannot build a different list, that provider-side
  truncation is detectable, or anything about 429 transience or billing.
- ✅ **IMP61F — proposal identity and bounded layer-mask goal grammar.** Spec
  `.codex/imp61f-proposal-identity-and-grammar.md`. Agent Run now carries each turn's existing
  `actionId` into pending proposal review, preserves it across Compare Options, stamps it **only** on
  Approve as `data-agent-proposal-action-id`, and binds the browser consent proof to the scripted
  companion's independently known identity — so consent identity comes from the proposal instead of
  resting on React happening to unmount the button. **ADR 0057 (accepted) is a narrow widening *and* a
  real tightening.** It admits exactly one new source phrase (`the selection`) while articleless and
  indefinite forms stay refused, and it closes a genuine authority hole: `hasDirectCommandClause` and
  the mask expression were **independent whole-goal scans**, so descriptive prose ("Add warmth… the
  workflow will create a mask from the active selection to the active layer") could borrow a
  direct-command clause from an unrelated sentence and pass. Anchoring the mask clause to a
  direct-context boundary makes the policy strictly tighter on that axis; the mandatory active-layer
  target, the region/state/Plan-Mode fences, and the white/black/enable/disable branches are all
  unchanged and pinned. Refusal copy now teaches the accepted form instead of merely refusing. Five
  deliberate-red mutations produced their intended failures (constant identity, absent attribute,
  re-minted Compare Options identity, optional target tail, restored loose cross-clause scan).
  **Orchestrator verification** (not the lane's own claim): reverting the direct-context anchor turned
  the cross-clause negative red in `agentExecutionPolicy.test.ts` (1 of 54); file restored
  byte-identically, sha256 `84d8879a…`. Landed by rebase with the source hash unchanged, so the
  gate-swept source is byte-identically what shipped. Gates green: lint 0 errors / 33 warnings,
  typecheck, build, `docs:check`, `ui:contract:check`, `agent:parity:check`, `automation:check`,
  `automation:artifacts:check`, `privacy:inspect:dist`; Vitest 871 files / 11,132 tests with 1
  pre-existing skip; the affected Playwright spec 59/59 at one worker; bundle boot `521.08`/522 kB
  (0.92 kB headroom), install-precache `1117.29`/1118 kB (0.71 kB). **Not claimed:** cross-run
  identity uniqueness — local-planner IDs may legitimately repeat across separate runs — and the
  grammar proof is bounded to the closed grammar and its tested compositions, not over English.
