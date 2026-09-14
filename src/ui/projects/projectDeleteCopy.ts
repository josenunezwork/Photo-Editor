import type { LibraryProject } from '@/lib/library/types';

/**
 * The Delete Project confirmation body, derived from the project it is about to
 * destroy rather than from the category "project".
 *
 * A `handle` document is a reference to a file the user still owns, so removing
 * it really does leave the original on disk. A `snapshot` document has no
 * original: the project row's tiles are the only copy of those pixels, and
 * `deleteProjectWithCapturedCleanup` drains them (and every saved version) with
 * the project. The sentence therefore names how many documents go with the
 * pixels, and keeps the reassuring clause only for the documents it is true of.
 *
 * With zero snapshot documents the returned string is byte-identical to the
 * sentence this product has always shown.
 */
export function projectDeleteConfirmationBody(project: Pick<LibraryProject, 'name' | 'documents'>): string {
  const total = project.documents.length;
  const refs = total === 1 ? '1 document reference' : total.toString() + ' document references';
  const opening = 'Delete the project “' + project.name + '”? Its ' + refs + ' will be removed. ';

  const stored = project.documents.filter((ref) => ref.source.kind === 'snapshot');
  if (stored.length === 0) {
    return opening + 'The original files stay on your device.';
  }

  const subject = stored.length === 1
    ? (total === 1 ? 'That document is' : '1 of them is')
    : (stored.length === total ? 'All of them are' : stored.length.toString() + ' of them are');
  const possessive = stored.length === 1 ? 'its' : 'their';
  const carriesVersions = stored.some((ref) => (ref.versions?.length ?? 0) > 0);
  const contents = carriesVersions ? 'pixels and saved versions' : 'pixels';
  const consequence = subject + ' stored only here, so ' + possessive + ' ' + contents + ' are deleted with the project.';

  return stored.length === total
    ? opening + consequence
    : opening + consequence + ' Linked files stay on your device.';
}
