import type { GeneralImageMethodCompatibilityReason } from '@/lib/automation/generalImage/methodCompatibility';

export const GENERAL_IMAGE_METHOD_COMPATIBILITY_COPY = {
  title: 'Request Compatibility',
  state: { available: 'Structural inputs available', unknown: 'Structural inputs partly unknown', unavailable: 'Structural inputs unavailable' },
  meaning: 'These checks explain automatic retrieval. They do not qualify a method or establish that it suits this image. Manual selection remains available; execution still requires current request admission.',
  excluded: 'Unavailable for Automatic Selection',
  artifact: { python: 'Python execution readiness is not supplied to this view.', composition: 'Native composition execution readiness is not supplied to this view.', 'image-service': 'Image-service readiness, recipient and current request disclosure are not supplied to this view.' },
  artifactTitle: 'Artifact capability unknown',
  reasons: {
    'references-not-required': 'No reference is required.',
    'references-present': 'A reference is present. One asset may fill multiple named slots; actual bindings are checked at execution.',
    'references-missing': 'Add a reference before automatic selection can include this method.',
    'references-unknown': 'The current reference inputs are unknown in this view.',
    'region-not-required': 'No target-region input is required by the retrieval check.',
    'region-present': 'Region support is advertised. The actual request-bound target is checked at execution.',
    'region-missing': 'This artifact requires target-region support, which is unavailable in the current context.',
    'region-unknown': 'Target-region support is unknown in this view.',
    'preparation-unknown': 'Fresh target preparation readiness is unknown in this view.',
    'preparation-invalid': 'The advertised target-preparation capability does not match the supported contract.',
    'preparation-not-ready': 'Fresh target preparation is advertised as not ready.',
    'preparation-model-missing': 'The target-preparation model required by this method is not advertised.',
    'preparation-checkpoint-mismatch': 'The advertised target-preparation checkpoint differs from this method’s pinned checkpoint.',
    'preparation-revision-mismatch': 'The advertised target-preparation execution revision differs from this method’s pinned revision.',
    'preparation-ready': 'Fresh target preparation advertises the exact ready model, checkpoint and execution revision. A target must still be found on this image.',
  } satisfies Record<GeneralImageMethodCompatibilityReason, string>,
} as const;
