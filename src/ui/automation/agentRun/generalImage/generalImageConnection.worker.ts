import { runEngineHandshakeProbe } from './runEngineHandshakeProbe';
import type { EngineProbeInput } from './runEngineProbe';

self.onmessage = async (event: MessageEvent<Exclude<EngineProbeInput, { kind: 'status' }>>) => {
  self.postMessage(await runEngineHandshakeProbe(event.data));
};
