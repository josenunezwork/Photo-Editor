import { describe, expect, it } from 'vitest';
import { parseAgentCheckpointDiffRequestV1, parseAgentCheckpointDiffResultV1, parseAgentSelectRectProposalV2 } from './agentObservationContractV2';
const d = 'a'.repeat(64);
const request = { version: 'checkpoint-diff-v1', algorithm: 'srgb8-rgba-absolute-v1', scope: 'rect', rect: { x: 1, y: 2, width: 3, height: 4 }, samplerVersion: 'sampler-v1', documentWidth: 10, documentHeight: 10, baselineRevision: 2, baselinePreviewDigest: d } as const;
const result = { ...request, revision: 3, previewDigest: 'b'.repeat(64), metrics: { 'changed-pixel-coverage': 1, 'mean-absolute-rgba-delta': 2, 'max-absolute-rgba-delta': 3 } };
describe('checkpoint diff V1 boundary', () => {
  const bounds = { width: 10, height: 10 } as const;
  it('accepts exact rect request and result independently', () => { expect(parseAgentCheckpointDiffRequestV1(request, bounds)?.rect?.y).toBe(2); expect(parseAgentCheckpointDiffResultV1(result, bounds)?.revision).toBe(3); });
  it('keeps select-rect proposals review-only', () => expect(parseAgentSelectRectProposalV2({ version: 'agent-select-rect-v2', rect: request.rect, disposition: 'local-region-review-required' }, { width: 10, height: 10 })?.disposition).toBe('local-region-review-required'));
  it.each([
    ['overflow', { ...request, rect: { x: Number.MAX_SAFE_INTEGER, y: 0, width: 1, height: 1 } }], ['out of bounds', { ...request, rect: { ...request.rect, width: 99 } }],
    ['zero dimension', { ...request, rect: { ...request.rect, width: 0 } }], ['extra', { ...request, extra: true }], ['hidden', Object.defineProperty({ ...request }, 'hidden', { value: 1 })],
    ['accessor', Object.defineProperty({ ...request }, 'scope', { enumerable: true, get: () => 'rect' })], ['symbol', Object.assign({ ...request }, { [Symbol('x')]: 1 })],
    ['wrong supplied bounds', request], ['bad revision', { ...result, revision: 1 }], ['bad metric', { ...result, metrics: { ...result.metrics, 'changed-pixel-coverage': 10001 } }],
  ])('rejects %s', (name, value) => expect(name === 'wrong supplied bounds' ? parseAgentCheckpointDiffRequestV1(value, { width: 11, height: 10 }) : parseAgentCheckpointDiffRequestV1(value, bounds)).toBeNull());
  it('requires bounds and rejects oversized claimed documents', () => { expect(parseAgentCheckpointDiffRequestV1(request, undefined as never)).toBeNull(); expect(parseAgentCheckpointDiffRequestV1({ ...request, documentWidth: 16385 }, { width: 16385, height: 10 })).toBeNull(); expect(parseAgentCheckpointDiffRequestV1({ ...request, documentWidth: Number.MAX_SAFE_INTEGER }, { width: Number.MAX_SAFE_INTEGER, height: 10 })).toBeNull(); });
  it('rejects result extras and detaches result metrics', () => { expect(parseAgentCheckpointDiffResultV1({ ...result, extra: true }, bounds)).toBeNull(); const parsed = parseAgentCheckpointDiffResultV1(result, bounds)!; result.metrics['changed-pixel-coverage'] = 99; expect(parsed.metrics['changed-pixel-coverage']).toBe(1); expect(Object.isFrozen(parsed.metrics)).toBe(true); });
  it('uses descriptor snapshots instead of proxy getter reads', () => { const hostile = new Proxy(request, { get: () => { throw new Error('no getter reads'); } }); expect(parseAgentCheckpointDiffRequestV1(hostile, bounds)?.scope).toBe('rect'); });
  it('rejects sparse, custom, and hostile rect containers', () => { expect(parseAgentCheckpointDiffRequestV1(Object.assign(Object.create(null), request), bounds)).toBeNull(); expect(parseAgentCheckpointDiffRequestV1(new Proxy(request, { getOwnPropertyDescriptor: () => { throw new Error('blocked'); } }), bounds)).toBeNull(); });
});
