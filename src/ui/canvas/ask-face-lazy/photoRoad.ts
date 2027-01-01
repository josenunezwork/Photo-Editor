/**
 * The road for photos behind the bar: the same program and the same box, and in it the photo tools `cutOut` and `imagine`
 * (askRoad/road.ts). Here stands what the app lends it: the photos themselves, the engine, the price before a picture is paid,
 * and what somebody who looked close still doubts. programRoad.ts decides when it is taken.
 */
import { WALK_PAGE, type Finished, type Looked } from '@/lib/automation/askLook/look';
import type { AskFaceDoubt, AskFaceEvent, AskPlan } from '@/lib/automation/askFace/askFace';
import { LIGHT_PAGE } from '@/lib/automation/askLook/lightOnly';
import { CHECK_PAGE } from '@/lib/automation/askLook/checked';
import { TOLD_PAGE } from '@/lib/automation/askLook/told';
import { NoAnswer, type Box, type ChainPorts, type ModelAsk, type PaintAsk, type Pixels } from '@/lib/automation/askChain/types';
import type { DeskFiles, DeskLeft } from '@/lib/automation/askDesk/desk';
import { isOver } from '@/lib/automation/askDesk/isOver';
import { deskFor, isAsLeft, stayOf, stoodWords, type Stay } from '@/lib/automation/askDesk/stays';
import { besideFirst, type Weighed } from '@/lib/automation/askDesk/tries';
import { goesTheShortWay, hardKind, roadOrDesk } from '@/lib/automation/askDesk/whoGoes';
import { isHardWish, openStrongest, strongestFirst } from '@/lib/automation/askDesk/whoLeads';
import { openWaits } from '@/lib/automation/askDesk/waits';
import { LinesLeft } from '@/lib/automation/askDesk/linesLeft';
import { KeptShelf } from '@/lib/automation/programBox/keptShelf';
import { clearAwayAside } from '@/lib/automation/askRoad/clearAwayAside';
import { cutOut } from '@/lib/automation/askRoad/cutOut';
import { MOST_NUMBERED, type KeptFiles } from '@/lib/automation/askRoad/foundFirst';
import { imagine } from '@/lib/automation/askRoad/imagine';
import { asFinder } from '@/lib/automation/cutTool/smallFind';
import { lookAside } from '@/lib/automation/askRoad/overLookAside';
import { edgeOnce } from '@/lib/automation/askRoad/edgeOnce';
import { goingOn, newMemory, printOf, type Memory, type PassPlan, type Paying, type Step } from '@/lib/automation/askRoad/passes';
import { finishedIn, MOST_LOOKED_AT } from '@/lib/automation/askRoad/finishedIn';
import { loneIn } from '@/lib/automation/askRoad/photosOf';
import { askInLanes, eyesOf, seenAgain, takeRoad, type RoadEnd, type RoadJob } from '@/lib/automation/askRoad/road';
import { asksForItsOldPlace, leavesPlaceOpen, setAnewSaid } from '@/lib/automation/askRoad/leftOpen';
import { withoutLettering } from '@/lib/automation/askRoad/lettering';
import { tracedByHand } from '@/lib/automation/askRoad/tracedByHand';
import { stepsIn } from '@/lib/automation/askRoad/whatStands';
import { hasCanvasSizedMaskV1 } from '@/lib/automation/agent/recipe/agentRecipeDocumentBuilders';
import { isPicture, namesOf, sourcesOf } from '@/lib/automation/programBox/manyNames';
import { ProgramBoxError, type BoxStart, type Front, type ProgramBoxOutcome, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { wholeList } from '@/lib/automation/programBox/seenWords';
import { textOf } from '@/lib/automation/programBox/wordFiles';
import { oneLine } from '@/lib/automation/programBox/fileNames';
import type { ProgramBoxPort, ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';
import { photoGuide } from '@/lib/automation/program/photoGuide';
import { ASK_FRONT } from '@/lib/automation/program/askFront';
import { IN_LINES, isPatternSet, type ProgramTask } from '@/lib/automation/program/programTask';
import { WriterError, type AskWriter, type WrittenProgram } from '@/lib/automation/program/writeProgram';
import { SIGN_IN_COPY, type Pays } from '@/lib/automation/askWay/signIn';
import { gearOf, type WriterGear } from '@/lib/automation/program/writerGears';
import { engineAsk } from '@/lib/automation/generalImage/chainClient';
import { AGY_PLAN_CARD } from '@/lib/shell/agyPlan';
import { countNoun } from '@/lib/shell/copyFormat';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { readForProgram } from '@/ui/canvas/program-box-lazy/programBoxResults';
import { glanceAtFiles, glanceAtOpen, glanceWithAdded, glanceAtOutcome, jpegOf, wordsIn, type Glance } from '@/ui/canvas/program-box-lazy/programGlance';
import { unpacked } from '@/ui/canvas/program-box-lazy/packedPictures';
import type { ProgramLive } from '@/ui/canvas/program-box-lazy/programLive';

import { lacksModel } from './cutterHere';
import { DESK_MINUTES, DESK_STEPS } from './hardLimits';
import { photoAhead, thingsIn } from './foundAhead';
import { photoPorts, readOpenPhoto, restCutter, warmCutter, type PhotoToolsCan } from './photoPorts';

const { name: USUAL = '', next: { name: STRONGEST } = { name: '' } } = gearOf('claude');
const LISTED = new Intl.ListFormat('en', { type: 'conjunction', style: 'long' });
const inOneLine = (words: string): string => words.replace(/\s+/gu, ' ').trim();
/** Names a thing beside the price; the words stand in full in `withWords`. */
const shortWords = (words: string): string => { const line = inOneLine(words); return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line; };
const COPY = {
  bySignIn: 'through the engine on this Mac and with your own sign-in', byKey: 'with your API key',
  looks: (who: string, more: readonly string[], how: string) => `Before you see the result, ${who} looks at it close up, ${how}: it gets your words, what was made or said, the photos you gave once more, small, close views of the things that are cut out and of the places that changed${more.map((one) => `, and ${one}`).join('')}.`,
  reads: (who: string, more: readonly string[], how: string) => `Before you see the result, ${who} checks it, ${how}: it gets ${LISTED.format(['your words', 'the names of your files', 'what was made or said', ...more])}.`,
  steps: (who: string, pays: Pays) => ` What one program seldom gets right, such as a new color for one part or something taken away, and what the first one did not do well, ${who} does step by step: in up to ${String(DESK_STEPS)} steps and up to ${String(DESK_MINUTES)} minutes. With each it gets your words, its programs with what they printed and made, and up to 12 pictures: your photos, places in them at full size, and what is made of them. ${pays === 'key' ? 'This is paid with your key and can take all of the amount that is named here as the most, never more.' : pays !== 'plan' ? SIGN_IN_COPY.steps[pays] : `${STRONGEST} leads what is hard or unclear by your words from the first step on, such as a new color for one part, something taken away, a repair or a poster, and goes on with all else where ${USUAL} is stuck. This uses more of your plan.`} When you stop it, the best so far stays.`,
  goesOn: (who: string) => ` Your photo is still as your last wish left it, so ${who} goes on from there: it also gets what you asked for before, the program that made it, and the photo as it was without it.`,
  /** `did`: what the step before ended with, which is what is being looked at now. */
  onStep: (count: number, did: string | undefined) => `${did === 'run' ? 'Checking what came out' : did === 'look' ? 'Looking closer' : 'Working out how to do this'} · step ${String(count)}`,
  numbers: 'What stands in a single photo is looked for on this Mac first. What is found goes along, too: the small picture a second time, with a number on each thing, and their places and colors in words.', found: '(One line for each thing that this Mac finds once you have sent it: its number, place and color. When it finds nothing, this part and that picture are left out.)',
  lists: 'your lists, up to 16,000 letters', layers: 'the words in your Photoshop files',
  draws: 'If a picture has to be drawn, or an edge cannot be found on this Mac, you see the price first. Only after your yes Google gets the photo that changes, or the part of it, other photos it has to look at, and the words for the change. All of them stand beside the price.',
  drawsByPlan: 'If a picture has to be drawn, or an edge cannot be found on this Mac, you are asked first. Only after your yes Google gets the photo that changes, or the part of it, other photos it has to look at, and the words for the change, through your Antigravity sign-in and with your Antigravity plan.',
  softer: (sharp: number) => (sharp >= 0.95 ? '' : ` What is new comes back ${sharp < 0.5 ? 'much ' : ''}softer than your photo.`),
  plan: (count: number) => (count === 1 ? 'The image model draws one picture for this.' : `The image model draws ${countNoun(count, 'picture')} for this.`), planEdge: (count: number) => (count === 1 ? 'The image model has to find an edge that this Mac cannot find.' : `The image model has to find ${String(count)} edges that this Mac cannot find.`), planBoth: (count: number) => `The image model draws ${countNoun(count, 'picture')} for this, some only to find an edge that this Mac cannot find.`,
  gets: ({ at, isAgain, of, others, sharp = 1, tool, words }: Paying, isPlan: boolean) => `Google gets ${tool === 'cutOut' ? `the part of ${of} around ${shortWords(words)}` : `${at ? `a part of ${of}` : of}${others.length > 0 ? `, together with ${LISTED.format(others)}` : ''}`}${isPlan ? ', through your Antigravity sign-in' : ''}, with the words below.${isAgain ? (isPlan ? ' It was sent before, and no picture came back.' : ' It was paid before, and its picture was lost on the way.') : ''}${COPY.softer(sharp)}`,
  cuts: (words: string) => `Cutting out ${words}`, draws1: 'Drawing the change', clears: 'Filling the place from what is around it', checks: 'Looking at it close up', drew: 'An image model drew what is new in it.',
  hidden: 'Your own layers are still there, hidden under the new one.', asFile: 'It has another size than your photo, and a mask in your photo is made for the old one. So it is a new file, and your photo stays as it is.', same: 'Nothing is changed in this picture: it is the same as the one you gave.', sameKind: 'Only the kind of file is new. The picture itself is the same as the one you gave.',
  nobody: 'Nobody could look at this one close up. Please look yourself.', rest: (names: readonly string[]) => `Nobody has looked at ${namesOf(names, 5)} close up. Please look yourself.`, layer: 'Ask',
} as const;

const [photoTools = ''] = Object.values(import.meta.glob<string>('/src/lib/automation/programBox/kit/PHOTO.md', { eager: true, query: '?raw', import: 'default' }));
/** The commands with the photo tools, as they were measured (runRoad.ts). */
export const photoPage = (page: string, canPaint: boolean): string => photoGuide(page, photoTools, canPaint);

/** Whether what is hard goes to the desk: beside a mark nothing may change, and there nobody is told where it lies. */
const hasDesk = ({ asks, look }: { readonly asks?: number; readonly look: Pick<Glance, 'isMarked'> }): boolean => asks !== undefined && look.isMarked !== true;
/** The text that a wish begins with at the desk; null when it begins with one program. */
export async function deskTextOf(way: PhotoWay, page: string, stay: Stay | null = null): Promise<(task: ProgramTask, wish: string) => string | null> {
  if (!hasDesk(way)) return () => null;
  const { hardText } = await import('./hardRoad');
  return (task, wish) => (stay && !goesTheShortWay(wish) ? hardText(photoPage(page, true), way.canPaint, { ...task, words: wish }, stoodWords(stay)) : hardKind(withoutLettering(wish)) ? hardText(photoPage(page, true), way.canPaint, task) : null);
}

/** The most photos of one wish: each is a picture of its own beside the text, so that places can be read off it. */
export const MOST_PHOTOS = 8;
/** `flat`: the name of the open photo as a file; null over files. */
export interface PhotoWay { readonly canPaint: boolean; /** Questions the engine takes at once; it says so only while it is on. */ readonly asks?: number; /** Pictures go through the person's own Antigravity. */ readonly by?: PhotoToolsCan['by']; readonly look: Glance; readonly flat: string | null; /** An image they added beside the open photo. */ readonly beside?: File }
const flatName = (name: string): string => { const line = oneLine(name).replaceAll('/', '-'); return /\.(?:png|jpe?g|webp|tiff?)$/iu.test(line) ? line : `${line.replace(/\.\w+$/u, '') || 'photo'}.png`; };

/** Null: too many photos, or none, or a layered file that a list fills, whose many files the desk could not hand over; then the wish goes the plain way. */
export async function photoWay(files: readonly File[] | null, document: Document | null, canPaint: boolean, port: ProgramBoxPort, signal: AbortSignal, by?: PhotoToolsCan['by'], asks?: number, added: File | null = null): Promise<PhotoWay | null> {
  const paints = { canPaint, ...(canPaint && by ? { by } : {}), ...(asks === undefined ? {} : { asks }) };
  if (files && isPatternSet(files.map(({ name }) => name))) return null;
  if (files) { const count = files.filter(({ name }) => isPicture(name)).length; return count > 0 && count <= MOST_PHOTOS ? { ...paints, flat: null, look: await glanceAtFiles(files, port, signal, true, ASK_FRONT) } : null; }
  if (!document) return null;
  const flat = flatName(document.name), look = await glanceAtOpen(document, { name: flat, front: ASK_FRONT });
  if (!added) return look.open ? { ...paints, flat, look } : null;
  // Two of one name would be one file for the program.
  const line = oneLine(added.name).replaceAll('/', '-'), beside = new File([added], line === flat ? `added-${line}` : line, { type: added.type }), both = look.open ? await glanceWithAdded(look, beside, port, signal, ASK_FRONT) : null;
  return both && { ...paints, flat, look: both, beside };
}
const isList = ({ name }: File): boolean => /\.(?:csv|txt)$/iu.test(name);
/** Who looks close: the engine on this Mac asks nobody else (chainService.ts), whoever writes the program. */
export const LOOKER = 'Claude';
export { beginAhead } from './foundAhead';
/** For the bar, which may not import it itself: the photo tools would be loaded with it, and the two would wait for each other. */
export { MOST_EDGE } from '@/lib/automation/askChain/shown';
/** Whether what is found in the photo goes to its writer with numbers (askRoad/foundFirst.ts). */
const mayNumber = (files: readonly File[] | null): boolean => IN_LINES && (files === null || (files.length <= MOST_NUMBERED && files.every(({ name }) => isPicture(name))));
/** The first question as it is shown before anything is looked for. */
export const withNumbersTold = (task: ProgramTask, files: readonly File[] | null): ProgramTask => (task.pictures > 0 && mayNumber(files) ? { ...task, pictures: task.pictures + 1, found: COPY.found } : task);
/** With what the box is told when the wish may leave size and place open. The person's own words alone: what is told around them for the eyes speaks of light and size, too. */
export function withPlaceLeft(task: ProgramTask, { beside, look: { isMarked } }: Pick<PhotoWay, 'beside' | 'look'>, files: readonly File[] | null): ProgramTask {
  const isOne = files === null ? !beside : files.length === 1 && isPicture(files[0]!.name), leftOpen = isOne && !isMarked ? leavesPlaceOpen([task.words, ...(task.answers ?? []).map(({ said }) => said)].join('\n')) : null;
  return leftOpen ? { ...task, leftOpen } : task;
}
/** What leaves beside the program's own turns, in words. `hasPictures`: no picture is there to be looked at where only lists were given. */
export const photoSends = (way: PhotoWay | null, files: readonly File[] | null, hasPictures = true, /** Whether what is hard may be done in steps. */ hasSteps = false, pays: Pays = 'unknown', /** It begins where the wish before it ended. */ goesOn = false): string => [`${COPY[hasPictures ? 'looks' : 'reads'](LOOKER, [...(files?.some(isList) ? [COPY.lists] : []), ...(files?.some(({ name }) => /\.ps[db]$/iu.test(name)) ? [COPY.layers] : [])], pays === 'key' ? COPY.byKey : COPY.bySignIn)}${way?.asks !== undefined && hasPictures && hasSteps ? COPY.steps(LOOKER, pays) : ''}${goesOn ? COPY.goesOn(LOOKER) : ''}`, ...(way && hasPictures && mayNumber(files) ? [COPY.numbers] : []), ...(way?.canPaint ? [way.by ? COPY.drawsByPlan : COPY.draws] : [])].join('\n');

/** Each photo is decoded once while there is room: a program runs several times. One that could not be read is read again. */
const HELD_BYTES = 512 * 1024 * 1024;
function held(read: (name: string) => Promise<Pixels | null>): (name: string) => Promise<Pixels | null> {
  const all = new Map<string, Pixels>();
  let room = HELD_BYTES;
  return async (name) => {
    const known = all.get(name);
    if (known) return known;
    const photo = await read(name), bytes = photo?.data.byteLength ?? 0;
    if (photo && bytes <= room) { room -= bytes; all.set(name, photo); }
    return photo;
  };
}

type Layer = Extract<ProgramBoxResult, { readonly kind: 'layer' }>;
type Picture = Extract<ProgramBoxResult, { readonly kind: 'picture' }>;
const isSamePicture = ({ bytes, height, width }: Picture, was: Pixels): boolean => {
  if (width !== was.width || height !== was.height || bytes.byteLength !== was.data.byteLength) return false;
  const now = new Uint32Array(bytes.byteOffset % 4 ? bytes.slice().buffer : bytes.buffer, bytes.byteOffset % 4 ? 0 : bytes.byteOffset, width * height), before = new Uint32Array(was.data.buffer, was.data.byteOffset, now.length);
  return now.every((one, p) => one === before[p]);
};
/** Only what is not as it was, on clear ground: the rest is the photo itself, still there below. Null when the picture is clearer somewhere than the photo: then it cannot lie on it like that. */
function onlyNew(bytes: Uint8Array, { data }: Pixels): Uint8Array | null {
  const out = bytes.slice(), now = new Uint32Array(out.buffer), was = new Uint32Array(data.buffer, data.byteOffset, now.length);
  for (let p = 0; p < now.length; p += 1) { if (now[p] === was[p]) now[p] = 0; else if (out[p * 4 + 3] !== 255) return null; }
  return out;
}
/** The one finished picture of the open photo lies on it as a layer, and in another size the canvas takes that size. Several are new files. */
interface Laid extends Omit<PhotoEnd, 'program' | 'outcome' | 'doubts' | 'notes' | 'ran'> { readonly results: readonly ProgramBoxResult[]; /** The picture that lies there in the photo's own size. */ readonly lies: string | null; readonly note?: string }
function overOpen(results: readonly ProgramBoxResult[], flat: string, own: Pixels, document: Document): Laid {
  const hasLayers = results.some(({ kind }) => kind === 'layer'), pictures = results.filter((one): one is Picture => one.kind === 'picture'), [one] = pictures;
  if (hasLayers || pictures.length !== 1 || !one || one.packed) return { results, frame: null, hidesPhoto: false, isSame: false, picture: null, lies: hasLayers ? flat : null };
  if (isSamePicture(one, own)) { const others = results.filter((other) => other !== one); return { results: others, frame: null, hidesPhoto: false, isSame: others.length === 0, picture: null, lies: null }; }
  const isSame = one.width === own.width && one.height === own.height;
  // On another canvas such a mask would lie wrong, and the draft would refuse what is paid already.
  if (!isSame && hasCanvasSizedMaskV1(document)) return { results, frame: null, hidesPhoto: false, isSame: false, picture: null, lies: null, note: COPY.asFile };
  const over = isSame ? onlyNew(one.bytes, own) : null;
  const layer: Layer = { kind: 'layer', name: COPY.layer, left: 0, top: 0, width: one.width, height: one.height, opacity: 1, blendMode: 'normal', bytes: over ?? one.bytes };
  return { results: results.map((other) => (other === one ? layer : other)), frame: isSame ? null : { width: one.width, height: one.height }, hidesPhoto: !over, isSame: false, picture: one, lies: isSame ? one.name : null, ...(!over && document.layers.filter(({ visible }) => visible).length > 1 ? { note: COPY.hidden } : {}) };
}

/** New layers as the picture they make on the open photo. One that mixes in another way than plainly is left to the small look, which knows how. */
function together(outcome: ProgramBoxOutcome, flat: string, photo: Pixels): ProgramBoxOutcome {
  const layers = outcome.results.filter((one): one is Layer => one.kind === 'layer');
  if (layers.length === 0 || layers.some(({ blendMode, packed }) => blendMode !== 'normal' || packed)) return outcome;
  const { height, width } = photo, data = photo.data.slice(), laid: Box[] = [];
  for (const { bytes, height: high, left, opacity, top, width: wide } of layers) {
    laid.push({ left, top, right: left + wide, bottom: top + high });
    for (let y = Math.max(0, -top); y < high && y + top < height; y += 1) for (let x = Math.max(0, -left); x < wide && x + left < width; x += 1) {
      const from = (y * wide + x) * 4, to = ((y + top) * width + x + left) * 4, over = bytes[from + 3]! / 255 * opacity;
      if (over === 0) continue;
      const under = data[to + 3]! / 255 * (1 - over), all = over + under;
      for (let channel = 0; channel < 3; channel += 1) data[to + channel] = (bytes[from + channel]! * over + data[to + channel]! * under) / all;
      data[to + 3] = all * 255;
    }
  }
  return { ...outcome, results: [...outcome.results.filter(({ kind }) => kind !== 'layer'), { kind: 'picture', name: flat, width, height, quality: null, bytes: new Uint8Array(data.buffer), laid }] };
}

/** A drawing of the open photo as a file. One on the person's own plan cost no money. */
const drawnFile = (steps: readonly Step[], flat: string, isPlan: boolean): Picture | null => {
  const drawn = steps.flatMap(({ made, usd }) => ((usd > 0 || isPlan) && made && 'picture' in made ? [made.picture] : [])).at(-1);
  return drawn ? { kind: 'picture', name: newName(flat), width: drawn.width, height: drawn.height, quality: null, bytes: new Uint8Array(drawn.data.buffer, drawn.data.byteOffset, drawn.data.byteLength) } : null;
};
const newName = (flat: string): string => flat.replace(/\.\w+$/u, '-new.png');
/** New layers with a paid drawing in them, as one picture: their photo may be gone before they can lie on it. Where they mix in another way, the drawing itself. */
function paidPicture(outcome: ProgramBoxOutcome, steps: readonly Step[], flat: string, photo: Pixels, isPlan: boolean): Picture | null {
  if (!steps.some(({ tool, usd }) => usd > 0 || (isPlan && tool === 'imagine')) || !outcome.results.some(({ kind }) => kind === 'layer')) return null;
  const whole = together(outcome, flat, photo).results.at(-1);
  return whole?.kind === 'picture' && whole.laid ? { kind: 'picture', name: newName(flat), width: whole.width, height: whole.height, quality: null, bytes: whole.bytes } : drawnFile(steps, flat, isPlan);
}

const bitmap = ({ data, height, width }: Pixels) => (): Promise<ImageBitmap> => createImageBitmap(new ImageData(new Uint8ClampedArray(data), width, height));
/** Whether anybody looked at a finished picture: a remark on a given photo that has none is no look. */
const isLooked = (looks: readonly Looked[], given: readonly string[]): boolean => looks.some(({ name }) => name !== '' && !given.includes(name));
const placeOn = (name: string, { bottom, left, right, top }: Box, results: readonly ProgramBoxResult[]): Pick<AskFaceDoubt, 'on'> => { const one = results.find((made): made is Picture => made.kind === 'picture' && made.name === name); return one ? { on: { box: { left, top, width: right - left, height: bottom - top }, width: one.width, height: one.height } } : {}; };
/** In words alone. Where they name one photo of several and no other, it is a doubt about that one, and holds it back. */
export const saysOf = (names: readonly string[]) => (why: string): AskFaceDoubt => {
  let rest = why;
  // The longest first: “11.jpg” is not “1.jpg”.
  const about = names.filter(isPicture).sort((one, other) => other.length - one.length).filter((name) => { const is = rest.includes(name); rest = rest.replaceAll(name, '\n'); return is; });
  return about.length === 1 ? { name: about[0]!, why } : { why };
};
/** Each under the name of the photo it was made of. `lies`: the picture that lies on the open photo as it is, so a place in it is a place there. */
function doubtsOf(looks: readonly Looked[], results: readonly ProgramBoxResult[], given: readonly string[], made: readonly string[], lies: string | null): AskFaceDoubt[] {
  const from = sourcesOf(results, given), all = looks.flatMap(({ doubts, name }): AskFaceDoubt[] => (doubts === null ? [{ name: from(name) ?? name, why: COPY.nobody }] : doubts.map(({ place, why }) => ({
    name: from(name) ?? name, why, ...(place ? { picture: bitmap(place.now), ...(place.before ? { before: bitmap(place.before) } : {}), ...(name === lies ? { box: { left: place.box.left, top: place.box.top, width: place.box.right - place.box.left, height: place.box.bottom - place.box.top } } : lies === null ? placeOn(name, place.box, results) : {}) } : {}),
  }))));
  // A photo of which nothing was made has a doubt, too, and is no picture that somebody looked at.
  const seen = new Set(looks.map(({ name }) => name)), unseen = isLooked(looks, given) ? made.filter((name) => !seen.has(name)) : [];
  return unseen.length > 0 ? [...all, { why: COPY.rest(unseen) }] : all;
}

function planWords({ aboutUsd, mostUsd, pictures }: PassPlan, isPlan: boolean): AskPlan {
  const edges = pictures.filter(({ tool }) => tool === 'cutOut').length;
  const words = edges === 0 ? COPY.plan(pictures.length) : edges === pictures.length ? COPY.planEdge(edges) : COPY.planBoth(pictures.length);
  return { aboutUsd, mostUsd, words: isPlan ? words.replace(/\.$/u, ', with your Antigravity plan.') : words, gets: [...pictures.map((one) => COPY.gets(one, isPlan)), ...(isPlan ? [AGY_PLAN_CARD] : [])].join('\n'), withWords: pictures.map(({ of, words: said }) => `${pictures.length > 1 ? `${of}: ` : ''}“${inOneLine(said)}”`) };
}

/** A wish that begins where the one before it ended: only the new words, and what they were asked about them. */
export interface GoesOn { readonly stay: Stay; readonly words: string; readonly answers: NonNullable<ProgramTask['answers']>; /** The photo in front is that picture already. Else it lies on it as a draft that waits for Keep. */ readonly isKept: boolean }

/** What is known from sentence to sentence of one wish: what was drawn and cut out, and what that cost. */
export interface PhotoDesk { memory: Memory | null; /** What the programs of front 4 keep for each other. */ shelf?: KeptShelf; readonly photo: (name: string) => Promise<Pixels | null> }
/** `signal`: until the bar is closed. */
export const photoDesk = (files: readonly File[] | null, document: Document | null, signal: AbortSignal, beside: File | null = null, /** Waits until the open photo is in front. */ inFront: () => Promise<void> = () => Promise.resolve()): PhotoDesk => {
  signal.addEventListener('abort', restCutter, { once: true });
  return {
    memory: null,
    photo: held(async (name) => {
      if (!files && name !== beside?.name) {
        if (!document) return null;
        await inFront();
        // The person may turn away while it is read.
        return await photoAhead(document) ?? await readOpenPhoto(document, signal) ?? (useEditorStore.getState().document === document ? null : inFront().then(() => readOpenPhoto(document, signal)));
      }
      const file = name === beside?.name ? beside : files?.find((one) => one.name === name), given = file && isPicture(name) ? await readForProgram(file) : null;
      return given && 'data' in given ? { width: given.width, height: given.height, data: new Uint8ClampedArray(given.data) } : null;
    }),
  };
};

const listsIn = async (files: readonly File[]): Promise<string> => (await Promise.all(files.filter(isList).map(async (file) => `${file.name}:\n${wholeList(textOf(file.name, new Uint8Array(await file.arrayBuffer())) ?? '(It holds no plain words, so nothing of it is told here.)')}`))).join('\n');
/** Whoever looks cannot be shown a layered file, so its own flaws would be taken for faults of the work. */
const layeredIn = (names: readonly string[]): string => { const layered = names.filter((name) => /\.ps[db]$/iu.test(name)); return layered.length ? `${namesOf(layered)}: a layered file they gave, which is not shown to you. The finished picture is made of its layers. Specks, creases and rough edges on a thing in it were there before: they are no fault of this work, unless they asked to have them mended.` : ''; };
const jpegFrom = ({ data, height, width }: Pixels): Promise<Uint8Array<ArrayBuffer>> => jpegOf({ width, height, bytes: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) });
const isLook = ({ page }: Pick<ModelAsk, 'page'>): boolean => page === WALK_PAGE || page === LIGHT_PAGE || page === TOLD_PAGE || page === CHECK_PAGE;

/** The second look at what a program made of files without the photo tools. Only the photos a finished picture may come from are read for it. */
export async function lookOverFiles({ ask, asks, desk, looks: eyes = engineAsk, files, first, live, page, pictures, port, run, send, signal, task, wish }: Pick<PhotoJob, 'ask' | 'desk' | 'looks' | 'live' | 'page' | 'port' | 'send' | 'signal' | 'task' | 'wish'> & { /** Questions under way at once, where that is known. */ readonly asks: number | undefined; readonly files: readonly File[]; readonly first: WrittenProgram; readonly pictures: Glance['pictures']; readonly run: (program: string) => Promise<ProgramBoxOutcome> }): Promise<Pick<PhotoEnd, 'doubts' | 'notes' | 'outcome' | 'program'> & { /** Of how many of the pictures somebody had a look: it can fail. */ readonly seen: 'all' | 'some' | 'none' }> {
  const names = files.map(({ name }) => name), photos = names.filter(isPicture), lists = [await listsIn(files), layeredIn(names)].filter(Boolean).join('\n\n'), engine = askInLanes(eyes, asks), told: typeof engine = (one, stop) => { if (isLook(one)) send({ kind: 'checking', words: COPY.checks }); return engine(one, stop); }, step = (one: Parameters<ProgramLive['step']>[0]): void => { if (!signal.aborted) live.step(one); };
  const { doubts, looks, notes = [], outcome, program, unseen } = await seenAgain({
    files: names, first, lists, page, photo: desk.photo, pictures, signal, task, wish, run, onStage: step, jpeg: jpegFrom,
    ask: eyesOf(told, signal), decide: eyesOf(told, signal, 'large'), wordsIn: () => wordsIn(files, port, signal),
    write: (prompt, shown, who) => ask(prompt, shown, signal, who), glance: (made) => glanceAtOutcome(made, null, files, port, signal),
    finished: async ({ results }) => {
      const from = sourcesOf(results, names), made: Finished[] = [];
      for (const one of results.filter(({ kind }) => kind === 'picture').slice(0, MOST_LOOKED_AT) as Picture[]) {
        const file = one.packed ? await unpacked(one.packed.file) : null, plain = file && 'data' in file ? { ...one, packed: undefined, bytes: file.data, width: file.width, height: file.height } : one, source = from(one.name);
        made.push(...await finishedIn({ answer: null, printed: '', results: [plain] }, source ? [source] : photos.slice(0, MOST_PHOTOS), desk.photo, lists));
      }
      return made;
    },
  });
  return { program, outcome, notes, seen: unseen.length === 0 ? 'all' : unseen.length < Math.max(outcome.results.length, 1) ? 'some' : 'none', doubts: [...doubtsOf([...looks, ...loneIn(wish, names, outcome, looks, doubts)], outcome.results, names, [], null), ...doubts.map(saysOf(names))] };
}

export interface PhotoJob {
  /** Who looks close; without it the engine asks. */
  readonly looks?: ChainPorts['ask'];
  /** With the key: what is left of the most that the card named, asked when the desk begins. */
  readonly leftUsd?: () => number;
  readonly way: PhotoWay;
  readonly goesOn?: GoesOn | null;
  readonly desk: PhotoDesk;
  /** Null over files. */
  readonly document: Document | null;
  /** What stands so far, for whoever stops now. */
  /** `isHandedIn`: whoever made it calls it done, and only the last look at it is still going on. */
  readonly onStands: (end: () => Promise<PhotoEnd>, isHandedIn?: boolean) => void;
  /** From here on the desk works on it, not one program after another. */
  readonly onDesk?: () => void;
  /** What they said, all of it. */
  readonly wish: string;
  readonly task: ProgramTask;
  readonly page: string;
  /** The front that `page` is written for; without a word 3. */
  readonly front?: Front;
  readonly files: readonly File[] | null;
  /** One photo of a set is made again: its size and place are those of the set, whatever the words leave open. */
  readonly isOneOfSet?: boolean;
  readonly look: WriterGear['look'];
  readonly port: ProgramBoxPort;
  readonly ask: AskWriter;
  /** `ask` has a stronger model behind it (writeProgram.ts, nextOf), which writes what is hard. */
  readonly hasNext?: boolean;
  /** A Claude plan pays for the questions of the engine, and the app knows it. */
  readonly isPlan?: boolean;
  /** `front`: the one of the guide that the program was written from, as whoever handed that guide on says it. */
  readonly run: (program: string, tools: ProgramBoxTools, kept?: KeptFiles & Partial<Pick<DeskFiles, 'onResult'>>, front?: Front, leftOpen?: BoxStart['leftOpen']) => Promise<ProgramBoxOutcome>;
  /** The project whose photos these are: what it has of a brand goes into the box under front 4. */
  readonly project?: string | null;
  /** What this run has read so far. */
  readonly read: () => readonly string[];
  /** Throws once the photo is not the one any more that the person sent. */
  readonly checkStillOpen: () => void;
  readonly live: ProgramLive;
  readonly send: (event: AskFaceEvent) => void;
  /** Before a cut-out, a picture or a look: what this Mac lacks for it is offered first. False: the person goes on without it. */
  readonly ready: (what: 'cut' | 'draw' | 'look') => Promise<boolean>;
  /** Waits for the press under the price. */
  readonly agree: (plan: AskPlan) => Promise<boolean>;
  readonly signal: AbortSignal;
}
export interface PhotoEnd { readonly program: string; readonly outcome: ProgramBoxOutcome; readonly doubts: readonly AskFaceDoubt[]; /** For the person, beside what the program says. */ readonly notes: readonly string[]; /** Another size for the canvas. */ readonly frame: { readonly width: number; readonly height: number } | null; /** The new layer holds all there is to be seen. */ readonly hidesPhoto: boolean; /** Nothing at all is changed on the open photo, whatever the program says. */ readonly isSame: boolean; /** The whole picture that the new layer was made of: a file, for when the layer cannot lie there. */ readonly picture: ProgramBoxResult | null; /** The desk broke off, and nobody has looked at this state. */ readonly isUnfinished?: true; /** Nobody looked at the picture as it is now, or not at all of it. */ readonly isUnseen?: boolean; /** What the program gave back, before it was laid: two ends with the same one are the same picture. */ readonly ran: ProgramBoxOutcome; /** What stands on the desk with it, for the next wish about it. */ readonly stay?: Stay }

export async function takePhotoRoad({ goesOn = null, agree: agreed, ask, looks: eyes, leftUsd, checkStillOpen, desk, document, files, front: guideFront, hasNext = false, isOneOfSet = false, isPlan: isClaudePlan = false, live, look, onDesk, onStands, page, port, project = null, read, ready: isReady, run: runsIt, send, signal, task: told, way, wish }: PhotoJob): Promise<PhotoEnd> {
  const { asks, beside, by, canPaint, flat, look: { isMarked, open, pictures } } = way, task = isOneOfSet ? told : withPlaceLeft(told, way, files), { leftOpen } = task;
  const names = flat === null ? files!.map(({ name }) => name) : [flat, ...(beside ? [beside.name] : [])], own = flat === null ? null : await desk.photo(flat), isPlan = by !== undefined, ports = await photoPorts(canPaint, by, asks, eyes), memory = desk.memory ? goingOn(desk.memory) : newMemory();
  warmCutter(signal);
  const runs: typeof runsIt = (text, tools, kept, front) => runsIt(text, tools, kept, front, leftOpen);
  const lists = await listsIn(files ?? []), before = new Set(memory.steps.values());
  /** Said when the usual model does what the strongest should have done. */
  const wentOn: string[] = [], strongest = openStrongest((words) => { wentOn.push(words); send({ kind: 'saying', words }); }), write: RoadJob['write'] = (prompt, shown, who, stop) => ask(prompt, shown, stop, who);
  if (flat !== null && !own) throw new ProgramBoxError('input');
  /** The steps of the photo tools that a result was made with. */
  const madeWith = new WeakMap<ProgramBoxOutcome, readonly Step[]>();
  const endOf = async ({ doubts, gone = new Set(), looks, notes, outcome, program, used }: Pick<RoadEnd, 'doubts' | 'gone' | 'looks' | 'notes' | 'outcome' | 'program' | 'used'>): Promise<PhotoEnd> => {
    const { answer, printed, results } = outcome, laid: Laid = document && flat !== null && own ? overOpen(results, flat, own, document) : { results, frame: null, hidesPhoto: false, isSame: false, picture: null, lies: null }, steps = used ?? madeWith.get(outcome) ?? [];
    // On a canvas of another size, or with the photo out of sight, the place that was lit is somewhere else.
    if (laid.frame !== null || laid.hidesPhoto) send({ kind: 'touching', places: [] });
    const made = [...results.flatMap(({ kind, name }) => (kind === 'picture' ? [name] : [])), ...(flat !== null && results.some(({ kind }) => kind === 'layer') ? [flat] : [])], from = sourcesOf(results, names), same: AskFaceDoubt[] = [];
    if (flat === null) for (const one of results) {
      const source = one.kind === 'picture' && !one.packed ? from(one.name) : null, was = source ? await desk.photo(source) : null;
      if (source && was && isSamePicture(one as Picture, was)) same.push({ name: source, why: /[^.]*$/u.exec(source)![0].toLowerCase() === /[^.]*$/u.exec(one.name)![0].toLowerCase() ? COPY.same : COPY.sameKind });
    }
    const anewSaid = setAnewSaid(results), edges = edgeOnce(results.length > 0 ? tracedByHand(wish, program, steps, { steps: new Map(stepsIn([...memory.steps.values()], names, gone).map((step) => [step.key, step])) }, before) : null, steps, looks, (picture, file) => names.length === 1 || from(picture) === file, laid.lies);
    return {
      ...stayWith(outcome, program), program, ran: outcome, outcome: { answer, printed, results: laid.results }, frame: laid.frame, hidesPhoto: laid.hidesPhoto, isSame: laid.isSame, picture: laid.picture ?? (own && flat !== null ? paidPicture(outcome, steps, flat, own, isPlan) : null), notes: [...wentOn, ...(steps.some(({ state, tool }) => tool === 'imagine' && state === 'done') ? [COPY.drew] : []), ...(anewSaid ? [anewSaid] : []), ...(laid.note ? [laid.note] : []), ...(notes ?? [])], isUnseen: notes ? notes.length > 0 : !looks.some(({ doubts: of, name }) => of !== null && results.some(one => one.name === name)),
      doubts: [...same, ...(edges.byHand ? [{ why: edges.byHand }] : []), ...doubtsOf(looks, results, names, notes ? [] : made, laid.lies), ...(!notes && steps.length > 0 && !isLooked(looks, names) && results.length > 0 ? [{ why: COPY.nobody }] : []), ...[...edges.steps, ...doubts].map(flat === null ? saysOf(names) : (why) => ({ why }))],
    };
  };
  /** Of one finished picture that a desk made of the open photo. */
  const stayWith = (outcome: ProgramBoxOutcome, program: string): { readonly stay?: Stay } => {
    const at = leftWith.get(outcome), pictures = outcome.results.filter((one): one is Picture => one.kind === 'picture'), [one] = pictures, before = at?.on && !at.on.isKept ? at.on.stay.stands : own;
    if (!at || !before || !one || pictures.length > 1 || one.packed || outcome.results.length > 1 || outcome.answer?.did !== 'done') return {};
    return { stay: stayOf({ before, stands: { width: one.width, height: one.height, data: new Uint8ClampedArray(one.bytes.buffer as ArrayBuffer, one.bytes.byteOffset, one.bytes.byteLength) }, left: at.left(), done: [...at.on?.stay.done ?? [], { words: at.on ? at.on.words : wish, program: program.split('\n\n// ---\n\n').at(-1) ?? '' }] }) };
  };
  /** Of front 4 alone: the table of these photos, measured once a program speaks of them together, and what their project lends. */
  const lent = guideFront === 4 ? await (await import('./lentHere')).lentTo(project) : null, run: typeof runs = guideFront === 4 && names.length > 1 ? await tabled() : runs;
  async function tabled(): Promise<typeof runs> {
    const [{ factsTable }, { withTable }] = await Promise.all([import('@/lib/automation/askSet/factsTable'), import('@/lib/automation/askSet/setTable')]), load = (name: string): Promise<Pixels | null> => (isPicture(name) ? desk.photo(name) : Promise.resolve(null));
    return withTable(runs, factsTable({
      load, print: async (name) => { const photo = await load(name); if (!photo) throw new Error(name); return printOf(photo); }, cutter: 'here', kept: { get: () => Promise.resolve(null), put: () => Promise.resolve() },
      // No reason to offer a download: a photo whose thing nobody can find here has a row without it.
      find: async (photo) => { const { hasSpare, model } = await lacksModel(); return model && !hasSpare ? null : ports.cutout(photo, signal).catch((error: unknown) => { if (error instanceof NoAnswer) return null; throw error; }); },
    }), names);
  }
  desk.memory = memory;
  // The same name was another picture for the sentence before.
  memory.prints.clear();
  /** Before each question that goes out: nothing of a photo that has changed, and nothing of it is paid. It stays the error it is, for whoever ends the work has to know it (askDesk/isOver.ts). */
  const leaves = (): void => { try { checkStillOpen(); } catch (error) { throw Object.assign(error as Error, { usd: 0 }); } };
  /** Drawn for this sentence, and in no result yet. */
  let fresh: Step[] = [];
  const onStep = (step: Step): void => {
    const { at, state, tool, words } = step;
    if (state === 'done') fresh.push(step);
    if (state !== 'doing') return;
    send({ kind: 'saying', words: tool === 'cutOut' ? COPY.cuts(words) : tool === 'clear' ? COPY.clears : COPY.draws1 });
    if (at && flat !== null) send({ kind: 'touching', places: [{ name: words, box: { left: at.left, top: at.top, width: at.right - at.left, height: at.bottom - at.top } }] });
  };
  /** The person reads a price or an offer meanwhile: nobody works. */
  const waits = openWaits(), ready = waits.during(isReady), agree = waits.during(agreed);
  const cutterReady = async (): Promise<void> => { if (!await ready('cut')) throw new NoAnswer('The cut-out model is not on this Mac.'); };
  const job: RoadJob = {
    wish, files: names, lists, page: photoPage(page, canPaint), photo: desk.photo, memory, cutOut, clear: clearAwayAside(), eyes: lookAside(), imagine, signal, look, pictures, task,
    ...(guideFront ? { front: guideFront } : {}), ...(guideFront === 4 ? { shelf: desk.shelf ??= new KeptShelf(new LinesLeft()) } : {}), ...(lent ? { recipes: lent } : {}),
    jpeg: jpegFrom,
    // Money that is gone is told, also when its picture comes after Stop.
    agree: async (plan) => {
      if (!await ready('draw') || !await agree(planWords(plan, isPlan))) return false;
      // The last thing said may be about the engine.
      const [{ tool, words } = { tool: 'imagine', words: '' }] = plan.pictures;
      send({ kind: 'saying', words: tool === 'cutOut' ? COPY.cuts(words) : COPY.draws1 });
      return true;
    }, onSpent: (usd, guessUsd) => { send({ kind: 'spent', usd, guessUsd }); },
    // Only where the model is here already: neither a crop nor a look at what is there is a reason to offer a download. Without it nothing is numbered, for the photo's own edges are not sure enough, and a cut-out offers it.
    things: async (photo, stop) => { const { hasSpare, model } = await lacksModel(); return model && !hasSpare ? [] : thingsIn(photo, stop); },
    standsOut: async (part, stop) => { const { hasSpare, model } = await lacksModel(); return model && !hasSpare ? null : ports.cutout(part, stop); },
    onStep, onStage: (step) => { if (!signal.aborted) live.step(step); },
    ports: {
      ...ports, ...(guideFront === 4 ? { counted: guideFront } : {}), cutout: asFinder(async (part: Pixels, stop: AbortSignal) => { await cutterReady(); return ports.cutout(part, stop); }, ports.cutout, cutterReady),
      ask: async (one, stop) => { if (!await ready('look')) throw Object.assign(new NoAnswer('The image engine is off.'), { usd: 0 }); leaves(); if (isLook(one)) send({ kind: 'checking', words: COPY.checks }); return ports.ask(one, stop); },
      ...(ports.paint ? { paint: (one: PaintAsk, stop: AbortSignal) => { leaves(); return ports.paint!(one, stop); } } : {}),
    },
    read,
    glance: (outcome) => glanceAtOutcome(outcome, open, files ?? (beside ? [beside] : []), port, signal, own && flat !== null ? { name: flat, photo: own } : null),
    write: hasNext && isHardWish(wish, goesOn?.stay.done.at(-1)?.words) ? strongestFirst(write, strongest) : write, ...(files ? { wordsIn: () => wordsIn(files, port, signal) } : {}),
    run: async (text, tools, kept, front?: Front) => {
      const steps = new Set<Step>();
      const outcome = await run(text, { ...tools, answer: async (question, stop) => { const given = await tools.answer(question, stop), step = typeof given.header.step === 'string' ? memory.steps.get(given.header.step) : undefined; if (step) steps.add(step); return given; } }, kept, front);
      madeWith.set(outcome, [...steps]);
      return outcome;
    },
    onMended: (was, now) => { madeWith.set(now, madeWith.get(was) ?? []); },
    onStands: (one) => { fresh = []; if (!signal.aborted) onStands(() => endOf(one), 'isHandedIn' in one && one.isHandedIn === true); },
    ...(own && flat !== null ? { together: (outcome: ProgramBoxOutcome) => together(outcome, flat, own) } : {}),
  };
  /** All that was used at the desk: what lies in its result may come from any of its programs. */
  const used = new Set<Step>();
  let steps = 0, did: string | undefined;
  /** With whose hands a result was made, until the next wish. */
  const leftWith = new WeakMap<ProgramBoxOutcome, { readonly left: () => DeskLeft; readonly on: GoesOn | null }>();
  const atDesk = async (handed: string, first: RoadEnd | null, on: GoesOn | null = null): Promise<Weighed> => {
    onDesk?.();
    // The photo is what the person sees: with a draft on it, that.
    const stands = on && !on.isKept ? on.stay.stands : own, photo = on ? (name: string): Promise<Pixels | null> => (name === flat ? Promise.resolve(stands) : desk.photo(name)) : desk.photo, left = on && stands && flat !== null ? deskFor(on.stay, stands, flat) : null, about = on ? { ...task, words: on.words, answers: on.answers } : task;
    const words = on ? [on.words, ...on.answers.map(({ said }) => said)].join('\n') : wish;
    let its: DeskLeft | null = null;
    const before = first && { ...first, used: first.used ?? madeWith.get(first.outcome) ?? [] }, joined = <T extends Omit<Weighed, 'memory'>>(one: T): T => { const all = besideFirst(one, before, names); madeWith.set(all.outcome, [...new Set([...used, ...(all === one ? [] : all.used ?? [])])]); return { ...all, used: madeWith.get(all.outcome)! }; };
    const { isStep, takeHardRoad } = await import('./hardRoad'), made = await takeHardRoad({
      ...(leftUsd ? { leftUsd: leftUsd() } : {}),
      ...job, isPlan: isClaudePlan, page: photoPage(page, true), about,
      // There the model tells things from their ground far better, so what is lacking is offered before the work and not in the middle of it. After Not Now the photo's own edges do.
      things: async (photo, stop) => { const { hasSpare, model } = await lacksModel(); if (model && !hasSpare) await ready('cut'); return thingsIn(photo, stop); },
      memory, handed, canPaint, wish: words, ...(isHardWish(words, on?.stay.done.at(-1)?.words) ? { strongest } : {}), photo, waited: waits.ms, onLeft: (one) => { its = one; },
      ...(on && left ? { before: left, stood: stoodWords(on.stay, left) } : {}),
      ask: async (one, stop) => {
        if (!isStep(one)) return job.ports.ask(one, stop);
        send({ kind: 'saying', words: COPY.onStep(steps += 1, did) });
        const answer = await job.ports.ask(one, stop);
        did = /"tool"\s*:\s*"(\w+)"/u.exec(answer.text)?.[1];
        return answer;
      },
      run: async (text, tools, kept, front?: Front) => run(text, { ...tools, answer: async (question, stop) => { const given = await tools.answer(question, stop), step = typeof given.header.step === 'string' ? memory.steps.get(given.header.step) : undefined; if (step) used.add(step); return given; } }, on ? { ...kept, photo } : kept, front),
      // A finished picture of the short way stays what stands until the desk has one that somebody looked at.
      onStands: (one) => { if (first && one.isUnseen) return; const all = joined(one); leftWith.set(all.outcome, { left: one.left, on }); job.onStands?.(all); },
    }), all = joined(made);
    const end = its;
    if (end) leftWith.set(all.outcome, { left: () => end, on });
    return all;
  };
  // Before the desk has looked, the short way shows nobody a price: whether a picture is needed is not for its small writer to say.
  const short = (agree: RoadJob['agree'] = job.agree, watched: (one: RoadJob['cutOut']) => RoadJob['cutOut'] = (one) => one): Promise<RoadEnd> => takeRoad({ ...job, agree, cutOut: watched(job.cutOut) });
  // Beside a mark nothing may change, and at the desk nobody is told where it lies. And an engine that is off is first offered for what the short way needs it for.
  /** Whatever ends it there, the wish still has its usual way, from the photo as it is. */
  // A thing that was set anew and is to be as it was: the draft holds it large, so it is made from the photo once more.
  const wantsItBack = goesOn !== null && !goesOn.isKept && !leftOpen && leavesPlaceOpen(goesOn.stay.done.map(({ words }) => words).join('\n')) && asksForItsOldPlace(goesOn.words);
  const goingOnThere = goesOn && !wantsItBack && own && flat !== null && !beside && hasDesk({ asks, look: { isMarked } }) && !goesTheShortWay(goesOn.words) && (!goesOn.isKept || isAsLeft(goesOn.stay, own)) ? await atDesk('', null, goesOn).catch((error: unknown) => { if (signal.aborted || isOver(error) || (error instanceof WriterError && error.code === 'changed')) throw error; return null; }) : null;
  const end = await (goingOnThere ? Promise.resolve(goingOnThere) : !hasDesk({ asks, look: { isMarked } }) ? short() : roadOrDesk({ wish: withoutLettering(wish), files: names, signal, road: short, desk: atDesk, ...(guideFront ? { front: guideFront } : {}) })).catch((error: unknown) => {
    // The photo is gone before the program could go on with what was drawn: what is paid goes to the person as it came.
    const file = flat !== null && error instanceof WriterError && error.code === 'changed' ? drawnFile(fresh, flat, isPlan) : null;
    if (!file) throw error;
    const outcome: ProgramBoxOutcome = { answer: null, printed: '', results: [file] };
    madeWith.set(outcome, fresh);
    return { doubts: [], looks: [], outcome, program: '' };
  });
  signal.throwIfAborted();
  // Said here alone: the results are chosen and joined, and it weighs in no choice.
  const lone = loneIn(wish, names, end.outcome, end.looks, end.doubts);
  return { ...await endOf(lone.length ? { ...end, looks: [...end.looks, ...lone] } : end), ...('isUnseen' in end && end.isUnseen ? { isUnfinished: true as const, isUnseen: true } : {}) };
}
