// Apart from `lib/export/encode`, which every codec worker evaluates: the clipboard and its words belong to the page.
import { CLIPBOARD_COPY } from './clipboardCopy';

/** Copy an image blob to the system clipboard. Throws if the browser lacks async-clipboard image support. */
export async function copyImageBlobToClipboard(blob: Blob): Promise<void> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.write !== 'function' ||
    typeof ClipboardItem === 'undefined'
  ) {
    throw new Error(CLIPBOARD_COPY.writeUnavailable);
  }

  await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
}
