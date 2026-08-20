/**
 * The designer-loop task packs.
 *
 * Split out of the 3,123-line `recipes.ts` at IMP55; `recipes.ts` re-exports
 * everything so no importer had to change in the same commit that moved it.
 */

import type { AutomationDesignerLoopTaskPack } from './recipeTypes';

export const AUTOMATION_DESIGNER_LOOP_TASK_PACKS: AutomationDesignerLoopTaskPack[] = [
  {
    id: 'social-launch-variant-pack',
    title: 'Social Launch Variants',
    task: 'Turn one campaign brief into square social proofs across several headline and accent variants.',
    loop: 'social-variants',
    description: 'Creates a 1080 square canvas, applies an editable campaign look, adds templated headline text, and exports named proofs for each variant.',
    handoffChecks: [
      'Confirm headline line breaks and brand color contrast.',
      'Copy the Run Report before sending proofs back to the client.',
    ],
    command: {
      command: 'create-and-run-recipe-json-variants',
      payload: {
        document: { width: 1080, height: 1080, name: 'Agent social launch variants', dpi: 72 },
        json: {
          id: 'agent-social-launch-variants',
          name: 'Agent Social Launch Variants',
          description: 'Generate editable square launch proofs with campaign-specific headlines and accents.',
          loop: 'social-variants',
          tags: ['agent', 'social', 'launch', 'variants'],
          parameters: [
            { id: 'headline', label: 'Headline', required: true, defaultValue: 'Launching Friday' },
            { id: 'accent', label: 'Accent color', required: true, defaultValue: '#3b82f6' },
            { id: 'suffix', label: 'Export suffix', defaultValue: 'launch-square' },
          ],
          steps: [
            { type: 'apply-look-preset', presetId: 'teal-orange' },
            { type: 'apply-photo-action', action: 'dehaze' },
            { type: 'set-foreground-color', color: '{{accent}}' },
            {
              type: 'add-text-layer',
              text: {
                name: '{{headline}} title',
                content: '{{headline}}',
                position: { x: 88, y: 132 },
                fontSize: 70,
                color: '{{accent}}',
                bold: true,
                align: 'left',
              },
            },
            { type: 'apply-layer-style-preset', presetId: 'sticker' },
            { type: 'export', export: { fileSuffix: '{{suffix}}', format: 'jpeg', quality: 0.9, background: 'white' } },
            { type: 'operator-note', note: 'Check final crop and brand contrast for {{headline}} before publishing.' },
          ],
        },
        jobs: [
          { name: 'Launch blue', variables: { headline: 'Launching Friday', accent: '#3b82f6', suffix: 'launch-blue' } },
          { name: 'Launch red', variables: { headline: 'Early Access', accent: '#ef4444', suffix: 'launch-red' } },
          { name: 'Launch green', variables: { headline: 'Try It Today', accent: '#22c55e', suffix: 'launch-green' } },
        ],
      },
    },
  },
  {
    id: 'thumbnail-ab-test-pack',
    title: 'Thumbnail A/B Test',
    task: 'Produce multiple editable YouTube or course-cover thumbnails from one title concept.',
    loop: 'thumbnail-cover',
    description: 'Creates a 16:9 canvas, applies a punchy grade, lays in large editable title text, and exports A/B thumbnail files.',
    handoffChecks: [
      'Open at small size and check whether the title still reads.',
      'Keep the better performing title as editable text for the next round.',
    ],
    command: {
      command: 'create-and-run-recipe-json-variants',
      payload: {
        document: { width: 1280, height: 720, name: 'Agent thumbnail A/B canvas', dpi: 72 },
        json: {
          id: 'agent-thumbnail-ab-test',
          name: 'Agent Thumbnail A/B Test',
          description: 'Create high-contrast editable thumbnail variants from a title and accent color.',
          loop: 'thumbnail-cover',
          tags: ['agent', 'thumbnail', 'ab-test'],
          parameters: [
            { id: 'title', label: 'Title', required: true, defaultValue: 'BIG IDEA' },
            { id: 'accent', label: 'Accent color', required: true, defaultValue: '#ffffff' },
            { id: 'suffix', label: 'Export suffix', defaultValue: 'thumbnail-a' },
          ],
          steps: [
            { type: 'apply-look-preset', presetId: 'dramatic' },
            { type: 'apply-photo-action', action: 'oil-paint' },
            {
              type: 'add-text-layer',
              text: {
                name: '{{title}} title',
                content: '{{title}}',
                position: { x: 72, y: 96 },
                fontSize: 92,
                color: '{{accent}}',
                bold: true,
                align: 'left',
              },
            },
            { type: 'apply-layer-style-preset', presetId: 'neon' },
            { type: 'export', export: { fileSuffix: '{{suffix}}', format: 'jpeg', quality: 0.88, background: 'black' } },
            { type: 'operator-note', note: 'Review {{title}} at mobile thumbnail size before choosing a winner.' },
          ],
        },
        jobs: [
          { name: 'Direct', variables: { title: 'BIG IDEA', accent: '#ffffff', suffix: 'thumbnail-direct' } },
          { name: 'Curiosity', variables: { title: 'WHAT CHANGED?', accent: '#facc15', suffix: 'thumbnail-curiosity' } },
        ],
      },
    },
  },
  {
    id: 'brand-watermark-proof-pack',
    title: 'Brand Watermark Proof',
    task: 'Create a reusable client proof with editable watermark text and export settings already attached.',
    loop: 'watermark-branding',
    description: 'Creates a square proof canvas, adds a placeholder brand mark, applies a soft shadow, and leaves an operator note for logo replacement.',
    handoffChecks: [
      'Replace the placeholder text with the real logo before final delivery.',
      'Verify watermark position does not cover the subject.',
    ],
    command: {
      command: 'create-and-run-recipe-json',
      payload: {
        document: { width: 1200, height: 1200, name: 'Agent brand watermark proof', dpi: 72 },
        json: {
          id: 'agent-brand-watermark-proof',
          name: 'Agent Brand Watermark Proof',
          description: 'Prepare an editable branded proof with placeholder watermark text and client-safe export settings.',
          loop: 'watermark-branding',
          tags: ['agent', 'brand', 'watermark', 'proof'],
          parameters: [
            { id: 'brand', label: 'Brand', required: true, defaultValue: 'BRAND' },
            { id: 'suffix', label: 'Export suffix', defaultValue: 'client-proof' },
          ],
          steps: [
            {
              type: 'add-text-layer',
              text: {
                name: '{{brand}} watermark',
                content: '{{brand}}',
                position: { x: 72, y: 72 },
                fontSize: 34,
                color: '#ffffff',
                bold: true,
                align: 'left',
              },
            },
            { type: 'apply-layer-style-preset', presetId: 'soft-shadow' },
            { type: 'export', export: { fileSuffix: '{{suffix}}', format: 'jpeg', quality: 0.86, background: 'white' } },
            { type: 'operator-note', note: 'Replace {{brand}} text with the final logo layer before delivery.' },
          ],
        },
        variables: { brand: 'NORTHSTAR', suffix: 'northstar-proof' },
      },
    },
  },
  {
    id: 'client-proof-handoff-pack',
    title: 'Client Proof Handoff',
    task: 'Prepare a review-ready proof canvas with clear review labels and a predictable export name.',
    loop: 'proofing-handoff',
    description: 'Creates a wide client proof canvas, applies a soft review look, adds editable proof copy, and exports a lightweight web proof.',
    handoffChecks: [
      'Attach the Run Report to the design review thread.',
      'Confirm the proof label matches the client revision round.',
    ],
    command: {
      command: 'create-and-run-recipe-json',
      payload: {
        document: { width: 1600, height: 1000, name: 'Agent client proof handoff', dpi: 72 },
        json: {
          id: 'agent-client-proof-handoff',
          name: 'Agent Client Proof Handoff',
          description: 'Build an editable proof handoff with review label text and a lightweight export.',
          loop: 'proofing-handoff',
          tags: ['agent', 'client', 'proof', 'handoff'],
          parameters: [
            { id: 'client', label: 'Client', required: true, defaultValue: 'Client' },
            { id: 'label', label: 'Proof label', required: true, defaultValue: 'Round 1 Proof' },
            { id: 'suffix', label: 'Export suffix', defaultValue: 'round-1-proof' },
          ],
          steps: [
            { type: 'apply-look-preset', presetId: 'portra-soft' },
            { type: 'apply-photo-action', action: 'adaptive-equalize' },
            {
              type: 'add-text-layer',
              text: {
                name: '{{client}} proof label',
                content: '{{client}} - {{label}}',
                position: { x: 72, y: 72 },
                fontSize: 44,
                color: '#ffffff',
                bold: true,
                align: 'left',
              },
            },
            { type: 'fit-to-window' },
            { type: 'export', export: { fileSuffix: '{{suffix}}', format: 'webp', quality: 0.82, scale: 0.5, background: 'white' } },
            { type: 'operator-note', note: 'Send {{client}} the proof export and include the copied Run Report for context.' },
          ],
        },
        variables: { client: 'Acme', label: 'Round 1 Proof', suffix: 'acme-round-1-proof' },
      },
    },
  },
];

export function automationDesignerLoopTaskPackCommandJson(pack: AutomationDesignerLoopTaskPack): string {
  return JSON.stringify(pack.command, null, 2);
}
