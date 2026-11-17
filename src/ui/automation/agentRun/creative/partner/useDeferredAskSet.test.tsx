// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { useDeferredAskSet } from './useDeferredAskSet';

const modules = vi.hoisted(() => ({ loaded: vi.fn() }));
vi.mock('./AskSetRuntime', () => {
  modules.loaded();
  return { AskSetRuntime: () => <p>Set runtime loaded</p> };
});
afterEach(cleanup);

it('does not load the controller or review grid until a set request is submitted', async () => {
  function Harness() {
    const { askSet, surface } = useDeferredAskSet({ actions: null, visible: true, engineCost: null, onReply: () => {} });
    return <><button onClick={() => {
      const intent = readAskSetRequest('make all photos warmer', { availableSetCount: 15 });
      if (intent) askSet.startSetDraft(intent);
    }}>Request set</button>{surface}</>;
  }
  render(<Harness />);
  expect(modules.loaded).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button'));
  expect(await screen.findByText('Set runtime loaded')).toBeTruthy();
  expect(modules.loaded).toHaveBeenCalledOnce();
});
