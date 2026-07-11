import { describe, expect, it } from 'vitest';

import {
  automationBatchReportMarkdown,
  automationExportFileName,
  automationRunReportMarkdown,
  automationVariantReportMarkdown,
  runAutomationBatch,
  runAutomationRecipe,
  runAutomationVariantQueue,
  type AutomationRuntime,
} from './runtime';
import type { AutomationRecipe } from './recipes';
import type { CanvasActionOutcome } from '@/ui/canvas/CanvasActionsContext';

function appliedPhotoOutcome(historyLabel: string): CanvasActionOutcome {
  return {
    documentRevisionAfter: 2,
    documentRevisionBefore: 1,
    historyLabel,
    sideEffect: 'document',
    status: 'applied',
  };
}

function makeRuntime(calls: string[]): AutomationRuntime {
  return {
    actions: {
      exportComposite: async (request) => {
        calls.push('export:' + request.fileName + ':' + request.format + ':' + (request.background ?? 'none'));
      },
      adaptiveEqualize: async () => {
        calls.push('photo:adaptive-equalize');
        return appliedPhotoOutcome('Adaptive equalize');
      },
      dehazeImage: async () => {
        calls.push('photo:dehaze');
        return appliedPhotoOutcome('Dehaze');
      },
      denoiseImage: async () => {
        calls.push('photo:denoise');
        return appliedPhotoOutcome('Non-local means denoise');
      },
      oilPaintImage: async () => {
        calls.push('photo:oil-paint');
        return appliedPhotoOutcome('Anisotropic Kuwahara');
      },
      fitToWindow: () => calls.push('fit'),
      openImageFile: async (file) => {
        calls.push('open:' + file.name);
      },
      resizeCanvas: (request) => {
        calls.push('resize:' + request.width.toString() + 'x' + request.height.toString() + ':' + (request.anchor ?? 'none'));
      },
      showToast: (message, tone) => {
        calls.push('toast:' + (tone ?? 'info') + ':' + message);
      },
    },
    editor: {
      addTextLayer: (request) => calls.push('text:' + request.content + ':' + (request.name ?? 'unnamed')),
      applyLayerStylePreset: (presetId) => calls.push('layer-style:' + presetId),
      applyLookPreset: (presetId) => calls.push('look:' + presetId),
      applyTextStylePreset: (presetId) => calls.push('text-style:' + presetId),
      getDocumentName: () => 'Client launch.png',
      hasDocument: () => true,
      setBackgroundColor: (color) => calls.push('background:' + color),
      setForegroundColor: (color) => calls.push('foreground:' + color),
    },
  };
}

describe('automation runtime', () => {
  it('builds stable export file names from document names and suffixes', () => {
    expect(automationExportFileName('Client launch.png', 'social square', 'jpg')).toBe('Client launch-social-square.jpg');
    expect(automationExportFileName('  ', '  ', 'png')).toBe('Untitled-automation.png');
  });

  it('runs editable, canvas, export, and note steps through the provided adapters', async () => {
    const calls: string[] = [];
    const recipe: AutomationRecipe = {
      id: 'agent-proof',
      name: 'Agent Proof',
      description: 'Exercise the automation runtime.',
      loop: 'proofing-handoff',
      tags: ['agent'],
      steps: [
        { type: 'apply-look-preset', presetId: 'clarity-pop' },
        { type: 'apply-photo-action', action: 'dehaze' },
        { type: 'add-text-layer', text: { content: 'Launch', name: 'Headline', fontSize: 64 } },
        { type: 'apply-layer-style-preset', presetId: 'soft-shadow' },
        { type: 'apply-text-style-preset', presetId: 'text-poster' },
        { type: 'set-foreground-color', color: '#112233' },
        { type: 'set-background-color', color: '#ffffff' },
        { type: 'resize-canvas', width: 1080, height: 1080, anchor: 'center' },
        { type: 'fit-to-window' },
        { type: 'export', export: { fileSuffix: 'proof', format: 'jpeg', background: 'white', quality: 0.9 } },
        { type: 'operator-note', note: 'Check logo placement before delivery.' },
      ],
    };

    const result = await runAutomationRecipe(recipe, makeRuntime(calls));

    expect(result).toMatchObject({ recipeId: 'agent-proof', recipeName: 'Agent Proof' });
    expect(result.documentName).toBe('Client launch.png');
    expect(result.exportFiles).toEqual(['Client launch-proof.jpg']);
    expect(result.notes).toEqual(['Check logo placement before delivery.']);
    expect(result.parameters).toEqual({});
    expect(result.steps).toHaveLength(recipe.steps.length);
    expect(result.steps[9]?.artifact).toMatchObject({ fileName: 'Client launch-proof.jpg', format: 'jpeg', scale: 1 });
    expect(result.steps[result.steps.length - 1]?.status).toBe('noted');
    expect(automationRunReportMarkdown(result)).toContain('## Exports\n\n- Client launch-proof.jpg');
    expect(automationRunReportMarkdown(result)).toContain('## Operator Notes\n\n- Check logo placement before delivery.');
    expect(calls).toEqual([
      'look:clarity-pop',
      'photo:dehaze',
      'text:Launch:Headline',
      'layer-style:soft-shadow',
      'text-style:text-poster',
      'foreground:#112233',
      'background:#ffffff',
      'resize:1080x1080:center',
      'fit',
      'export:Client launch-proof.jpg:jpeg:white',
      'toast:info:Check logo placement before delivery.',
    ]);
  });

  it('awaits deferred photo actions before advancing to later steps', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);
    const deferred: { finish?: () => void } = {};

    if (!runtime.actions) {
      throw new Error('Expected automation actions in the test runtime.');
    }

    runtime.actions.denoiseImage = () => new Promise<CanvasActionOutcome>((resolve) => {
      calls.push('photo:denoise:start');
      deferred.finish = () => {
        calls.push('photo:denoise:finish');
        resolve(appliedPhotoOutcome('Non-local means denoise'));
      };
    });

    const run = runAutomationRecipe({
      id: 'await-photo-action',
      name: 'Await Photo Action',
      description: 'Prove exports cannot outrun deferred pixel work.',
      loop: 'product-cleanup',
      tags: ['sequencing'],
      steps: [
        { type: 'apply-photo-action', action: 'denoise' },
        { type: 'export', export: { fileSuffix: 'after-denoise', format: 'png' } },
      ],
    }, runtime);

    await Promise.resolve();
    expect(calls).toEqual(['photo:denoise:start']);

    if (!deferred.finish) {
      throw new Error('Deferred photo action did not start.');
    }

    deferred.finish();
    await run;

    expect(calls).toEqual([
      'photo:denoise:start',
      'photo:denoise:finish',
      'export:Client launch-after-denoise.png:png:none',
    ]);
  });

  it('stops a recipe before export when a photo action reports a no-op', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);

    if (!runtime.actions) {
      throw new Error('Expected automation actions in the test runtime.');
    }

    runtime.actions.denoiseImage = async () => ({
      documentRevisionAfter: 1,
      documentRevisionBefore: 1,
      reason: 'Select an unlocked raster layer to denoise.',
      sideEffect: 'document',
      status: 'no-op',
    });

    await expect(runAutomationRecipe({
      id: 'reject-no-op',
      name: 'Reject No-op',
      description: 'Do not export when the requested edit was unavailable.',
      loop: 'product-cleanup',
      tags: ['sequencing'],
      steps: [
        { type: 'apply-photo-action', action: 'denoise' },
        { type: 'export', export: { fileSuffix: 'should-not-exist', format: 'png' } },
      ],
    }, runtime)).rejects.toThrow('Select an unlocked raster layer to denoise.');

    expect(calls.some((call) => call.startsWith('export:'))).toBe(false);
  });

  it('rejects a nominally applied document action when its revision did not change', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);

    if (!runtime.actions) {
      throw new Error('Expected automation actions in the test runtime.');
    }

    runtime.actions.denoiseImage = async () => ({
      documentRevisionAfter: 7,
      documentRevisionBefore: 7,
      sideEffect: 'document',
      status: 'applied',
    });

    await expect(runAutomationRecipe({
      id: 'reject-unchanged-revision',
      name: 'Reject Unchanged Revision',
      description: 'Require revision evidence for document mutations.',
      loop: 'product-cleanup',
      tags: ['sequencing'],
      steps: [{ type: 'apply-photo-action', action: 'denoise' }],
    }, runtime)).rejects.toThrow('Denoise did not change the editor.');
  });

  it('runs resolved parameterized recipes and includes variables in reports', async () => {
    const calls: string[] = [];
    const recipe: AutomationRecipe = {
      id: 'variant-proof',
      name: 'Variant Proof',
      description: 'Reuse the same recipe with per-job values.',
      loop: 'social-variants',
      tags: ['variant'],
      parameters: [
        { id: 'headline', label: 'Headline', required: true },
        { id: 'accent', label: 'Accent', required: true, defaultValue: '#3b82f6' },
        { id: 'suffix', label: 'Suffix', defaultValue: 'variant' },
      ],
      steps: [
        { type: 'set-foreground-color', color: '{{accent}}' },
        { type: 'add-text-layer', text: { content: '{{headline}}', color: '{{accent}}', name: '{{headline}}' } },
        { type: 'export', export: { fileSuffix: '{{suffix}}', format: 'png' } },
        { type: 'operator-note', note: 'Proof {{headline}} before posting.' },
      ],
    };

    const result = await runAutomationRecipe(recipe, makeRuntime(calls), { headline: 'New drop', suffix: 'new-drop' });
    const report = automationRunReportMarkdown(result);

    expect(result.parameters).toEqual({ accent: '#3b82f6', headline: 'New drop', suffix: 'new-drop' });
    expect(result.exportFiles).toEqual(['Client launch-new-drop.png']);
    expect(report).toContain('## Parameters\n\n- accent: #3b82f6\n- headline: New drop\n- suffix: new-drop');
    expect(calls).toContain('text:New drop:New drop');
    expect(calls).toContain('toast:info:Proof New drop before posting.');
  });

  it('requires an open document before running recipes', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);

    runtime.editor.hasDocument = () => false;

    await expect(runAutomationRecipe({
      id: 'needs-doc',
      name: 'Needs Doc',
      description: 'Should fail without a document.',
      loop: 'proofing-handoff',
      tags: ['test'],
      steps: [{ type: 'fit-to-window' }],
    }, runtime)).rejects.toThrow('Open or create a document');
    expect(calls).toEqual([]);
  });

  it('builds batch reports across source files', async () => {
    const calls: string[] = [];
    const recipe: AutomationRecipe = {
      id: 'batch-proof',
      name: 'Batch Proof',
      description: 'Export a proof for every source file.',
      loop: 'proofing-handoff',
      tags: ['batch'],
      steps: [
        { type: 'export', export: { fileSuffix: 'proof', format: 'png', background: 'transparent' } },
      ],
    };
    const firstFile = new File(['a'], 'first.png', { type: 'image/png' });
    const secondFile = new File(['b'], 'second.png', { type: 'image/png' });
    const result = await runAutomationBatch(recipe, [firstFile, secondFile], makeRuntime(calls));

    expect(result.processedFileCount).toBe(2);
    expect(result.exportFiles).toEqual(['Client launch-proof.png', 'Client launch-proof.png']);
    expect(result.files.map((file) => file.name)).toEqual(['first.png', 'second.png']);
    expect(automationBatchReportMarkdown(result)).toContain('- Source files: 2');
    expect(automationBatchReportMarkdown(result)).toContain('- first.png: 1 steps, 1 exports');
    expect(calls.filter((call) => call.startsWith('open:'))).toEqual(['open:first.png', 'open:second.png']);
  });

  it('runs variant queues with different parameter sets on the active document', async () => {
    const calls: string[] = [];
    const recipe: AutomationRecipe = {
      id: 'variant-queue',
      name: 'Variant Queue',
      description: 'Run copy variants.',
      loop: 'social-variants',
      tags: ['variant'],
      parameters: [
        { id: 'headline', label: 'Headline', required: true },
        { id: 'accent', label: 'Accent', defaultValue: '#3b82f6' },
      ],
      steps: [
        { type: 'set-foreground-color', color: '{{accent}}' },
        { type: 'add-text-layer', text: { content: '{{headline}}', name: '{{headline}}', color: '{{accent}}' } },
        { type: 'operator-note', note: 'Review {{headline}}.' },
      ],
    };

    const result = await runAutomationVariantQueue(recipe, [
      { name: 'Blue', variables: { headline: 'Blue sale' } },
      { name: 'Red', variables: { accent: '#ef4444', headline: 'Red sale' } },
    ], makeRuntime(calls));
    const report = automationVariantReportMarkdown(result);

    expect(result.processedVariantCount).toBe(2);
    expect(result.variants.map((variant) => variant.name)).toEqual(['Blue', 'Red']);
    expect(result.notes).toEqual(['Review Blue sale.', 'Review Red sale.']);
    expect(report).toContain('# Automation Variants: Variant Queue');
    expect(report).toContain('### Blue\n- accent: #3b82f6\n- headline: Blue sale');
    expect(report).toContain('### Red\n- accent: #ef4444\n- headline: Red sale');
    expect(calls.filter((call) => call.startsWith('text:'))).toEqual(['text:Blue sale:Blue sale', 'text:Red sale:Red sale']);
  });
});
