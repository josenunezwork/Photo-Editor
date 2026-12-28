/** Measures a project's photos for Ask's "make them all look the same" and answers with the draft, or with why there is none. */
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { SetMatchRequest } from '@/lib/automation/agent/creativePartner/setMatchWords';
import type { LibraryProject } from '@/lib/library/types';
import type { ConsistencyPhoto } from '@/lib/automation/agent/creativePartner/photoSet/consistencyFindings';
import { matchSet, type SetMatch } from '@/lib/automation/agent/creativePartner/photoSet/consistencyMatch';
import { consistencyCheckState, startConsistencyCheck, subscribeConsistencyCheck } from './consistencySession';
import { SET_MATCH_COPY as COPY } from './setMatchCopy';

/** Null when the check failed or another one took its place. */
function measurePhotos(project: LibraryProject, refIds: readonly string[]): Promise<readonly ConsistencyPhoto[] | null> {
  startConsistencyCheck(project, new Set(refIds));
  return new Promise(resolve => {
    let stop: () => void = () => undefined;
    const look = () => {
      const { phase, projectId, photos } = consistencyCheckState();
      if (phase === 'running' && projectId === project.id) return false;
      stop();
      resolve(phase === 'done' && projectId === project.id ? photos : null);
      return true;
    };
    if (!look()) stop = subscribeConsistencyCheck(look);
  });
}

export type ProjectMatchAnswer = { readonly refIds: readonly string[]; readonly intent: AskSetCompiledIntent; readonly note: string }
  /** `mixed`: other words of the same request may still serve these photos. */
  | { readonly line: string; readonly mixed: boolean };

export function matchNote(project: LibraryProject, match: Pick<SetMatch, 'leftOut'> & { readonly later?: number }): string {
  const titles = new Map(project.documents.map(ref => [ref.id, ref.title]));
  return [COPY.leftOut(match.leftOut.map(({ refId, kind }) => ({ title: titles.get(refId) ?? '', kind }))), COPY.later(match.later ?? 0)].filter(Boolean).join(' ');
}

export async function matchProjectPhotos(project: LibraryProject, refIds: readonly string[], { wants, pattern }: SetMatchRequest, words: string): Promise<ProjectMatchAnswer> {
  const lead = pattern === null ? null : refIds[pattern - 1];
  if (lead === undefined) return { line: COPY.noPattern(refIds.length), mixed: false };
  const photos = await measurePhotos(project, refIds);
  if (!photos) return { line: COPY.failed, mixed: false };
  const match = matchSet(photos, lead === null ? { kind: 'set' } : { kind: 'photo', refId: lead }, wants, words, COPY.label);
  const missing = refIds.length - photos.length;
  if ('none' in match && match.none === 'few' && missing > 0) return { line: COPY.fewRead(photos.length, refIds.length), mixed: false };
  const note = [matchNote(project, match), COPY.unread(missing)].filter(Boolean).join(' ');
  if ('none' in match) return { line: match.none === 'alike' ? [COPY.alike, note].filter(Boolean).join(' ') : match.none === 'mixed' && lead !== null ? COPY.mixedPattern : COPY[match.none], mixed: match.none === 'mixed' || match.none === 'few' };
  return { refIds: match.refIds, intent: match.intent, note };
}
