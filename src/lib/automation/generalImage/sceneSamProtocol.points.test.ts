import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from './pixels';
import { parseGeneralImageSceneSamRequest, parseScenePointPrompt } from './sceneSamProtocol';
import { GENERAL_IMAGE_PROTOCOL } from './types';

const source = encodeGeneralImagePixels(2, 2, new Uint8Array(16))!;
const sourceSha256 = 'a'.repeat(64);
const request = (prompt: unknown, extra: Record<string, unknown> = {}) => ({
  version: GENERAL_IMAGE_PROTOCOL, kind: 'segment-points', source, sourceSha256, prompt, ...extra,
});

describe('scene SAM point prompts', () => {
  it('parses a segment-points request with foreground, background, box and label', () => {
    const parsed = parseGeneralImageSceneSamRequest(request({
      foreground: [[7420, 5180], [7550, 5240]],
      background: [[6950, 4800]],
      box: { left: 7100, top: 4900, right: 7850, bottom: 5600 },
    }, { label: 'plug' }));
    expect(parsed).toEqual({
      version: GENERAL_IMAGE_PROTOCOL, kind: 'segment-points', source, sourceSha256, label: 'plug',
      prompt: {
        foreground: [[7420, 5180], [7550, 5240]],
        background: [[6950, 4800]],
        box: { left: 7100, top: 4900, right: 7850, bottom: 5600 },
      },
    });
  });

  it('accepts a box with only background clicks, and clicks with no box', () => {
    expect(parseScenePointPrompt({ foreground: [], background: [[10, 10]], box: { left: 0, top: 0, right: 50, bottom: 50 } }))
      .toEqual({ foreground: [], background: [[10, 10]], box: { left: 0, top: 0, right: 50, bottom: 50 } });
    expect(parseScenePointPrompt({ foreground: [[0, 10000]], background: [] })).toEqual({ foreground: [[0, 10000]], background: [] });
    expect(parseScenePointPrompt({ foreground: [[5, 5]], background: [], box: undefined })).toEqual({ foreground: [[5, 5]], background: [] });
  });

  it('rejects prompts SAM cannot take or that name no target', () => {
    const point = (i: number) => [i * 100, i * 100];
    expect(parseScenePointPrompt({ foreground: [], background: [] }), 'no foreground click and no box').toBeNull();
    expect(parseScenePointPrompt({ foreground: [], background: [[5, 5]] }), 'background only, no box').toBeNull();
    expect(parseScenePointPrompt({ foreground: Array.from({ length: 9 }, (_, i) => point(i)), background: Array.from({ length: 8 }, (_, i) => point(i)) }), '17 clicks').toBeNull();
    expect(parseScenePointPrompt({ foreground: Array.from({ length: 8 }, (_, i) => point(i)), background: Array.from({ length: 8 }, (_, i) => point(i)) }), '16 clicks').not.toBeNull();
    expect(parseScenePointPrompt({ foreground: [[10001, 5]], background: [] }), 'off the grid').toBeNull();
    expect(parseScenePointPrompt({ foreground: [[-1, 5]], background: [] })).toBeNull();
    expect(parseScenePointPrompt({ foreground: [[0.5, 0.5]], background: [] }), 'unit coordinates are not grid coordinates').toBeNull();
    expect(parseScenePointPrompt({ foreground: [[5, 5, 5]], background: [] })).toBeNull();
    expect(parseScenePointPrompt({ foreground: [[5, 5]], background: [], box: { left: 50, top: 0, right: 50, bottom: 10 } }), 'empty box').toBeNull();
    expect(parseScenePointPrompt({ foreground: [[5, 5]], background: [], near: null }), 'unknown key').toBeNull();
    expect(parseGeneralImageSceneSamRequest(request({ foreground: [[5, 5]], background: [] }, { label: 'x'.repeat(161) }))).toBeNull();
    expect(parseGeneralImageSceneSamRequest(request({ foreground: [[5, 5]], background: [] }, { text: 'plug' }))).toBeNull();
    expect(parseGeneralImageSceneSamRequest(request({ foreground: [], background: [] }))).toBeNull();
  });
});
