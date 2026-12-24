/**
 * The recipes that ship with the app.
 *
 * Their text sizes, positions, layer styles and square crop are for a photo 1000 px on its shorter side;
 * `fitBuiltInRecipe` scales them to the photo. A recipe runs on photos nobody has seen, so every text needs a light and a dark tone of its own (dark
 * letters in the Sticker casing, or light ones in the Outline): one tone alone vanishes on a photo of that tone.
 */

import type { AutomationRecipe } from './recipeTypes';

export const BUILT_IN_AUTOMATION_RECIPES: AutomationRecipe[] = [
  {
    id: 'social-pack-starter',
    name: 'Social Pack Starter',
    loop: 'social-variants',
    description: 'Crop each photo to a centered square, add a campaign look and a headline layer, and export square plus high-res proofs.',
    tags: ['social', 'campaign', 'variant'],
    parameters: [
      { id: 'headline', label: 'Headline', description: 'Goes at the top of every photo.', required: true, defaultValue: 'New Arrival' },
    ],
    steps: [
      { type: 'resize-canvas', width: 1000, height: 1000, anchor: 'center' },
      { type: 'apply-look-preset', presetId: 'vivid' },
      {
        type: 'add-text-layer',
        text: {
          name: 'Campaign headline',
          content: '{{headline}}',
          position: { x: 56, y: 44 },
          fontSize: 68,
          color: '#1c1c1e',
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
    description: 'Isolate the subject on this device and export white JPEG and transparent PNG assets, preserving original colour, lettering and texture. Photos without a confident cutout need a check.',
    tags: ['product', 'catalog', 'marketplace'],
    steps: [
      { type: 'isolate-subject' },
      { type: 'operator-note', note: 'Use Select → Crop to Selection first when the product needs tighter framing.' },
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
    parameters: [
      { id: 'title', label: 'Title', description: 'Goes at the top of every photo.', required: true, defaultValue: 'BIG IDEA' },
    ],
    steps: [
      { type: 'apply-look-preset', presetId: 'vivid' },
      {
        type: 'add-text-layer',
        text: {
          name: 'Thumbnail title',
          content: '{{title}}',
          position: { x: 48, y: 40 },
          fontSize: 92,
          color: '#ffffff',
          bold: true,
          align: 'left',
        },
      },
      { type: 'apply-layer-style-preset', presetId: 'outline' },
      { type: 'export', export: { fileSuffix: 'thumbnail', format: 'jpeg', quality: 0.88, scale: 1, background: 'black' } },
    ],
  },
  {
    id: 'brand-watermark-export',
    name: 'Brand Watermark Export',
    loop: 'watermark-branding',
    description: 'Add a placeholder brand mark that can be edited, style it consistently, and export client-safe proofs.',
    tags: ['brand', 'watermark', 'client'],
    parameters: [
      { id: 'brand', label: 'Brand', description: 'Goes in the corner of every photo.', required: true, defaultValue: 'BRAND' },
    ],
    steps: [
      {
        type: 'add-text-layer',
        text: {
          name: 'Watermark',
          content: '{{brand}}',
          position: { x: 48, y: 44 },
          fontSize: 40,
          color: '#1c1c1e',
          bold: true,
          align: 'left',
        },
      },
      { type: 'apply-layer-style-preset', presetId: 'sticker' },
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
      { type: 'apply-look-preset', presetId: 'matte-fade' },
      { type: 'fit-to-window' },
      { type: 'export', export: { fileSuffix: 'proof', format: 'webp', quality: 0.82, scale: 0.5, background: 'white' } },
      { type: 'operator-note', note: 'Copy the Editor Handoff Pack after export to include document status, layers, and history.' },
    ],
  },
];
