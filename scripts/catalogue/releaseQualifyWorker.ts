// Child entry for post-encode qualification (one per editor slot). Spoken to through
// PersistentPhotoWorker; a null job is a warm-up that only loads the modules.
import { qualifyOutputOutcome, type QualifyOutputJob } from './releaseQualifyWorkerJob';
import { message } from './storage';

process.on('message', (request: { operation: string; work: QualifyOutputJob | null }) => {
  try {
    const result = request.work === null ? null : qualifyOutputOutcome(request.work);
    if (process.connected) process.send?.({ result });
  } catch (error) {
    if (process.connected) process.send?.({ error: message(error) });
  }
});
process.on('disconnect', () => process.exit(0));
