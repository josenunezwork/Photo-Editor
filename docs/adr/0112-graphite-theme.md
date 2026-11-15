# 0112 — Graphite chrome for the dark editor

Status: Accepted

Decided by the planning session under the owner's delegation.

The owner requested modern chrome in the spirit of Apple's pro apps. Graphite replaces the dark
palette's tinted greys with the supplied near-neutral tone steps, system typography, 8px controls,
12px panels and dialogs, and 10px floating chrome. Blue marks focus and selection; a separate darker
blue carries white action labels. State hues and action fills remain separate roles.

Raised and hover surfaces admit primary, secondary and muted text above 4.5:1; active rows retain
primary prose. Control boundaries retain at least 3:1. Panel separation uses tone and a 9% white
hairline instead of near-black grooves. Floating material uses an 85% opaque fill with backdrop blur,
with opaque fallbacks for reduced transparency and unsupported filters. Panels stay opaque and no
shadow weight increases. The 80% trial left blue glyphs at 2.80:1 over white; 85% gives 3.31:1.
Control outlines use `#96969b` to clear 3:1 even against a pressed segmented item. The 13px base
size passes the five-viewport UI census without raising a baseline limit; explicit control sizes stay.
The design system records measured contrasts and the token mirror.

The default accent, WebGL surround and install chrome mirror the new tokens so the loaded editor
matches its stylesheet. Existing saved accents remain personal choices. Token names, persisted
formats, document publication, History and provider defaults do not change. The existing light
palette remains independently overridable; redesigning it is future work.


## Second pass — filled controls and continuous surfaces

Decided by the planning session under the owner's delegation.

The default dark editor separates fields by fill: raised on the app surface, darker inset on panels,
with an inner white hairline of at most 6%. Hover lifts the fill and keyboard focus retains its accent
ring. Secondary actions use the same quiet fill; segmented controls have a filled track and raised
selected segment. Shared controls follow 28px desktop height, with 32px primary dialog actions and
existing coarse-pointer floors. Panel icon rows retain their vertical footprint through spacing around
the smaller buttons, keeping following fields clear of the scroll edge. Explicit call-site height
overrides remain deliberate exceptions.

The earlier requirement for permanent 3:1 outlines is superseded: `prefers-contrast: more` restores
`--border-control`. Fill separation has a measured 1.30:1 product floor at rest, distinct from the
unchanged 4.5:1 prose rule. The contract gate measures 1.50:1 on the app, 1.31:1 on panels and 1.61:1
on raised panels. The app segmented track clears 1.33:1 and its selected segment 1.40:1; inset
tracks clear 2.00:1 for selection. Requested outlines retain 3.10:1 or better on every control state.

The menu and tool options bars share one uninterrupted app surface. Document tabs and the status bar
lose their horizontal rules. Rounded panel cards sit on the app tone; dock handles keep their
geometry with transparent edges. Ruler marks recede. Layer selection uses an inset 8px accent wash
without spending name width or painting a saturated full-width bar. No motion or shadow weight changes.

## Amendment — Ask signature and chrome while reviewing

Decided by the planning session under the owner's delegation.

Ask receives a coral pink signature, separate from the system blue used for manual selection,
focus and dialog actions. The initial safelight orange `#ff7a45` moves toward pink to `#ff8599`:
full-severity protanopia and deuteranopia simulations put the orange near danger's olive, while
pink has lower simulated chroma. The design system records hue angles, simulated swatches and
measured contrast. Dark action labels on the bright coral clear 4.5:1 (7.43:1 at rest, 8.81:1 hover).
The signature has six dedicated tokens and light-theme overrides for frames, focus and tint.
The top-bar Ask pill is quietly tinted; the workspace pill becomes neutral. The one solid Ask
action while a draft is visible is Keep over the photo. Draft outlines and badges, composer focus,
starting-point focus and engine progress identify the same assistant; Discard and Before stay quiet.

While a draft is visible, including held Before and closed Ask, the tool rail, tool options bar and
folded dock rail recede to 60% opacity over 150 ms. Each restores on hover or focus within and remains
fully operable. Ask, the draft bar and canvas never dim. Reduced motion removes the transition;
increased contrast disables the dimming. This is presentation derived from the existing visible
draft bar: no new document state, History, provider authority or persisted format is introduced.

### Amendment: coral, and the signature stays off the photo's edge (2026-11-14)

The owner chose the warm coral over the pink ("we dont have color blind users keep coral"). The Ask signature is
`#ff7a50`. This supersedes the paragraph above that moved the hue to pink for separation under protanopia and
deuteranopia simulation: that separation is no longer a requirement of this theme, and the simulated swatches are
removed from the design system. Coral still reads apart from warning yellow and danger red in ordinary vision, and
labels and shapes carry meaning, never colour alone. One exception to the signature: the outline drawn around the
photo while a draft shows is a neutral 1px hairline (`--graph-neutral`). Colour touching the photo's edge skews how
the photo's own colour is judged, which is the reason the chrome is neutral in the first place. The draft badge, the
draft bar and Keep carry the signature instead.
