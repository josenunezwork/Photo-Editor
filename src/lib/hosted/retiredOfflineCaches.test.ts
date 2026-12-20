import { describe, expect, it } from 'vitest';
import { LOCAL_MODEL_CACHE } from '@/ui/canvas/segmentation-lazy/objectSegmentationRuntime';
import { LOCAL_UPSCALE_MODEL_CACHE } from '@/lib/automation/generalImage/upscaleLiteRt';
import { isRetiredOfflineCacheName } from './retiredOfflineCaches';

describe('isRetiredOfflineCacheName', () => {
  it('retires the shell caches of current and older offline builds', () => {
    for (const name of [
      'gimpshop-shell:https%3A%2F%2Feditor.test%2F:gimpshop-de063aadd',
      'gimpshop-room-test:https%3A%2F%2Feditor.test%2F',
      'gimpshop-v2',
      'gimpshop-de063aadd',
      'gimpshop-dev',
      'gimpshop-dev-m4x9q2',
    ]) expect(isRetiredOfflineCacheName(name), name).toBe(true);
  });

  it('keeps downloaded on-device models and caches it does not own', () => {
    for (const name of [
      LOCAL_MODEL_CACHE,
      LOCAL_UPSCALE_MODEL_CACHE,
      'gimpshop-local-models-v2',
      'gimpshop-something-new',
      'workbox-precache',
      'other-app-cache',
    ]) expect(isRetiredOfflineCacheName(name), name).toBe(false);
  });
});
