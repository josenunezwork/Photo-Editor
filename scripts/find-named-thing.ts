// Finds a thing in a photo by its name, on this computer, with the same rule Ask uses (src/lib/segmentation/findNamedThing.ts).
//   npm run photos:find -- photo.jpg "the bottle on the left" [--takes-out] [--outline place.pgm]
// Prints one line of JSON: `found` is "one" (go on), "ask" (several fit, or it is unsure) or "none", and `places` says where, how
// sure and how large, as shares of the photo. --outline writes the first place, white on black, as a plain gray picture (PGM).
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

import { findNamedThing } from '@/lib/segmentation/findNamedThing';
import { downscaleForSam } from '@/lib/segmentation/localSamRaster';
import { Sam31Runner } from './generalImageWorker/sam31Runner';
import { samWordFinder } from './generalImageWorker/samWordFinder';
import { decodeSourceSrgb } from './marketplaceBatch/decode';
import { samParts } from './quality/peopleBeforeSending';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { 'takes-out': { type: 'boolean', default: false }, outline: { type: 'string' } } });
const [photo, name] = positionals;
if (!photo || !name || positionals.length !== 2) throw new Error('Say which photo and which thing: npm run photos:find -- photo.jpg "the spoon"');
const decoded = await decodeSourceSrgb(new Uint8Array(await readFile(photo)));
if (!decoded.ok) throw new Error('This photo cannot be read.');
const { raster } = downscaleForSam(decoded.source), { width, height } = raster, runner = new Sam31Runner(await samParts(process.env));
try {
  const thing = await findNamedThing(name, samWordFinder(runner, raster), { width, height, takesOut: values['takes-out'] });
  if (!thing) throw new Error('No name was read, or the finder gave no answer.');
  const [first] = thing.places, share = (value: number) => Math.round(value * 1e4) / 1e4;
  if (first && values.outline) await writeFile(values.outline, Buffer.concat([Buffer.from(`P5\n${String(width)} ${String(height)}\n255\n`), first.alpha]));
  process.stdout.write(`${JSON.stringify({ found: thing.found, places: thing.places.map(({ sure, area, box }) => ({ sure: share(sure), area: share(area), box: Object.fromEntries(Object.entries(box).map(([edge, at]) => [edge, share(at)])) })) })}\n`);
} finally {
  await runner.close();
}
