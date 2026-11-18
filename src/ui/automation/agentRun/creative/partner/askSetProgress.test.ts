import { describe, expect, it } from 'vitest';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetCopy';
import { askSetProgress } from './askSetProgress';
import type { AskSetTileView } from './useAskSetController';

function view(statuses: AskSetTileView['status'][], preparing = true) {
  return { preparing, keepingAll: false, keepProgress: null,
    tiles: statuses.map(status => ({ status, afterUrl: status === 'ready' ? 'blob:preview' : null,
      skipped: false, isReferenceSource: false, matteConfidence: 'high' as const })) };
}

describe('set progress', () => {
  it('counts actual tiles rather than an old preparation counter', () => {
    expect(askSetProgress(view(['ready', 'ready', 'preparing']))).toBe(COPY.preparingProgress(2, 3));
  });
  it('shows ready once every tile settles, including when a preparation flag arrives late', () => {
    expect(askSetProgress(view(['ready', 'ready', 'ready']))).toBe(COPY.readyCounts(3, 0, 0, 0));
    expect(askSetProgress(view(['ready', 'error'], false))).toBe(COPY.readyCounts(1, 0, 0, 0));
  });
});
