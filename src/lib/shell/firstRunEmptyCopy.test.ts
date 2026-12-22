import { describe, expect, it } from 'vitest';

import { layerListEmptyState } from '@/lib/layer/layerPanelMeta';
import { historyPanelEmptyState } from '@/lib/history/historyPanelView';

import { FIRST_RUN_EMPTY_COPY } from './firstRunEmptyCopy';

describe('empty dock panels with no photo open', () => {
  it('Layers, History and Adjust name the same state the same way', () => {
    expect(layerListEmptyState({ hasDocument: false }).title).toBe('No photo open');
    expect(historyPanelEmptyState({ filtering: false, hasDocument: false })?.title).toBe('No photo open');
    expect(FIRST_RUN_EMPTY_COPY.propertiesPhotoTitle).toBe('No photo open');
  });

  it('says every empty promise the same way: appears here', async () => {
    const { RECENTS_SECTION_COPY } = await import('@/ui/hub/recentsSectionCopy');
    const { recentFilesEmptyState } = await import('@/lib/recent/recentFilesCopy');
    const { ACTIVITY_COPY } = await import('@/ui/automation/agentRun/creative/partner/activity/activityCopy');
    expect(FIRST_RUN_EMPTY_COPY.historyFirstEdit).toBe('No edits yet. Each change you make appears here; Undo steps back.');
    expect(ACTIVITY_COPY.empty).toBe('No requests yet. What you ask for appears here.');
    // One list, one sentence: the Recents page and the Recent Files dialog.
    expect(recentFilesEmptyState({ hasEntries: false, query: '' })?.body).toBe(RECENTS_SECTION_COPY.emptyDescription);
    for (const line of [FIRST_RUN_EMPTY_COPY.historyFirstEdit, ACTIVITY_COPY.empty, RECENTS_SECTION_COPY.emptyDescription]) {
      expect(line).not.toMatch(/show up|it will appear/);
    }
  });
});
