const reason: Readonly<Record<string, string>> = {
  'occluded-text-plate': 'The artwork hides a product label.',
  'occluded-lock-or-keypad': 'The artwork hides a lock or keypad.',
  'occluded-face': 'The artwork hides a face.',
  'occluded-complex-product': 'The artwork hides product details.',
  'source-too-small': 'The original image is too small.',
  'shop-ready-review': 'The removal did not pass the quality checks.',
  'local-evidence-unavailable': 'The local quality checks were unavailable.',
  'clean-plate-reservation-denied': 'The image service could not start within the spending limit.',
  'clean-plate-batch-not-submitted': 'The image service request was not sent because an earlier batch did not finish.',
  'no-registered-artwork': 'The artwork could not be matched to this photo.',
  'no-grounded-artwork': 'The artwork could not be located reliably.',
  'empty-cohort-support': 'The removal could not be limited to the artwork.',
  'product-print-changed': 'The removal changed the product\'s own print.',
  'product-print-unreadable': 'The product\'s own print under the artwork could not be checked.',
};

export const CATALOGUE_REMOVAL_COPY = {
  title: 'Catalogue Artwork Removal',
  stage: 'Artwork removal',
  action: { completed: 'Artwork removed', review: 'Review the removal', 'needs-clean-source': 'Request a clean original' },
  review: 'Review this photo before publishing.',
  reason,
} as const;
