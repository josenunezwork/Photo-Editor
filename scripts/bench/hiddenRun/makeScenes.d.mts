export const SCALE_COUNT: number;
export const SCALE_START: number;
export const SCALE_STEP: number;

export interface HiddenRunSceneSpec {
  readonly index: number;
  readonly scene: string;
  readonly backdrop: string;
  readonly scale: number;
  readonly fileName: string;
}

export function refuseHeldoutPath(targetPath: string): string;
export function buildSceneSpecs(): HiddenRunSceneSpec[];
export function generateHiddenRunScenes(
  targetDir: string,
  options?: { readonly limit?: number; readonly workers?: number; readonly quiet?: boolean },
): Promise<{ readonly outDir: string; readonly count: number }>;
