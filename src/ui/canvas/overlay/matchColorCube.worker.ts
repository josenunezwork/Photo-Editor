import { createMatchColorCube, type ColorImage } from '@/lib/matchColor';
import type { CubeLut3D } from '@/lib/pixelOps/lutCube';
import { createSceneLightCube } from '@/lib/sceneLight';

export type MatchColorCubeRequest =
  | { readonly kind: 'match'; readonly target: ColorImage; readonly reference: ColorImage; readonly title: string }
  | { readonly kind: 'scene-light'; readonly reference: ColorImage; readonly title: string };

export type MatchColorCubeResponse =
  | { readonly kind: 'ok'; readonly cube: CubeLut3D }
  | { readonly kind: 'error'; readonly message: string };

export function handleMatchColorCubeRequest(data: MatchColorCubeRequest): CubeLut3D {
  return data.kind === 'scene-light'
    ? createSceneLightCube(data.reference, data.title)
    : createMatchColorCube(data.target, data.reference, data.title);
}

if (typeof self !== 'undefined' && typeof self.postMessage === 'function') {
  self.onmessage = ({ data }: MessageEvent<MatchColorCubeRequest>) => {
    try {
      const cube = handleMatchColorCubeRequest(data);
      self.postMessage(
        { kind: 'ok', cube } satisfies MatchColorCubeResponse,
        { transfer: [cube.data.buffer as ArrayBuffer] },
      );
    } catch (error) {
      self.postMessage({
        kind: 'error',
        message: error instanceof Error ? error.message : 'Could not compute Match Color LUT.',
      } satisfies MatchColorCubeResponse);
    }
  };
}
