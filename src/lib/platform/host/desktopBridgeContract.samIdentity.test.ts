import * as nodeFs from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { sam31CoremlCacheRoot } from '../../../../desktop/src/sections/models';
import { SAM31_CHECKPOINT_SHA256 } from '../../segmentation/localSamIdentity';
import { DESKTOP_SAM31_CHECKPOINT_SHA256 } from './desktopBridgeContract';

// desk-samidseam: the contract imports nothing, so it carries its own copy of the SAM 3.1 checkpoint hash for the
// desktop shell (desktop/ may import only the contract from src/, ADR 0255). This pins the copy to the one source.

const made: string[] = [];
afterEach(() => { for (const dir of made.splice(0)) nodeFs.rmSync(dir, { recursive: true, force: true }); });

/** A venv with coremltools 9.0 and a compiled-encoder cache entry named for `checkpoint`. */
function fixture(checkpoint: string): { python: string; cacheRoot: string } {
  const root = nodeFs.mkdtempSync(nodePath.join(tmpdir(), 'samidseam-'));
  made.push(root);
  const python = nodePath.join(root, 'venv', 'bin', 'python');
  nodeFs.mkdirSync(nodePath.join(root, 'venv', 'lib', 'python3.12', 'site-packages', 'coremltools-9.0.dist-info'), { recursive: true });
  const cacheRoot = nodePath.join(root, 'cache');
  const entry = nodePath.join(cacheRoot, `sam31-${checkpoint.slice(0, 16)}-ct9.0-darwin25`);
  nodeFs.mkdirSync(nodePath.join(entry, 'encoder.mlmodelc'), { recursive: true });
  nodeFs.writeFileSync(nodePath.join(entry, 'manifest.json'), '{}');
  return { python, cacheRoot };
}

describe('desktop SAM 3.1 checkpoint identity', () => {
  it('the contract copy equals localSamIdentity', () => {
    expect(DESKTOP_SAM31_CHECKPOINT_SHA256).toBe(SAM31_CHECKPOINT_SHA256);
    expect(DESKTOP_SAM31_CHECKPOINT_SHA256).toMatch(/^[0-9a-f]{64}$/u);
  });

  it('the desktop models section (sam31CoremlCacheRoot) finds the cache entry named for localSamIdentity', () => {
    const { python, cacheRoot } = fixture(SAM31_CHECKPOINT_SHA256);
    expect(sam31CoremlCacheRoot(python, cacheRoot, 'darwin', '25.0.0')).toBe(cacheRoot);
  });

  it('the desktop models section ignores an entry named for another checkpoint', () => {
    const { python, cacheRoot } = fixture('f'.repeat(64));
    expect(sam31CoremlCacheRoot(python, cacheRoot, 'darwin', '25.0.0')).toBeNull();
  });
});
