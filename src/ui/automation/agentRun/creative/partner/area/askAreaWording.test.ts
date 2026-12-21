import { describe, expect, it } from 'vitest';
import { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { readAskAreaWordingV1 } from './askAreaWording';
import { ASK_AREA_COPY } from './askAreaCopy';
import { ASK_COPY, ASK_THREAD_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { markEdgeDistance } from './AskAreaCanvasOverlay';

const source = { documentId: 'd', revision: 0, replacementEpoch: 0, historyEpoch: 0, resourceGeneration: 1, rendererGeneration: 1,
  width: 1200, height: 900, sourceDigest: '0'.repeat(64), sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: 'S0' } as const;

/** The operations the on-device planner would draft for these words, or null when it would ask or refuse. */
function plannedOperations(words: string): readonly string[] | null {
  const id = 'area-wording';
  const result = interpretCreativeAssignmentLocallyV1({
    attempt: { sessionId: id, assignmentId: id, intentRevision: 1, workEpoch: 1, attemptId: id, source, parentBranchId: null, origin: 'local' },
    brief: { version: 'creative-assignment-v1', assignmentId: id, originalText: words, intentRevision: 1, involvement: 'collaborate', context: null, clauses: [] },
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: source.sourceDigest, operations: [], regions: [], protection: null },
    currentDraft: null, scope: { kind: 'whole-photo' }, text: words, photoStatistics: null, conversation: null, hasMarkedTarget: true,
  });
  if (result.code !== 'interpreted' || result.graph.operations.length === 0) return null;
  return result.brief.clauses.every(clause => clause.support === 'executable') ? result.graph.operations.map(operation => operation.kind) : null;
}

describe('readAskAreaWordingV1', () => {
  // Each row: what a person says while pointing at a marked area, and the operation it should draft there.
  const pointed: readonly (readonly [string, string])[] = [
    ['make this part darker', 'exposure'],
    ['darken this area', 'exposure'],
    ['brighten here', 'exposure'],
    ['make it brighter here', 'exposure'],
    ['make this spot lighter', 'exposure'],
    ['a bit darker here', 'exposure'],
    ['make this part less bright', 'exposure'],
    ['warmer here', 'temperature'],
    ['make this area warmer', 'temperature'],
    ['more contrast here', 'brightness-contrast'],
    ['add contrast to this area', 'brightness-contrast'],
    ['lift the shadows here', 'shadows-highlights'],
    ['tone down the highlights here', 'shadows-highlights'],
    ['fix the glare here', 'shadows-highlights'],
    ['blur this part more', 'gaussian-blur'],
    ['sharpen the marked area', 'sharpen'],
    ['make this part more vivid', 'vibrance'],
    ['add grain here', 'film-grain'],
    ['sepia here', 'sepia'],
    ['here, make it warmer', 'temperature'],
    ['brighter in this area and warmer', 'exposure'],
  ];

  // The on-device interpreter now reads pointing words itself in a marked area (regions/areaPointingWords.ts).
  it.each(pointed)('“%s” drafts %s as written and once the pointing words are read', (words, operation) => {
    expect(plannedOperations(words)).toContain(operation);
    expect(plannedOperations(readAskAreaWordingV1(words))).toContain(operation);
  });

  it.each([
    'make this brighter', 'darker', 'lighten this part', 'brighten this bit', 'sharpen this', 'blur this', 'cool this down',
    'make this black and white', 'make the selection black and white', 'more colourful', 'make this glow', 'reduce the glare', 'make this pop',
  ])('“%s” already works and still drafts the same operations', (words) => {
    const before = plannedOperations(words);
    expect(before).not.toBeNull();
    expect(plannedOperations(readAskAreaWordingV1(words))).toEqual(before);
  });

  it.each([
    'remove this', 'erase the sticker', 'replace this with a plant', 'make the sky bluer', 'whiten the background behind it',
    'change its colour to red', 'move this to the left', 'there is a scratch on the lid', 'put the logo where the label is',
  ])('“%s” has no pointing words and is passed on unchanged', (words) => {
    expect(readAskAreaWordingV1(words)).toBe(words);
  });

  it('keeps what is being asked for', () => {
    expect(readAskAreaWordingV1('remove this part')).toBe('remove this');
    expect(readAskAreaWordingV1('erase the sticker here')).toBe('erase the sticker');
    expect(readAskAreaWordingV1('make this part darker and sharpen this area')).toBe('make this darker and sharpen this');
    expect(readAskAreaWordingV1('here')).toBe('here');
    expect(readAskAreaWordingV1('this area')).toBe('this');
  });
});

describe('Ask marking button names', () => {
  it('never answer to the paint tools\' own accessible names', () => {
    for (const name of [ASK_AREA_COPY.pointToolLabel, ASK_AREA_COPY.brushToolLabel]) {
      expect(name).not.toBe('Brush');
      expect(name).not.toBe('Point');
      expect(name).toMatch(/Ask/);
    }
    expect(ASK_AREA_COPY.brushToolShort).toBe('Brush');
  });

  it('call dragging Brush and pointing Click, both on Photo, and the area This Area', () => {
    expect([ASK_COPY.markArea, ASK_COPY.brushAreaOnPhoto, ASK_AREA_COPY.brushTool]).toEqual(['Brush on Photo', 'Brush on Photo', 'Brush on Photo']);
    expect([ASK_AREA_COPY.pointTool, ASK_COPY.pointAtLightingArea, ASK_THREAD_COPY.point]).toEqual(['Click Object on Photo', 'Click Area on Photo', 'Click It on Photo']);
    expect(ASK_AREA_COPY.thisArea).toBe(ASK_COPY.selectedArea);
    expect(ASK_AREA_COPY.thisArea).toBe('This Area');
  });
});

describe('markEdgeDistance', () => {
  it('is 0 on both sides of the edge and grows away from it', () => {
    const w = 9;
    const weights = new Float32Array(w * w);
    for (let y = 3; y < 6; y += 1) for (let x = 3; x < 6; x += 1) weights[y * w + x] = 1;
    const d = markEdgeDistance(weights, w, w);
    expect(d[3 * w + 3]).toBe(0);
    expect(d[2 * w + 3]).toBe(0);
    expect(d[4 * w + 4]).toBe(1);
    expect(d[0]).toBeGreaterThan(2);
  });
});

describe('markEdgeDistance against the plain two-pass chamfer', () => {
  it('matches value for value on irregular marks', () => {
    const reference = (weights: Float32Array, width: number, height: number) => {
      const dist = new Float32Array(width * height).fill(1e6);
      const inside = (x: number, y: number) => weights[y * width + x]! > 0.5;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const here = inside(x, y);
          if ((x > 0 && inside(x - 1, y) !== here) || (x < width - 1 && inside(x + 1, y) !== here)
            || (y > 0 && inside(x, y - 1) !== here) || (y < height - 1 && inside(x, y + 1) !== here)) dist[y * width + x] = 0;
        }
      }
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const i = y * width + x;
          let d = dist[i]!;
          if (x > 0) d = Math.min(d, dist[i - 1]! + 1);
          if (y > 0) {
            d = Math.min(d, dist[i - width]! + 1);
            if (x > 0) d = Math.min(d, dist[i - width - 1]! + 1.4142);
            if (x < width - 1) d = Math.min(d, dist[i - width + 1]! + 1.4142);
          }
          dist[i] = d;
        }
      }
      for (let y = height - 1; y >= 0; y -= 1) {
        for (let x = width - 1; x >= 0; x -= 1) {
          const i = y * width + x;
          let d = dist[i]!;
          if (x < width - 1) d = Math.min(d, dist[i + 1]! + 1);
          if (y < height - 1) {
            d = Math.min(d, dist[i + width]! + 1);
            if (x < width - 1) d = Math.min(d, dist[i + width + 1]! + 1.4142);
            if (x > 0) d = Math.min(d, dist[i + width - 1]! + 1.4142);
          }
          dist[i] = d;
        }
      }
      return dist;
    };
    let seed = 7;
    const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (const [w, h] of [[37, 23], [64, 64], [5, 90]] as const) {
      const weights = Float32Array.from({ length: w * h }, () => random());
      expect(Array.from(markEdgeDistance(weights, w, h))).toEqual(Array.from(reference(weights, w, h)));
    }
  });
});
