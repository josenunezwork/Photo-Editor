/** The little a writer sees of the open photo or the chosen files: words, and one small picture. The window shows both before anything is sent. */
import { PROGRAM_BOX_LIMITS } from '@/lib/automation/generalImage/capability/programBox';
import type { ProgramBoxPort } from '@/lib/automation/generalImage/capability/programBoxRun';
import { lookAtFiles, lookAtOutcome, type Look, type LookTools } from '@/lib/automation/program/programLook';
import { encodeInWorker } from '@/lib/export/encoderWorker';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

import { describeForProgram } from './programBoxDraft';
import { readForProgram } from './programBoxResults';

const EDGE = 640;
const jpeg: LookTools['jpeg'] = async ({ bytes, height, width }) => new Uint8Array(await (await encodeInWorker({ width, height, data: bytes }, { format: 'jpeg', quality: 0.88 })).arrayBuffer());

function toolsFor(port: ProgramBoxPort, files: readonly File[], signal: AbortSignal): LookTools {
  const given = new Map(files.map(file => [file.name, file]));
  return {
    port, signal, jpeg,
    readFile: async (name) => { const file = given.get(name); return file && file.size <= PROGRAM_BOX_LIMITS.itemBytes ? readForProgram(file) : null; },
  };
}

/** The open photo as it shows, small. */
const openSample = () => {
  const small = useEditorStore.getState().resourceBridge?.captureCompositeSample(EDGE) ?? null;
  return small && small.width > 0 ? { width: small.width, height: small.height, data: new Uint8Array(small.data) } : null;
};

export async function glanceAtOpen(document: Document): Promise<Look> {
  const { layers } = describeForProgram(document).open, small = openSample();
  const words = [
    `“${document.name}” is open, ${dimensionText(document.width, document.height)}: \`await openFile()\` without a name gives it. Hand new layers back with doc.add(picture, {name, left, top}) and doc.saveCopy() without a name: they lie on top until the person keeps them. The layers that are there, and the size, stay as they are; for another size write a new file with savePicture.`,
    'Its layers, top first, each as large as the canvas:',
    ...[...layers].reverse().map(({ groups, name, opacity, visible }) => `${[...groups, name].join('/')}${visible ? '' : ', hidden'}${opacity < 1 ? `, opacity ${opacity.toFixed(2)}` : ''}`),
  ].join('\n');
  return { words, pictures: small ? [{ jpeg: await jpeg({ ...small, bytes: small.data }), width: small.width, height: small.height }] : [] };
}

export const glanceAtFiles = (files: readonly File[], port: ProgramBoxPort, signal: AbortSignal): Promise<Look> => lookAtFiles(toolsFor(port, files, signal), files.map(({ name }) => name));

/** What a program made, for its writer; new layers lie on the open photo. */
export const glanceAtOutcome = (outcome: Parameters<typeof lookAtOutcome>[2], document: Document | null, files: readonly File[], port: ProgramBoxPort, signal: AbortSignal): Promise<Look> => {
  const small = document ? openSample() : null;
  return lookAtOutcome(toolsFor(port, files, signal), files.map(({ name }) => name), outcome, small && document ? { picture: small, width: document.width } : null);
};
