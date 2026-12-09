import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { localMethodFixture, localMethodPixels } from '@/test/localMethodFixture';
import { planMethodFiles } from './methodRun';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

it('admits the shared list the batch decoder reads (.jpe and any case) plus HEIC, and holds formats it cannot decode', async () => {
  const root = await mkdtemp(join(tmpdir(), 'method-formats-')); roots.push(root);
  const input = join(root, 'in'); await mkdir(input);
  const source = localMethodPixels();
  const png = encodeRgba8Png({ ...source, data: source.rgba });
  const names = ['a.png', 'b.jpe', 'c.JPEG', 'd.tif', 'e.gif', 'f.heic', 'g.avif'];
  for (const name of names) await writeFile(join(input, name), png);
  const plan = await planMethodFiles({ method: await localMethodFixture(), input, out: join(root, 'out'), sources: names });
  expect(Object.fromEntries(plan.photos.map(photo => [photo.source, photo.reason]))).toEqual({
    'a.png': null, 'b.jpe': null, 'c.JPEG': null, 'f.heic': null,
    'd.tif': 'unsupported-input-format', 'e.gif': 'unsupported-input-format', 'g.avif': 'unsupported-input-format',
  });
});
