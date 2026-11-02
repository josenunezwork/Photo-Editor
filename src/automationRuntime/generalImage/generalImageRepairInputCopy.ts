export const GENERAL_IMAGE_REPAIR_INPUT_COPY = {
  unavailable: 'The reviewed result is not available for repair. Use the original source, the accepted working result, local work, or finish.',
  restrictions: 'Repair uses the exact reviewed result and its retained edit footprint, without references, reusable methods, or a new object region.',
  stale: 'The selected repair result, its review, or the task direction changed. Re-plan before image editing.',
  using: 'The image edit starts from the unaccepted result that received this revise review.',
  sharing: 'The unaccepted REPAIR preview and its recorded issues describe the exact result available for a bounded repair within the existing sharing and allowance.',
  protection: 'The repaired result changed protected parent pixels or original transparency and was refused before review.',
} as const;
