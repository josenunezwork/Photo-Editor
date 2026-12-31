/** The steps of the fill that clearing takes by themselves (lib/fill/groundStep.ts), in a `selectionFill.worker`. They come many in a row, so one worker is kept for a while. */
import type { GroundAsk, GroundSteps } from '@/lib/fill/groundStep';
import type { SelectionFillWorkerRequest, SelectionFillWorkerResponse } from '@/ui/canvas/pixelOps/selectionFillWorkerProtocol';

/** As long as the hand keeps its own. */
const IDLE_MS = 12_000;
/** Its buffer, which holds nothing else. */
const wholeOf = (of: Uint8Array | Uint8ClampedArray): ArrayBuffer => (of.byteLength === of.buffer.byteLength ? of.buffer : of.slice().buffer) as ArrayBuffer;

export function groundStepsAside(createWorker: () => Worker): GroundSteps {
  let idle: Worker | null = null, timer: ReturnType<typeof setTimeout> | undefined;
  const rest = (worker: Worker): void => {
    if (idle) { worker.terminate(); return; }
    idle = worker;
    timer = setTimeout(() => { idle?.terminate(); idle = null; }, IDLE_MS);
  };
  /** Null where no worker starts or it fails; stopped, it ends the worker and throws. */
  const ask = async <T>(request: GroundAsk | SelectionFillWorkerRequest, signal: AbortSignal, read: (answer: SelectionFillWorkerResponse) => T | null): Promise<T | null> => {
    signal.throwIfAborted();
    let worker = idle;
    idle = null;
    clearTimeout(timer);
    try { worker ??= createWorker(); } catch { return null; }
    const used = worker;
    let stop = (): void => undefined;
    const answer = await new Promise<SelectionFillWorkerResponse | null>((resolve) => {
      stop = () => { resolve(null); };
      signal.addEventListener('abort', stop, { once: true });
      used.onerror = used.onmessageerror = stop;
      used.onmessage = ({ data }: MessageEvent<SelectionFillWorkerResponse>) => { if (data.kind !== 'progress') resolve(data); };
      try { used.postMessage(request); } catch { resolve(null); }
    });
    signal.removeEventListener('abort', stop);
    used.onmessage = used.onerror = used.onmessageerror = null;
    if (answer && answer.kind !== 'failed') rest(used); else used.terminate();
    signal.throwIfAborted();
    return answer && read(answer);
  };
  return {
    // Whoever asks goes on with what it gave: that is copied once on the way, and only the answer moves.
    grounds: ({ data, height, width }, roles, into, signal) => ask({ kind: 'grounds', width, height, pixels: wholeOf(data), state: wholeOf(roles), into }, signal, (answer) => (answer.kind === 'grounds' ? answer.found : null)),
    smooth: ({ data, height, width }, roles, signal) => ask({ kind: 'smooth', width, height, pixels: wholeOf(data), state: wholeOf(roles), takesIdea: false }, signal, (answer) => (answer.kind === 'done' ? new Uint8ClampedArray(answer.pixels) : null)),
  };
}
