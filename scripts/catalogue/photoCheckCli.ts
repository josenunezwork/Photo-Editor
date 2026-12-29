/**
 * `npm run photos:check`: says of each photo in a folder whether it goes as it is or what is wrong with it, and with
 * `--straighten` turns the crooked ones upright. Nothing is sent anywhere and no original is changed.
 */
import { copyFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { ensureSalientObjectModel } from '../marketplaceBatch/localObjectModel';
import { applyLiteRtThreadsForWorkers } from '../marketplaceBatch/liteRtNode';
import { batchInput, batchOutputRoot, missing } from './batchJournal';
import { PersistentPhotoWorker, superviseBatch } from './batchSupervisor';
import { NO_ORIGINALS, scanCatalogueFolder } from './catalogueFolderInput';
import { consistencyWorkerBytes, largestPhotoPixels, machineWorkerCount, readMachine } from './machineWorkers';
import { answerPhoto, findTwice, type PhotoAnswer } from './photoCheck';
import type { PhotoCheckWork, PhotoRead } from './photoCheckMeasure';
import { message } from './storage';

const HELP = `Which photos of a folder can go as they are, and what is wrong with the others. Runs on this computer; your originals stay as they are.

npm run photos:check -- --in photos
npm run photos:check -- --in photos --out checked --straighten

  --in DIR          The photos: JPEG, PNG, WebP, HEIC and camera RAW. Folders inside it are left out.
  --out NEW_DIR     Also write sheet.html (every photo with its answer) and answers.jsonl there.
  --at-least N      The long side a photo needs, in pixels. Default: 1000. 0: any size will do.
  --straighten      Make a folder of all photos in NEW_DIR/photos. The ones measured as crooked are turned by that angle and
                    cropped; every other file is copied byte for byte. A turned photo is saved in standard color without its
                    camera data. Where only a thing in the photo may lean, nothing is turned.
  --concurrency N   Photos at a time. Default: as many as this computer has room for, up to 6.
  -h, --help        This help.

It finds: blurred, crooked (by how many degrees), too dark, too bright, too yellow, too blue, too green, cut off, too small,
twice, not a photo (a poster, a price list, a screenshot), damaged, not read.
One line of JSON for each photo:
  {"photo":"mug.jpg","answer":"not as it is","say":"It leans 2.1 degrees to the right.","faults":[{"word":"crooked","sure":true,"degrees":2.1,"mend":"…",…}],"cannotTell":[]}
answer   goes as it is: nothing was found. not as it is: at least one fault is sure. look: it may be meant so; look at it.
mend     what to do about it, with the command where one mends it.
cannotTell   "level": no line in the photo shows whether it is straight. "cut off": no clear outline.
A lean that is meant, a soft background, a dark mood or a warm evening is no fault. What the photo shows is not judged: a
scratch, a price tag or a wrong product is for you to see.
The first run fetches the outline model that catalogue:release uses too (176 MB, once). Without it, things cut off in front of
a scene are not found.
Exit 0: every photo goes as it is. 2: some do not. 1: refused.
`;

/** Room for the largest photo on a busy computer; a worker that needs longer has stopped. */
const PHOTO_MS = 180_000, MOST_WORKERS = 6, GIB = 1024 ** 3;

const text = (value: string) => value.replace(/[&<>"']/gu, (sign) => `&#${String(sign.charCodeAt(0))};`);
interface Row extends PhotoAnswer { readonly photo: string; readonly straightened?: number; readonly file?: string }
function sheetPage(rows: readonly Row[], thumbs: ReadonlyMap<string, Uint8Array>): string {
  const cards = rows.map(({ answer, faults, photo, say, straightened }) => {
    const thumb = thumbs.get(photo), words = [...(straightened === undefined ? [] : ['straightened']), ...faults.map(({ sure, word }) => (sure ? word : `maybe ${word}`))].join(', ') || answer;
    return `<figure class="${answer === 'goes as it is' ? 'good' : answer === 'look' ? 'look' : 'wrong'}">${thumb ? `<img alt="" src="data:image/jpeg;base64,${Buffer.from(thumb).toString('base64')}">` : '<div>No picture</div>'}<figcaption><b>${text(words)}</b>${answer === 'goes as it is' && straightened === undefined ? '' : `<p>${text(say.replace('Look at this one. ', ''))}</p>`}<small>${text(photo)}</small></figcaption></figure>`;
  });
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Photos checked</title><style>body{font:15px/1.4 system-ui;margin:32px;background:#f2f2f0;color:#1c1c1c}h1{font-size:22px;margin:0 0 20px}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:14px}figure{margin:0;padding:10px;background:#fff;border-radius:8px;border-top:4px solid transparent}.wrong{border-color:#e4573d}.look{border-color:#8a8a8a}img,figure div{display:block;width:100%;height:170px;object-fit:contain;background:#ededeb}figure div{display:grid;place-items:center;color:#666}figcaption{padding-top:8px;overflow-wrap:anywhere}b,small{display:block}b::first-letter{text-transform:uppercase}.good b{font-weight:400;color:#555}p{margin:4px 0;font-size:13px}small{color:#777}</style><h1>${text(summaryOf(rows))}</h1><main>${cards.join('')}</main></html>\n`;
}
function summaryOf(rows: readonly Row[]): string {
  const count = (answer: string) => rows.filter((row) => row.answer === answer).length, straight = rows.filter((row) => row.straightened !== undefined).length;
  return `${String(rows.length)} ${rows.length === 1 ? 'photo' : 'photos'}: ${String(count('goes as it is'))} can go as they are, ${String(count('not as it is'))} cannot, ${String(count('look'))} to look at${straight ? `. ${String(straight)} straightened` : ''}`;
}

interface Wanted { readonly input: string; readonly out: string | undefined; readonly least: number; readonly straighten: boolean; readonly concurrency: number | undefined }
function readWanted(args: string[]): Wanted {
  const { values } = parseArgs({ args, strict: true, allowPositionals: false, options: { in: { type: 'string' }, out: { type: 'string' }, 'at-least': { type: 'string', default: '1000' }, straighten: { type: 'boolean', default: false }, concurrency: { type: 'string' } } });
  if (!values.in) throw new Error('Give --in, the folder with the photos.');
  if (values.straighten && !values.out) throw new Error('--straighten writes photos: give --out, a new folder for them.');
  if (!/^\d{1,5}$/u.test(values['at-least'])) throw new Error('--at-least needs a number of pixels, such as 1600.');
  if (values.concurrency !== undefined && !/^(?:[1-9]|1[0-6])$/u.test(values.concurrency)) throw new Error('--concurrency needs a whole number from 1 to 16.');
  return { input: values.in, out: values.out, least: Number(values['at-least']), straighten: values.straighten, concurrency: values.concurrency === undefined ? undefined : Number(values.concurrency) };
}

/** Copies a photo; when it left the folder meanwhile, returns the reason instead, so that the answers for all others are still given. */
const copyListed = (from: string, to: string): Promise<string | null> => copyFile(from, to).then(() => null, (error: unknown) => { if (missing(error)) return message(error); throw error; });

async function checkFolder(wanted: Wanted): Promise<number> {
  const input = await batchInput(wanted.input).catch((error: unknown) => { throw missing(error) ? new Error(`There is no folder ${wanted.input}.`) : error; }), { images, skipped } = await scanCatalogueFolder(input);
  if (images.length === 0 && !skipped.some(({ photo }) => photo)) throw new Error(NO_ORIGINALS.replace(' (or pass --recursive for subfolders)', ''));
  const out = wanted.out === undefined ? undefined : await batchOutputRoot(wanted.out, input);
  if (out) { await mkdir(out, { recursive: true }); if ((await readdir(out)).length > 0) throw new Error(`${out} is not empty. Nothing is ever written over: give a new folder.`); }
  // Fetched here and not by each worker, whose time for a photo it would use up.
  const model = images.length > 0 && await ensureSalientObjectModel().then(() => true, (error: unknown) => { process.stderr.write(`Things cut off in front of a scene are not found this time: ${message(error)}\n`); return false; });
  const count = Math.min(Math.max(1, images.length), wanted.concurrency ?? machineWorkerCount(await readMachine(), consistencyWorkerBytes(await largestPhotoPixels(images.map((photo) => join(input, photo)))) + GIB, MOST_WORKERS));
  const restoreThreads = applyLiteRtThreadsForWorkers(count), workers = Array.from({ length: count }, () => new PersistentPhotoWorker<PhotoCheckWork, PhotoRead>('photo-check', PHOTO_MS));
  try {
    const read = await superviseBatch(images, count, (photo, _, slot) => workers[slot]!.request({ source: join(input, photo), model }, photo).catch((error: unknown): PhotoRead => ({ sha256: '', unread: message(error) })));
    const twice = findTwice(images.map((photo, i) => ({ photo, ...read[i]! })).filter(({ sha256 }) => sha256)), thumbs = new Map<string, Uint8Array>();
    if (out && wanted.straighten) await mkdir(join(out, 'photos'));
    const rows = await superviseBatch(images, count, async (photo, i, slot): Promise<Row> => {
      const one = read[i]!, same = twice.get(photo), source = join(input, photo), answer = answerPhoto(one.measures ? { measures: one.measures } : { unread: one.unread ?? '' }, wanted.least, { same });
      if (one.thumb) thumbs.set(photo, one.thumb);
      if (!out || !wanted.straighten) return { photo, ...answer };
      const lean = answer.faults.find(({ sure, word }) => word === 'crooked' && sure)?.degrees;
      const turned = lean === undefined ? null : await workers[slot]!.request({ source, model, turn: -lean }, photo).catch(() => null);
      // A photo that could not be turned, or was changed meanwhile, stays as it was and keeps its answer.
      if (lean !== undefined && one.measures && turned?.made && turned.sha256 === one.sha256) {
        // A HEIC or RAW comes back as a JPEG; its whole old name stays in the new one, so it takes nobody's place.
        const file = `photos/${photo}${/^\.(?:jpe?g|jfif|png|webp)$/iu.test(extname(photo)) ? '' : '.jpg'}`;
        await writeFile(join(out, file), turned.made, { flag: 'wx' });
        thumbs.set(photo, turned.thumb!);
        return { photo, ...answerPhoto({ measures: { ...one.measures, ...turned.size } }, wanted.least, { same, turned: lean }), straightened: lean, file };
      }
      const left = await copyListed(source, join(out, 'photos', photo));
      return left ? { photo, ...answerPhoto({ unread: left }, 0) } : { photo, ...answer, file: `photos/${photo}` };
    });
    for (const { photo, source } of skipped) {
      if (!photo || source.endsWith('/')) continue;
      const copied = out !== undefined && wanted.straighten, left = copied ? await copyListed(join(input, source), join(out, 'photos', source)) : null;
      rows.push({ photo: source, ...answerPhoto({ unread: left ?? `it is a ${extname(source).slice(1).toUpperCase()} file` }, 0), ...(copied && !left ? { file: `photos/${source}` } : {}) });
    }
    const lines = rows.map((row) => `${JSON.stringify(row)}\n`).join('');
    process.stdout.write(lines);
    if (out) { await writeFile(join(out, 'answers.jsonl'), lines, { flag: 'wx' }); await writeFile(join(out, 'sheet.html'), sheetPage(rows, thumbs), { flag: 'wx' }); }
    const folders = skipped.filter(({ source }) => source.endsWith('/')).length;
    process.stderr.write(`${summaryOf(rows)}.${folders ? ` ${String(folders)} ${folders === 1 ? 'folder' : 'folders'} inside it not read.` : ''}${out ? ` See ${join(out, 'sheet.html')}` : ''}\n`);
    return rows.every(({ answer }) => answer === 'goes as it is') ? 0 : 2;
  } finally { restoreThreads(); await Promise.all(workers.map((worker) => worker.close())); }
}

const args = process.argv.slice(2).filter((one) => one !== '--');
if (args.length === 0 || args.includes('--help') || args.includes('-h')) process.stdout.write(HELP);
else {
  try { process.exitCode = await checkFolder(readWanted(args)); }
  catch (error) { process.stderr.write(`${message(error)}\nSee npm run photos:check -- --help.\n`); process.exitCode = 1; }
}
