import { expect, it } from 'vitest';
import { methodSampleWitness } from './methodSampleProof';
import { sampleTestSources } from './methodSampleTestFixtures';
import { methodSampleSelectionView, replaceMethodSample, suggestMethodSamples, type MethodSampleOption } from './methodSampleSelection';
import { METHOD_MODEL_COPY } from './methodModelCopy';

async function options(): Promise<MethodSampleOption[]> {
  return Promise.all((await sampleTestSources(6)).map(async (source, i) => ({ sample: (await methodSampleWitness(`photo-${i}`, source))!, group: i < 2 ? 'plain' : i < 4 ? 'dark' : 'glass',
    alpha: 1, plainBackground: i / 5, subjectConfidence: 0.9, tone: i / 5, materialRisk: i === 5 ? 1 : 0 })));
}
it('selects varied samples deterministically with stable order-independent tie breaks', async () => {
  const inventory = await options(), before = structuredClone(inventory);
  const selection = suggestMethodSamples(inventory);
  expect(selection.canTry).toBe(true);
  expect(selection.uncoveredGroups).toEqual([]);
  expect(suggestMethodSamples([...inventory].reverse())).toEqual(selection);
  expect(inventory).toEqual(before);
});
it('lets a person replace any sample and reports uncovered groups and unknown features', async () => {
  const inventory = await options();
  Object.assign(inventory[0]!, { materialRisk: null });
  const view = replaceMethodSample(inventory, ['photo-0', 'photo-2', 'photo-4'], 'photo-4', 'photo-1');
  expect(view.selected.map(o => o.sample.id)).toEqual(['photo-0', 'photo-2', 'photo-1']);
  expect(view.uncoveredGroups).toEqual(['glass']);
  expect(view.coverageMessage).toBe(METHOD_MODEL_COPY.uncovered);
  expect(view.featureMessage).toBe(METHOD_MODEL_COPY.unknownFeatures);
  expect(view.canTry).toBe(true);
});
it('requires 3–5 distinct original photos without inventing samples or measurements', async () => {
  const inventory = await options();
  expect(suggestMethodSamples(inventory.slice(0, 2)).canTry).toBe(false);
  expect(methodSampleSelectionView(inventory, ['photo-0', 'photo-0', 'photo-1']).canTry).toBe(false);
  expect(methodSampleSelectionView(inventory, ['photo-0', 'photo-1', 'missing']).canTry).toBe(false);
  expect(methodSampleSelectionView(inventory, inventory.map(o => o.sample.id)).message).toBe(METHOD_MODEL_COPY.tooManySamples);
  expect(suggestMethodSamples(inventory, 5).selected).toHaveLength(5);
});
