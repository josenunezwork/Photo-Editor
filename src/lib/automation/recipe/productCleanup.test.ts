import { describe, expect, it, vi } from 'vitest';
import { BUILT_IN_AUTOMATION_RECIPES } from './builtInRecipes';
import { runAutomationRecipeWhileExclusive, type AutomationRuntime } from './runtime';
import { automationBatchReportMarkdown } from './automationRunReports';
import { validateAutomationRecipe } from './recipeValidation';
const recipe = BUILT_IN_AUTOMATION_RECIPES.find(entry => entry.id === 'product-cleanup-white-bg')!;
function fixture() {
  const exports = vi.fn(async () => undefined);
  const isolate = vi.fn(async () => ({ status: 'ready' as const }));
  const runtime: AutomationRuntime = {
    actions: { isolateSubject: isolate, exportComposite: exports, fitToWindow() {}, resizeCanvas() {} },
    editor: { hasDocument: () => true, getDocumentName: () => 'Product', addTextLayer() {}, applyLayerStylePreset() {}, applyLookPreset() {}, applyTextStylePreset() {}, setBackgroundColor() {}, setForegroundColor() {} },
  };
  return { runtime, exports, isolate };
}
describe('Product Cleanup White BG', () => {
  it('isolates before exporting white and transparent assets with no colour, contrast or smoothing operations', async () => {
    expect(recipe.steps.map(step => step.type)).toEqual(['isolate-subject', 'operator-note', 'export', 'export']);
    const f = fixture();
    const result = await runAutomationRecipeWhileExclusive(recipe, f.runtime);
    expect(f.isolate).toHaveBeenCalledOnce();
    expect(result.exportFiles).toHaveLength(2);
    expect(f.exports.mock.calls).toMatchObject([[{ format: 'jpeg', background: 'white' }], [{ format: 'png', background: 'transparent' }]]);
  });
  it('stops before either export and returns a per-photo check when the matte is not confident', async () => {
    const f = fixture();
    f.runtime.actions!.isolateSubject = async () => ({ status: 'needs-check', reason: 'Needs a check' });
    const result = await runAutomationRecipeWhileExclusive(recipe, f.runtime);
    expect(result).toMatchObject({ needsCheck: 'Needs a check', exportFiles: [], notes: ['Needs a check'] });
    expect(f.exports).not.toHaveBeenCalled();
    const report = automationBatchReportMarkdown({ recipeId: recipe.id, recipeName: recipe.name, processedFileCount: 1, exportFiles: [], notes: [], files: [{ name: 'Product', result }] });
    expect(report).toContain('- Product: Needs a check');
  });
  it('reports a check when local cutout capability is unavailable instead of exporting the unchanged scene', async () => {
    const f = fixture(); delete f.runtime.actions!.isolateSubject;
    expect((await runAutomationRecipeWhileExclusive(recipe, f.runtime)).needsCheck).toContain('Needs a check');
    expect(f.exports).not.toHaveBeenCalled();
  });
  it('only admits isolation first, so needs-check never follows an earlier export', () => {
    expect(validateAutomationRecipe(recipe).ok).toBe(true);
    expect(validateAutomationRecipe({ ...recipe, steps: [recipe.steps[2], recipe.steps[0]] }).ok).toBe(false);
  });
});
