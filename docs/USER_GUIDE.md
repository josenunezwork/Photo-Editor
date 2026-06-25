# User Guide

This guide describes the current editor surface from a working user point of view. It is intentionally practical: where to find things, which commands exist, and how common workflows fit together.

## Starting A Document

Use the File menu to:

- Create a new document with size, DPI, and fill options.
- Open an image file.
- Place another image as a layer in the current document.
- Try the bundled sample.
- Save a native .gimpshop project.
- Export PNG, JPEG, or WebP.

Browser security means recent files can be remembered by name, but real file handles may need to be picked again.

## Canvas Navigation

Use the center canvas to inspect and edit the document.

- Mouse wheel zooms around the pointer.
- Space-drag or middle-drag pans.
- Cmd+0 fits the document to the viewport.
- Cmd+1 returns to 100 percent.
- The status bar shows zoom, dimensions, cursor position, document memory, and active tool context.

The canvas renders through WebGL2 with a dark viewport backdrop and linear-to-sRGB display conversion.

## Layers

The Layers panel manages the document stack. Layers are composited bottom to top.

Layer controls include:

- Add, duplicate, delete, reorder, group, ungroup, lock, hide/show, and rename.
- Opacity and blend mode.
- Layer masks.
- Adjustment layers.
- Text layers.
- Layer styles such as shadows, glows, strokes, color overlays, and gradient overlays.

Raster layers hold pixels. Group layers organize layers. Adjustment layers apply non-destructive effects in the stack. Text layers store editable text metadata and rasterize into a texture for compositing.

## Adjustments And Filters

The Properties panel edits the selected layer's effect stack. Effects are non-destructive AdjustmentNode entries, so changing a parameter re-renders the layer without baking the result into pixels.

There are 52 operations across eight categories:

- Tone (11): Brightness-Contrast, Levels, Curves, Exposure, Threshold, Invert, Linear Invert, Desaturate, Posterize, Solarize, Clarity.
- Color (10): Hue-Saturation, Color Balance, Vibrance, Color Temperature, Black & White, Channel Mixer, Gradient Map, Photo Filter, Color Fill, Split Toning.
- Blur (4): Gaussian Blur, Box Blur, Motion Blur, Tilt-Shift.
- Sharpen (3): Unsharp Mask, Sharpen, High Pass.
- Noise (3): RGB Noise, HSV Noise, Film Grain.
- Pixel (1): Pixelize.
- Stylize (14): Vignette, Emboss, Edge Detect, Glow, Halftone, Oil Paint, Scanlines (CRT), Comic, Sketch, Dither, Lens Flare, Light Leak, Clouds, Glitch.
- Distort (6): Twirl, Ripple, Pinch/Bulge, Polar Coordinates, Chromatic Aberration, Kaleidoscope.

Each effect has an Effect Opacity (Fade) control that blends its result with the layer beneath it, so any filter can be dialed back. The Filter and Image menus are registry-driven, so newly registered operations appear automatically.

## Presets And Auto Enhance

The Properties panel includes 20 one-click look presets that append editable effect stacks: Vivid, Dramatic, Warm Sunset, Cool Cinematic, Vintage, Matte Fade, B&W Film, Sepia, Dreamy Glow, Cross Process, Teal & Orange, Bleach Bypass, Clarity Pop, Pencil Sketch, Comic Book, Oil Painting, Lomo, Tilt-Shift Mini, Cinematic Flare, and Retro Dither.

Custom presets can save the active layer's current effect stack and persist locally. Applying a preset creates real effect nodes that remain editable.

The Image menu includes histogram-driven one-click corrections:

- Auto Levels.
- Auto Color.
- Auto Contrast.
- Auto White Balance.

These commands append editable Levels or Channel Mixer nodes rather than baking a correction into pixels.

## Selections And Masks

Selection tools edit a document-wide selection mask. Supported selection workflows include:

- Rectangular and elliptical marquee.
- Freehand and polygon lasso.
- Wand/fuzzy select.
- Select all, none, invert, feather, grow, shrink, and border.

Selections can replace, add, subtract, or intersect. Paint/fill and adjustment/filter clipping respect the active selection where the operation supports it.

Layer masks can be added from white, black, or the current selection. Mask edit targets allow painting into the mask instead of directly into layer pixels.

## Painting And Filling

Paint tools operate on the active raster layer or mask edit target.

- Brush and pencil support size, hardness, opacity, flow, spacing, and paint blend mode options.
- Eraser removes alpha.
- Bucket fill uses threshold and sample settings.
- Gradient supports shape, color mode, working color space, dithering, and reverse direction.
- Clone stamp paints sampled pixels (Alt-click to set the source).
- Liquify warps the active raster layer with Push, Grow, Shrink, and Twirl modes plus size and
  force controls (Shift+L); the whole drag is a single undo step.
- Color picker samples colors for foreground/background workflows.

Brush size shortcuts:

- [: smaller brush.
- ]: larger brush.
- Shift+[: softer brush.
- Shift+]: harder brush.

Color shortcuts:

- X: swap foreground/background colors.
- D: restore default colors.

## Transform, Crop, And Image Operations

Available transform/image operations include:

- Move and arrow-key style nudge workflows.
- Free transform for active layer edits.
- Crop and crop-to-selection.
- Canvas size and image size dialogs.
- Content-Aware Scale (Image menu): seam-carving resize that preserves the subject while flat areas
  absorb the size change. Open the dialog, set the target width/height (toggle aspect-lock as needed),
  and apply; either axis may grow or shrink. The result is committed as one undoable command.
- Content-Aware Fill (Edit menu): make a selection over the area to remove, then run the command; the
  selection is filled with texture synthesized from the surrounding pixels (PatchMatch). It needs an
  unlocked raster layer plus an active selection that leaves some surrounding pixels to sample from.
- Adaptive Equalize / CLAHE (Image menu): one-click contrast-limited adaptive histogram equalization
  on the active raster layer. It lifts local contrast in flat or hazy images without shifting colour,
  and is undoable like any other edit.
- Smooth Fill / Poisson (Edit menu): select an area, then run the command to reconstruct it as a
  smooth gradient that matches the surrounding pixels. Where Content-Aware Fill copies texture, Smooth
  Fill produces a clean membrane — best for scratches, wires, or objects on a smooth background. It
  needs an unlocked raster layer plus a selection that leaves surrounding pixels as the boundary.
- Dehaze (Image menu): one-click Dark Channel Prior haze removal on the active raster layer. It
  recovers contrast and colour from flat or hazy photos and is undoable like any other edit.
- Match Color to Layer Below (Image menu): re-grades the active raster layer so its colour
  distribution matches the nearest raster layer beneath it (Reinhard lαβ transfer). Useful for making
  a pasted element sit in the same colour world as the background. It needs a raster layer below.
- Surface Blur (Image menu): a bilateral (edge-preserving) blur on the active raster layer. It smooths
  noise and fine texture while keeping strong edges sharp — good for skin smoothing and denoise.
- Pixel Sort (Image menu): a glitch-art effect that sorts horizontal spans of mid-tone pixels by
  brightness, producing melting luminance streaks. Applies to the active raster layer and is undoable.
- Quantize Colors (Image menu): reduces the active raster layer to a 16-colour adaptive palette using
  median-cut (the algorithm GIF encoders use), for a posterized/retro look. Undoable.
- Dither (Floyd–Steinberg) (Image menu): reduces the active raster layer to an adaptive palette with
  error-diffusion dithering, so gradients become a fine stipple rather than hard bands. Undoable.
- Superpixel Mosaic (Image menu): segments the active raster layer into SLIC superpixels and fills each
  region with its average colour, producing an abstract stained-glass look. Undoable.
- Low Poly (Image menu): renders the active raster layer as faceted low-poly art by Delaunay-
  triangulating scattered feature points and flat-filling each triangle. Undoable.
- Ink Sketch / XDoG (Image menu): an extended difference-of-Gaussians stylizer that renders the active
  raster layer as hand-drawn ink/charcoal line art (smooth gradients stay clean, edges become ink). Undoable.
- Denoise / Non-Local Means (Image menu): patch-similarity denoising (integral-image accelerated) that
  cleans noise while preserving texture and edges. Undoable.
- Retinex / MSRCR (Image menu): multi-scale Retinex with colour restoration lifts shadow detail and
  neutralises colour casts on the active raster layer. Undoable.
- Edge-Preserving Smooth / Anisotropic (Image menu): Perona–Malik anisotropic diffusion smooths flat
  regions while keeping edges crisp. Undoable.
- Stipple (Image menu): weighted Voronoi / Lloyd-relaxed stippling renders the active raster layer as
  evenly spaced pen-and-ink dots, denser in darker areas. Undoable.
- Painterly / Anisotropic Kuwahara (Image menu): a structure-following Kuwahara filter gives an organic
  oil-paint look whose brush regions bend around contours. Undoable.
- CMYK Halftone (Image menu): four rotated process-colour dot screens composite to an authentic
  offset-print / comic rosette. Undoable.
- Canny Edges (Image menu): the textbook edge detector (Gaussian → Sobel → non-maximum suppression →
  hysteresis) renders crisp, connected, single-pixel contours. Undoable.
- Normal Map (Image menu): treats luminance as a height field and packs Sobel slopes into a tangent-space
  normal map for bump/relief lighting. Undoable.
- Total Variation Denoise (Image menu): the ROF variational denoiser (Chambolle projection) removes noise
  while keeping edges sharp, flattening regions for a clean near-cartoon finish. Undoable.
- Crosshatch Sketch (Image menu): tonal pen-and-ink crosshatching builds shade from the density of
  overlaid hatch line sets at classic engraving angles. Undoable.
- Median Filter (Image menu): the classic order-statistic rank filter deletes salt-and-pepper / impulse
  noise (dust, hot pixels) while preserving edges. Undoable.
- Pixel Art (Image menu): box-downscales the active raster layer to a small grid, reduces it to an adaptive
  palette (median-cut), and nearest-neighbour upscales it for a crisp retro low-resolution look. Undoable.
- Equalize (Image menu): global per-channel histogram equalization remaps tones through the CDF to maximise
  contrast (the standard GIMP/Photoshop Equalize, distinct from the local CLAHE). Undoable.
- Flip horizontal/vertical.
- Rotate 90 degrees clockwise/counter-clockwise where enabled.
- Flatten image.

Destructive operations should appear in history so they can be undone.

## Shortcuts

General:

- Cmd+K: open the command palette to fuzzy-search and run any menu command, adjustment, filter, or tool.

File and edit:

- Cmd+N: new document.
- Cmd+O: open.
- Cmd+S: save project.
- Shift+Cmd+E: export.
- Cmd+Z: undo.
- Shift+Cmd+Z: redo.
- Ctrl+Y: redo alternate.

Selection:

- Cmd+A: select all.
- Cmd+D: select none.
- Shift+Cmd+I: invert selection.

Layer:

- Shift+Cmd+N: new layer.
- Cmd+J: duplicate layer.
- Cmd+G: group layer.
- Cmd+E: merge down.

View:

- Cmd+0: fit to window.
- Cmd+1: actual size.
- Cmd++: zoom in.
- Cmd+-: zoom out.

Tools:

- V: Move.
- Cmd+T: Transform.
- M: Marquee, repeated press cycles shape.
- L: Lasso.
- W: Wand.
- C: Crop.
- B: Brush.
- N: Pencil.
- E: Eraser.
- G: Gradient.
- Shift+G: Bucket.
- T: Text.
- I: Color picker.
- Z: Zoom.
- H: Hand.

Shortcuts intentionally do not fire while typing in text fields, number inputs, selects, or editable text areas.

## Scopes And Performance

The Scopes panel (right dock) reads the composited image live and offers three views:

- Waveform: luminance per image column, for exposure and contrast.
- RGB Parade: red, green, and blue waveforms side by side, for color casts and white balance.
- Vectorscope: chroma plotted as hue (angle) and saturation (radius), with primary/secondary targets.

The panel starts collapsed and only samples the GPU while it is open.

The Navigator panel shows a minimap of the composite with a rectangle marking the visible area.
Click or drag inside it to recenter the view — useful when zoomed in on a large document. Like
Scopes, it samples the GPU only while open.

View ▸ Show Performance HUD opens an opt-in overlay with live frame timing, document size, layer
count, and estimated memory. Its Run benchmark button measures true sustained composite throughput
(a `gl.finish()`-synchronized loop) and reports average milliseconds per frame and the implied FPS.

## Saving And Exporting

Use Save Project for the native .gimpshop format. It is a zip-based project package with a JSON manifest plus layer, mask, and selection assets. Use this format when you need to preserve layers, masks, effects, styles, and text metadata.

Use Export for flattened output formats:

- PNG for lossless transparency.
- JPEG for smaller photographic output with a matte.
- WebP for modern compressed output.

Use Quick Export PNG when you want the fastest flattened PNG output.

