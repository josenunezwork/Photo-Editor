/**
 * The edge of the real cut-out on three of the app's sample photos, laid on black, white and a loud color: one line of JSON for each photo.
 *   npx vite-node desktop/scripts/askHarness/pyDeskRims.ts -- [--check]
 */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { openPyDesk } from '../pydesk/pyDesk';
import { trialTools } from './pyDeskTools';

const SAMPLES = resolve(import.meta.dirname, '../../../src/ui/hub/samples'), PHOTOS = ['product-backpack', 'product-mug', 'photo-dog'].map((name) => `sample-${name}.jpg`);

/** `old_ground`: how far a color in the three pixels inside the edge lies on the way from the thing's own color, a little further in, to the old ground's, a little further out; in percent. The thing's grain counts too. */
const MEASURE = `
import json, time
from scipy import ndimage

def ball(radius):
    radius = max(1, round(radius))
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * radius + 1, 2 * radius + 1))

def old_ground(img, laid, mask, new, thing):
    img, laid = (one[..., :3].astype(np.float32) / 255 for one in (img, laid))
    wide = ball(4 * max(mask.shape) / 1600)
    calm = cv2.GaussianBlur(img, (0, 0), 1)
    deep, far = cv2.erode((thing >= .95).astype(np.uint8), wide) > 0, cv2.dilate((thing > .05).astype(np.uint8), wide) == 0
    own, old = (calm[tuple(ndimage.distance_transform_edt(~there, return_distances=False, return_indices=True))] for there in (deep, far))
    inside = mask >= .5
    apart = ((own - old) ** 2).sum(2)
    band = inside & ~(cv2.erode(inside.astype(np.uint8), ball(3)) > 0) & (apart > .03)
    cover = mask[band][:, None]
    color = (laid[band] - (1 - cover) * np.array(new) / 255) / cover
    return round(float(np.clip(((own[band] - color) * (own - old)[band]).sum(1) / apart[band], 0, 1).mean() * 100), 1)

def measured(name, sizes=(2, 12)):
    img = cg.open(name)
    cut = cg.cutout(img)
    mask, spot = cut.mask, cg.edges.around(cut.mask)
    part = lambda one: one[spot]
    said = {'photo': name, 'soft': cut.is_soft, 'drawn': cut.is_drawn, 'before': [], 'after': [], 'inside': True}
    for new in ((0, 0, 0), (255, 255, 255), (255, 0, 204)):
        ground = np.full_like(img, 255); ground[..., :3] = new
        by_hand = np.rint(img * mask[..., None] + ground * (1 - mask[..., None])).astype(np.uint8)
        laid = cg.lay(cut, ground)
        said['before'].append(old_ground(part(img), part(by_hand), part(mask), new, part(mask)))
        said['after'].append(old_ground(part(img), part(laid), part(mask), new, part(mask)))
        said['inside'] = said['inside'] and bool((laid[mask == 1] == img[mask == 1]).all())
    said['mask_is_kept'] = bool((cut[..., 3] == np.rint(mask * 255)).all())
    soft = cut.soft
    said['after_soft'] = None if soft is None else old_ground(part(img), part(cg.lay(soft, ground)), part(soft.mask), new, part(mask))
    if sizes:
        said['seconds'] = {}
        for megapixels in sizes:
            by = (megapixels * 1e6 / mask.size) ** .5
            large, cover = (cv2.resize(one, None, fx=by, fy=by, interpolation=cv2.INTER_CUBIC) for one in (img, np.rint(mask * 255).astype(np.uint8)))
            cover = cover / np.float32(255); large[..., 3] = 255
            began = time.perf_counter(); again = cg.cutout(large, mask=cover)
            made = time.perf_counter(); cg.lay(again, np.zeros_like(large))
            laid = time.perf_counter(); again.soft
            said['seconds'][megapixels] = [round(one, 2) for one in (made - began, laid - made, time.perf_counter() - laid)]
    return said
`;

export interface RimResult {
  readonly why?: string;
  readonly photo: string;
  readonly soft: boolean;
  readonly drawn: boolean;
  readonly before: readonly number[];
  readonly after: readonly number[];
  readonly after_soft: number | null;
  readonly inside: boolean;
  readonly mask_is_kept: boolean;
  readonly seconds?: Readonly<Record<string, readonly number[]>>;
}

export async function runRims({ check = false, cuts }: { readonly check?: boolean; readonly cuts?: string } = {}): Promise<readonly RimResult[]> {
  const at = realpathSync(mkdtempSync(join(tmpdir(), 'py-desk-rims-')));
  const desk = await openPyDesk({ folder: join(at, 'request'), photos: PHOTOS.map((name) => join(SAMPLES, name)), tools: trialTools(cuts ?? join(at, 'cuts')) });
  try {
    await desk.run(MEASURE);
    const out: RimResult[] = [];
    for (const name of PHOTOS) {
      const sizes = !check || name === PHOTOS.at(-1) ? '(2, 12)' : '()';
      const { printed, why } = await desk.run(`print('\\n' + json.dumps(measured(${JSON.stringify(name)}, sizes=${sizes})))`);
      out.push(why === null ? JSON.parse(printed.trim().split('\n').at(-1)!) as RimResult : { photo: name, why } as RimResult);
    }
    return out;
  } finally { await desk.close(); rmSync(at, { recursive: true, force: true }); }
}

if (!process.env.VITEST && process.argv[1] && (resolve(process.argv[1]) === fileURLToPath(import.meta.url) || /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(process.argv[1]))) {
  const { values: { check } } = parseArgs({ args: process.argv.slice(process.argv.indexOf('--') + 1 || 2), options: { check: { type: 'boolean' } } });
  for (const one of await runRims({ check })) console.log(JSON.stringify(one));
}
