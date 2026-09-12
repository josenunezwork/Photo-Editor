# Colour, profiles, and scopes

Use colour tools to choose working colours, inspect an imported image, and make measured corrections. The editor renders its working pipeline in RGB; its export dialog states the output boundary for each format.

## Choose foreground and background colours

Use the toolbar colour controls or Color panel to set foreground and background colours. `X` swaps them and `D` restores the default black/white pair. The Color Picker tool reads from the canvas; its pinned readouts and contrast information help you compare chosen colours rather than guess from a swatch.

## Inspect a document’s colour information

Open the document colour settings from the available Image workflow. On import, the editor can report an embedded ICC profile or a profile-related warning. Read the notice before assuming that display colour matches the original source or a print workflow.

The Scopes, Channels, Histogram, and Color panels are inspection aids. They do not change pixels until you use their result to make an edit. Use Curves, Levels, or another adjustment for a reversible correction; see [Non-destructive adjustments](adjustments.md).

## Deliver colour deliberately

The Export for Web dialog says what the chosen format writes. All supported export formats are RGB output; the editor does not provide a CMYK separation workflow. Preserve the source project and test a delivery file in its final destination when colour fidelity matters.

## Common problems

- A colour can look different because of the source profile, browser display management, a blend mode, an effect, or the export destination.
- If a picker sample seems wrong, check the active tool, zoom level, and whether you are sampling the canvas result rather than a layer’s source pixels.
- Do not use a contrast readout as a universal accessibility approval: it describes the sampled pair, not the surrounding interface or content.
