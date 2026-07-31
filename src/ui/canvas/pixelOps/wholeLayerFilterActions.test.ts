import { describe, expect, it, vi } from 'vitest';

import { createWholeLayerFilterActions } from './wholeLayerFilterActions';
import { WHOLE_LAYER_FILTERS } from './wholeLayerFilterRegistry';

describe('createWholeLayerFilterActions', () => {
  it('binds every declarative filter through the shared transaction runner', async () => {
    const run = vi.fn().mockResolvedValue({ documentRevisionAfter: 2, documentRevisionBefore: 1, sideEffect: 'document', status: 'applied' });
    const actions = createWholeLayerFilterActions(run);

    await actions.dehazeImage();

    expect(Object.keys(actions)).toEqual(Object.keys(WHOLE_LAYER_FILTERS));
    expect(run).toHaveBeenCalledWith(
      WHOLE_LAYER_FILTERS.dehazeImage.process,
      WHOLE_LAYER_FILTERS.dehazeImage.label,
      WHOLE_LAYER_FILTERS.dehazeImage.successMsg,
      WHOLE_LAYER_FILTERS.dehazeImage.noLayerMsg,
      undefined,
    );
  });
});
