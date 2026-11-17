import { runEngineProbe, type EngineProbeInput } from './runEngineProbe';

self.onmessage = async (event: MessageEvent<EngineProbeInput>) => {
  self.postMessage(await runEngineProbe(event.data));
};
