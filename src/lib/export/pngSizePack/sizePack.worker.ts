import { zipSync } from 'fflate';
import { isRecord } from '@/lib/guards';
import { processPack } from './process';
import { hashBytes, type WorkerReply } from './contract';
import { isPackRequest } from './workerProtocol';

// Each named instance owns its admission state even though exports share its codec download.
export function installSizePackWorker(): void {
  let claimed = false;
  self.onmessage = (event: MessageEvent<unknown>) => {
    const data = event.data, phase = self.name;
    const fail = () => self.postMessage(phase === 'zip'
      ? { id: isRecord(data) && typeof data.id === 'string' ? data.id : '', failed: true }
      : { generation: isRecord(data) && typeof data.generation === 'string' ? data.generation : '', failed: true });
    if (claimed || (phase !== 'process' && phase !== 'zip') || !isPackRequest(data, phase)) { fail(); return; }
    claimed = true;
    void (async () => {
      if (data.task === 'process') {
        await processPack(data, (reply: WorkerReply) => {
          self.postMessage(reply, 'outcome' in reply && reply.outcome.bytes ? { transfer: [reply.outcome.bytes.buffer] } : {});
        });
      } else {
        const files: Record<string, Uint8Array> = {};
        for (const file of data.files) {
          if (await hashBytes(file.bytes) !== file.hash) throw new Error('output-changed');
          files[file.filename] = file.bytes;
        }
        const zip = zipSync(files, { level: 0 });
        self.postMessage({ id: data.id, zip }, { transfer: [zip.buffer] });
      }
    })().catch(fail);
  };
}
