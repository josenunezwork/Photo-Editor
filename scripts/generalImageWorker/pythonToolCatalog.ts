import { GENERAL_IMAGE_DEFRINGE_HELPER_REVISION } from './pythonPreludes';
import { GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, type GeneralImageQualifiedPythonTools } from './pythonToolContext';

/** Describes already-qualified helpers; only pythonToolContext admits availability. */
export function describeGeneralImagePythonTools(tools: GeneralImageQualifiedPythonTools) {
  const base = {
    imageId: tools.imageId,
    availability: 'Only the listed globals are qualified for this exact immutable container image. Qualification describes runtime availability, not visual quality, semantic correspondence, task permission or reusable-method proof. SAM region operations are separate and require their own advertised capability.',
    experimentIntegration: 'Helpers return intermediate arrays, not editor layers or a complete edit result. Call them inside edit(images, context), retain admitted input identity and crop coordinates, and assemble a source-sized uint8 RGBA result with summary and numeric measurements under the existing experiment contract, or return its observation-only form for measurements. Do not return a helper dict directly; select scalar measurements rather than copying arrays or revision strings into measurements. All calls share its sandbox deadline and memory budget; per-helper bounds do not multiply that allowance.',
    localRepairSelection: 'Diagnose a visible boundary failure against matched source/result detail before choosing another generation. If admitted pixels already have usable geometry and texture and the demonstrated defect is a color or illumination discontinuity, consider a bounded local correction first. A source-grounded sample fit using the provided NumPy is expressible in an existing Python experiment, not an additional named helper or asset-access route. Use only admitted arrays and explicit inspected clean samples of the same corresponding surface, excluding lettering, foreground structure, occluders and true lighting boundaries. Permission or a low fit error does not establish clean samples. Correct unwanted discontinuity while retaining the requested appearance change; matching original color or material is not itself the goal. Missing or misclassified foreground requires source-aware anchors; displaced geometry requires correspondence repair. Neither is established by a small color-fit residual. Preserve useful current pixels, original protections and alpha, and independently inspect the final seam and structure.',
    matteForeground: {
      revision: tools.matteForeground.revision,
      call: 'matte_foreground(image_rgb, trimap) [global]',
      useWhen: 'An observed boundary contains mixed foreground/background color that a binary selection cannot separate. SAM may localize the subject when separately available; its mask can guide source inspection but is neither a trimap nor evidence that every selected pixel is opaque foreground.',
      inputs: 'float32/float64: finite normalized RGB HxWx3; trimap HxW with 0 background, 0.5 unknown, 1 foreground',
      bounds: {
        edgePixels: [3, 256],
        unknownPixels: [1, 8192],
        knownAnchors: 'both classes, based on source evidence, never permission alone',
      },
      returns: 'dict: revision, float64 alpha HxW, float64 foreground HxWx3, integer unknownPixels',
      handoff: 'Caller constructs float trimap anchors from the actual source and leaves uncertain boundary pixels unknown. No automatic trimap, resize or composition is supplied. Returned foreground remains in the input RGB domain; retain float foreground and alpha together for composition with a separately established background field. Original mixed boundary RGB is not an unmixed foreground estimate. Do not use quantized inspection overlays as numerical matte inputs.',
      composition: 'Internal mixture alpha, not permission or document opacity. Record input color domain; composite in linear light; retain original alpha, protection and core checks. No missing-geometry recovery or reference-correspondence proof. Existing 30s/512MiB sandbox; no additional packages or authority.',
    },
  };
  if (tools.toolkitRevision !== GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION) return base;
  return {
    ...base,
    toolkitRevision: tools.toolkitRevision,
    combinations: 'Choose only the operations needed by the visible goal. Localization identifies candidate support; matting estimates boundary mixture; perspective maps an existing planar image; recoloring changes diffuse color; composition combines supplied fields. These solve different subproblems and may be combined when their grids, color domains, source identities and bounds agree. A later stage cannot establish missing correspondence, recover absent geometry or validate an earlier stage. Inspect the actual combined result and retained structure, not only intermediate masks or numeric measurements.',
    defringeSubjectEdges: {
      revision: GENERAL_IMAGE_DEFRINGE_HELPER_REVISION,
      call: 'defringe_subject_edges(image_rgba, subject_mask, *, band_px="auto", outer_px=None, alpha_source="matting", edit_mask=None, edge_softness=1.0, matting_seconds=14.0, smooth_outline="auto", speckle_px=48) [global; one call]',
      useWhen: 'Preferred first route when the latest critique cites matte-edge, fringe, halo or matte-remnant findings along a pasted subject (pale or dark rim on sleeves, hair, trousers, product edges). It builds the trimap band, runs matte_foreground per tile, estimates clean foreground and the local scene behind the band, and recomposes in linear light in one experiment. Prefer it over a generative image edit for such findings: regeneration adds new edge artifacts and does not unmix inherited fringe.',
      inputs: 'image_rgba: uint8 straight-alpha sRGB HxWx4 (source-sized current image). subject_mask: HxW bool or float [0,1] on the same grid, e.g. images["mask"][..., 3] > 0, a SAM region mask or a layer alpha; it only locates the boundary. edit_mask: optional HxW bool permission; pixels outside it never change.',
      bounds: { maximumPixels: 4194304, bandPx: ['auto', 1, 16], outerPx: ['auto', 0, 16], autoBandInPx: [1, 16], autoBandOutPx: [0, 12], alphaSource: ['matting', 'mask'] },
      example: 'def edit(images, context):\n    src = images[context["sourceAssetId"]]\n    r = defringe_subject_edges(src, images["mask"][..., 3] > 0)\n    return {"pixels": r["pixels"], "summary": "Recomposed the measured subject edge halo from clean foreground and scene colors.", "measurements": r["measurements"]}',
      tuning: 'Keep band_px="auto" (default): it measures the halo width per 16px contour segment from color profiles across the edge (bins paler or darker than both the clean subject and the scene) and uses a smoothed, spatially varying band, so an uneven fringe gets an uneven band; fixed widths left wide halos behind. outer_px defaults to auto and widens past the mask only where the halo straddles the boundary. Pass an int band_px (1-16) or outer_px (0-16) only to force a width, e.g. when residualSegments still report haloInPx or haloOutPx above bandInPx or bandOutPx. alpha_source "matting" suits hair and soft edges (it solves alpha only on the rim); "mask" gives a clean anti-aliased edge for hard product outlines. Pass edit_mask to confine it to the cited box or permission and to protect thin accessories, hands or held objects that touch the subject outline. The pixel-stepped outline of a hard (boolean) mask is smoothed by default (smooth_outline="auto", a 2px Gaussian of the signed distance; steppedPixels counts the recomposed step pixels) and mask specks under speckle_px are repainted as scene or subject; for stair-stepped, jagged, aliased or angular edge findings pass a boolean mask with alpha_source="mask", optionally smooth_outline=3 for coarse steps, because matting re-traces stepped colors. Pass smooth_outline=0 only to keep deliberate sharp corners.',
      returns: 'dict: revision, uint8 RGBA pixels (source-sized; ready to return), bandMode, bandPixels, changedPixels, mattedTiles, fallbackTiles, residualBefore/residualAfter (band distance from the foreground/background mixture line), maxChannelDelta, hardTiles, steppedPixels, speckleFlipped, outlineSmoothPx, outlineShiftPxMax, haloEnergyBefore/haloEnergyAfter (measured pale or dark halo per contour pixel, same references before and after), haloBiasBefore/haloBiasAfter (signed halo luma: + pale, - dark), segments and residualSegments (dicts: bbox [x0, y0, x1, y1] in source pixels, haloInPx, haloOutPx, bandInPx, bandOutPx, energyBefore, energyAfter, bias, biasAfter; residualSegments = energyAfter >= 24, worst first, at most 8), measurements (flat numeric dict of at most 27 keys, ready to return: changedPixels, bandPixels, haloEnergyBefore/After, haloBiasBefore/After, haloSegments, residualSegmentCount, haloInPxMedian, haloInPxMax, haloOutPxMax, bandInPxMax, steppedPixels, speckleFlipped, hardTiles and worst1..2 X0/Y0/X1/Y1/Energy)',
      handoff: 'Only band pixels change; interior subject, scene outside the band and all alpha bytes are returned unchanged, so a whole-image call is safe. A mask that misses part of the subject (fingers, held equipment) treats that part as scene: include such parts in subject_mask or exclude them with edit_mask. To target a second pass, call it again on r["pixels"] with edit_mask built from residualSegments bboxes (the measurement re-runs on the new pixels). Inspect the cited edge after the call; residual measurements are not visual proof.',
      composition: 'Shipped with the experiment by the host runner; uses only NumPy, SciPy and matte_foreground in this image. Same 30s/512MiB sandbox.',
    },
    composeForegroundBackground: {
      revision: tools.composeForegroundBackground.revision,
      call: 'compose_foreground_background(*, source_rgba, current_rgba, allowed_mask, composition_mask, internal_matte_alpha, foreground_rgb, background_rgb, rgb_space, document_alpha) [global; keyword-only]',
      useWhen: 'Foreground coverage and both color fields are already established and must be combined without changing document alpha. The background field must be valid under the whole composed foreground, including where matte alpha is zero.',
      inputs: 'One crop grid: source/current uint8 straight-alpha sRGB HxWx4; allowed/composition masks bool HxW; matte float32/64 HxW; foreground/background float32/64 HxWx3. Matte and RGB fields must be finite normalized values.',
      bounds: { edgePixels: [1, 1024], maximumPixels: 262144 },
      requires: 'composition_mask is a subset of allowed_mask. rgb_space declares both RGB fields as srgb or linear. document_alpha must be preserve-source. Caller-supplied masks do not authenticate permission.',
      returns: 'dict: revision, uint8 pixels on the crop grid, numeric measurements',
      handoff: 'Matting alpha and foreground can supply internal_matte_alpha and foreground_rgb on the same crop. Set rgb_space to their actual shared domain; explicitly convert a differently encoded background first. For a warped foreground, use normalized returned RGB and alpha as color and coverage with rgb_space srgb. Neither handoff supplies allowed_mask or composition_mask; intersect numerical support with the effective admitted edit support and retain occluders separately.',
      boundaryCorrection: 'This helper combines supplied fields; it does not fit illumination or repair their correspondence. For a demonstrated smooth lighting mismatch, a bounded source/reference residual fit in linear RGB is one possible caller-side NumPy operation before composition. Widening a feather can spread the mismatch without correcting the color field. Inspect clean sample coverage, correction magnitude, clipping, retained texture and untouched joins; refuse unsupported extrapolation or distortion instead of widening permission. Reuse retained pixels only when supplied as admitted inputs; a preview or expired artifact handle is not an input.',
      composition: 'Blends supplied foreground/background in linear light using internal matte coverage. Estimates neither color field nor support. Restores source RGBA outside allowed_mask, retains current RGB elsewhere outside composition_mask, and preserves source alpha everywhere. Reinsert crop into admitted full-sized output; retain task protection and final review. Measurements are not quality proof.',
    },
    warpPerspectiveRgba: {
      revision: tools.warpPerspectiveRgba.revision,
      call: 'warp_perspective_rgba(image_rgba, destination_quad, output_size) [global]',
      useWhen: 'An admitted image needs planar pixel placement within an existing Python experiment. Prefer an advertised editable native transform when it expresses the required operation; this helper returns raster pixels only.',
      inputs: 'uint8 straight-alpha sRGB HxWx4; output_size=(width,height); destination_quad TL,TR,BR,BL in y-down output edge coordinates maps source edges (0,0),(w,0),(w,h),(0,h)',
      bounds: { edgePixels: [1, 2048], maximumPixelsPerImage: 1048576 },
      requires: 'Finite corners within output edges; simple strictly convex quad with area at least 1 pixel. Unstable or horizon-crossing geometry is refused.',
      returns: 'dict: revision, output-sized uint8 straight-alpha sRGB pixels; outside source footprint transparent, zero-alpha RGB zero',
      composition: 'Planar warp only: no curvature, lighting, occlusion or background estimation. Linear premultiplied bilinear sampling with fixed 2x2 subpixel averaging can soften fine type and strong minification; inspect native output. Returned alpha is coverage, not permission. Compose only inside admitted support and preserve task source alpha.',
    },
    recolorPreservingLuminance: {
      revision: tools.recolorPreservingLuminance.revision,
      call: 'recolor_preserving_luminance(source_rgb, reference_rgb, edit_mask, source_sample_mask, reference_sample_mask, *, strength=1.0) [global]',
      useWhen: 'Corresponding admitted diffuse-material samples support color transfer while source shading and luminance texture should remain. This does not align the reference spatially or transfer its texture, gloss, reflections or shape.',
      inputs: 'Finite normalized float32/64 sRGB HxWx3 source/reference, which may have different grids; bool masks on their respective grids. Nonempty edit_mask; source_sample_mask inside edit_mask.',
      bounds: { edgePixels: [1, 1024], maximumEditedPixels: 262144, pixelsPerSample: [16, 65536], strength: [0, 1], sampleLinearLuminance: [0.01, 0.9], minimumMedianLinearChannel: 0.005, channelGains: [0.125, 8] },
      requires: 'Samples must depict corresponding diffuse material under comparable illumination; exclude boundaries, highlights, occluders and mixed materials. Semantic correspondence is caller-verified, not inferred by this helper.',
      returns: 'dict: revision, float64 sRGB rgb on source grid, editedPixels, sourceSamplePixels, referenceSamplePixels, channelGains, gamutCompressedPixels, maxLinearLuminanceError',
      handoff: 'Returned rgb can be a composition color field with rgb_space srgb; it contains no alpha. If recoloring a matted foreground, convert that foreground to sRGB first if its recorded domain is linear and choose samples with actual diffuse foreground evidence. Keep boundary coverage distinct from the boolean recolor support; recoloring mixed source pixels does not unmix their background.',
      limitation: 'Preserving source luminance means this helper cannot remove a source/reference brightness discontinuity by matching illumination. It neither fits a spatial lighting field nor estimates a replacement background. Use it for supported chromatic transfer, not as proof that a composition boundary matches.',
      composition: 'Transfers color only while retaining source linear luminance detail; no reference weave or reflectance transfer. Exact numeric source RGB outside edit support. Gamut compression reduces saturation; later quantization/composition can change luminance. Preserve document alpha and task permission separately. Prefer admitted native adjustments for ordinary color edits.',
    },
  };
}

/** Only plan-gated turns defer return/handoff details; capability families and planning constraints stay visible. */
export function describeGeneralImagePythonToolOverview(tools: GeneralImageQualifiedPythonTools) {
  const catalog = describeGeneralImagePythonTools(tools);
  const overview = (helper: Readonly<Record<string, unknown>>) => Object.fromEntries(
    Object.entries(helper).filter(([key]) => key !== 'returns' && key !== 'handoff'),
  );
  return {
    ...catalog,
    detailLevel: 'planning-overview',
    handoffConstraints: 'defringe_subject_edges is the one-call route for matte-edge, fringe or halo findings: it returns source-sized pixels with only the edge band changed. Matting supplies float foreground and mixture alpha on its input grid/domain, not a complete edit, automatic trimap or resize. Composition requires matching grids and explicit shared RGB domain, a separately valid background and independently admitted masks/occluders. Recolor returns RGB without alpha; mixed boundary pixels remain mixed. Perspective returns raster coverage, not permission. Keep actual input identity, color domains and support distinct; full execution details follow after planning.',
    executionDetails: 'This turn requires an initial plan before program execution. All qualified helper families, input domains, bounds and planning limitations remain listed. Full return and handoff contracts are supplied on execution-capable turns; no helper is hidden or newly authorized.',
    ...Object.fromEntries(Object.entries(catalog).filter(([key]) =>
      ['matteForeground', 'defringeSubjectEdges', 'composeForegroundBackground', 'warpPerspectiveRgba', 'recolorPreservingLuminance'].includes(key),
    ).map(([key, helper]) => [key, overview(helper as Readonly<Record<string, unknown>>)])),
  };
}
