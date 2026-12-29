// @vitest-environment node
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import type { OpenHeldPhoto } from './showProductReview';
import { findOutline } from './foundOutlines';

it('lets go of the photo once its outline is found', async () => {
  setFlagsFromString('--expose-gc');
  const collect = runInNewContext('gc') as () => void;
  let photo: WeakRef<Uint8Array> | undefined;
  const open = async () => {
    const rgba = new Uint8Array(4_000_000);
    photo = new WeakRef(rgba);
    return { shown: null, beside: { keep: async () => true, hasNewer: async () => false }, session: { photo: { width: 2, height: 2, rgba },
      whole: async () => new Uint8Array(4).fill(255), look: async () => ({ places: [], stop: null, faults: [] }), picture: async () => ({ blob: new Blob(), places: [] }) } } as unknown as OpenHeldPhoto;
  };
  const found = await findOutline({ id: 'a', title: 'a', open }, new AbortController().signal);
  for (let i = 0; i < 5 && photo!.deref(); i += 1) { await new Promise(resolve => { setTimeout(resolve, 5); }); collect(); }
  expect(photo!.deref()).toBeUndefined();
  expect(found).toMatchObject({ id: 'a', torn: false });
});
