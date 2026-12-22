import { expect, it } from 'vitest';
import { targetReason } from '@/lib/export/pngSizePack/contract';
import type { PackState } from '@/lib/export/pngSizePack/session';
import { outputKey, readyRows, resultBinding, selectedOutputs, targetErrors, toTargets } from './model';
it.each([[1920,1080], [1080,1920], [2000,1000], [4096,1]])('accepts valid target drafts at %s × %s', (width, height) => {
  const drafts = [{ name: 'Size', width: String(width), height: String(height) }];
  expect(toTargets(drafts)).toEqual([{ name: 'Size', width, height }]);
  expect(targetErrors(drafts)).toEqual([{}]);
});
it.each([[1921,1080], [1080,1921]])('marks both fields above the pixel limit at %s × %s', (width, height) => {
  expect(targetErrors([{ name: 'Size', width: String(width), height: String(height) }])).toEqual([{ width: 'dimension', height: 'dimension' }]);
});
it('preserves specific name, side, integer and duplicate draft errors', () => {
  expect(targetErrors([{ name: ' ', width: '4097', height: '-1.5' }])).toEqual([{ name: 'name', width: 'dimension', height: 'dimension' }]);
  expect(targetErrors([{ name: 'a'.repeat(81), width: '1', height: '1' }])).toEqual([{ name: 'name' }]);
  expect(targetErrors([{ name: 'a\u0001', width: '1', height: '1' }])).toEqual([{ name: 'name' }]);
  expect(targetErrors([{ name: 'Size', width: '1920', height: '1080' }, { name: ' size ', width: '1080', height: '1920' }])).toEqual([{ name: 'duplicate-name' }, { name: 'duplicate-name' }]);
  expect(targetErrors([{ name: 'Size', width: '1920', height: '1080' }, { name: 'Other', width: '1920', height: '1080' }])).toEqual([{ width: 'duplicate-dimensions', height: 'duplicate-dimensions' }, { width: 'duplicate-dimensions', height: 'duplicate-dimensions' }]);
});
it('matches shared target validation without changing admission', () => {
  for (const draft of [
    [{ name: 'Square', width: '600', height: '600' }],
    [{ name: '', width: '-1.5', height: '600' }],
    [{ name: 'square', width: '4097', height: '2' }],
    [{ name: 'square', width: '1500', height: '1500' }],
    [{ name: 'Square', width: '600', height: '600' }, { name: ' square ', width: '500', height: '600' }],
    [{ name: 'Square', width: '600', height: '600' }, { name: 'Other', width: '600', height: '600' }],
    [{ name: 'a\u0001', width: '', height: 'abc' }],
  ]) {
    const targets = toTargets(draft);
    expect(targetErrors(draft).map(error => !!Object.keys(error).length)).toEqual(targets.map(target => !!targetReason(target, targets)));
  }
});
it('binds selection to settled generation and exact result set and hashes', () => {
  const state: PackState = { generation: 'a', running: false, outcomes: [{ id: '0:0', sourceIndex: 0, targetIndex: 0, sourceName: 'a', target: { name: 'a', width: 1, height: 1 }, state: 'ready', hash: 'h', filename: 'a.png', bytes: new Uint8Array([1]) }, { id: '1:0', sourceIndex: 1, targetIndex: 0, sourceName: 'bad', target: { name: 'a', width: 1, height: 1 }, state: 'held' }] };
  const selected = { binding: resultBinding(state)!, keys: [outputKey(state.outcomes[0]!)] };
  expect(selectedOutputs(state, selected)).toHaveLength(1);
  // Untouched, every ready copy is selected; cleared, none is; still running, none is.
  expect(selectedOutputs(state, null)).toHaveLength(1);
  expect(selectedOutputs(state, { ...selected, keys: [] })).toHaveLength(0);
  expect(selectedOutputs({ ...state, running: true }, null)).toHaveLength(0);
  expect(readyRows({ ...state, running: true })).toHaveLength(0);
  expect(selectedOutputs({ ...state, generation: 'b' }, selected)).toHaveLength(0);
  expect(selectedOutputs({ ...state, outcomes: state.outcomes.map(row => ({ ...row, hash: 'changed' })) }, selected)).toHaveLength(0);
  expect(selectedOutputs({ ...state, outcomes: [...state.outcomes, { ...state.outcomes[0]!, id: '2:0' }] }, selected)).toHaveLength(0);
  expect(resultBinding({ ...state, outcomes: state.outcomes.map(row => ({ ...row, state: 'pending' })) })).toBeNull();
});
