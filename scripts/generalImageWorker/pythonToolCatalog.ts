import type { GeneralImageQualifiedPythonTools } from './pythonToolContext';

/** Describes already-qualified helpers; only pythonToolContext admits availability. */
export function describeGeneralImagePythonTools(tools: GeneralImageQualifiedPythonTools) {
  return {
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
}
