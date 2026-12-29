/**
 * A folder of pictures as JPEGs for a web page: at most so wide, at most so heavy, with names that work in a web address.
 * The browser decodes and scales, so color profiles and turned camera photos come out as a person sees them.
 */
import { mkdir, readdir } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { refuseHeldOutPath } from './batchJournal';
import { isPhotoLikeFileName } from './catalogueFolderInput';
import { GONE_REASON, readListedPhoto, writeWholePhoto } from './folderPhotoFiles';

export const HELP = `Photos for the web: JPEGs of a folder, small enough for a page. Runs on this computer; your originals stay as they are.

npm run photos:web -- --in photos --out web --max-width 1200 --max-kb 150 --names web

  --in DIR          PNG, JPEG or WebP pictures. Folders inside it are left out.
  --out DIR         A new or empty folder. It holds the pictures and nothing else.
  --max-width N     Wider pictures become N pixels wide and keep their shape. Smaller ones are never enlarged. Default: as they are.
  --max-kb N        Each file is lighter than N kB (1 kB is 1000 bytes), with the best quality that fits. Default: quality 90.
  --names keep|web  keep: the same names, ending in .jpg (default). web: small letters, digits and hyphens, no accents.
  -h, --help        This help.

Clear parts become white. Finished pictures of \`method\` and \`catalogue:release\` (0004-mug.jpg-result.png) get the name of
their photo back, so this is also the way from their PNGs to JPEGs.
Exit 0: all done. 2: some pictures could not be made, or a photo in another format (HEIC, camera RAW, TIFF) was left out, each
with its reason. 1: refused.
`;

const LETTERS: Readonly<Record<string, string>> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ł: 'l', þ: 'th' };
/** Below this a photo shows blocks; it is held instead. */
const LEAST_QUALITY = 0.5, BEST_QUALITY = 0.9;

/** The name of the JPEG of `file`, without its ending. */
export function webName(file: string, names: 'keep' | 'web'): string {
  const own = /^\d{4,}-(.+\.[a-z0-9]+)-result\.png$/iu.exec(file)?.[1] ?? file, plain = own.slice(0, own.length - extname(own).length);
  if (names === 'keep') return plain;
  return plain.toLowerCase().replace(/[ßæœøđłþ]/gu, (letter) => LETTERS[letter]!).normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '') || 'photo';
}

/** Two photos that would share a name get -2, -3 and so on; letters of either size count as the same. */
export function webNames(files: readonly string[], names: 'keep' | 'web'): Map<string, string> {
  const taken = new Set<string>(), given = new Map<string, string>();
  for (const file of files) {
    const plain = webName(file, names);
    let name = plain;
    for (let count = 2; taken.has(name.normalize('NFC').toLowerCase()); count += 1) name = `${plain}-${String(count)}`;
    taken.add(name.normalize('NFC').toLowerCase()); given.set(file, `${name}.jpg`);
  }
  return given;
}

type Made = { readonly width: number; readonly height: number; readonly quality: number; readonly jpeg: string } | { readonly reason: string };
const make = (page: Page, bytes: Buffer, type: string, maxWidth: number, maxBytes: number): Promise<Made> => page.evaluate(async ({ best, data, least, maxBytes, maxWidth, type }) => {
  const blob = new Blob([Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))], { type });
  const whole = await createImageBitmap(blob).catch(() => null);
  if (!whole) return { reason: 'The file cannot be read as a picture. It may be damaged.' };
  const width = Math.min(whole.width, maxWidth), height = Math.max(1, Math.round((whole.height * width) / whole.width));
  const small = width === whole.width ? whole : await createImageBitmap(blob, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
  const canvas = new OffscreenCanvas(width, height), pen = canvas.getContext('2d')!;
  pen.fillStyle = '#ffffff'; pen.fillRect(0, 0, width, height); pen.drawImage(small, 0, 0);
  const write = (quality: number) => canvas.convertToBlob({ type: 'image/jpeg', quality });
  let quality = best, jpeg = await write(best);
  if (jpeg.size > maxBytes) {
    jpeg = await write(least);
    if (jpeg.size > maxBytes) return { reason: `It is ${String(Math.ceil(jpeg.size / 1000))} kB even at low quality. Allow more, or a smaller --max-width.` };
    quality = least;
    for (let low = least, high = best, step = 0; step < 6; step += 1) {
      const middle = (low + high) / 2, tried = await write(middle);
      if (tried.size > maxBytes) high = middle; else { low = middle; quality = middle; jpeg = tried; }
    }
  }
  const out = new Uint8Array(await jpeg.arrayBuffer());
  let text = ''; for (let at = 0; at < out.length; at += 32768) text += String.fromCharCode(...out.subarray(at, at + 32768));
  return { height, jpeg: btoa(text), quality, width };
}, { best: BEST_QUALITY, data: bytes.toString('base64'), least: LEAST_QUALITY, maxBytes, maxWidth, type });

interface Wanted { readonly input: string; readonly out: string; readonly maxWidth: number; readonly maxBytes: number; readonly names: 'keep' | 'web' }
export function readWanted(args: readonly string[]): Wanted {
  const given = new Map<string, string>();
  for (let at = 0; at < args.length; at += 2) {
    const key = args[at]!, value = args[at + 1];
    if (!['--in', '--out', '--max-width', '--max-kb', '--names'].includes(key)) throw new Error(`${key} is no option of photos:web.`);
    if (value === undefined || value.startsWith('--')) throw new Error(`${key} needs a value.`);
    if (given.has(key)) throw new Error(`${key} is given twice.`);
    given.set(key, value);
  }
  const count = (key: string): number => {
    const value = given.get(key);
    if (value === undefined) return Infinity;
    if (!/^[1-9]\d{0,5}$/u.test(value)) throw new Error(`${key} needs a whole number above 0.`);
    return Number(value);
  };
  const input = given.get('--in'), out = given.get('--out'), names = given.get('--names') ?? 'keep';
  if (!input || !out) throw new Error('Give --in and --out.');
  if (names !== 'keep' && names !== 'web') throw new Error('--names is keep or web.');
  return { input: resolve(refuseHeldOutPath(input)), out: resolve(refuseHeldOutPath(out)), maxWidth: Math.min(count('--max-width'), 16_384), maxBytes: Math.min(count('--max-kb') * 1000, 1e9), names };
}

const TYPES: Readonly<Record<string, string>> = { '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
export async function webPhotos({ input, maxBytes, maxWidth, names, out }: Wanted, say: (line: string) => void): Promise<number> {
  const all = (await readdir(input, { withFileTypes: true })).filter((entry) => entry.isFile() && !entry.name.startsWith('.')).map(({ name }) => name).sort();
  const files = all.filter((name) => TYPES[extname(name).toLowerCase()]);
  if (files.length === 0) throw new Error(`There is no PNG, JPEG or WebP picture in ${input}.`);
  await mkdir(out, { recursive: true });
  if ((await readdir(out)).some((name) => !name.startsWith('.'))) throw new Error(`${out} is not empty. Nothing is ever written over: give a new folder.`);
  const { chromium } = await import('@playwright/test'), browser = await chromium.launch(), named = webNames(files, names);
  let held = 0;
  try {
    const page = await (await browser.newContext({ offline: true })).newPage();
    for (const file of files) {
      const bytes = await readListedPhoto(join(input, file));
      const made = bytes ? await make(page, bytes, TYPES[extname(file).toLowerCase()]!, maxWidth, maxBytes) : { reason: GONE_REASON };
      if ('reason' in made) { held += 1; say(`not made  ${file}: ${made.reason}`); continue; }
      const jpeg = Buffer.from(made.jpeg, 'base64');
      await writeWholePhoto(join(out, named.get(file)!), jpeg);
      say(`${file} -> ${named.get(file)!}  ${String(made.width)}x${String(made.height)}, ${String(Math.ceil(jpeg.length / 1000))} kB, quality ${String(Math.round(made.quality * 100))}`);
    }
  } finally { await browser.close(); }
  for (const name of all.filter((one) => !files.includes(one))) say(`left out  ${name}: no PNG, JPEG or WebP.`);
  // A phone photo that is missing among the results must not be called done.
  const unread = all.filter((name) => !files.includes(name) && isPhotoLikeFileName(name)).length;
  say(`${String(files.length - held)} of ${String(files.length + unread)} pictures are in ${out}.`);
  return held || unread ? 2 : 0;
}

const entry = process.argv[1];
if (!process.env.VITEST && entry && (resolve(entry) === fileURLToPath(import.meta.url) || /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(entry))) {
  const args = process.argv.slice(2).filter((one) => one !== '--');
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) process.stdout.write(HELP);
  else {
    try { process.exitCode = await webPhotos(readWanted(args), (line) => process.stdout.write(`${line}\n`)); }
    catch (error) { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\nSee npm run photos:web -- --help.\n`); process.exitCode = 1; }
  }
}
