// New from Clipboard, as in Preview: files copied in Finder open as themselves, a copied picture opens as a new photo.
// Main reads the clipboard, and only when a person chooses that row; the page still may not read it.

import { fileURLToPath } from 'node:url';

import { hasOpenableExtension } from './openableFiles';

/** What the editor calls a pasted picture too (`PASTED_IMAGE_NAME` in src/lib/layer/layerNames.ts). */
const PICTURE_NAME = 'Pasted Image.png';

export interface ClipboardLike {
  read(): Promise<readonly { readonly types: readonly string[]; getType(type: string): Promise<unknown> }[]>;
}

export type ClipboardContent = { readonly paths: readonly string[] } | { readonly name: string; readonly bytes: Uint8Array };

function pathsOf(uriList: string): string[] {
  return uriList.split(/\r?\n/u).flatMap((line) => { try { return [fileURLToPath(line.trim())]; } catch { return []; } });
}

export async function readClipboardPicture(clipboard: ClipboardLike): Promise<ClipboardContent | null> {
  const items = await clipboard.read();
  const blobOf = async (type: string): Promise<Blob | null> => {
    const item = items.find(({ types }) => types.includes(type));
    const value = await item?.getType(type);
    return value instanceof Blob && value.size > 0 ? value : null;
  };
  const copied = pathsOf(await (await blobOf('text/uri-list'))?.text() ?? '');
  // A copied document also carries a picture of its icon, which nobody means.
  if (copied.length > 0) {
    const paths = copied.filter(hasOpenableExtension);
    return paths.length > 0 ? { paths } : null;
  }
  const picture = await blobOf('image/png');
  return picture === null ? null : { name: PICTURE_NAME, bytes: new Uint8Array(await picture.arrayBuffer()) };
}
