import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import jpeg from 'jpeg-js';
import { readHandPlan } from '@/lib/hand/contract';
import { findThingsInPhoto } from '@/lib/hand/findThing';
import { HAND_GUIDE } from '@/lib/hand/guide';
import { lookAt } from '@/lib/hand/look';
import { layPatch } from '@/lib/hand/patch';
import { playHand } from '@/lib/hand/play';
import { rectAround } from '@/lib/hand/shape';
import type { HandPhoto } from '@/lib/hand/snapPath';
import { ports } from './ports';

/**
 * The hand for any program that can run a command:
 *   guide                                   how to work by hand
 *   look PHOTO.jpg OUT.jpg [x y w h]        a close-up, and the "seen" that belongs to it
 *   play PHOTO.jpg PLAN.json OUT.jpg        plays the strokes, says what came of each and writes OUT.look.jpg, a close-up of the place.
 *                                           Of a plan that selects, OUT.jpg is the selection, white on black
 */
const USAGE = 'hand guide | look PHOTO.jpg OUT.jpg [x y width height] | play PHOTO.jpg PLAN.json OUT.jpg';

function stop(why: string): never { console.error(why); process.exit(1); }
function load(path: string): HandPhoto { if (!existsSync(path)) stop(`There is no file ${path}`); const { width, height, data } = jpeg.decode(readFileSync(path), { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 2048 }); return { width, height, data }; }
function save(path: string, width: number, height: number, data: ArrayLike<number>, quality: number): void { writeFileSync(path, jpeg.encode({ width, height, data: Buffer.from(Uint8Array.from(data)) }, quality).data); }

const [task, ...rest] = process.argv.slice(2);
if (task === 'guide') console.log(HAND_GUIDE);
else if (task === 'look' && rest.length >= 2) {
  const [x, y, w, h] = rest.slice(2).map(Number), photo = load(rest[0]!);
  const { seen, pixels } = lookAt(photo, h === undefined ? undefined : { x: x!, y: y!, w: w!, h });
  save(rest[1]!, ...seen.size, pixels, 92);
  console.log(JSON.stringify({ photo: [photo.width, photo.height], seen }));
} else if (task === 'play' && rest.length === 3) {
  const photo = load(rest[0]!), read = readHandPlan(JSON.parse(readFileSync(rest[1]!, 'utf8')), photo);
  if ('wrong' in read) stop(read.wrong);
  let last = performance.now();
  // Resolve `thing` and `not` touches locally on-device with zero downloads.
  const things = findThingsInPhoto(photo, read.plan);
  const { photo: now, works } = await playHand(photo, read.plan, ports, { things, onStroke: ({ report }, i) => {
    const at = performance.now();
    console.log(JSON.stringify({ stroke: i + 1, tool: report.tool, done: report.done, say: report.say, ...report.numbers, ms: Math.round(at - last) }));
    last = at;
  } });
  if (read.plan.strokes[0]!.tool === 'select') {
    const chosen = { ...photo, data: new Uint8ClampedArray(photo.data.length) };
    for (const { patch } of works) if (patch) { layPatch(chosen, { ...patch, data: patch.data.map((v, i) => (i % 4 < 3 ? 255 : v)) }); layPatch(now, patch, 0.5); }
    save(rest[2]!, photo.width, photo.height, chosen.data, 100);
  } else save(rest[2]!, now.width, now.height, now.data, 95);
  const places = works.flatMap(({ patch }) => (patch ? [{ x: patch.rect.x, y: patch.rect.y }, { x: patch.rect.x + patch.rect.w, y: patch.rect.y + patch.rect.h }] : []));
  const around = places.length ? rectAround(places, 80, photo) : null;
  if (around) { const { seen, pixels } = lookAt(now, around), path = rest[2]!.replace(/(\.\w+)?$/, '.look.jpg'); save(path, ...seen.size, pixels, 92); console.log(JSON.stringify({ look: path, seen })); }
} else stop(USAGE);
