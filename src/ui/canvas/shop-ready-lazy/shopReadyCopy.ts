import type { ShopReadyStep } from '@/lib/layer/shopReadyPlan';

export const SHOP_READY_COPY = {
  title: 'Shop-Ready',
  history: 'Make Shop-Ready',
  finding: 'Finding the product…',
  making: 'Putting it on white…',
  onePhoto: 'Make Shop-Ready works on one photo. Hide or merge the other layers first.',
  locked: (name: string) => `“${name}” is locked. Unlock it first.`,
  masked: 'This photo already has a mask. Apply or delete the mask first.',
  busy: 'Finish the edit you are in first.',
  failed: 'The photo could not be made shop-ready, and nothing was changed. Try again, or edit the photo directly.',
  concerns: {
    blend: 'Parts of the product look just like the background. Check its cut-out first.',
    ground: 'The product is not on a plain background. Check its cut-out first.',
    shade: 'The cut-out may still hold the photo’s own shadow. Brush it away first.',
  },
  shadowUnfit: 'There is no ground under the product for a shadow.',
  mend: 'Mend Cut-Out',
  useCutout: 'Use This Cut-Out',
  export: 'Export for Shop…',
  close: 'Close',
  steps: {
    straighten: { name: 'Straighten', detail: 'Turns the photo until the product stands straight.', none: 'It already stands straight.' },
    background: { name: 'Background', detail: 'Puts the product on white. The rest of the photo stays behind the mask.', none: 'No product was found to cut out.' },
    shadow: { name: 'Shadow', detail: 'A soft shadow where the product touches the ground.', none: 'A shadow needs the white background.' },
    light: { name: 'Light', detail: 'Makes whites white and sharpens a little.', none: '' },
    square: { name: 'Square', detail: 'Centers the product in a square with even space around it.', none: '' },
  } satisfies Record<ShopReadyStep, { name: string; detail: string; none: string }>,
};
