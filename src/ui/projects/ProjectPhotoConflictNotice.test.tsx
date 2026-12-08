// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { makeSingleLayerDocument } from '@/test/factories';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ProjectPhotoConflictNotice } from './ProjectPhotoConflictNotice';
import { PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';

it('tells the person their edits are still open next to Reload Latest and Save as New Version', () => {
  const photo: LibraryDocumentRef = {
    id: 'photo', title: 'Photo', width: 2, height: 2, layerCount: 1, addedAt: 1, thumbnail: null,
    source: { kind: 'snapshot', fidelity: 'editable', tileDocumentId: 'head' },
  };
  const project: LibraryProject = { id: 'project', name: 'Photos', createdAt: 1, updatedAt: 2, documents: [photo] };
  render(<ProjectPhotoConflictNotice actions={{} as CanvasActions} document={makeSingleLayerDocument()} forced onSaveAsNew={vi.fn()}
    photo={photo} project={project} tabId="tab" />);
  expect(screen.getByRole('alert').textContent).toBeTruthy();
  expect(screen.getByText(COPY.conflictEditsOpen)).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.reloadLatest })).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.saveAsNewVersion })).toBeTruthy();
});
