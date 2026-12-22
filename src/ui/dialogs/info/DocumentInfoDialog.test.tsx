// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { UNMANAGED_PROFILE } from '@/lib/image/colorProfile';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { projectDocumentLinks } from '@/ui/projects/projectDocumentLinkState';
import { DocumentInfoDialog } from './DocumentInfoDialog';
import { documentInfoSections } from './documentInfoModel';
import { INFO_COPY as COPY } from './infoCopy';

const saving = { dirty: false, savedProjectName: null, savedProjectDestination: null, projectCollection: null };
const editor = useEditorStore.getState();
const library = useLibraryStore.getState();
afterEach(() => {
  cleanup();
  projectDocumentLinks.clear();
  useEditorStore.setState(editor, true);
  useLibraryStore.setState(library, true);
});

it('says how a file without a color profile is shown', () => {
  const blank = createBlankDocument(200, 100, 'Poster');
  const untagged = { ...blank, colorSettings: { ...blank.colorSettings, sourceProfile: UNMANAGED_PROFILE } };
  const profile = (document: typeof blank) => documentInfoSections(document, saving)[0]!.rows.find(row => row.label === COPY.profile)?.value;
  expect(profile(blank)).toBe('sRGB IEC61966-2.1');
  expect(profile(untagged)).toBe(COPY.noProfile);
});

it('adds the camera and versions of the project photo it was opened from', async () => {
  const document = createBlankDocument(200, 100, 'Chair');
  const project: LibraryProject = {
    id: 'project', name: 'Spring', createdAt: 1, updatedAt: 1,
    documents: [{
      id: 'ref', title: 'Chair', width: 200, height: 100, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'snapshot', tileDocumentId: 't' }, capture: { make: 'FUJIFILM', model: 'X-T5' },
    }],
  };
  useEditorStore.setState({ document });
  useLibraryStore.setState({ projects: [project] });
  projectDocumentLinks.set(document.id, { projectId: 'project', refId: 'ref' });
  render(<DocumentInfoDialog onOpenChange={vi.fn()} open />, { wrapper: TooltipProvider });
  expect(await screen.findByText('FUJIFILM X-T5')).toBeTruthy();
  expect(screen.getByText('Spring')).toBeTruthy();
  expect(screen.getByText(COPY.noVersions)).toBeTruthy();
  expect(screen.getByText(COPY.privacy.document)).toBeTruthy();
});
