import { runEngineProbe, type EngineProbeInput } from './runEngineProbe';

self.onmessage = async (event: MessageEvent<Extract<EngineProbeInput, { kind: 'status' }>>) => {
  self.postMessage(await runEngineProbe(event.data));
};
