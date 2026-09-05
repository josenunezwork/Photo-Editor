import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * CR7 Cut 2 — the source half of the segmentation boundary, for Circle It.
 *
 * `segmentationLazyBoundary.test.ts` pins the shipped first-use dialog's shape;
 * this file pins the ring assist's, which is the one that could regress: a
 * convenient static import from the eager canvas would pull the model, the
 * runtime and LiteRT into the boot artifact (cr7 risk 10). The emitted-artifact
 * twin is `scripts/check-segmentation-lazy-boundary.ts`, run after a build.
 */

const root = resolve(import.meta.dirname, '../../../..');
const read = (path: string) => readFile(resolve(root, path), 'utf8');

describe('Circle It segmentation seam', () => {
  it('is reached from the eager canvas only by dynamic import, through the pinned host', async () => {
    const canvas = await read('src/ui/canvas/CanvasView.tsx');
    expect(canvas).toContain("import('./segmentation-lazy/LocalSegmentationSelectionHost').then((module) => ({ default: module.CircleItCandidateHost }))");
    // Every other reach would form a second chunk or an eager edge.
    expect(canvas).not.toContain("from './segmentation-lazy/CircleItCandidateHost'");
    expect(canvas).not.toContain("import('./segmentation-lazy/CircleItCandidateHost')");
    expect(canvas).not.toContain("from './segmentation-lazy/circleItCandidateModel'");
    expect(canvas).not.toContain("from './segmentation-lazy/circleItCopy'");
    expect(canvas).not.toContain('circleItRingAlpha8V1');
  });

  it('lets the already-pinned host own the new surface statically', async () => {
    const host = await read('src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionHost.tsx');
    expect(host).toContain("export { CircleItCandidateHost, type CircleItCandidateHostProps } from './CircleItCandidateHost';");
  });

  it('adds its three members to the existing root allowlist and asks for no new root', async () => {
    const [boundary, config] = await Promise.all([
      read('scripts/check-segmentation-lazy-boundary.ts'),
      read('vite.config.ts'),
    ]);
    for (const member of [
      'src/ui/canvas/segmentation-lazy/CircleItCandidateHost.tsx',
      'src/ui/canvas/segmentation-lazy/circleItCandidateModel.ts',
      'src/ui/canvas/segmentation-lazy/circleItCopy.ts',
    ]) {
      expect(boundary).toContain(member);
    }
    // No lane may reserve a root or write a pin; cr7 § 6 and orchestrator
    // decision 8 both say so, and this is the assertion that proves none did.
    expect(config).not.toContain('circle-it');
    expect(config).not.toContain('CircleItCandidateHost');
  });

  it('keeps the Agent Run graph out of the canvas seam entirely', async () => {
    const model = await read('src/ui/canvas/segmentation-lazy/circleItCandidateModel.ts');
    const hostSource = await read('src/ui/canvas/segmentation-lazy/CircleItCandidateHost.tsx');
    for (const source of [model, hostSource]) {
      expect(source).not.toContain('@/lib/automation/agent/');
      expect(source).not.toContain('@/automationRuntime');
      expect(source).not.toContain('@/ui/automation/agentRun');
    }
  });

  it('derives every candidate from one inference, through the runtime seam', async () => {
    const [hostSource, runtime] = await Promise.all([
      read('src/ui/canvas/segmentation-lazy/CircleItCandidateHost.tsx'),
      read('src/ui/canvas/segmentation-lazy/localSegmentationRuntime.ts'),
    ]);
    expect(hostSource).toContain('runtime.segmentSelectionSet(');
    // A per-kind call would be up to four inferences over identical pixels.
    expect(hostSource).not.toContain('runtime.segmentSelection(');
    expect(runtime).toContain('async segmentSelectionSet(');
  });
});
