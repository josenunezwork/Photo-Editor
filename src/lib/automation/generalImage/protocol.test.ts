import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from './pixels';
import { parseGeneralImageAssets, parseGeneralImageExperimentRequest, parseGeneralImageProposal, parseGeneralImageServiceResult } from './protocol';
import { GENERAL_IMAGE_PROTOCOL } from './types';
const source = { ...encodeGeneralImagePixels(1, 1, new Uint8Array([20, 30, 40, 1]))!, id: 'source', role: 'source', name: 'Photo' };

describe('general image protocol', () => {
  it('accepts a bounded experiment and rejects host authority or hidden fields', () => {
    const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', program: 'def edit(images, context): return images', assets: [source] };
    expect(parseGeneralImageExperimentRequest(request)).not.toBeNull();
    expect(parseGeneralImageExperimentRequest({ ...request, path: '/Users/private' })).toBeNull();
    expect(parseGeneralImageProposal({ kind: 'experiment', program: 'x', explanation: 'Try this', shell: true })).toBeNull();
    const hostile = Object.defineProperty({}, 'kind', { get() { throw new Error('must not execute'); }, enumerable: true });
    expect(parseGeneralImageProposal(hostile)).toBeNull();
  });
  it('requires one unique source and a same-sized mask', () => {
    expect(parseGeneralImageAssets([source, source])).toBeNull();
    expect(parseGeneralImageAssets([{ ...source, id: 'ref', role: 'reference' }])).toBeNull();
    expect(parseGeneralImageAssets([source, { ...source, id: 'mask', role: 'mask', width: 2 }])).toBeNull();
    expect(parseGeneralImageAssets([source])).toHaveLength(1);
  });
  it('refuses malformed results and nonfinite charges', () => {
    expect(parseGeneralImageServiceResult({ pixels: source, summary: 'done', measurements: {}, chargedMicros: 3, costStatus: 'reported' })).toBeNull();
    const { width, height, rgbaBase64 } = source;
    expect(parseGeneralImageServiceResult({ pixels: { width, height, rgbaBase64 }, summary: 'done', measurements: {}, chargedMicros: Infinity, costStatus: 'reported' })).toBeNull();
  });
});
