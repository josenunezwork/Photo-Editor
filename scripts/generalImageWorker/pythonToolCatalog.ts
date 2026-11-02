import { GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, type GeneralImageQualifiedPythonTools } from './pythonToolContext';

/** Describes already-qualified helpers; only pythonToolContext admits availability. */
export function describeGeneralImagePythonTools(tools: GeneralImageQualifiedPythonTools) {
  const base = {
    imageId: tools.imageId,
    matteForeground: {
      revision: tools.matteForeground.revision,
      call: 'matte_foreground(image_rgb, trimap) [global]',
      inputs: 'float32/float64: finite normalized RGB HxWx3; trimap HxW with 0 background, 0.5 unknown, 1 foreground',
      bounds: {
        edgePixels: [3, 256],
        unknownPixels: [1, 8192],
        knownAnchors: 'both classes, based on source evidence, never permission alone',
      },
      returns: 'dict: revision, float64 alpha HxW, float64 foreground HxWx3, integer unknownPixels',
      composition: 'Internal mixture alpha, not permission or document opacity. Record input color domain; composite in linear light; retain original alpha, protection and core checks. No missing-geometry recovery or reference-correspondence proof. Existing 30s/512MiB sandbox; no additional packages or authority.',
    },
  };
  if (tools.toolkitRevision !== GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION) return base;
  return {
    ...base,
    toolkitRevision: tools.toolkitRevision,
    composeForegroundBackground: {
      revision: tools.composeForegroundBackground.revision,
      call: 'compose_foreground_background(*, source_rgba, current_rgba, allowed_mask, composition_mask, internal_matte_alpha, foreground_rgb, background_rgb, rgb_space, document_alpha) [global; keyword-only]',
      inputs: 'One crop grid: source/current uint8 straight-alpha sRGB HxWx4; allowed/composition masks bool HxW; matte float32/64 HxW; foreground/background float32/64 HxWx3. Matte and RGB fields must be finite normalized values.',
      bounds: { edgePixels: [1, 1024], maximumPixels: 262144 },
      requires: 'composition_mask is a subset of allowed_mask. rgb_space declares both RGB fields as srgb or linear. document_alpha must be preserve-source. Caller-supplied masks do not authenticate permission.',
      returns: 'dict: revision, uint8 pixels on the crop grid, numeric measurements',
      composition: 'Blends supplied foreground/background in linear light using internal matte coverage. Estimates neither color field nor support. Restores source RGBA outside allowed_mask, retains current RGB elsewhere outside composition_mask, and preserves source alpha everywhere. Reinsert crop into admitted full-sized output; retain task protection and final review. Measurements are not quality proof.',
    },
    warpPerspectiveRgba: {
      revision: tools.warpPerspectiveRgba.revision,
      call: 'warp_perspective_rgba(image_rgba, destination_quad, output_size) [global]',
      inputs: 'uint8 straight-alpha sRGB HxWx4; output_size=(width,height); destination_quad TL,TR,BR,BL in y-down output edge coordinates maps source edges (0,0),(w,0),(w,h),(0,h)',
      bounds: { edgePixels: [1, 2048], maximumPixelsPerImage: 1048576 },
      requires: 'Finite corners within output edges; simple strictly convex quad with area at least 1 pixel. Unstable or horizon-crossing geometry is refused.',
      returns: 'dict: revision, output-sized uint8 straight-alpha sRGB pixels; outside source footprint transparent, zero-alpha RGB zero',
      composition: 'Planar warp only: no curvature, lighting, occlusion or background estimation. Linear premultiplied bilinear sampling with fixed 2x2 subpixel averaging can soften fine type and strong minification; inspect native output. Returned alpha is coverage, not permission. Compose only inside admitted support and preserve task source alpha.',
    },
    recolorPreservingLuminance: {
      revision: tools.recolorPreservingLuminance.revision,
      call: 'recolor_preserving_luminance(source_rgb, reference_rgb, edit_mask, source_sample_mask, reference_sample_mask, *, strength=1.0) [global]',
      inputs: 'Finite normalized float32/64 sRGB HxWx3 source/reference, which may have different grids; bool masks on their respective grids. Nonempty edit_mask; source_sample_mask inside edit_mask.',
      bounds: { edgePixels: [1, 1024], maximumEditedPixels: 262144, pixelsPerSample: [16, 65536], strength: [0, 1], sampleLinearLuminance: [0.01, 0.9], minimumMedianLinearChannel: 0.005, channelGains: [0.125, 8] },
      requires: 'Samples must depict corresponding diffuse material under comparable illumination; exclude boundaries, highlights, occluders and mixed materials. Semantic correspondence is caller-verified, not inferred by this helper.',
      returns: 'dict: revision, float64 sRGB rgb on source grid, editedPixels, sourceSamplePixels, referenceSamplePixels, channelGains, gamutCompressedPixels, maxLinearLuminanceError',
      composition: 'Transfers color only while retaining source linear luminance detail; no reference weave or reflectance transfer. Exact numeric source RGB outside edit support. Gamut compression reduces saturation; later quantization/composition can change luminance. Preserve document alpha and task permission separately. Prefer admitted native adjustments for ordinary color edits.',
    },
  };
}
