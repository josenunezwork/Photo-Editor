import { describe, expect, it } from 'vitest';
import { validateAutomationRecipe } from './recipeValidation';

const recipe = (options: Record<string, unknown>) => ({
  id: 'export-options', name: 'Export Options', description: 'Export locally.', loop: 'product-cleanup', tags: [],
  steps: [{ type: 'export', export: { fileSuffix: 'export', format: 'jpeg', ...options } }],
});
describe('batch export options', () => {
  it.each(['png', 'jpeg', 'webp', 'avif', 'tiff', 'bmp', 'pdf'])('admits existing %s writers with explicit delivery settings', (format) => {
    expect(validateAutomationRecipe(recipe({ format, preset: 'web', metadataPolicy: 'strip-all', resize: { mode: 'long-edge', value: 2048 } }))).toEqual({ ok: true, errors: [] });
  });
  it.each([
    { preset: 'unknown' }, { metadataPolicy: 'upload' }, { quality: NaN },
    { resize: { mode: 'pixels', width: -1, height: 1 } }, { resize: { mode: 'percent', value: 0 } },
    { resize: { mode: 'long-edge', value: 2048, script: 'arbitrary' } },
  ])('refuses malformed options %j', (options) => {
    expect(validateAutomationRecipe(recipe(options)).ok).toBe(false);
  });
});
