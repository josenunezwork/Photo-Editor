# IMP51 — Channels panel

**Status:** ✅ shipped 2026-08-19 — see `PLAN.md` § IMP51
**Answers:** Photoshop-parity review, weakness #3 — *"No Channels panel… no per-channel pixel editing"*.
**Effort:** M · **Sequencing:** fourth of the Photoshop-parity program.
**Baseline:** `2f1d7cd`.

## What ships

A Pro-workspace **Channels** panel with an RGB composite row, Red/Green/Blue, and the composite's
Alpha. Selecting a row views that channel as greyscale and restricts painting to it; the eyeball
column toggles visibility independently.

## Explicitly out of scope

Spot channels, channel duplication/merging, and alpha channels as stored selections — Save/Load
Selection already covers stored selections, and a spot channel needs an export format that can carry
it, which lands back in the CMYK problem the matrix declares out of scope.

## The three decisions worth recording

**1. The channel view lives in the PRESENT shader, not the composite.**
`present()` is the only path to the default framebuffer, and no readback calls it —
`readCompositePixelsSrgb`, thumbnails, the histogram, Scopes, the Navigator, clone/heal sources, and
agent inspection all go `composite()` → `CompositorReadback`. So a present-shader uniform is
view-only *by construction* rather than by discipline. Masking during compositing would have been
actively wrong: the composite cache key would need a channel term, and the accumulator is exactly
what export reads.

**2. Visibility and paint target are TWO fields.**
The first draft derived the paint mask from the view, which meant hiding Blue silently stopped you
painting Blue. Photoshop separates the eyeball column from the row selection precisely so you can
turn the composite back on and keep painting one channel while watching the full-colour result.
`channelView` and `channelTarget` are therefore independent, and alpha is view-only — selecting it
does not re-aim the brush.

**3. Channel-restricted painting is done IN THE SHADER, not with `gl.colorMask`.**
`applyCoverageToDrawable` draws into a **pooled** framebuffer and then copies the whole thing back
over the destination. `FboPool.acquire` does not clear, so masked components would be written from
the previous tenant's garbage. Worse, `Compositor.withGlState` does not save/restore
`COLOR_WRITEMASK`, and nothing resets GL state per frame — a leaked mask would corrupt every later
draw, including `copyTexture`, which backs every undo snapshot. The fix is one line in the paint
shader, `outColor = mix(dst, outColor, uChannelWrite)`, which is exact because `dst` IS the source
and because the mask components are strictly 0 or 1.

## Traps that had to be handled

- **A toggle that never redraws.** The rAF loop only runs when `dirtyRef.current` is set and reads a
  snapshot from `latestRef`. Channel state had to join both, or the panel would appear inert until
  an unrelated edit dirtied the canvas.
- **A stale Before/After capture.** The comparison snapshots the first present, and
  `effectComparisonCaptureKey` carries no channel term, so `setChannelView` calls
  `invalidateComparisonCapture()` the way `setBackdrop` does.
- **Alpha is the DOCUMENT composite's coverage**, not the active layer's — the accumulator has no
  per-layer alpha. Labelled accordingly rather than claiming something it cannot show.
- **The exclusivity guard fired too early.** Returning on `view[channel] === visible` made "show Red"
  a no-op while alpha was being inspected. The guard compares the resulting view instead.
- **Rows had to report what the canvas shows.** While alpha supersedes the colour view, the colour
  rows read as hidden even though their own flags are still set.
- **`PRO_ONLY_PANEL_DOCK_PANEL_IDS` is not exhaustive-checked**, and `MenuBar`'s `proOnlyPanelIds`
  Set is a hand-copy of it — miss either and the panel is invisible or gets the wrong menu routing.
- **Two new command ids** are gated by the byte-for-byte command-catalog pin and the agent parity
  decision table, both of which had to be updated.
- **Channel state resets on document transition INCLUDING the session-restore path.** `quickMaskActive`
  is reset in `setDocument`/`newDocument` but not in `restoreDocumentSessionWithinTransaction`, so it
  survives a tab switch; that asymmetry was deliberately not copied.

## Verified

`typecheck`, `build`, `test`, `docs:check` green; bundle gate green. In a real browser, an image of
pure red/green/blue bands under the Red channel renders white/black/black — the raw component, not a
luma — while the layer thumbnail keeps full colour, and restoring the composite eyeballs returns the
canvas to colour with Red still the paint target.
