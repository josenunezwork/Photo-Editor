/** The last check of a cut away from the window. Page side: `sureCutAside.ts`. */
import { sureCut } from './sureCut';
import type { FromSure, ToSure } from './sureCutCalls';

/** The worker scope's `postMessage(message, transfer)`, typed through `Worker` because the project compiles with DOM types. */
const scope = self as unknown as Worker, tell = (said: FromSure, given: Transferable[] = []): void => { scope.postMessage(said, given); }, never = new AbortController().signal;
let answered: (said: string | null) => void = () => undefined;

self.onmessage = ({ data }: MessageEvent<ToSure>) => {
  if ('said' in data) { answered(data.said); return; }
  const { hasEye, one, photo } = data;
  void sureCut({ photo, one, eye: hasEye ? (ask) => new Promise((resolve) => { answered = resolve; tell({ ask }); }) : null }, never).then((done) => { tell({ done }, [done.pixels.data.buffer]); }, (error: unknown) => { tell({ failed: String(error) }); });
};
