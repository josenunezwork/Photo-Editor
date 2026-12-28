/**
 * The exam for `method show`: how well an AI program shows the product of the photos that a finished run holds. Run by hand.
 *   npx vite-node scripts/agent-exam/showProduct.ts -- --run <run folder> --out <folder> [--model haiku] [--only a.jpg,b.jpg] [--part 0/2] [--at-once 3] [--most-calls 400]
 *   … --people        only looks for people in the photos, once for all parts; run it first (one large model, one process)
 * It sends the photos of that run to the provider of the program, on this computer's login. Use it only on photos that may go there.
 * Every photo is one session of the command's own code; each question is a call of its own, so the last look knows nothing of the
 * work before it. The records in --out hold the answers, and beside them the pictures the program saw. A photo with a record is not asked again,
 * and one that --people has not answered for yet waits for the next start.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { doubtOf, readGesture } from '../catalogue/showProduct/command';
import { leavePhoto, openShow, photosToShow, type ShowGesture, personCheck } from '../catalogue/showProduct/session';
import { openLocalObjectModel } from '../marketplaceBatch/localObjectModel';

const option = (name: string, otherwise = ''): string => { const at = process.argv.indexOf(name); return at < 0 ? otherwise : process.argv[at + 1]!; };
const run = option('--run'), out = option('--out'), model = option('--model', 'haiku'), only = option('--only'), most = Number(option('--most-calls', '400'));
if (!run || !out) { console.error('Give --run <run folder> and --out <folder>.'); process.exit(2); }
const [part, parts] = option('--part', '0/1').split('/').map(Number) as [number, number];

const PERCENT = 'Places are percent of the width and height of THE WHOLE PHOTO, from the top left corner: [x, y], and a box is [left, top, right, bottom].';
const SYSTEM = 'You prepare photos for a shop: the product alone on white. You look closely and you are honest about what you see. Answer with one JSON object and nothing else.';
const CHOOSE = `This is a photo from a shop, with numbered frames around things a program saw in it. Decide what is for sale: one product, or a set sold together. Props, stands, tables, plants and packaging that only decorate are not the product.
Which numbered frame holds the whole product, every part of it (straps, handles, lids, cords, stems), as closely as possible? If no frame does, give a box of your own. ${PERCENT}
A product that a person wears or holds, that the edge of the photo cuts off, or a picture that is mostly words cannot be cut out: say so.
{"product": "what is for sale, in a few words", "number": 1 or null, "box": [left, top, right, bottom] or null, "cannot": null or "why it cannot be cut out"}`;
const checkDraft = (product: string, places: string, hold: string | null) => `A program cut out "${product}" from a shop photo. Left: the whole photo, what is kept is bright with a white line, what is not kept is darkened. Middle and right: the cut-out on white and on gray.${places}${hold ? ` The program warns: ${hold}` : ''}
Compare part by part: is every part of the product bright? Is anything bright that is not the product (table, shadow, wall, a prop, a hand)?
If it is right, or only a hair's breadth of the edge is off, answer {"right": true}. Else name ONE correction, the most important. ${PERCENT}
{"right": false, "add": "A" or [x, y]} for a missing part, {"right": false, "remove": "A" or [x, y]} for something that does not belong, {"right": false, "box": [left, top, right, bottom]} to find the product again, or {"right": false, "leave": "why no correction helps"}.`;
/** The two last looks, put differently. One look alone passed the same flawed picture one time and refused it the next. */
const LAST = `Above, left: a photo from a shop. Middle: the picture made from it for the shop, the product alone on white. Right: the same product on gray, where pale leftovers show. Below: the finished picture in four enlarged quarters.
Point at anything of the product that is missing: a part, a corner, a bite out of an edge, a strap, a foot, a hole that should be filled.
Point at anything left that is not the product: a piece of table, cloth, wall or shadow with a hard edge, a prop, a finger, a rim of old background.
A soft gray shadow under the product is meant to be there, and a speck or line as thin as a thread is no fault. Look along the whole edge before you answer.
{"product": "what it is", "missing": "nothing" or "what and where", "left_over": "nothing" or "what and where"}`;
const ROUND_THE_EDGE = `Above, left: a photo from a shop. Middle and right: a cut-out made from it, on white and on gray. Below: the cut-out on white in four enlarged quarters.
You are the last person who sees it before customers do. Go round the outline of the product once, clockwise, in the enlarged quarters, and compare each stretch with the photo. Is every edge as straight, round and clean as in the photo, or is it ragged, chewed, stepped or smeared somewhere? Do dark or pale lumps of the old background stick to it, or show through between its parts? Look through glass, clear plastic, handles and gaps: is the old room, dark or colored, still in there where white should shine through? Is anything cut away?
A soft gray shadow under the product, an edge that is a little soft, and a speck as thin as a thread are fine.
{"stretches": "one short sentence", "fault": null or "the worst fault and where"}`;

let calls = 0;
/** One question with one picture, without tools and without the settings of this computer. */
async function ask(picture: string, question: string): Promise<Record<string, unknown>> {
  const env = Object.fromEntries(['HOME', 'USER', 'LOGNAME', 'PATH', 'SHELL', 'TMPDIR', 'LANG', 'TERM'].flatMap(name => process.env[name] === undefined ? [] : [[name, process.env[name]]]));
  for (let tries = 0; tries < 2; tries += 1) {
    if (calls >= most) throw new Error('The number of calls is used up.');
    calls += 1;
    const said = await new Promise<string>(done => {
      const child = spawn(join(homedir(), '.local/bin/claude'), ['-p', '--model', model, '--system-prompt', SYSTEM, '--tools', '', '--strict-mcp-config', '--setting-sources', 'project,local', '--no-session-persistence',
        '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--max-turns', '1'], { cwd: mkdtempSync(join(tmpdir(), 'show-exam-')), env, stdio: ['pipe', 'pipe', 'ignore'] });
      let text = ''; const clock = setTimeout(() => child.kill(), 180_000);
      child.stdout.on('data', (piece: Buffer) => { text += piece.toString(); });
      child.on('close', () => { clearTimeout(clock); done(text); });
      child.stdin.end(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: readFileSync(picture).toString('base64') } }, { type: 'text', text: question }] } }) + '\n');
    });
    const last = said.split('\n').flatMap(line => { try { const value = JSON.parse(line) as { type?: string; result?: string }; return value.type === 'result' ? [value.result ?? ''] : []; } catch { return []; } }).at(-1) ?? '';
    const found = /\{[\s\S]*\}/u.exec(last)?.[0];
    try { if (found) return JSON.parse(found) as Record<string, unknown>; } catch { /* Asked once more. */ }
  }
  return {};
}
const text = (value: unknown) => typeof value === 'string' ? value : Array.isArray(value) ? value.join(',') : '';
/** Null where the program gave no act that the command would take. */
function gestureOf(answer: Record<string, unknown>): ShowGesture | null {
  for (const [key, flag] of [['number', '--number'], ['box', '--box'], ['add', '--add'], ['remove', '--remove']] as const) {
    const value = key === 'number' && typeof answer.number === 'number' ? String(answer.number) : text(answer[key]);
    if (value) try { return readGesture(flag, value); } catch { /* The next one. */ }
  }
  return null;
}

const finder = openLocalObjectModel({ native: { startTimeoutMs: 120_000, requestTimeoutMs: 120_000 } });
const find: NonNullable<Parameters<typeof openShow>[0]['find']> = async piece => { const { alpha } = await finder.segmentObject(piece as Parameters<typeof finder.segmentObject>[0]); const side = Math.sqrt(alpha.length); return { alpha, width: side, height: side }; };
/** One write into the run at a time. */
let writing: Promise<unknown> = Promise.resolve();
const inTurn = <T>(work: () => Promise<T>): Promise<T> => { const next = writing.then(work, work); writing = next.catch(() => undefined); return next; };
const REVIEWER = { name: model, kind: 'agent' as const };

async function sit(source: string) {
  const id = source.replace(/\W+/gu, '-'), pictures = resolve(out, 'pictures', id), started = Date.now(), steps: unknown[] = [];
  let own = 0;
  const end = async (mark: 'kept' | 'left', why: string | null) => {
    if (mark === 'left') await inTurn(() => leavePhoto(run, source, why!, REVIEWER));
    const record = { source, mark, why, calls: own, seconds: Math.round((Date.now() - started) / 1000), steps };
    writeFileSync(join(out, `${id}.json`), JSON.stringify(record, null, 1)); console.log(`${source}: ${mark}${why ? ` (${why})` : ''}, ${own} calls, ${record.seconds} s`);
  };
  const asked = async (picture: string, question: string) => { own += 1; const answer = await ask(picture, question); steps.push(answer); return answer; };
  let session: Awaited<ReturnType<typeof openShow>>;
  try { session = await openShow({ out: run, source, pictures, find, seesPerson: async photo => people[photo.source] !== false }); } catch (error) { await end('left', (error as Error).message); return; }
  try {
    const chosen = await asked(session.numbered, CHOOSE), product = text(chosen.product) || 'the product';
    if (text(chosen.cannot)) { await end('left', text(chosen.cannot)); return; }
    const first = gestureOf(chosen);
    let draft = first && await session.show(first);
    if (!draft) { await end('left', 'No product stands out in the place it named.'); return; }
    let doubt: string | null = null;
    for (let left = 2; ; left -= 1) {
      const names = draft.places.map(({ name, what }) => `${name}: ${what === 'left-out' ? 'stands in the frame and was left out (coral)' : 'the edge is not clear'}`).join('; ');
      const seen = await asked(draft.picture, checkDraft(product, `${names ? ` Doubtful places are enlarged below: ${names}.` : ''}${doubt ? ` Somebody who looked at the finished picture says: "${doubt}" Correct that, or leave it.` : ''}`, draft.wouldHold));
      if (seen.right === true && !doubt) {
        const { picture, held } = await session.finish();
        if (!picture) { await end('left', `The checks held it: ${held.join('; ')}`); return; }
        const [last, edge] = await Promise.all([asked(picture, LAST), asked(picture, ROUND_THE_EDGE)]);
        doubt = doubtOf(text(last.missing) || 'no answer', text(last.left_over) || 'no answer') ?? (text(edge.stretches) ? text(edge.fault) || null : 'The last look gave no answer.');
        if (!doubt) { await inTurn(() => session.keep(REVIEWER, 'The exam was started by the owner of this computer.')); await end('kept', null); return; }
        if (!left) { await end('left', doubt); return; }
        // The same draft once more, now with the doubt; it takes no correction away.
        left += 1; continue;
      }
      const act = seen.right === true ? null : gestureOf({ ...seen, number: null });
      if (text(seen.leave) || !act || !left) { await end('left', doubt ?? (text(seen.leave) || 'It is still not right after two corrections.')); return; }
      doubt = null;
      const next = await session.show(act).catch((error: Error) => { steps.push({ refused: error.message }); return null; });
      if (next) draft = next; else steps.push({ nothing: 'No part stands out there.' });
    }
  } catch (error) { await end('left', `It did not get to the end: ${(error as Error).message}`); } finally { await session.close(); }
}

mkdirSync(join(out, 'pictures'), { recursive: true });
const known = join(out, 'people.json'), people: Record<string, boolean> = existsSync(known) ? JSON.parse(readFileSync(known, 'utf8')) as Record<string, boolean> : {};
if (process.argv.includes('--people')) {
  const { run: opened, photos } = await photosToShow(run), check = await personCheck(opened);
  // A photo the check could not read stays open: ask again when the computer is less busy.
  for (const photo of photos) if (people[photo.source] === undefined) { const seen = await check.sees(photo); if (seen === null) console.log(`${photo.source}: not checked`); else { people[photo.source] = seen; writeFileSync(known, JSON.stringify(people)); } }
  await check.close(); finder.close(); process.exit(0);
}
if (!existsSync(known)) { console.error('Run it with --people first.'); process.exit(2); }
const { photos } = await photosToShow(run), done = new Set(readdirSync(out)), queue = photos.map(({ source }) => source).filter((source, i) => i % parts === part && people[source] !== undefined && (!only || only.split(',').includes(source)) && !done.has(`${source.replace(/\W+/gu, '-')}.json`) && !existsSync(join(out, 'pictures', source.replace(/\W+/gu, '-'))));
await Promise.all(Array.from({ length: Number(option('--at-once', '3')) }, async () => { for (let source = queue.shift(); source; source = queue.shift()) await sit(source); }));
finder.close();
console.log(JSON.stringify({ model, calls }));
