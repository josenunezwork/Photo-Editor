export const GENERAL_IMAGE_CURRENT_REGION_COPY = {
  unavailable: 'The accepted working image or its current object region is unavailable for this task.',
  stale: 'The accepted working image or task direction changed. Re-plan before dispatching work.',
  protection: 'The local result changed protected working pixels or original transparency and was refused before review.',
} as const;
