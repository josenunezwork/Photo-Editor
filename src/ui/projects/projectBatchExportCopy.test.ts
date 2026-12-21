import { expect, it } from 'vitest';
import { PROJECT_BATCH_EXPORT_COPY as COPY } from './projectBatchExportCopy';
import { PROJECT_DOCUMENT_SELECTION_COPY } from './projectDetailCopy';
import { PROJECT_PHOTO_QUERY_COPY } from './projectPhotoQueryCopy';

it('names what a project exports, rates and filters "photos", not "documents"', () => {
  expect(COPY.tooltip).toBe('Export all photos');
  expect(COPY.label('Campaign')).toBe('Export all photos in Campaign');
  expect(COPY.all).toBe('All Photos');
  expect(COPY.scope('Campaign', COPY.all, 12)).toBe('“Campaign” · All Photos · 12 photos');
  expect(COPY.progress(3, 12, 3)).toContain('3 of 12 photos processed');
  expect(PROJECT_DOCUMENT_SELECTION_COPY.rating).toBe('Rating for selected photos');
  expect(PROJECT_PHOTO_QUERY_COPY.titlePlaceholder).toBe('Find a photo in this project…');
  expect(PROJECT_PHOTO_QUERY_COPY.empty).toBe('No photos match these filters.');
});

it('leaves a finished export or results band with "Done"', () => {
  expect(COPY.dismiss).toBe('Done');
  expect(PROJECT_DOCUMENT_SELECTION_COPY.dismiss).toBe('Done');
});
