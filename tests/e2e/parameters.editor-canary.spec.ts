import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

import { EDITOR_COMMAND_PARAMETERS_V1, type EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { WHOLE_LAYER_FILTER_COMMAND_IDS, WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';
import { WHOLE_LAYER_FILTERS } from '@/ui/canvas/pixelOps/wholeLayerFilterRegistry';
import { applyWholeLayerFilter } from '@/ui/canvas/pixelOps/wholeLayerFilterRun';
import { applyFeatherRadius, combineSelections } from '@/model/Selection';
import { selectByColor } from '@/tools/select/fuzzy';
import { colorRangeReference } from '@/lib/color/colorRange';

import { collectBrowserErrors, getStatus, openFreshEditor } from './helpers';

const imageDataUrl = 'data:image/png;base64,' + readFileSync('tests/fixtures/automation/parameterized-product.png').toString('base64');

async function pixels(page: Page) {
  return page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const layer = state.document?.layers[0];
    const image = layer && state.resourceBridge?.readLayerPixels?.(layer);
    if (!image) throw new Error('The fixture layer is unavailable.');
    return { width: image.width, height: image.height, data: Array.from(image.data) };
  });
}

test('every declared parameterized command completes with its values, no dialog, and exact Undo', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await page.evaluate(async (dataUrl) => {
    await window.gimpshopAutomation!.openImageDataUrl({ dataUrl, name: 'Synthetic SKU-005' });
  }, imageDataUrl);
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
  const original = await pixels(page);
  const image = { ...original, data: new Uint8ClampedArray(original.data) };
  const catalog = await page.evaluate(() => window.gimpshopAutomation!.listEditorCommands({ limit: 500 }));
  expect(catalog.commands.filter((command) => command.parameters).map((command) => command.id).sort())
    .toEqual(Object.keys(EDITOR_COMMAND_PARAMETERS_V1).sort());
  const exercised: string[] = [];

  for (const [method, id] of Object.entries(WHOLE_LAYER_FILTER_COMMAND_IDS)) {
    await test.step(id, async () => {
      const table = WHOLE_LAYER_FILTER_PARAMS[method]!;
      const parameters: Record<string, boolean | number | string> = {};
      for (const spec of table.params) {
        const fallback = table.defaults[spec.name];
        parameters[spec.name] = spec.kind === 'number' ? fallback === spec.min ? spec.max : spec.min
          : spec.kind === 'boolean' ? !fallback
            : spec.kind === 'enum' ? spec.options.find((value) => value !== fallback)!
              : '#123456';
      }
      const filter = WHOLE_LAYER_FILTERS[method as keyof typeof WHOLE_LAYER_FILTERS];
      const expected = applyWholeLayerFilter(filter, image, parameters);
      const defaults = applyWholeLayerFilter(filter, image, table.defaults);
      expect(Array.from(expected.data), 'the fixture distinguishes requested values from defaults').not.toEqual(Array.from(defaults.data));
      const before = await getStatus(page);
      const result = await page.evaluate((request) => window.gimpshopAutomation!.runEditorCommand(request), { id, parameters });
      expect(result.outcome).toBe('completed');
      expect(result.receipt).toMatchObject({ status: 'applied', sideEffect: 'document', documentRevisionBefore: before.document!.revision, documentRevisionAfter: before.document!.revision + 1 });
      expect(result.status.history.undoCount).toBe(before.history.undoCount + 1);
      expect((await pixels(page)).data).toEqual(Array.from(expected.data));
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.evaluate(() => window.gimpshopAutomation!.runEditorCommand({ id: 'editor.edit.undo' }));
      expect(await pixels(page)).toEqual(original);
      expect((await getStatus(page)).history.undoCount).toBe(before.history.undoCount);
      exercised.push(id);
    });
  }

  const parameters: EditorCommandParameters = { antialias: false, color: '#ffffff', criterion: 'green', feather: 2, mode: 'replace', threshold: 20 };
  const expected = combineSelections(null, applyFeatherRadius(selectByColor(image, colorRangeReference('#ffffff'), { antialias: false, criterion: 'green', threshold: 20 }), 2, true), 'replace', image.width, image.height);
  const before = await getStatus(page);
  const result = await page.evaluate((parameters) => window.gimpshopAutomation!.runEditorCommand({ id: 'editor.select.color-range', parameters }), parameters);
  expect(result.outcome).toBe('completed');
  expect(result.status.history.undoCount).toBe(before.history.undoCount + 1);
  const selection = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const selection = useEditorStore.getState().document?.selection;
    return selection ? { bounds: selection.bounds, data: Array.from(selection.data), feather: selection.feather } : null;
  });
  expect(selection).toEqual({ bounds: expected!.bounds, data: Array.from(expected!.data), feather: 2 });
  expect(selection!.data.some((value) => value > 0)).toBe(true);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.evaluate(() => window.gimpshopAutomation!.runEditorCommand({ id: 'editor.edit.undo' }));
  expect((await getStatus(page)).selection).toBeNull();
  exercised.push('editor.select.color-range');
  expect(exercised.sort()).toEqual(Object.keys(EDITOR_COMMAND_PARAMETERS_V1).sort());
  errors.assertClean();
});
