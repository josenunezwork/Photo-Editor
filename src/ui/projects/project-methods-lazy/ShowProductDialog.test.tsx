// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { CloserLook } from '@/lib/automation/project/jobs/shownOutlinePlaces';
import type { LibraryProject } from '@/lib/library/types';
import { ShowProductDialog } from './ShowProductDialog';

const review = vi.hoisted(() => ({ openHeldPhoto: vi.fn(), keepShownOutline: vi.fn(async () => undefined), runWithShownOutline: vi.fn(async () => null) }));
vi.mock('./showProductReview', () => review);
vi.mock('./RgbaView', () => ({ RgbaView: () => null }));
vi.mock('@/ui/projects/away/objectModelAsk', () => ({ useObjectModelAsk: () => ({ state: 'on-device' }) }));
// jsdom has neither the theme's colors nor a canvas to draw the outline on.
vi.mock('@/lib/selection/subjectBackgroundFill', () => ({ parseHexBackgroundColor: () => [0, 0, 0] }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('takes an outline only with the places its edge check named, never from a press during the check', async () => {
  vi.stubGlobal('ImageData', class { readonly data: Uint8ClampedArray; constructor(width: number, height: number) { this.data = new Uint8ClampedArray(width * height * 4); } });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  let answer: (look: CloserLook) => void = () => undefined;
  const mask = new Uint8Array(16).fill(1), place = { left: 0, top: 0, right: 0.5, bottom: 0.5 };
  review.openHeldPhoto.mockResolvedValue({ shown: mask, session: {
    photo: { width: 4, height: 4, rgba: new Uint8Array(64) }, ask: vi.fn(), whole: () => Promise.resolve(mask), leftOut: () => Promise.resolve(null),
    look: () => new Promise<CloserLook>(settle => { answer = settle; }),
  } });
  render(<ShowProductDialog first={0} jobId="job" onChanged={vi.fn()} onClose={vi.fn()} photos={[{ ordinal: 0, documentRefId: 'photo', title: 'Mug' }]}
    project={{ id: 'project', createdAt: 1 } as unknown as LibraryProject} />);
  const use = () => document.querySelector<HTMLButtonElement>('[data-show-product-use]')!;
  await waitFor(() => expect(document.querySelector('[data-show-product-picture] canvas')).not.toBeNull());

  fireEvent.click(use());
  expect(review.keepShownOutline).not.toHaveBeenCalled();

  await act(async () => answer({ places: [place], stop: null, faults: [] }));
  fireEvent.click(use());
  expect(review.keepShownOutline).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.objectContaining({ places: [place] }));
});
