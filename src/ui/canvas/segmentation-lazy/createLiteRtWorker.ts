export function createLiteRtWorker(workerUrl: string): Worker {
  // LiteRT uses importScripts; import the shared ESM graph inside a classic worker in both build modes.
  if (typeof URL.createObjectURL !== 'function') return new Worker(workerUrl, { type: 'module' });
  const url = new URL(workerUrl, globalThis.location.href).toString();
  const bootstrap = URL.createObjectURL(new Blob([
    `const queued = []; self.onmessage = event => queued.push(event); import(${JSON.stringify(url)}).then(() => { const handle = self.onmessage; for (const event of queued) handle(event); }).catch(error => { throw error; });`,
  ], { type: 'text/javascript' }));
  try { return new Worker(bootstrap); }
  finally { URL.revokeObjectURL(bootstrap); }
}
