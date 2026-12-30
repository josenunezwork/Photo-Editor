/** The little a writer sees of the open photo or the chosen files: words, and one small picture. The window shows both before anything is sent. */

import type { ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';
import { lookAtFiles, lookAtOutcome, type Look, type LookTools } from '@/lib/automation/program/programLook';
import { oneLine } from '@/lib/automation/programBox/fileNames';
import { asData } from '@/lib/automation/programBox/seenWords';
import { encodeInWorker } from '@/lib/export/encoderWorker';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

import { unpacked } from './packedPictures';
import { describeForProgram } from './programBoxDraft';
import { readForProgram } from './programBoxResults';
import type { OpenSample } from './whatMayLeave';

const EDGE = 640;
const jpeg: LookTools['jpeg'] = async ({ bytes, height, width }) => new Uint8Array(await (await encodeInWorker({ width, height, data: bytes }, { format: 'jpeg', quality: 0.88 })).arrayBuffer());

function toolsFor(port: ProgramBoxPort, files: readonly File[], signal: AbortSignal): LookTools {
  const given = new Map(files.map(file => [file.name, file]));
  return {
    port, signal, jpeg, unpack: unpacked,
    readFile: async (name) => { const file = given.get(name); return file ? readForProgram(file) : null; },
  };
}

/** The open photo as it shows, small. */
const openSample = () => {
  const small = useEditorStore.getState().resourceBridge?.captureCompositeSample(EDGE) ?? null;
  return small && small.width > 0 ? { width: small.width, height: small.height, data: new Uint8Array(small.data) } : null;
};

/** `open`: the picture the card shows, before it became a JPEG. New layers are looked at on it, and on no later one. */
export interface Glance extends Look { readonly open: OpenSample | null; /** The one picture is the whole photo, as large as it is: nothing was made smaller. */ readonly isWhole?: boolean }

export async function glanceAtOpen(document: Document): Promise<Glance> {
  const { at, open: { layers } } = describeForProgram(document), small = openSample();
  const words = [
    `“${oneLine(document.name)}” is open, ${dimensionText(document.width, document.height)}: \`await openFile()\` without a name gives it. Hand new layers back with doc.add(picture, {name, left, top}) and doc.saveCopy() without a name: they lie on top until the person keeps them, each with its opacity and blendMode; effects do not go along, so paint a shadow as a picture. The layers that are there, and the size, stay as they are; for another size write a new file with savePicture.`,
    'Its layers, top first, each as large as the canvas:',
    ...[...layers].reverse().map(({ blendMode, groups, id, name, opacity, visible }) => asData(`${oneLine([...groups, name].join('/'))}${visible ? '' : ', hidden'}${opacity < 1 ? `, opacity ${opacity.toFixed(2)}` : ''}${blendMode && blendMode !== 'normal' ? `, blend mode ${blendMode}` : ''}${at.get(id)?.type === 'adjustment' ? ', an adjustment of what lies below: not in doc.draw()' : ''}`)),
  ].join('\n');
  return { words, open: small && { picture: small, width: document.width }, isWhole: small !== null && small.width >= document.width && small.height >= document.height, pictures: small ? [{ jpeg: await jpeg({ ...small, bytes: small.data }), width: small.width, height: small.height }] : [] };
}

export async function glanceAtFiles(files: readonly File[], port: ProgramBoxPort, signal: AbortSignal): Promise<Glance> {
  const tools = toolsFor(port, files, signal);
  let photo: number | null = null;
  const look = await lookAtFiles({ ...tools, readFile: async (name) => { const given = await tools.readFile(name); if (given && 'width' in given) photo = Math.max(given.width, given.height); return given; } }, files.map(({ name }) => name));
  const [picture] = look.pictures, edge = picture ? Math.max(picture.width, picture.height) : 0;
  // How large a Photoshop file is only the box knows: under the edge nothing was made smaller.
  return { ...look, open: null, isWhole: files.length === 1 && edge > 0 && (photo === null ? edge < EDGE : edge >= photo) };
}

/** What a program made, for its writer; new layers lie on the open photo as the card showed it. */
export const glanceAtOutcome = (outcome: Parameters<typeof lookAtOutcome>[2], open: OpenSample | null, files: readonly File[], port: ProgramBoxPort, signal: AbortSignal): Promise<Look> => lookAtOutcome(toolsFor(port, files, signal), files.map(({ name }) => name), outcome, open);
