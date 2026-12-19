// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { renderHookStrict } from './testing/renderStrict';
import { useAskSetController } from './useAskSetController';

// The controller's callbacks are re-created only when what they read changes. A value added to a dependency array
// that is new on every render (a fresh object, a callback built each render) would re-create the callback and every
// callback that depends on it, so two renders with nothing changed must hand back the very same functions.

afterEach(cleanup);

it('a render with nothing changed returns the same callbacks', () => {
  const hook = renderHookStrict(() => useAskSetController({ actions: null }));
  const first = hook.result.current;
  hook.rerender();
  const second = hook.result.current;
  const names = [
    'startSetDraft', 'startEngine', 'handleFollowUp', 'keepTile', 'keepAll', 'undoTile', 'toggleChecked',
    'toggleSkipTile', 'retryTile', 'sendTileToEngine', 'inspectTile100', 'fixTileAtPoint', 'changeScope',
    'repeatKeptFix', 'setFidelity', 'stop', 'close', 'retire',
  ] as const;
  for (const name of names) expect(second[name], name).toBe(first[name]);
  expect(first.view.tiles).toBe(second.view.tiles);
});
