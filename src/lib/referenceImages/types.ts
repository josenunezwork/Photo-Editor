export const GENERATED_REFERENCE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
] as const;

export type GeneratedReferenceMime = (typeof GENERATED_REFERENCE_MIME_TYPES)[number];

const MIME_SET = new Set<string>(GENERATED_REFERENCE_MIME_TYPES);

export function isGeneratedReferenceMime(value: unknown): value is GeneratedReferenceMime {
  return typeof value === 'string' && MIME_SET.has(value);
}
