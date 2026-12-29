/**
 * The two looks a writer gets, for the app and for the runner that measures models: the files before it writes, and what its
 * program made of them. The looking itself runs in the closed box (desktop/src/codeBox/kit/looks.ts), so no Photoshop file is
 * opened outside it; here is only what is handed over and the words around it.
 */
import type { ProgramBoxGiven, ProgramBoxOutcome, ProgramBoxResult } from '@/lib/automation/generalImage/capability/programBox';
import { runProgramInBox, type ProgramBoxPort } from '@/lib/automation/generalImage/capability/programBoxRun';

import type { SeenPicture } from './programTask';
import { beginningOf } from './seenWords';

export interface Look { readonly words: string; readonly picture: SeenPicture | null }
type Read = (name: string) => Promise<ProgramBoxGiven | null>;
export interface LookTools {
  readonly port: ProgramBoxPort;
  readonly readFile: Read;
  readonly jpeg: (picture: { readonly width: number; readonly height: number; readonly bytes: Uint8Array }) => Promise<Uint8Array<ArrayBuffer>>;
  readonly signal?: AbortSignal;
}

async function look({ jpeg, port, signal }: LookTools, files: readonly string[], program: string, readFile: Read): Promise<Look> {
  const { printed, results } = await runProgramInBox(port, { folder: { files, open: null }, program, readFile }, signal), sheet = results.find(({ kind }) => kind === 'picture');
  return { words: printed, picture: sheet?.kind === 'picture' ? { jpeg: await jpeg(sheet), width: sheet.width, height: sheet.height } : null };
}

export const lookAtFiles = (tools: LookTools, files: readonly string[]): Promise<Look> => look(tools, files, 'await showGiven();', tools.readFile);

const stemOf = (name: string): string => ` ${name.slice(name.lastIndexOf('/') + 1).replace(/\.[^.]*$/u, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
const isPhotoshop = (name: string): boolean => /\.ps[db]$/iu.test(name), endingOf = (name: string): string => /\.[^./]+$/u.exec(name)?.[0] ?? '';

/** The given file a result comes from: the one whose name stands in its name, or the only one there is. */
export function sourceOf(result: string, given: readonly string[]): string | null {
  const like = given.filter(name => isPhotoshop(name) === isPhotoshop(result)), named = like.filter(name => stemOf(result).includes(stemOf(name)));
  return named.length === 1 ? named[0]! : like.length === 1 ? like[0]! : null;
}

/** The given Photoshop file these bytes are: the one it was made of, or, when no name tells that, any of a few. A file nobody changed is written back byte for byte, whatever its new name. */
async function copyOf(bytes: Uint8Array, from: string | null, given: readonly string[], readFile: Read): Promise<string | null> {
  for (const name of from === null ? given.filter(isPhotoshop).slice(0, 12) : [from]) {
    const file = await readFile(name);
    if (file && 'bytes' in file && file.bytes.byteLength === bytes.byteLength && file.bytes.every((byte, at) => byte === bytes[at])) return name;
  }
  return null;
}

/** `open`: how the open photo looks, small, and how wide it really is. New layers are shown on it. */
export async function lookAtOutcome(tools: LookTools, given: readonly string[], { answer, printed, results }: ProgramBoxOutcome, open: { readonly picture: ProgramBoxGiven; readonly width: number } | null = null): Promise<Look> {
  const handed = new Map<string, () => Promise<ProgramBoxGiven | null>>(), rows: object[] = [], said: string[] = [], layers: object[] = [], layerNames: string[] = [];
  const hand = (folder: string, name: string, read: () => Promise<ProgramBoxGiven | null>): string => { const as = `${folder}/${handed.size.toString()}${endingOf(name)}`; handed.set(as, read); return as; };
  const pixels = (one: Extract<ProgramBoxResult, { kind: 'picture' | 'layer' }>) => () => Promise.resolve({ width: one.width, height: one.height, data: one.bytes });
  for (const result of results) {
    if (result.kind === 'move') said.push(`${result.from} is called ${result.name} now.`);
    else if (result.kind === 'file') said.push(`${result.name}, new:\n${/\.(?:csv|txt|json|md)$/iu.test(result.name) ? beginningOf(new TextDecoder().decode(result.bytes)) : `${result.bytes.length.toString()} bytes, not shown here`}`);
    else if (result.kind === 'layer') { layerNames.push(`“${result.name}”`); layers.push({ now: hand('now', 'layer.png', pixels(result)), left: result.left, top: result.top, width: result.width }); }
    else {
      const from = sourceOf(result.name, given), same = result.kind === 'photoshop' ? await copyOf(result.bytes, from, given, tools.readFile) : null;
      rows.push({ name: result.name, from, same, now: hand('now', result.name, result.kind === 'picture' ? pixels(result) : () => Promise.resolve({ bytes: result.bytes })), before: from === null ? null : hand('before', from, () => tools.readFile(from)) });
    }
  }
  if (layers.length > 0) rows.push({ name: `The open picture with ${layerNames.join(', ')}`, from: null, now: '', layers, of: open?.width, before: open ? hand('before', 'open.png', () => Promise.resolve(open.picture)) : null });
  const seen = rows.length > 0 ? await look(tools, [...handed.keys()], `await showCameOut(${JSON.stringify(rows)});`, name => handed.get(name)?.() ?? Promise.resolve(null)) : { words: '', picture: null };
  const touched = new Set(results.flatMap(one => (one.kind === 'move' ? [one.from] : one.kind === 'layer' ? [] : [sourceOf(one.name, given)]))), left = given.filter(name => !touched.has(name));
  if (results.length > 0 && left.length > 0) said.push(`Nothing new was made of: ${left.join(', ')}.`);
  return {
    // The signs stand at the end of what the box tells, so what the app adds comes before them.
    words: [
      answer ? `It ran to its end. It answered ${JSON.stringify(answer)}.` : 'It ended without `answer`, so nothing it made is kept.',
      printed ? `It printed:\n${printed}` : '',
      results.length > 0 ? `What came out, compared by program with what was given:\n${[...said, seen.words].filter(Boolean).join('\n')}` : 'It made no file and changed nothing.',
    ].filter(Boolean).join('\n'),
    picture: seen.picture,
  };
}
