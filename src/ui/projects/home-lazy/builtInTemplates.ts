import { EMPTY_PROJECT_SETUP, type ProjectSetupV1 } from './projectTemplateStore';

export interface BuiltInTemplate { readonly id: string; readonly name: string; readonly setup: ProjectSetupV1 }

/**
 * Starting points named by the job. They set the photo grid and Instructions for Ask only: a look has to be tried on a
 * project's own photos, so none is promised here, and the summary beside each name says exactly what is set.
 */
export const BUILT_IN_TEMPLATES: readonly BuiltInTemplate[] = Object.freeze([
  {
    id: 'builtin-catalog-white', name: 'Product Catalog on White',
    setup: {
      ...EMPTY_PROJECT_SETUP,
      grid: { sort: 'title', size: 1, square: true, groupByProduct: true },
      instructions: {
        objective: 'Catalog photos of each product on plain white, all matching.',
        keep: ['The product’s shape, color and label exactly as photographed'],
        avoid: ['Props, added text and borders'],
        successChecks: ['The background is plain white to every edge', 'Each product is centered with even margins'],
      },
    },
  },
  {
    id: 'builtin-marketplace', name: 'Marketplace Listing',
    setup: {
      ...EMPTY_PROJECT_SETUP,
      grid: { sort: 'title', size: 2, square: true, groupByProduct: true },
      instructions: {
        objective: 'Listing photos that show clearly what the buyer gets.',
        keep: ['The product’s real color, proportions and any wear', 'Everything that is included in the box'],
        avoid: ['Added text, logos and watermarks', 'Props that are not for sale'],
        successChecks: ['The product fills most of the frame', 'Nothing is cut off at the edges'],
      },
    },
  },
  {
    id: 'builtin-social', name: 'Social Set',
    setup: {
      ...EMPTY_PROJECT_SETUP,
      grid: { sort: 'capture', size: 2, square: null, groupByProduct: false },
      instructions: {
        objective: 'A set of photos that look good side by side in a feed.',
        keep: ['The scene and the light of the original photo'],
        avoid: ['A plain cut-out look'],
        successChecks: ['The photos share one brightness and color mood', 'The product is the first thing you notice'],
      },
    },
  },
]);
