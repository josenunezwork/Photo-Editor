// A batch process's line to the app's main process (batch/protocol.ts).

import type { BatchAsk, BatchPort, BatchTell } from '../batch/protocol';

interface ParentPort {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (event: { readonly data: unknown; readonly ports: BatchPort[] }) => void): unknown;
}

const parentPort = (process as unknown as { parentPort: ParentPort }).parentPort;
const calls = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
const listeners = new Set<(message: BatchTell, ports: BatchPort[]) => void>();
let lastCall = 0;

export const tell = (message: BatchAsk): void => parentPort.postMessage(message);
export const onTold = (listener: (message: BatchTell, ports: BatchPort[]) => void): void => { listeners.add(listener); };

/** Asks for something with an answer. */
export function call(ask: (call: number) => BatchAsk): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const id = ++lastCall;
    calls.set(id, { resolve, reject });
    tell(ask(id));
  });
}

onTold(message => {
  if (message.op !== 'answer') return;
  const waiting = calls.get(message.call);
  calls.delete(message.call);
  if (message.error === undefined) waiting?.resolve(message.value);
  else waiting?.reject(new Error(message.error));
});
parentPort.on('message', ({ data, ports }) => { for (const listener of listeners) listener(data as BatchTell, ports); });
