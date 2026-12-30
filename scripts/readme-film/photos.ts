import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { seedFileFrom, type SeedFile } from '../drive/lib';

export const photoFolder = (env: NodeJS.ProcessEnv = process.env): string => env.GIMPSHOP_FILM_PHOTOS ?? join(homedir(), '.gimpshop-tools/film-photos');

export async function readPhoto(name: string, title = `${name[0]!.toUpperCase()}${name.slice(1).replaceAll('-', ' ')}`): Promise<SeedFile> {
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`Not a demo photo name: ${name}`);
  return seedFileFrom(`${title}.jpg`, new Uint8Array(await readFile(join(photoFolder(), `${name}.jpg`))));
}
