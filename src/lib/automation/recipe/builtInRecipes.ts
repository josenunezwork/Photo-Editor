/**
 * The recipes that ship with the app.
 *
 * Split out of the 3,123-line `recipes.ts` at IMP55; `recipes.ts` re-exports
 * everything so no importer had to change in the same commit that moved it.
 */

import type { AutomationRecipe } from './recipeTypes';

export const BUILT_IN_AUTOMATION_RECIPES: AutomationRecipe[] = [
  {
    id: 'social-pack-starter',
    name: 'Social Pack Starter',
    loop: 'social-variants',
    description: 'Create an editable campaign look, add a reusable headline layer, and export square plus high-res proofs.',
    tags: ['social', 'campaign', 'variant'],
    steps: [
      { type: 'apply-look-preset', presetId: 'teal-orange' },
      {
        type: 'add-text-layer',
        text: {
          name: 'Campaign headline',
          content: 'Campaign headline',
          position: { x: 96, y: 144 },
          fontSize: 72,
          color: '#ffffff',
          bold: true,
          align: 'left',
        },
      },
      { type: 'apply-layer-style-preset', presetId: 'sticker' },
      { type: 'export', export: { fileSuffix: 'social-square', format: 'jpeg', quality: 0.9, scale: 1, background: 'white' } },
      { type: 'export', export: { fileSuffix: 'social-retina', format: 'png', scale: 2, background: 'transparent' } },
    ],
  },
  {
    id: 'product-cleanup-white-bg',
    name: 'Product Cleanup White BG',
    loop: 'product-cleanup',
    description: 'Run fast catalog corrections, keep them editable, and export marketplace-ready white background assets.',
    tags: ['product', 'catalog', 'marketplace'],
    steps: [
      { type: 'apply-look-preset', presetId: 'clarity-pop' },
      { type: 'apply-photo-action', action: 'adaptive-equalize' },
      { type: 'apply-photo-action', action: 'denoise' },
      { type: 'set-background-color', color: '#ffffff' },
      { type: 'operator-note', note: 'Use Select > Crop to Selection first when the product needs tighter framing.' },
      { type: 'export', export: { fileSuffix: 'marketplace-white', format: 'jpeg', quality: 0.92, scale: 1, background: 'white' } },
      { type: 'export', export: { fileSuffix: 'transparent-source', format: 'png', scale: 1, background: 'transparent' } },
    ],
  },
  {
    id: 'thumbnail-cover-system',
    name: 'Thumbnail Cover System',
    loop: 'thumbnail-cover',
    description: 'Build a high-contrast cover image with editable title text, pop styling, and web export settings.',
    tags: ['thumbnail', 'cover', 'title'],
    steps: [
      { type: 'apply-look-preset', presetId: 'dramatic' },
      { type: 'apply-photo-action', action: 'oil-paint' },
      {
        type: 'add-text-layer',
        text: {
          name: 'Thumbnail title',
          content: 'BIG IDEA',
          position: { x: 84, y: 108 },
          fontSize: 96,
          color: '#ffffff',
          bold: true,
          align: 'left',
        },
      },
      { type: 'apply-layer-style-preset', presetId: 'neon' },
      { type: 'export', export: { fileSuffix: 'thumbnail', format: 'jpeg', quality: 0.88, scale: 1, background: 'black' } },
    ],
  },
  {
    id: 'brand-watermark-export',
    name: 'Brand Watermark Export',
    loop: 'watermark-branding',
    description: 'Add a placeholder brand mark that can be edited, style it consistently, and export client-safe proofs.',
    tags: ['brand', 'watermark', 'client'],
    steps: [
      {
        type: 'add-text-layer',
        text: {
          name: 'Watermark',
          content: 'BRAND',
          position: { x: 64, y: 64 },
          fontSize: 32,
          color: '#ffffff',
          bold: true,
          align: 'left',
        },
      },
      { type: 'apply-layer-style-preset', presetId: 'soft-shadow' },
      { type: 'export', export: { fileSuffix: 'client-proof', format: 'jpeg', quality: 0.86, scale: 1, background: 'white' } },
      { type: 'operator-note', note: 'Replace the placeholder text with the client logo layer before final delivery.' },
    ],
  },
  {
    id: 'proof-sheet-handoff',
    name: 'Proof Sheet Handoff',
    loop: 'proofing-handoff',
    description: 'Prepare an editable proof version and package a predictable export for review conversations.',
    tags: ['proof', 'handoff', 'review'],
    steps: [
      { type: 'apply-look-preset', presetId: 'portra-soft' },
      { type: 'fit-to-window' },
      { type: 'export', export: { fileSuffix: 'proof', format: 'webp', quality: 0.82, scale: 0.5, background: 'white' } },
      { type: 'operator-note', note: 'Copy the Editor Handoff Pack after export to include document status, layers, and history.' },
    ],
  },
];
