import type { DeskPicture, DeskPixels, DeskTaken } from './deskPicture';
import type { PictureAsked, PictureSaid } from './deskPicture.worker';

/** One worker for one picture: with it goes all the memory that it took. `was` is handed over and is empty here afterwards. Throws where the file cannot be read, and when it is stopped. */
export async function pictureAside(taken: DeskTaken, was: DeskPixels | null, signal: AbortSignal): Promise<DeskPicture> {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./deskPicture.worker.ts', import.meta.url), { type: 'module' });
  let halt = (): void => undefined;
  try {
    const { picture } = await new Promise<PictureSaid>((done, fail) => {
      halt = () => { fail(signal.reason as Error); };
      signal.addEventListener('abort', halt, { once: true });
      worker.onmessage = ({ data }: MessageEvent<PictureSaid>) => { done(data); };
      worker.onerror = () => { done({ picture: null }); };
      const file = 'bytes' in taken ? taken.bytes : taken.pixels, whole = [file, ...(was ? [was.data] : [])].flatMap(({ buffer, byteLength }) => (buffer instanceof ArrayBuffer && buffer.byteLength === byteLength ? [buffer] : []));
      worker.postMessage({ taken, was } satisfies PictureAsked, whole);
    });
    if (!picture) throw new Error('The picture cannot be read.');
    return picture;
  } finally { signal.removeEventListener('abort', halt); worker.terminate(); }
}
