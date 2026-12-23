// Apart from `lib/export/encode`, which every codec worker evaluates: the clipboard and its words belong to the page.
import { CLIPBOARD_COPY } from './clipboardCopy';
import { rememberCopiedRegion, type CopiedRegion } from './pastePlacement';

/** A PNG ready for the clipboard, and where a paste puts it back (`null` when its size no longer matches the region). */
export interface PreparedImageCopy {
  readonly blob: Blob;
  readonly region: CopiedRegion | null;
}

/** A copy stopped for a reason to tell the person. An empty message was already shown. */
export class ImageCopyRefusal extends Error {}

/** Settles with the image the clipboard holds from this page once the newest write ends; never rejects. */
let newestWrite: Promise<Blob | null> | null = null;

/**
 * The image a copy or cut is still putting on the clipboard, or `null` when none is on its way. Until then the browser
 * still offers the previous clipboard, so a paste waits for this; it settles with `null` when nothing was copied.
 */
export function imageCopyInProgress(): Promise<Blob | null> | null {
  return newestWrite;
}

/**
 * Put a PNG on the system clipboard. Call it inside the key press or click, before any await: browsers tie the
 * permission to write to that moment, and the PNG may follow later. Writes finish in the order they were called, so
 * the last copy wins however long an earlier one takes. A rejected `prepared` leaves the clipboard as it was.
 */
export async function writeImageToClipboard(prepared: Promise<PreparedImageCopy>): Promise<void> {
  prepared.catch(() => {});
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.write !== 'function' ||
    typeof ClipboardItem === 'undefined'
  ) {
    throw new Error(CLIPBOARD_COPY.writeUnavailable);
  }

  const earlier = newestWrite;
  const png = Promise.all([prepared, earlier]).then(([copy]) => copy.blob);
  png.catch(() => {});
  const written = (async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    } catch (error) {
      // The browser words a rejected image its own way; the reason it was not prepared is the useful one.
      await prepared;
      throw error;
    }
    const copy = await prepared;
    rememberCopiedRegion(copy.region);
    return copy.blob;
  })();
  const settled = written.catch(() => earlier).finally(() => { if (newestWrite === settled) newestWrite = null; });
  newestWrite = settled;
  await written;
}
