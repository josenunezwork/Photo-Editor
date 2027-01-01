import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import jpeg from 'jpeg-js';

import { seedFileFrom, type SeedFile } from '../drive/lib';
import type { PhotoPixels } from './shots';

export const photoFolder = (env: NodeJS.ProcessEnv = process.env): string => env.GIMPSHOP_FILM_PHOTOS ?? join(homedir(), '.gimpshop-tools/film-photos');

export async function readPhotoPixels(name: string): Promise<PhotoPixels> {
  return jpeg.decode(Buffer.from((await readPhoto(name)).bytes, 'base64'), { useTArray: true, maxMemoryUsageInMB: 1024 });
}

/** A name that starts with `sample-` is one of the app's own samples; any other lies in the folder of film photos. */
export async function readPhoto(name: string, title = `${name[0]!.toUpperCase()}${name.slice(1).replaceAll('-', ' ')}`): Promise<SeedFile> {
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`Not a demo photo name: ${name}`);
  const folder = name.startsWith('sample-') ? fileURLToPath(new URL('../../src/ui/hub/samples', import.meta.url)) : photoFolder();
  return seedFileFrom(`${title}.jpg`, new Uint8Array(await readFile(join(folder, `${name}.jpg`))));
}
