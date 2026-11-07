import { describe, expect, it } from 'vitest';
import { zipSync } from 'fflate';
import { compareArchive } from './archive';

const archive = (sidecar: unknown, pixel = 1, extra = false) => zipSync({
  'manifest.json': new TextEncoder().encode(JSON.stringify({ savedAt: '2026-01-01T00:00:00Z', layers: [sidecar] }, null, 2)),
  'layer.png': new Uint8Array([pixel]), ...(extra ? { 'extra.png': new Uint8Array([0]) } : {}),
});
describe('whole native member and structure comparison', () => {
  it('rejects one changed raster channel, extra member and changed vector geometry', () => {
    const source = archive({ vector: { x: 1 } });
    expect(() => compareArchive(archive({ vector: { x: 1 } }, 2), source)).toThrow('raster');
    expect(() => compareArchive(archive({ vector: { x: 1 } }, 1, true), source)).toThrow('members');
    expect(() => compareArchive(archive({ vector: { x: 2 } }), source)).toThrow('geometry');
  });
  it('rejects loss of native text instead of accepting a flattened substitute', () => {
    expect(() => compareArchive(archive({}), archive({ text: { content: 'Round ' } }))).toThrow('sidecars');
  });
});
