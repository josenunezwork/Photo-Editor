/** The page's side of `photoMap.worker.ts`: a worker for each piece of work, gone when it is done or stopped. */
import PhotoMapWorker from './photoMap.worker?worker';
import type { PhotoMapAnswer, PhotoMapJob, PhotoMapReply } from './photoMap.worker';
import type { SelectedParts } from './selectParts';

function run(job: PhotoMapJob, transfer: Transferable[], signal: AbortSignal): Promise<PhotoMapReply> {
  return new Promise((resolve, reject) => {
    const worker = new PhotoMapWorker();
    const end = (then: () => void) => { signal.removeEventListener('abort', stop); worker.terminate(); then(); };
    const stop = () => { end(() => { reject(new DOMException('Stopped', 'AbortError')); }); };
    if (signal.aborted) { stop(); return; }
    signal.addEventListener('abort', stop, { once: true });
    worker.onmessage = ({ data }: MessageEvent<PhotoMapReply>) => { end(() => { resolve(data); }); };
    worker.onerror = (event) => { end(() => { reject(new Error(event.message)); }); };
    worker.postMessage(job, transfer);
  });
}

export const makePhotoMap = async (job: Omit<Extract<PhotoMapJob, { kind: 'map' }>, 'kind'>, signal: AbortSignal): Promise<PhotoMapAnswer> => (await run({ kind: 'map', ...job }, [], signal)).map!;
/** The photo's pixels go to the worker for good. */
export async function selectByMap(job: Omit<Extract<PhotoMapJob, { kind: 'select' }>, 'kind'>, signal: AbortSignal): Promise<(SelectedParts & { readonly picture: PhotoMapReply['picture'] }) | null> {
  const { picture, selected } = await run({ kind: 'select', ...job }, [(job.photo.data as Uint8Array).buffer as ArrayBuffer], signal);
  return selected ? { ...selected, picture } : null;
}
