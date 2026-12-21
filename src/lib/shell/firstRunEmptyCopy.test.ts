import { describe, expect, it } from 'vitest';

import { layerListEmptyState } from '@/lib/layer/layerMeta';
import { historyPanelEmptyState } from '@/state/history';

import { FIRST_RUN_EMPTY_COPY } from './firstRunEmptyCopy';

describe('empty dock panels with no photo open', () => {
  it('Layers, History and Adjust name the same state the same way', () => {
    expect(layerListEmptyState({ hasDocument: false }).title).toBe('No photo open');
    expect(historyPanelEmptyState({ filtering: false, hasDocument: false })?.title).toBe('No photo open');
    expect(FIRST_RUN_EMPTY_COPY.propertiesPhotoTitle).toBe('No photo open');
  });
});
