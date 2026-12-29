/**
 * Reads a linked original for a person who asked to open it. A refused, moved or unreadable file is not the end: the
 * opening card offers to ask again, to open the last kept copy, or to choose the file. Never for background work.
 */
import { pickOpenFiles, supportsFileSystemAccess } from '@/lib/platform/fsAccess';
import { beginOpening, type OpeningProblem } from '@/lib/platform/openingWait';

import { linkedFileHandle, readLinkedFile, type AnyLinkedSource, type LinkedReadResult } from './linkedSource';

export type LinkedFileToOpen =
  /** `isLinkedFile` is false for another file the person chose: it must never be saved back as the linked photo. */
  | { readonly kind: 'file'; readonly file: File; readonly handle: FileSystemFileHandle | undefined; readonly isLinkedFile: boolean }
  /** The person asked for the kept copy; only offered with `hasKeptCopy`. */
  | { readonly kind: 'kept-copy' }
  | { readonly kind: 'cancelled' };

function problemOf(read: Extract<LinkedReadResult, { ok: false }>, source: AnyLinkedSource): OpeningProblem {
  if (read.reason === 'missing') return 'missing';
  return source.kind === 'handle' && (read.reason === 'denied' || read.reason === 'no-access') ? 'refused' : 'unreadable';
}

async function isSameFile(source: AnyLinkedSource, chosen: FileSystemFileHandle): Promise<boolean> {
  return await linkedFileHandle(source)?.isSameEntry?.(chosen).catch(() => false) ?? false;
}

export async function readLinkedFileToOpen(source: AnyLinkedSource, name: string, hasKeptCopy = false): Promise<LinkedFileToOpen> {
  const opening = beginOpening(name, 'reading');
  try {
    for (;;) {
      const read = await readLinkedFile(source, { mustBe: 'whatever-is-there', prompt: true }).catch((): LinkedReadResult => ({ ok: false, reason: 'unavailable' }));
      if (read.ok) return { kind: 'file', file: read.file, handle: linkedFileHandle(source), isLinkedFile: true };
      if (read.reason === 'cancelled') return { kind: 'cancelled' };

      let answer = await opening.ask(problemOf(read, source), hasKeptCopy);
      while (answer === 'choose') {
        // The picker itself is the visible wait, and closing it brings the choices back.
        const picked = supportsFileSystemAccess() ? await pickOpenFiles().catch(() => null) : null;
        const [chosen] = picked ?? [];
        if (chosen) return { kind: 'file', ...chosen, isLinkedFile: await isSameFile(source, chosen.handle) };
        answer = await opening.ask(problemOf(read, source), hasKeptCopy);
      }
      if (answer === 'kept') return { kind: 'kept-copy' };
      if (answer === 'cancel') return { kind: 'cancelled' };
    }
  } finally {
    opening.end();
  }
}
