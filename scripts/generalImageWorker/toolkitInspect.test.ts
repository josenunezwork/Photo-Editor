import { describe, expect, it } from 'vitest';
import { TOOLKIT_INSPECT_FORMAT, parseToolkitInspect } from './toolkitInspect';

const id = `sha256:${'a'.repeat(64)}`;

describe('parseToolkitInspect', () => {
  it('sets inpaintRegion when the image carries the LaMa label', () => {
    expect(parseToolkitInspect(`${id} big-lama-local-v1\n`)).toEqual({ imageId: id, inpaintRegion: 'big-lama-local-v1' });
  });
  it('keeps the id and omits inpaintRegion when the label is missing, unset or another value', () => {
    for (const out of [`${id}\n`, `${id} <no value>\n`, `${id} big-lama-local-v2\n`]) expect(parseToolkitInspect(out)).toEqual({ imageId: id });
  });
  it('reads the same label the app path reads', () => {
    expect(TOOLKIT_INSPECT_FORMAT).toContain('org.gimpshop.image-worker.inpaint');
  });
});
