/** The little a writer sees of the open photo or the chosen files: words, and one small picture. The window shows both before anything is sent. */

import type { ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';
import { lookAtFiles, lookAtOutcome, lookLarge, wordsInFiles, type Look, type LookTools } from '@/lib/automation/program/programLook';
import { oneLine } from '@/lib/automation/programBox/fileNames';
import type { Front } from '@/lib/automation/programBox/programBox';
import { seenEdge } from '@/lib/automation/programBox/seenUnit';
import { asData } from '@/lib/automation/programBox/seenWords';
import { encodeInWorker } from '@/lib/export/encoderWorker';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

import { markOn, markWords } from './insideMark';
import { unpacked } from './packedPictures';
import { describeForProgram } from './programBoxDraft';
import { readForProgram } from './programBoxResults';
import type { OpenSample } from './whatMayLeave';

export const jpegOf: LookTools['jpeg'] = async ({ bytes, height, width }) => new Uint8Array(await (await encodeInWorker({ width, height, data: bytes }, { format: 'jpeg', quality: 0.88 })).arrayBuffer());

/** The open photo as one flat file, for a program that may take it as one. */
interface FlatPhoto { readonly name: string; readonly photo: { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray<ArrayBuffer> } }
function toolsFor(port: ProgramBoxPort, files: readonly File[], signal: AbortSignal, flat: FlatPhoto | null = null): LookTools {
  const given = new Map(files.map(file => [file.name, file]));
  return {
    port, signal, jpeg: jpegOf, unpack: unpacked,
    readFile: async (name) => { if (name === flat?.name) { const { data, height, width } = flat.photo; return { width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }; } const file = given.get(name); return file ? readForProgram(file) : null; },
  };
}

/** The open photo as it shows, small. */
const openSample = (edge: number) => {
  const small = useEditorStore.getState().resourceBridge?.captureCompositeSample(edge) ?? null;
  return small && small.width > 0 ? { width: small.width, height: small.height, data: new Uint8Array(small.data) } : null;
};

/** `open`: the picture the card shows, before it became a JPEG. New layers are looked at on it, and on no later one. */
export interface Glance extends Look { readonly open: OpenSample | null; /** Only a marked part of the photo can change, and its writer is told where that is. */ readonly isMarked?: boolean; /** The one picture is the whole photo, as large as it is: nothing was made smaller. */ readonly isWhole?: boolean; /** The long side of the smallest photo, as it is; null when nothing tells. */ readonly leastEdge?: number | null }

/** `flat`: the photo is handed over as one flat file of this name, too, and places are read off the small picture. */
export async function glanceAtOpen(document: Document, flat: { readonly name: string; readonly front?: Front } | null = null): Promise<Glance> {
  const { at, open: { layers } } = describeForProgram(document), front = flat?.front ?? 3, small = openSample(seenEdge(front)), mark = markOn(document);
  const size = dimensionText(document.width, document.height), seen = small ? dimensionText(small.width, small.height) : '';
  const words = [
    ...(flat && small && front === 4 ? [`“${oneLine(document.name)}” is open, ${size}. The layers that are there stay as they are.`, `As one flat photo it is the file ${flat.name}: photo, picture 1 beside this text, ${seen} as you see it there; a place on a line counts the pixels of that. The file itself is ${size}. What a line makes of it lies on the open one as a new layer, in another size, too, so \`say\` speaks of the photo and of no file. Several pictures are new files.`] : [
      `“${oneLine(document.name)}” is open, ${size}: \`await openFile()\` without a name gives it. Hand new layers back with doc.add(picture, {name, left, top}) and doc.saveCopy() without a name: they lie on top until the person keeps them, each with its opacity and blendMode; effects do not go along, so paint a shadow as a picture. The layers that are there${flat ? ' stay as they are.' : ', and the size, stay as they are; for another size write a new file with savePicture.'}`,
      ...(flat && small ? [`As one flat photo it is the file ${flat.name}: photo, picture 1 beside this text, ${seen} as you see it there; places for \`seen\` are pixels of that. The file itself is ${size}. cutOut and imagine take it from \`await readPicture('${flat.name.replaceAll('\'', '\\\'')}')\`. The changed photo goes back with one savePicture: it lies on the open one as a new layer, in another size, too, so \`say\` speaks of the photo and of no file. Several pictures are new files.`] : []),
    ]),
    ...(mark ? [markWords(mark, small ? document.width / small.width : 1)] : []),
    'Its layers, top first, each as large as the canvas:',
    ...[...layers].reverse().map(({ blendMode, groups, id, name, opacity, visible }) => asData(`${oneLine([...groups, name].join('/'))}${visible ? '' : ', hidden'}${opacity < 1 ? `, opacity ${opacity.toFixed(2)}` : ''}${blendMode && blendMode !== 'normal' ? `, blend mode ${blendMode}` : ''}${at.get(id)?.type === 'adjustment' ? `, an adjustment of what lies below${front === 4 ? '' : ': not in doc.draw()'}` : ''}`)),
  ].join('\n');
  return { words, isMarked: mark !== null, open: small && { picture: small, width: document.width }, leastEdge: Math.max(document.width, document.height), isWhole: small !== null && small.width >= document.width && small.height >= document.height, pictures: small ? [{ jpeg: await jpegOf({ ...small, bytes: small.data }), width: small.width, height: small.height }] : [] };
}

/** The open photo as a flat file, and an image that lies beside it: picture 2. Null when nobody can read that. */
export async function glanceWithAdded(open: Glance, added: File, port: ProgramBoxPort, signal: AbortSignal, front: Front = 3): Promise<Glance | null> {
  const beside = await glanceAtFiles([added], port, signal, true, front);
  if (!open.pictures.length || beside.pictures.length !== 1) return null;
  return { ...open, words: `${open.words}\nThey added an image to it, a file of its own, for what they ask. It is not the photo that is to be changed:\n${beside.words.replace(', picture 1 beside this text', ', picture 2 beside this text')}`, pictures: [...open.pictures, ...beside.pictures], isWhole: open.isWhole === true || beside.isWhole === true, leastEdge: Math.min(open.leastEdge ?? Infinity, beside.leastEdge ?? Infinity) };
}

/** `each`: every photo as a picture of its own, for a writer that reads places off them. */
export async function glanceAtFiles(files: readonly File[], port: ProgramBoxPort, signal: AbortSignal, each = false, front: Front = 3): Promise<Glance> {
  const tools = toolsFor(port, files, signal);
  let photo: number | null = null, least: number | null = null;
  const look = await lookAtFiles({ ...tools, readFile: async (name) => { const given = await tools.readFile(name); if (given && 'width' in given) { photo = Math.max(given.width, given.height); least = Math.min(least ?? photo, photo); } return given; } }, files.map(({ name }) => name), each, front);
  const [picture] = look.pictures, edge = picture ? Math.max(picture.width, picture.height) : 0;
  // How large a Photoshop file is only the box knows: under the edge nothing was made smaller.
  return { ...look, open: null, leastEdge: least, isWhole: files.length === 1 && edge > 0 && (photo === null ? edge < seenEdge(each ? front : 3) : edge >= photo) };
}

/** Every word in several Photoshop files, for whoever checks an answer about them. */
export const wordsIn = (files: readonly File[], port: ProgramBoxPort, signal: AbortSignal): Promise<string> => wordsInFiles(toolsFor(port, files, signal), files.map(({ name }) => name));

/** What a program made, for its writer; new layers lie on the open photo as the card showed it. */
export const glanceAtOutcome = (outcome: Parameters<typeof lookAtOutcome>[2], open: OpenSample | null, files: readonly File[], port: ProgramBoxPort, signal: AbortSignal, flat: FlatPhoto | null = null): Promise<Look> => lookAtOutcome(toolsFor(port, files, signal, flat), flat ? [flat.name] : files.map(({ name }) => name), outcome, open);
/** Some of many files made from one, large: their writer asked for them by their numbers. */
export const glanceLarge = (outcome: Parameters<typeof lookAtOutcome>[2], numbers: readonly number[], files: readonly File[], port: ProgramBoxPort, signal: AbortSignal): Promise<Look> => lookLarge(toolsFor(port, files, signal), outcome, numbers);
