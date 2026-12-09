// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { reportObjectModelDownload } from '@/lib/segmentation/objectModelDownload';
import { CATALOGUE_LOOK_PROPOSAL_COPY as COPY } from './catalogueLookProposalCopy';
import { useObjectModelDownload } from './useObjectModelDownload';

afterEach(() => { cleanup(); reportObjectModelDownload(null); });

it('names the size from the download it reports, and how far it has got', () => {
  expect(COPY.downloadingModel({ loaded: 0, total: SALIENT_OBJECT_MODEL.byteLength })).toBe('Downloading the look model (176 MB, once)… 0%');
  expect(COPY.downloadingModel({ loaded: 42_000_000, total: 100_000_000 })).toBe('Downloading the look model (100 MB, once)… 42%');
  // Never reads 100% before the last byte is in.
  expect(COPY.downloadingModel({ loaded: 99_999_999, total: 100_000_000 })).toBe('Downloading the look model (100 MB, once)… 99%');
});

it('shows the line only while a download is reported, and nothing once it is over', () => {
  const { result } = renderHook(() => useObjectModelDownload());
  expect(result.current).toBeNull();
  act(() => reportObjectModelDownload({ loaded: 50, total: 200 }));
  expect(result.current).toEqual({ loaded: 50, total: 200 });
  act(() => reportObjectModelDownload({ loaded: 150, total: 200 }));
  expect(result.current).toEqual({ loaded: 150, total: 200 });
  act(() => reportObjectModelDownload(null));
  expect(result.current).toBeNull();
});
