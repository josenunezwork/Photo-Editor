// Vocabulary of the project page's copy: one word per idea, so a person never has to translate.

import { describe, expect, it } from 'vitest';

import { PROJECT_AUTOMATION_APPLY_COPY, PROJECT_AUTOMATION_LOCAL_COPY } from '@/ui/automation/projectMission/projectAutomationWorkspaceCopy';
import { PROJECT_DETAIL_COPY, PROJECT_DOCUMENT_SELECTION_COPY } from './projectDetailCopy';
import { PROJECT_CHANGE_STILL_FINISHING } from './refusedProjectControlCopy';

describe('project page words', () => {
  it('calls holding a version "Pin", never "Keep", which belongs to drafts', () => {
    expect(PROJECT_DETAIL_COPY.pinVersion('v2')).toBe('Pin v2');
    expect(PROJECT_DETAIL_COPY.unpinVersion('v2')).toBe('Unpin v2');
    expect(PROJECT_DETAIL_COPY.pinVersionTooltip).toBe('Pin this version so it is never removed automatically');
    expect(PROJECT_DETAIL_COPY.unpinVersionTooltip).toBe('Pinned. Click to unpin; it can then be replaced when space runs out.');
    expect(PROJECT_DETAIL_COPY.versionPinnedBadge).toBe('Pinned');
  });

  it('says one retry in one voice: Try Again, with Save Again and Try Failed Again where the object matters', () => {
    expect(PROJECT_DETAIL_COPY.openRetry).toBe('Try Again');
    expect(PROJECT_DETAIL_COPY.notesRetry).toBe('Save Again');
    expect(PROJECT_DOCUMENT_SELECTION_COPY.retry).toBe('Try Failed Again');
    expect(PROJECT_DETAIL_COPY.openLinkedPermissionDenied).toContain('Click Try Again and grant access');
    for (const word of [PROJECT_DETAIL_COPY.openRetry, PROJECT_DETAIL_COPY.notesRetry, PROJECT_DOCUMENT_SELECTION_COPY.retry, PROJECT_DETAIL_COPY.openLinkedPermissionDenied]) expect(word).not.toMatch(/Retry/);
  });

  it('says "photo" in the failures that sit beside Remove, Export and Open, as the buttons do', () => {
    const lines = [
      PROJECT_DETAIL_COPY.addDocumentFailed, PROJECT_DETAIL_COPY.exportFailed, PROJECT_DETAIL_COPY.removeDocumentFailed,
      PROJECT_DETAIL_COPY.openDocumentFailed, PROJECT_DOCUMENT_SELECTION_COPY.mutationFailed, PROJECT_DOCUMENT_SELECTION_COPY.sourceChanged,
      PROJECT_CHANGE_STILL_FINISHING,
    ];
    for (const line of lines) expect(line).not.toMatch(/document/i);
    expect(PROJECT_DETAIL_COPY.removeDocumentFailed).toBe('Couldn’t remove the photo. Check the project and try again.');
  });

  it('says one sentence for a browser download: sent to your browser downloads, never that it saved', () => {
    expect(PROJECT_DOCUMENT_SELECTION_COPY.summary(0, 0, 0, 0, 0, 2)).toBe('2 photos sent to your browser downloads');
    for (const line of [PROJECT_DOCUMENT_SELECTION_COPY.summary(0, 0, 0, 0, 0, 2)]) expect(line).not.toMatch(/started|requested/);
  });

  it('words the web backup and per-photo download the same way, and still does not claim it saved', () => {
    expect(PROJECT_DETAIL_COPY.archivePartialRequested).toBe('Sent the backup to your browser downloads. Check it arrived before asking for another copy; GIMPshop Web cannot confirm it saved.');
    expect(PROJECT_DOCUMENT_SELECTION_COPY['download-requested']).toBe('Sent to your browser downloads');
  });

  it('starts every failure with "Couldn’t", the voice of Accounts and the rest of the app', () => {
    const walk = (value: unknown): string[] => typeof value === 'string' ? [value]
      : value && typeof value === 'object' ? Object.values(value).flatMap(walk) : [];
    for (const line of [...walk(PROJECT_DETAIL_COPY), ...walk(PROJECT_DOCUMENT_SELECTION_COPY)]) expect(line).not.toMatch(/(^|\. )Could not /);
    expect(PROJECT_DETAIL_COPY.pinVersionFailed).toBe('Couldn’t update version pin.');
    expect(PROJECT_DETAIL_COPY.colorSaveFailed('Shop')).toBe('Couldn’t save the color for “Shop”.');
  });

  it('names the recipe row by what it applies, so it never reads as a second kind of Look', () => {
    expect(PROJECT_DETAIL_COPY.runRecipe).toBe('Apply Recorded Steps…');
    expect(PROJECT_DETAIL_COPY.recipeNeedsPhotos).toBe('Add photos before applying recorded steps');
    expect(PROJECT_DETAIL_COPY.recipeIngestBusy).toBe('Finish adding files before applying recorded steps');
    expect(PROJECT_AUTOMATION_LOCAL_COPY.title).toBe('Apply Recorded Steps');
    expect(PROJECT_AUTOMATION_APPLY_COPY.action(38)).toBe('Apply to 38 Photos');
    expect(PROJECT_AUTOMATION_LOCAL_COPY.submitted).toBe('You can close this window. The run continues while GIMPshop Web stays open.');
    const applyLines = Object.values(PROJECT_AUTOMATION_LOCAL_COPY).map(line => (typeof line === 'function' ? line('running') : line));
    for (const line of applyLines) expect(line).not.toMatch(/recipe/i);
    for (const line of [PROJECT_DETAIL_COPY.runRecipe, PROJECT_DETAIL_COPY.recipeNeedsPhotos, PROJECT_DETAIL_COPY.recipeIngestBusy]) expect(line).not.toMatch(/recipe/i);
  });
});
