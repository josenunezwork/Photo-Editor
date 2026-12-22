import { spawnSync } from 'node:child_process';
import type { TestContext } from 'vitest';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';

const has = (python: string, module: string): boolean =>
  spawnSync(python, ['-I', '-B', '-c', `from PIL import ${module}`], { stdio: 'ignore', timeout: 5_000 }).status === 0;

/** Skips a case that draws or publishes photos in Python when that interpreter has no Pillow. */
export function skipWithoutPillow(context: TestContext): void {
  if (!has(resolveIsolatedPython(), 'Image')) context.skip('Skipped: Pillow is not installed in the Python these tests use.');
}

/** Skips a case that needs the Pillow CMYK decoder, which looks for any interpreter with LittleCMS. */
export function skipWithoutPillowColour(context: TestContext): void {
  try {
    resolveIsolatedPython({ useCache: false, probe: candidate => has(candidate, 'ImageCms') ? candidate : null });
  } catch {
    context.skip('Skipped: no Python here has Pillow with LittleCMS.');
  }
}
