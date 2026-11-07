import { expect, it } from 'vitest';
import { targetReason } from '@/lib/export/pngSizePack/contract';
import type { PackState } from '@/lib/export/pngSizePack/session';
import { outputKey, readyRows, resultBinding, selectedOutputs, targetErrors, toTargets } from './model';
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
  expect(readyRows({ ...state, running: true })).toHaveLength(0);
  expect(selectedOutputs({ ...state, generation: 'b' }, selected)).toHaveLength(0);
  expect(selectedOutputs({ ...state, outcomes: state.outcomes.map(row => ({ ...row, hash: 'changed' })) }, selected)).toHaveLength(0);
  expect(selectedOutputs({ ...state, outcomes: [...state.outcomes, { ...state.outcomes[0]!, id: '2:0' }] }, selected)).toHaveLength(0);
  expect(resultBinding({ ...state, outcomes: state.outcomes.map(row => ({ ...row, state: 'pending' })) })).toBeNull();
});
