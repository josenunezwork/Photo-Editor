import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModel';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import type { NormRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { SceneRawSegmentMask } from '@/lib/automation/generalImage/sceneModelTypes';
import { resolveSafeDevPhotoPath } from './forge';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';

const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim();
const photoRoot = process.env.GIMPSHOP_DEV_PHOTOS ?? resolve(dirname(common), 'tests/fixtures/photos/smb');

type Point = readonly [number, number];
type Polygon = readonly Point[];

function rectangle(left: number, top: number, right: number, bottom: number): Polygon {
  return [[left, top], [right, top], [right, bottom], [left, bottom]];
}

// These source-image annotations replay competing segmentation masks without relying on a model or detector weights.
const fixtures = {
  lockers: {
    file: 'lockers/38-designer_cherry3tier1.jpg', noun: 'door',
    parts: [
      [[114, 15], [154, 16], [154, 107], [114, 107]],
      [[159, 16], [198, 17], [198, 107], [159, 107]],
      [[203, 17], [239, 18], [239, 106], [203, 107]],
      [[114, 111], [154, 111], [154, 199], [114, 202]],
      [[159, 111], [198, 111], [198, 198], [159, 200]],
      [[203, 111], [239, 110], [239, 196], [203, 198]],
      [[114, 206], [154, 204], [154, 292], [114, 295]],
      [[159, 203], [198, 202], [198, 288], [159, 292]],
      [[203, 201], [239, 199], [239, 284], [203, 288]],
    ] satisfies Polygon[],
  },
  mailboxes: {
    file: 'mailboxes/13-vertical-mailbox-6-doors-recessed-mounted-usps-access.jpg', noun: 'door',
    parts: [[47, 87], [91, 129], [132, 169], [172, 209], [212, 248], [252, 289]]
      .map(([left, right]) => rectangle(left!, 84, right!, 203)),
  },
  locks: {
    file: 'lockers/61-AllLocks.jpg', noun: 'lock',
    parts: [
      rectangle(42, 27, 70, 65), rectangle(143, 19, 172, 52), rectangle(253, 46, 266, 66),
      rectangle(50, 119, 68, 180), rectangle(143, 123, 170, 171), rectangle(244, 130, 275, 168),
    ],
  },
  benches: {
    file: 'lockers/27-Wood_Benches_BM_FS.jpg', noun: 'bench',
    parts: [
      [[39, 58], [266, 46], [283, 52], [284, 56], [56, 70], [39, 62]],
      [[42, 176], [273, 166], [288, 172], [288, 176], [62, 189], [42, 181]],
    ] satisfies Polygon[],
  },
} as const;

type FixtureId = keyof typeof fixtures;

function inside(x: number, y: number, polygon: Polygon): boolean {
  let hits = 0;
  for (let i = 0; i < polygon.length; i++) {
    const [x1, y1] = polygon[i]!;
    const [x2, y2] = polygon[(i + 1) % polygon.length]!;
    if ((y1 > y) !== (y2 > y) && x < x1 + (x2 - x1) * (y - y1) / (y2 - y1)) hits += 1;
  }
  return hits % 2 === 1;
}

async function replay(fixtureId: FixtureId) {
  const fixture = fixtures[fixtureId];
  const file = await resolveSafeDevPhotoPath(resolve(photoRoot, fixture.file));
  const bytes = execFileSync(resolveIsolatedPython(), ['-I', '-c', [
    'import struct, sys',
    'from PIL import Image',
    'im = Image.open(sys.argv[1]).convert("RGBA")',
    'im.thumbnail((320, 320))',
    'sys.stdout.buffer.write(struct.pack("<II", *im.size) + im.tobytes())',
  ].join('\n'), file], { maxBuffer: 1024 * 1024 });
  const source: Raster = { width: bytes.readUInt32LE(0), height: bytes.readUInt32LE(4), data: new Uint8Array(bytes.subarray(8)) };
  const masks = fixture.parts.map(polygon => Uint8Array.from({ length: source.width * source.height }, (_, i) =>
    inside(i % source.width + 0.5, Math.floor(i / source.width) + 0.5, polygon) ? 255 : 0));
  return { fixture, source, masks };
}

function boundingSeed(mask: Uint8Array, source: Raster): NormRect {
  let left = source.width;
  let top = source.height;
  let right = 0;
  let bottom = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    left = Math.min(left, i % source.width);
    top = Math.min(top, Math.floor(i / source.width));
    right = Math.max(right, i % source.width + 1);
    bottom = Math.max(bottom, Math.floor(i / source.width) + 1);
  }
  return {
    left: Math.round(left * 10000 / source.width), top: Math.round(top * 10000 / source.height),
    right: Math.round(right * 10000 / source.width), bottom: Math.round(bottom * 10000 / source.height),
  };
}

function sceneFor(data: Awaited<ReturnType<typeof replay>>) {
  const { fixture, source, masks } = data;
  const raw: SceneRawSegmentMask[] = masks.map((alpha, index) => ({
    alpha, width: source.width, height: source.height, label: fixture.noun,
    score: 0.96 - index * 0.015, scoreKind: 'detector-confidence',
  }));
  return buildTier0SceneModel({
    documentRevision: 'grounding-replay', sourceSha256: 'a'.repeat(64),
    pixels: encodeGeneralImagePixels(source.width, source.height, new Uint8Array(source.data))!,
    nativeSize: source, tools: { segmentText: async () => raw },
  })!;
}

const trials = [
  ['lockers', 'Repaint the third door on the top row.', 0, [2]],
  ['lockers', 'Brighten the door in row 3 column 2.', 1, [7]],
  ['lockers', 'Repaint the second door from the right on the bottom row.', 8, [7]],
  ['mailboxes', 'Repaint the second door from the right.', 1, [4]],
  ['mailboxes', 'Repaint the leftmost door.', 4, [0]],
  ['locks', 'Brighten the smallest lock.', 0, [2]],
  ['benches', 'Repaint the tan bench to dark brown.', 1, [0]],
  ['lockers', 'Repaint the door in row 4 column 2.', 1, []],
  ['lockers', 'Repaint the door in row 1 column 2.', 1, [1]],
  ['mailboxes', 'Repaint the rightmost door.', 5, [5]],
] as const;

describe.skipIf(!existsSync(photoRoot))('Truth Factory dev-photo grounding', () => {
  it.each(trials)('%s · %s', async (fixtureId, goal, distractor, expected) => {
    const data = await replay(fixtureId);
    const scene = sceneFor(data);
    const result = await scene.groundPartQuery('target', {
      kind: 'find', noun: data.fixture.noun, count: 'one', near: boundingSeed(data.masks[distractor]!, data.source),
    }, undefined, { goal });
    if (!expected.length) {
      expect(result.status).toBe('missing');
      expect(resolveMatte({ part: 'target' }, undefined, scene.toPartAtlas(), 'working').reliable).toBe(false);
      return;
    }
    expect(result.status).toBe('resolved');
    const matte = resolveMatte({ part: 'target' }, undefined, scene.toPartAtlas(), 'working');
    expect(matte.reliable).toBe(true);
    expect(matte.alpha).toEqual(data.masks[expected[0]!]!);
  });

  it('indexes a bank and checks a direct numbered pick before applying the protection mask', async () => {
    const data = await replay('lockers');
    const scene = sceneFor(data);
    const result = await scene.groundPartQuery('doors', { kind: 'find', noun: 'door', count: 'all' });
    expect(result.status).toBe('resolved');
    const atlas = scene.toPartAtlas();
    expect(atlas.listGrids?.()[0]).toMatchObject({ rows: 3, cols: 3 });
    const wrong = atlas.getGridCell?.(1, 1);
    const correct = atlas.getGridCell?.(1, 3);
    if (!wrong || !correct) throw new Error('Expected both cells in the confirmed lattice.');
    const matte = resolveMatte({ pick: scene.getPickForPart(wrong.partId)! }, { part: wrong.partId }, atlas, 'working',
      { goal: 'Brighten the third door on the top row.', intent: 'Brighten the door.' });
    expect(matte.grounding).toMatchObject({ status: 'resolved-on-device', resolvedRef: { part: correct.partId } });
    expect(matte.alpha).toEqual(data.masks[2]!);
  });

  it('checks exact count against distinct detected instances', async () => {
    const data = await replay('mailboxes');
    const scene = sceneFor(data);
    const result = await scene.groundPartQuery('two-doors', { kind: 'find', noun: 'door', count: 'one' },
      undefined, { goal: 'Paint two doors in column 3.' });
    expect(result.status).toBe('missing');
  });
});
