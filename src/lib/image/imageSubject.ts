import { PASTED_IMAGE_NAME } from '@/lib/layer/layerNames';

/** How a notice names an image: its file name, or "The pasted image" when paste made the name up. */
export function imageSubject(name: string): string {
  return name.replace(/\.[a-z0-9]+$/iu, '') === PASTED_IMAGE_NAME ? 'The pasted image' : `“${name}”`;
}
