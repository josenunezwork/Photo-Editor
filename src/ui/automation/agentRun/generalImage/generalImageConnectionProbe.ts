import { runEngineProbe, type EngineProbeInput, type EngineProbeResult } from './runEngineProbe';

/** A worker keeps expected loopback failures out of the page's resource-error console. */
export function probeEngineConnection(input: EngineProbeInput): Promise<EngineProbeResult> {
  if (!(typeof __AGENTIC_PROVIDERS__ !== 'undefined' && __AGENTIC_PROVIDERS__)) return Promise.resolve(null);
  if (typeof Worker === 'undefined') return runEngineProbe(input);
  return new Promise(resolve => {
    let worker: Worker;
    try { worker = new Worker(new URL('./generalImageConnection.worker.ts', import.meta.url), { type: 'module' }); }
    catch { resolve(null); return; }
    const finish = (result: EngineProbeResult) => { clearTimeout(timer); worker.terminate(); resolve(result); };
    const timer = setTimeout(() => finish(null), 5000);
    worker.onmessage = (event: MessageEvent<EngineProbeResult>) => finish(event.data);
    worker.onerror = event => { event.preventDefault(); finish(null); };
    worker.onmessageerror = () => finish(null);
    try { worker.postMessage(input); } catch { finish(null); }
  });
}
