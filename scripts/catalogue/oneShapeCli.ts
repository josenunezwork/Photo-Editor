import { availableParallelism } from 'node:os';
import { parseArgs } from 'node:util';

import { EXIT_CODES_HELP, exitCodes } from '../run/exitCodes';
import { oneShapeCatalogue } from './oneShapeIO';
import { CatalogueUsageError } from './spec';

export const ONE_SHAPE_USAGE = `npm run catalogue:one-shape -- --input DIR --out NEW_DIR [--width 1200 --height 1200 --margin 0.075]
    [--format png|jpeg] [--concurrency N] [--resume | --fresh] [--on-error report-and-continue|fail]
Puts every PNG, JPEG and WebP photo in one shape and size with the product centred. The photo keeps its own backdrop:
nothing is cut out, and light and color are not changed. Where the new shape needs more backdrop, a plain one is continued.
Every photo in a run gets the same margin, so photos of one product match in size and place. It is kept on the side the
product fills first: in a square with --margin 0.1 a wide product takes 80% of the width and less of the height.
The product alone is centred: a cast shadow and lettering beside it stay in the picture but do not move it (look, when
keeping them does).
Each photo gets a verdict in manifest.json: pass, look (a picture was written, with a reason to check it) or held (no
picture, with the reason). Held: a page of text, the product was not found, it or something beside it touches the edge,
the backdrop is a scene or not plain enough to continue, or the photo would be enlarged more than 3 times. A transparent
background becomes white (look). Light, color, sharpness, logos and people are not looked at.
Output: images/, manifest.json, triage.html (before and after). Runs on this device only.
Running the same command again continues the run in --out: finished photos are kept, the others are made. --resume also
continues with changed settings; --fresh makes every photo again. A picture that another one takes the place of, or whose
photo is no longer in the folder, is moved to .replaced-outputs/ in --out, never deleted.
Exit 0 when every photo passes, 2 when a photo is look or held, 1 for usage or fatal errors.
${EXIT_CODES_HELP}`;

const exit = exitCodes(process.argv.slice(2));

async function main() {
  const { values } = parseArgs({ args: [...exit.argv], strict: true, allowPositionals: false, options: {
    input: { type: 'string' }, out: { type: 'string' }, width: { type: 'string', default: '1200' }, height: { type: 'string', default: '1200' },
    margin: { type: 'string', default: '0.075' }, format: { type: 'string', default: 'png' }, concurrency: { type: 'string' },
    resume: { type: 'boolean', default: false }, fresh: { type: 'boolean', default: false }, 'on-error': { type: 'string', default: 'fail' }, help: { type: 'boolean', default: false },
  } });
  if (values.help) { process.stdout.write(ONE_SHAPE_USAGE + '\n'); return; }
  if (!values.input || !values.out) throw new Error('--input and --out are required');
  if (values.resume && values.fresh) throw new Error('--resume keeps finished photos and --fresh makes them again; choose one');
  if (values.format !== 'png' && values.format !== 'jpeg') throw new Error('--format must be png or jpeg');
  if (values['on-error'] !== 'fail' && values['on-error'] !== 'report-and-continue') throw new Error('--on-error must be report-and-continue or fail');
  const concurrency = values.concurrency === undefined ? Math.max(1, Math.min(4, availableParallelism() - 1)) : Number(values.concurrency);
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16) throw new Error('--concurrency must be an integer from 1 to 16');
  exit.accepted();
  const result = await oneShapeCatalogue(values.input, values.out, {
    policy: { width: Number(values.width), height: Number(values.height), margin: Number(values.margin) },
    format: values.format, concurrency, continuing: { resume: values.resume, fresh: values.fresh },
  });
  process.stdout.write(JSON.stringify(result) + '\n');
  if (values['on-error'] === 'fail' && (result.look || result.held)) process.exitCode = 2;
}
main().catch(error => { exit.threw(error); process.stderr.write((error instanceof CatalogueUsageError ? error.message : String(error)) + '\n'); process.exitCode = 1; });
