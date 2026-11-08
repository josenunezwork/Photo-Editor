# Native point-text fit containment

Read `AGENTS.md`, `PLAN.md`, `docs/agents/spec-authoring.md`, and
`native-point-text-growth.md` before changing this slice. This remains an isolated
candidate; the full landing gate remains open.

The actual italic Fit to Canvas trial measured ink wider than the canvas after
rounding the proposed font size upward. Fit must measure its final font size and
refuse if no permitted size keeps the full ink and antialiasing margin inside
the requested bounds. Width-only Fit preserves vertical position; bounds Fit
checks both axes. Existing source growth, owner checks, and native history remain
unchanged. Noneligible geometry remains on the existing legacy path.

Canvas font stretch accepts keywords, while the editor retains percentage
metadata for CSS and SVG. Raster contexts previously ignored those invalid
percentage writes. Remove the rejected writes without introducing a visual
stretch approximation or changing exported metadata.

Before claiming qualification, rerun the failed real italic Fit case, another
case and both target modes through ordinary UI, then inspect full and native
details and verify actual native Undo, Redo, save, close and reopen. The frozen
V11 failure remains evidence. Focused tests and type checks do not replace it.

## Local browser evidence

The combined source at `a264dfc1570ecd773383e07b1d48d6277400647f` plus the
`1c79e4b61f6f47cb1f5e249506f8b106bcd43048012e521ffe61fb2e34420799` patch
passed `verify:quick` with 8,799 tests. The private source freeze is
`33322070e47ffecdaee722243ea717b4bc0eb0ffdaf9e7dbb06620a19ee5209e`.
On Chromium with the Apple M5 Pro Metal renderer, prescribed ordinary UI
actions repeated the italic canvas Fit and selection Fit, and exercised a
separate centered Price width Fit and selection Fit. Same-browser full-ink
comparisons found no lost, different, stray or outside pixels. In the original
canvas failure case, 41 px text fit within x=8…952 on the 960 px canvas.
No rejected CanvasFontStretch warning appeared; 82% width remains editable
metadata and is not a claim of horizontally scaled raster text.

The run used the ordinary file-input fallback, saved, closed and reopened the
native project, then made and undid a second edit. A separate retained-data
check verified all seven layer records and 17 native resource files; the
reopened and post-Undo PNGs matched the saved-state PNG exactly. The independent
visual review found no new blocker across its 44-image inventory. The private
`visual-combined-canonical-reopen-01/INDEPENDENT-VISUAL-REVIEW-01.json`
record has SHA-256 `83a0882da29b6d203ab82536d899f88496e01bb36524e295ab89aa42ab8a19d0`.
The fitted Price specimen overlaps other content in the composite, so its
complete glyph oracle does not establish a finished layout; the selection outline
was not consistently visible, and the reopened viewport was panned and cropped.
This is a prescribed-action, same-browser font trial; it does not establish PSD
font fidelity or model-directed editing.

## Combined integration evidence

The current combined candidate received independent review of 44 stages,
including 38 exact captures and six fresh screens. Twenty same-browser glyph
oracles found no lost pixels; seven native layers survived reopen and a second
edit with Undo. The evidence is bounded to these prescribed actions and does not
establish downloaded-PSD font fidelity or a finished layout.
