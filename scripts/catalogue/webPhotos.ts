/**
 * A folder of pictures as JPEGs for a web page: at most so wide, at most so heavy, with names that work in a web address.
 * Uses the app's own color-managed decode, linear-light scaling, white matte and JPEG encoder.
 */
import { readdir } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePixelsToBlob } from '@/lib/export/exportEncoders';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { preloadExportResizeWasm, resizeExportPixels } from '@/lib/export/resize';
import {
  BrowserColorDecoderUnavailableError,
  decodeSourceSrgb,
  startBrowserColorDecoder,
  type BrowserColorDecoder,
} from '../marketplaceBatch/decode';
import { exitCodes } from '../run/exitCodes';
import type { BatchContinueOptions } from './batchContinue';
import { refuseHeldOutPath } from './batchJournal';
import { isPhotoLikeFileName } from './catalogueFolderInput';
import { GOES_ON_HELP, GONE_REASON, photoFolder, readListedPhoto, withFolderRun } from './folderPhotoFiles';
import { hash } from './identity';
import { message } from './storage';

export const HELP = `Photos for the web: JPEGs of a folder, small enough for a page. Runs on this computer; your originals stay as they are.

npm run photos:web -- --in photos --out web --max-width 1200 --max-kb 150 --names web

  --in DIR          PNG, JPEG or WebP pictures. Folders inside it are left out.
  --out DIR         A new or empty folder. It holds the pictures and nothing else.
  --max-width N     Wider pictures become N pixels wide and keep their shape. Smaller ones are never enlarged. Default: as they are.
  --max-kb N        Each file is lighter than N kB (1 kB is 1000 bytes), with the best quality that fits. Default: quality 90.
  --names keep|web  keep: the same names, ending in .jpg (default). web: small letters, digits and hyphens, no accents.
  -h, --help        This help.

To go on: ${GOES_ON_HELP}
Clear parts become white. Finished pictures of \`method\` and \`catalogue:release\` (0004-mug.jpg-result.png) get the name of
their photo back, so this is also the way from their PNGs to JPEGs.
Exit 0: all done. 2: some pictures could not be made, or a photo in another format (HEIC, camera RAW, TIFF) was left out, each
with its reason. 1: refused.
`;

const LETTERS: Readonly<Record<string, string>> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ł: 'l', þ: 'th' };
/** Below this a photo shows blocks; it is held instead. */
const LEAST_QUALITY = 50, BEST_QUALITY = 90;
const DAMAGED_REASON = 'The file cannot be read as a picture. It may be damaged.';
const JPEG_MAX_SIDE = 65_535;
/** Raise when a change to the pictures makes earlier ones stale. */
const WEB_PHOTOS_VERSION = 'photos-web-v2';
const ANY_WIDTH = 16_384, ANY_WEIGHT = 1e9;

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

function decodeFailureReason(reason: string): string {
  if (reason === 'too-large') return 'The picture is too large to read.';
  if (reason.startsWith('cmyk-')) return 'This CMYK picture has no color profile that can be converted here.';
  if (reason.startsWith('colour-')) return 'This picture uses a color profile that cannot be converted here.';
  if (reason.startsWith('jpeg-precision-unsupported:')) return 'This JPEG uses a bit depth that cannot be read here.';
  return DAMAGED_REASON;
}

type Made = { readonly width: number; readonly height: number; readonly quality: number; readonly jpeg: Uint8Array } | { readonly reason: string };

async function make(
  bytes: Uint8Array,
  maxWidth: number,
  maxBytes: number,
  getBrowserDecoder: () => Promise<BrowserColorDecoder>,
): Promise<Made> {
  let pixels: PixelBuffer;
  try {
    const decoded = await decodeSourceSrgb(bytes, getBrowserDecoder);
    if (!decoded.ok) return { reason: decodeFailureReason(decoded.reason) };
    pixels = { width: decoded.source.width, height: decoded.source.height, data: decoded.source.rgba };
  } catch (error) {
    if (error instanceof BrowserColorDecoderUnavailableError) {
      return { reason: 'This picture needs a local color-managed decoder that could not start. Once it starts, run this again with --fresh.' };
    }
    throw error;
  }
  const width = Math.min(pixels.width, maxWidth), height = Math.max(1, Math.round((pixels.height * width) / pixels.width));
  if (width > JPEG_MAX_SIDE || height > JPEG_MAX_SIDE) return { reason: 'The picture is too large for a JPEG.' };
  // Resize once with the app's own linear-light resampler before searching quality, so every quality try shares the pixels.
  if (width !== pixels.width || height !== pixels.height) {
    await preloadExportResizeWasm();
    pixels = resizeExportPixels(pixels, width, height);
  }
  const write = (quality: number) => encodePixelsToBlob(pixels, { format: 'jpeg', quality: quality / 100 });
  let quality = BEST_QUALITY, jpeg = await write(BEST_QUALITY);
  if (jpeg.size > maxBytes) {
    jpeg = await write(LEAST_QUALITY);
    if (jpeg.size > maxBytes) return { reason: `It is ${String(Math.ceil(jpeg.size / 1000))} kB even at low quality. Allow more, or a smaller --max-width.` };
    quality = LEAST_QUALITY;
    for (let low = LEAST_QUALITY, high = BEST_QUALITY; low + 1 < high;) {
      const middle = Math.floor((low + high) / 2), tried = await write(middle);
      if (tried.size > maxBytes) high = middle; else { low = middle; quality = middle; jpeg = tried; }
    }
  }
  return { width, height, quality, jpeg: new Uint8Array(await jpeg.arrayBuffer()) };
}

interface Wanted { readonly input: string; readonly out: string; readonly maxWidth: number; readonly maxBytes: number; readonly names: 'keep' | 'web'; readonly continuing?: BatchContinueOptions }
export function readWanted(args: readonly string[]): Wanted {
  const given = new Map<string, string>(), resume = args.includes('--resume'), fresh = args.includes('--fresh'), pairs = args.filter((one) => one !== '--resume' && one !== '--fresh');
  if (resume && fresh) throw new Error('--resume keeps finished photos and --fresh makes them again. Choose one.');
  for (let at = 0; at < pairs.length; at += 2) {
    const key = pairs[at]!, value = pairs[at + 1];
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
  return { input: resolve(refuseHeldOutPath(input)), out: resolve(refuseHeldOutPath(out)), maxWidth: Math.min(count('--max-width'), ANY_WIDTH), maxBytes: Math.min(count('--max-kb') * 1000, ANY_WEIGHT), names, continuing: { resume, fresh } };
}

const SUPPORTED = new Set(['.jpeg', '.jpg', '.png', '.webp']);
type WebPhoto = { readonly width: number; readonly height: number; readonly quality: number; readonly kB: number } | { readonly reason: string };
export async function webPhotos({ continuing, input: folder, maxBytes, maxWidth, names, out }: Wanted, say: (line: string) => void): Promise<number> {
  const input = await photoFolder(folder), entries = (await readdir(input, { withFileTypes: true })).filter((entry) => !entry.name.startsWith('.'));
  const all = entries.filter((entry) => entry.isFile()).map(({ name }) => name).sort(), folders = entries.filter((entry) => entry.isDirectory()).length;
  const files = all.filter((name) => SUPPORTED.has(extname(name).toLowerCase()));
  if (files.length === 0) throw new Error(`There is no PNG, JPEG or WebP picture in ${input}.`);
  const settings = { '--max-width': maxWidth === ANY_WIDTH ? null : maxWidth, '--max-kb': maxBytes === ANY_WEIGHT ? null : maxBytes / 1000, '--names': names };
  const held = await withFolderRun({ tool: 'photos-web', input, out, settings, continuing }, async (run) => {
    const named = webNames(files, names);
    let browser = null as Promise<BrowserColorDecoder> | null, count = 0;
    const getBrowserDecoder = () => (browser ??= startBrowserColorDecoder());
    try {
      for (const name of files) {
        const bytes = await readListedPhoto(join(input, name)), file = named.get(name)!;
        const { result, reused } = await run.make<WebPhoto>(name, bytes && hash(bytes), { version: WEB_PHOTOS_VERSION, maxWidth, maxBytes, file }, async () => {
          const made = bytes ? await make(bytes, maxWidth, maxBytes, getBrowserDecoder) : { reason: GONE_REASON };
          if ('reason' in made) return { result: made };
          return { result: { width: made.width, height: made.height, quality: made.quality, kB: Math.ceil(made.jpeg.length / 1000) }, picture: { file, bytes: made.jpeg } };
        });
        run.answered(name, reused, 'reason' in result ? result.reason : null);
        if ('reason' in result) { count += 1; say(`not made  ${name}: ${result.reason}`); }
        else say(`${name} -> ${file}  ${String(result.width)}x${String(result.height)}, ${String(result.kB)} kB, quality ${String(result.quality)}`);
      }
    } finally { if (browser) await (await browser.catch(() => null))?.close(); }
    return count;
  });
  for (const name of all.filter((one) => !files.includes(one))) say(`left out  ${name}: no PNG, JPEG or WebP.`);
  if (folders) say(`left out  ${String(folders)} ${folders === 1 ? 'folder' : 'folders'} inside it.`);
  // A phone photo that is missing among the results must not be called done.
  const unread = all.filter((name) => !files.includes(name) && isPhotoLikeFileName(name)).length;
  say(`${String(files.length - held)} of ${String(files.length + unread)} pictures are in ${out}.`);
  return held || unread ? 2 : 0;
}

const entry = process.argv[1];
if (!process.env.VITEST && entry && (resolve(entry) === fileURLToPath(import.meta.url) || /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(entry))) {
  const args = exitCodes(process.argv.slice(2)).argv.filter((one) => one !== '--');
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) process.stdout.write(HELP);
  else {
    try { process.exitCode = await webPhotos(readWanted(args), (line) => process.stdout.write(`${line}\n`)); }
    catch (error) { process.stderr.write(`${message(error)}\nSee npm run photos:web -- --help.\n`); process.exitCode = 1; }
  }
}
