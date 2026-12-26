import type { CarveImage } from '@/lib/seamCarving';
import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';

/**
 * Shape of one worker-side CPU filter entry.
 *
 * Kept in a types-only module so the split registries (`wholeLayerFilterCoreRegistry.ts`,
 * `photoLayerFilterRegistry.ts`), the combined barrel (`wholeLayerFilterRegistry.ts`), and the
 * runner (`wholeLayerFilterRun.ts`) share the interface with no circular value imports.
 */
export interface WholeLayerFilterSpec {
  /**
   * The pure pixel operation. `params` is already resolved by `resolveWholeLayerFilterParams` on
   * the main thread before posting.
   */
  process: (img: CarveImage, params: EditorCommandParameters, preserveAlpha?: boolean) => CarveImage;
  /**
   * Optional long-edge working cap (px) for O(N·window) kernels so 24 MP layers stay bounded.
   * Only alpha-preserving filters may declare one.
   */
  workingEdge?: number;
}
