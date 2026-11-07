import { processPack } from './process';
import type { RunRequest, WorkerReply } from './contract';

self.onmessage = (event: MessageEvent<RunRequest>) => {
  void processPack(event.data, (reply: WorkerReply) => {
    self.postMessage(reply, 'outcome' in reply && reply.outcome.bytes ? { transfer: [reply.outcome.bytes.buffer] } : {});
  }).catch(() => { self.postMessage({ generation: event.data.generation, failed: true }); });
};
