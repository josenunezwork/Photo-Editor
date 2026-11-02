export const GENERAL_IMAGE_WORKING_INPUT_COPY = {
  unavailable: 'The accepted working result is not available as image-service input. Use the original source, local work, or finish with the retained result.',
  restrictions: 'Editing the accepted working result uses the original task mask only, without references, reusable methods, or source-localized regions.',
  stale: 'The working result or task direction changed before image editing. Re-plan before dispatching work.',
  protection: 'The image-service result changed protected working pixels or original transparency and was refused before review.',
  using: 'The image edit starts from the retained accepted working result.',
  sharing: 'The accepted working result may be sent to the already disclosed image service within the existing task allowance.',
} as const;
