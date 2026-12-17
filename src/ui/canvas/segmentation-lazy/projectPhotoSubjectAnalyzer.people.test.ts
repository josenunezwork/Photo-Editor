import { describe, expect, it } from 'vitest';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import { detectProjectPhotoPeople } from './projectPhotoSubjectAnalyzer';

const W = 40, H = 40;
const frame = { width: W, height: H, rgba: new Uint8Array(W * H * 4).fill(255) };
const mask = (share: number) => new Uint8Array(W * H).fill(255, 0, Math.round(W * H * share));
const face = { grid: new Float32Array(256 * 256).fill(1, 0, 4000), portraitEvidence: true,
  preprocess: { kind: 'rgba8-aspect-fit-letterbox-256-v1', sourceWidth: W, sourceHeight: H, padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 } } as FaceConfidenceGridV1;
const runtime = (f: FaceConfidenceGridV1 | null, person: Uint8Array | null) => ({ segment: async () => ({ face: f, person }) });

describe('project run people check', () => {
  it('releases a product whose body-outline matte is a small share and has no face', async () => {
    expect(await detectProjectPhotoPeople(frame, runtime(null, mask(0.2)))).toBe('clear');
  });
  it('holds a face', async () => {
    expect(await detectProjectPhotoPeople(frame, runtime(face, mask(0.1)))).toBe('detected');
  });
  it('holds a large body-outline share without a face', async () => {
    expect(await detectProjectPhotoPeople(frame, runtime(null, mask(0.5)))).toBe('detected');
  });
});
