import { describe, expect, it } from 'vitest';

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CANVAS_VIEW = readFileSync(fileURLToPath(new URL('./CanvasView.tsx', import.meta.url)), 'utf8');

describe('optional first-use surface loader', () => {
  it('keeps failure fallback local and lets Cull return to its project', () => {
    expect(CANVAS_VIEW).toContain('setPerfHudUnavailable(true)');
    // The boundary behind `retryableSurface` offers Try Again and Close; Close has to leave Cull.
    expect(CANVAS_VIEW).toMatch(/const CullMode = retryableSurface\(.*'Cull', 'page'\);/);
    expect(CANVAS_VIEW).toContain('<CullMode onLoadClose={() => useLibraryStore.getState().closeCull()} />');
  });
});
