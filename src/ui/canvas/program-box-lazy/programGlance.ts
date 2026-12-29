/** The little a writer sees of the open photo or the chosen files: words, and one small picture. The window shows both before anything is sent. */
import { runProgramInBox, type ProgramBoxPort } from '@/lib/automation/generalImage/capability/programBoxRun';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

import { describeForProgram } from './programBoxDraft';
import { isPhotoFile, readForProgram } from './programBoxResults';

const ONE_PHOTO = 640, OF_MANY = 320, ACROSS = 4, MOST_PHOTOS = 12;

export interface ProgramGlance { readonly words: string; /** A JPEG. */ readonly picture: Uint8Array<ArrayBuffer> | null }

const asJpeg = async (sheet: OffscreenCanvas): Promise<Uint8Array<ArrayBuffer>> => new Uint8Array(await (await sheet.convertToBlob({ type: 'image/jpeg', quality: 0.88 })).arrayBuffer());

/** A canvas in white, so that clear places do not turn black in the JPEG. */
function whiteSheet(width: number, height: number): { readonly sheet: OffscreenCanvas; readonly at: OffscreenCanvasRenderingContext2D } {
  const sheet = new OffscreenCanvas(width, height), at = sheet.getContext('2d')!;
  at.fillStyle = 'white';
  at.fillRect(0, 0, width, height);
  return { sheet, at };
}

export async function glanceAtOpen(document: Document): Promise<ProgramGlance> {
  const { layers } = describeForProgram(document).open;
  const words = [
    `“${document.name}” is open, ${dimensionText(document.width, document.height)}: \`await openFile()\` without a name gives it. Hand new layers back with doc.add(picture, {name, left, top}) and doc.saveCopy() without a name: they lie on top until the person keeps them. The layers that are there, and the size, stay as they are; for another size write a new file with savePicture.`,
    'Its layers, top first, each as large as the canvas:',
    ...[...layers].reverse().map(({ groups, name, opacity, visible }) => `${[...groups, name].join('/')}${visible ? '' : ', hidden'}${opacity < 1 ? `, opacity ${opacity.toFixed(2)}` : ''}`),
  ].join('\n');
  const small = useEditorStore.getState().resourceBridge?.captureCompositeSample(ONE_PHOTO) ?? null;
  if (!small || small.width < 1) return { words, picture: null };
  const { at, sheet } = whiteSheet(small.width, small.height);
  const bitmap = await createImageBitmap(new ImageData(new Uint8ClampedArray(small.data), small.width, small.height));
  at.drawImage(bitmap, 0, 0);
  bitmap.close();
  return { words, picture: await asJpeg(sheet) };
}

/** The box itself reads Photoshop files, so nothing of them is opened outside it. */
const LOOK = `for (const name of files) if (/\\.ps[db]$/i.test(name)) {
  try { console.log(name + ':\\n' + (await openFile(name)).list({ show: ['place', 'text', 'color', 'look', 'effects'] })); } catch (error) { console.log(name + ': ' + error.message); }
}`;

export async function glanceAtFiles(files: readonly File[], port: ProgramBoxPort, signal: AbortSignal): Promise<ProgramGlance> {
  const photos = files.filter(isPhotoFile), others = files.filter(file => !isPhotoFile(file)), rows: string[] = [], edge = photos.length === 1 ? ONE_PHOTO : OF_MANY, cell = edge + (photos.length > 1 ? 8 : 0);
  const shown = Math.min(photos.length, MOST_PHOTOS), across = Math.min(ACROSS, Math.max(1, shown)), { at, sheet } = whiteSheet(across * cell, Math.max(1, Math.ceil(shown / across)) * cell);
  let drawn = 0, last = { width: 1, height: 1 };
  for (const [index, file] of photos.entries()) {
    if (signal.aborted) break;
    if (index >= MOST_PHOTOS) { rows.push(`${file.name}: photo`); continue; }
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
    if (!bitmap) { rows.push(`${file.name}: cannot be read`); continue; }
    const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height)), pad = (cell - edge) / 2;
    last = { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) };
    at.imageSmoothingQuality = 'high';
    at.drawImage(bitmap, index % across * cell + pad, Math.floor(index / across) * cell + pad, last.width, last.height);
    rows.push(`${file.name}: photo, ${dimensionText(bitmap.width, bitmap.height)}${photos.length > 1 ? `, number ${String(index + 1)} on the sheet` : ''}`);
    bitmap.close();
    drawn += 1;
  }
  for (const file of others.filter(({ name }) => !/\.ps[db]$/iu.test(name))) rows.push(`${file.name}:\n${(await file.slice(0, 4_000).text()).split('\n').slice(0, 5).join('\n').slice(0, 1_000)}`);
  if (others.some(({ name }) => /\.ps[db]$/iu.test(name))) {
    const given = new Map(files.map(file => [file.name, file]));
    try {
      const { printed } = await runProgramInBox(port, { folder: { files: others.map(({ name }) => name), open: null }, program: LOOK, readFile: async (name) => { const file = given.get(name); return file ? readForProgram(file) : null; } }, signal);
      rows.push(printed);
    } catch { rows.push(...others.map(({ name }) => `${name}: its layers could not be read`)); }
    if (!signal.aborted) port.end();
  }
  if (drawn === 0) return { words: rows.join('\n'), picture: null };
  if (photos.length > 1) return { words: rows.join('\n'), picture: await asJpeg(sheet) };
  const one = whiteSheet(last.width, last.height);
  one.at.drawImage(sheet, 0, 0);
  return { words: rows.join('\n'), picture: await asJpeg(one.sheet) };
}
