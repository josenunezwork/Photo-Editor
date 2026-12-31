/** Work over a photo in a worker of its own, which asks the page for the finders and the eyes: those, and everything paid, stay here. Its memory goes with it, and whoever stops waiting ends it at once. */
export type AsideWorker = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>;
export type ToWorker<Start> = { readonly start: Start } | { readonly answers: number; readonly value: unknown } | { readonly answers: number; readonly isFailed: true };
/** `failed`: the call that ended it, when it was one of the page's; its error never leaves the page. */
export type ToPage<Done> = { readonly call: number; readonly what: string; readonly given: readonly unknown[] } | { readonly done: Done } | { readonly failed: number | null; readonly why: string };
interface Aside<Start, Done> { readonly worker: AsideWorker | null; readonly start: Start; /** What the worker may ask for. */ readonly hands: Readonly<Record<string, ((...given: never[]) => Promise<unknown>) | undefined>>; /** The same work on the page, where no worker starts. */ readonly here: () => Promise<Done>; readonly broke: string }

export async function aside<Start, Done>({ broke, hands, here, start, worker }: Aside<Start, Done>, signal: AbortSignal): Promise<Done> {
  if (!worker) return here();
  const errors = new Map<number, unknown>(), send = (said: ToWorker<Start>): void => { worker.postMessage(said); };
  let stop = (): void => undefined;
  try {
    return await new Promise((resolve, reject) => {
      stop = () => { reject(signal.reason as Error); };
      signal.addEventListener('abort', stop, { once: true });
      // One that does not start at all did nothing yet: the page does the work.
      worker.onerror = (event) => { event.preventDefault(); if (errors.size === 0) here().then(resolve, reject); else reject(new Error(broke)); };
      worker.onmessage = ({ data }: MessageEvent<ToPage<Done>>) => {
        if ('done' in data) resolve(data.done);
        else if ('failed' in data) reject(data.failed !== null && errors.has(data.failed) ? errors.get(data.failed) as Error : new Error(data.why));
        else {
          const { call, given, what } = data;
          (hands[what] as (...all: unknown[]) => Promise<unknown>)(...given, signal).then((value) => { if (!signal.aborted) send({ answers: call, value }); }, (error: unknown) => { errors.set(call, error); send({ answers: call, isFailed: true }); });
        }
      };
      send({ start });
    });
  } finally { signal.removeEventListener('abort', stop); worker.terminate(); }
}
