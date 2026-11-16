import { getProjectPhotoMeasurements } from '@/lib/library/projectPhotoMeasurements';
import subjectWorkerUrl from './projectPhotoTriage.worker?worker&url';

/** LiteRT uses importScripts, so a classic bootstrap owns this fixed first-party module. */
export function createProjectPhotoEvidenceWorker(): Worker {
  if (!import.meta.env.DEV) return new Worker(subjectWorkerUrl);
  const url = new URL(subjectWorkerUrl, document.baseURI).toString();
  const bootstrap = URL.createObjectURL(new Blob([
    `const queued = []; self.onmessage = event => queued.push(event); import(${JSON.stringify(url)}).then(() => { const handle = self.onmessage; for (const event of queued) handle(event); }).catch(error => { throw error; });`,
  ], { type: 'text/javascript' }));
  try { return new Worker(bootstrap); }
  finally { URL.revokeObjectURL(bootstrap); }
}

/** Ask and automation use the same worker, including the bundled face-presence signal. */
export function readProjectPhotoEvidence(projectId: string, options: Parameters<typeof getProjectPhotoMeasurements>[1] = {}) {
  return getProjectPhotoMeasurements(projectId, { ...options, workerFactory: createProjectPhotoEvidenceWorker, wasmUrl: new URL('litert-wasm/', document.baseURI).href });
}
