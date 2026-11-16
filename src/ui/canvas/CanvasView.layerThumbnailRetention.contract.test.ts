import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

/**
 * The layer-thumbnail effect is one block inside a 10k-line component, so the
 * retention rules that keep it *correct* are guarded here as source structure.
 * The retention algorithm itself is covered behaviourally in
 * `src/engine/CompositorReadback.thumbnailRetention.test.ts`.
 */
const source = readFileSync(new URL('./CanvasView.tsx', import.meta.url), 'utf8');

const START = 'const thumbnailDocumentId = document?.id ?? null;';
const END = 'const showZoomReadout = useCallback(';

function thumbnailEffect(): string {
  const start = source.indexOf(START);
  const end = source.indexOf(END, start);
  expect(start, 'the layer-thumbnail effect must exist').toBeGreaterThanOrEqual(0);
  expect(end, 'the layer-thumbnail effect must be bounded').toBeGreaterThan(start);
  return source.slice(start, end);
}

describe('CanvasView layer-thumbnail retention', () => {
  it('still suppresses readback for transient (preview) revisions before scheduling a frame', () => {
    const effect = thumbnailEffect();
    const suppression = effect.indexOf('if (isTransientRenderRevision(thumbnailDocumentRevision)) {');
    const schedule = effect.indexOf('window.requestAnimationFrame(');
    expect(suppression).toBeGreaterThanOrEqual(0);
    expect(schedule).toBeGreaterThan(suppression);
    // The suppression must return, not fall through into the capture pass.
    expect(effect.slice(suppression, schedule)).toContain('return undefined;');
  });

  it('decides reuse with the engine residency proof, never with the document revision alone', () => {
    const effect = thumbnailEffect();
    expect(effect).toContain('retainLayerThumbnailsAsync<ThumbnailWitness>(');
    expect(effect).toContain('type ThumbnailWitness = { resource: LayerResourceResidencyWitnessV1; layerId: string; maskKey: string }');
    expect(effect).toContain('compositor.captureLayerResourceWitness(layerId, sourceSize.w, sourceSize.h)');
    // Live mask properties change the mask thumbnail without writing the mask
    // texture, so the proof must hold both the engine witness and the mask key.
    expect(effect).toContain('maskKey(layer) === witness.maskKey && compositor.layerResourceWitnessMatches(witness.resource)');
  });

  it('discards retention when the document changes, before any proof is consulted', () => {
    const effect = thumbnailEffect();
    const swap = effect.indexOf('if (retention.documentId !== current.id) {');
    const plan = effect.indexOf('retainLayerThumbnailsAsync<');
    expect(swap).toBeGreaterThanOrEqual(0);
    expect(plan).toBeGreaterThan(swap);
    const reset = effect.slice(swap, plan);
    expect(reset).toContain('retention.entries.clear()');
    expect(reset).toContain('retention.published = null');
  });

  it('clears retention on the branch that empties the published thumbnails', () => {
    const effect = thumbnailEffect();
    const guard = effect.indexOf('if (!compositor || thumbnailDocumentId === null');
    const publish = effect.indexOf('setLayerThumbnails({});', guard);
    expect(guard).toBeGreaterThanOrEqual(0);
    expect(publish).toBeGreaterThan(guard);
    const branch = effect.slice(guard, publish);
    expect(branch).toContain('retention.documentId = null');
    expect(branch).toContain('retention.entries.clear()');
    expect(branch).toContain('retention.published = null');
  });

  it('republishes whenever the store no longer holds the last published map', () => {
    const effect = thumbnailEffect();
    expect(effect).toContain(
      'if (plan.changed || useEditorStore.getState().layerThumbnails !== retention.published) {',
    );
    const condition = effect.indexOf('if (plan.changed || useEditorStore.getState().layerThumbnails !== retention.published) {');
    const remember = effect.indexOf('retention.published = thumbnails;', condition);
    const publish = effect.indexOf('setLayerThumbnails(thumbnails);', condition);
    expect(remember).toBeGreaterThan(condition);
    expect(publish).toBeGreaterThan(remember);
  });
});
