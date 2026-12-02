import type { EngineProbeInput, EngineProbeResult } from './runEngineProbe';

/** A worker keeps expected loopback failures out of the page's resource-error console. */
export function probeEngineConnection(input: EngineProbeInput): Promise<EngineProbeResult> {
  if (!(typeof __AGENTIC_PROVIDERS__ !== 'undefined' && __AGENTIC_PROVIDERS__)) return Promise.resolve(null);
  if (typeof Worker === 'undefined') return Promise.resolve(null);
  return new Promise(resolve => {
    let worker: Worker;
    try {
      worker = input.kind === 'status'
        ? new Worker(new URL('./generalImageStatus.worker.ts', import.meta.url), { type: 'module' })
        : new Worker(new URL('./generalImageConnection.worker.ts', import.meta.url), { type: 'module' });
    }
    catch { resolve(null); return; }
    const finish = (result: EngineProbeResult) => { clearTimeout(timer); worker.terminate(); resolve(result); };
    const timer = setTimeout(() => finish(input.kind === 'status' ? { kind: 'timeout' } : null), input.kind === 'status' ? 8000 : 5000);
    worker.onmessage = (event: MessageEvent<EngineProbeResult>) => finish(event.data);
    worker.onerror = event => { event.preventDefault(); finish(null); };
    worker.onmessageerror = () => finish(null);
    try { worker.postMessage(input); } catch { finish(null); }
  });
}
