import { expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { ProjectMethodSourceError, projectMethodSourceInput } from './projectMethodSourceReader';

function project(getFile: () => Promise<File>) {
  const handle = { getFile: vi.fn(getFile) } as unknown as FileSystemFileHandle;
  return { documents: [{ id: 'a', title: 'A', source: { kind: 'handle', handle } }] } as unknown as Pick<LibraryProject, 'documents'>;
}
const failure = (run: Promise<unknown>) => run.then(() => { throw new Error('expected a source error'); }, (error: unknown) => error as ProjectMethodSourceError);

it.each([['NotFoundError', 'missing'], ['NotAllowedError', 'no-access'], ['SecurityError', 'no-access']] as const)(
  'classifies %s as %s and keeps the existing reason', async (name, unreadable) => {
    const error = await failure(projectMethodSourceInput(project(async () => { throw new DOMException('', name); }), 'a'));
    expect(error).toBeInstanceOf(ProjectMethodSourceError);
    expect([error.reason, error.message, error.unreadable]).toEqual(['source-unavailable', 'project-photo-unavailable', unreadable]);
  });

it('classifies a refused permission as no-access without opening the file', async () => {
  const source = project(async () => new File(['x'], 'a.jpg'));
  const error = await failure(projectMethodSourceInput(source, 'a', async () => false));
  expect([error.reason, error.unreadable]).toEqual(['source-unavailable', 'no-access']);
  const handle = (source.documents[0]!.source as { handle: FileSystemFileHandle }).handle;
  expect(handle.getFile).not.toHaveBeenCalled();
});

it('leaves other failures unclassified and returns a readable file', async () => {
  expect((await failure(projectMethodSourceInput(project(async () => new File([], 'a')), 'other'))).unreadable).toBeUndefined();
  await expect(projectMethodSourceInput(project(async () => { throw new TypeError('x'); }), 'a')).rejects.toBeInstanceOf(TypeError);
  expect((await projectMethodSourceInput(project(async () => new File(['x'], 'a.jpg')), 'a', async () => true)).kind).toBe('handle');
});
