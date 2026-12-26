// Apart from `lib/export/exportFormats`, which every codec worker evaluates: the clipboard and its words belong to the page.
import { CLIPBOARD_COPY } from './clipboardCopy';
import { clearPendingFastPasteCopy } from './clipboardFastPaste';
import { rememberCopiedRegion, type CopiedRegion } from './pastePlacement';

/** What this app keeps of a copy besides its picture. */
export interface KeptCopy {
  /** The clipboard has the picture. */
  readonly taken: () => void;
  /** A later copy took its place, or the clipboard refused the picture. */
  readonly dropped: () => void;
}

/** A PNG ready for the clipboard, and where a paste puts it back (`null` when its size no longer matches the region). */
export interface PreparedImageCopy {
  readonly blob: Blob;
  readonly region: CopiedRegion | null;
  readonly kept?: KeptCopy | null;
}

/** A copy stopped for a reason to tell the person. An empty message was already shown. */
export class ImageCopyRefusal extends Error {}

/** How long a paste or a later copy waits for the browser to answer once it has the PNG. */
const BROWSER_ANSWER_MS = 4000;

/** Settles with the image the clipboard holds from this page once the newest write ends; never rejects. */
let newestWrite: Promise<Blob | null> | null = null;
let newestKept: KeptCopy | null = null;

/**
 * The image a copy or cut is still putting on the clipboard, or `null` when none is on its way. Until then the browser
 * still offers the previous clipboard, so a paste waits for this; it settles with `null` when nothing was copied or the
 * browser never answers.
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

  clearPendingFastPasteCopy();
  const earlier = newestWrite;
  const png = Promise.all([prepared, earlier]).then(([copy]) => copy.blob);
  png.catch(() => {});
  const written = (async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    } catch (error) {
      // The browser words a rejected image its own way; the reason it was not prepared is the useful one.
      (await prepared).kept?.dropped();
      throw error;
    }
    const copy = await prepared;
    rememberCopiedRegion(copy.region);
    newestKept?.dropped();
    newestKept = copy.kept ?? null;
    newestKept?.taken();
    return copy.blob;
  })();
  let answerTimer = undefined as ReturnType<typeof setTimeout> | undefined;
  const unanswered = png.catch(() => {}).then(() => new Promise<null>(resolve => {
    answerTimer = setTimeout(() => resolve(null), BROWSER_ANSWER_MS);
  }));
  const settled = Promise.race([written.catch(() => earlier), unanswered]).finally(() => {
    clearTimeout(answerTimer);
    if (newestWrite === settled) newestWrite = null;
  });
  newestWrite = settled;
  await written;
}
