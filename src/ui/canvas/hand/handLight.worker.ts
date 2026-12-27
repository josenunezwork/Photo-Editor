import { matchLight, type MatchedLight } from '@/lib/hand/matchLight';
import type { HandLightAsk } from './handWorkerProtocol';

/** Finds one shadow, stain or glare under rough strokes, for a stroke that evens out the light. Loaded with the first such stroke. */
const scope = self as unknown as { onmessage: ((event: MessageEvent<HandLightAsk>) => void) | null; postMessage: (light: MatchedLight | null, transfer: Transferable[]) => void };

scope.onmessage = ({ data: { photo, strokes, options } }) => { const light = matchLight(photo, strokes, options); scope.postMessage(light, light ? light.gain.map((plane) => plane.buffer as ArrayBuffer) : []); };
