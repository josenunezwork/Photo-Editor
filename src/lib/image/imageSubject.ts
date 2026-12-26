import { PASTED_IMAGE_NAME } from '@/lib/layer/layerNames';
import { shortenName } from '@/lib/shell/copyFormat';

/** A file name inside a sentence. A long one goes without its middle, so that the sentence stays short. */
export const quotedFileName = (name: string): string => `“${shortenName(name, 40)}”`;

/** How a notice names an image: its file name, or "The pasted image" when paste made the name up. */
export function imageSubject(name: string): string {
  return name.replace(/\.[a-z0-9]+$/iu, '') === PASTED_IMAGE_NAME ? 'The pasted image' : quotedFileName(name);
}
