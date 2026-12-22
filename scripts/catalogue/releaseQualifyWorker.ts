// Child entry for one parallel Prepare slot: post-encode qualification and the source mark clean.
// Spoken to through PersistentPhotoWorker; a null job is a warm-up that only loads the modules.
import { cleanSourceInWorker } from './prepareMarkGuard';
import { qualifyOutputOutcome } from './releaseQualifyWorkerJob';
import type { SlotWorkerJob } from './releaseQualifyWorkerPool';
import { message } from './storage';

process.on('message', async (request: { operation: string; work: SlotWorkerJob | null }) => {
  if (process.connected) process.send?.({ received: true });
  try {
    const work = request.work;
    const result = work === null ? null : 'clean' in work ? await cleanSourceInWorker(work.clean) : qualifyOutputOutcome(work);
    if (process.connected) process.send?.({ result });
  } catch (error) {
    if (process.connected) process.send?.({ error: message(error) });
  }
});
process.on('disconnect', () => process.exit(0));
