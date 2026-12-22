// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { saveBrandKit } from '@/lib/library/brandKitStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ProjectMethodBrandKitBar } from './ProjectMethodBrandKitBar';

// The v6 shape alone: enough for the store to keep the kit, not enough for the full method parse.
const UNUSABLE_LOOK = '{"schema":"general-image-method-v6"}';

function storageWithKits(count: number): Storage {
  const data = new Map<string, string>();
  const storage: Storage = {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: key => data.get(key) ?? null,
    key: index => [...data.keys()][index] ?? null,
    removeItem: key => { data.delete(key); },
    setItem: (key, value) => { data.set(key, String(value)); },
  };
  for (let index = 1; index <= count; index += 1) {
    const kit = { name: `Kit ${index}`, swatches: ['#112233'], lookName: 'Pure White', lookText: UNUSABLE_LOOK };
    expect(saveBrandKit(kit, storage, 1_000 - index).status).toBe('saved');
  }
  return storage;
}

const renderBar = (storage: Storage, onStart = vi.fn()) => {
  render(<TooltipProvider><ProjectMethodBrandKitBar onStart={onStart} storage={storage} /></TooltipProvider>);
  return onStart;
};

afterEach(cleanup);

it('names the kit whose look cannot be used, and leaves focus on its button', async () => {
  const onStart = renderBar(storageWithKits(2));
  const button = screen.getByRole('button', { name: 'Start from Kit 2' });
  button.focus();
  fireEvent.click(button);
  expect(button.getAttribute('aria-busy')).toBe('true');
  expect((await screen.findByRole('status')).textContent).toBe('The look in “Kit 2” can’t be used here.');
  await waitFor(() => expect(button.getAttribute('aria-disabled')).toBeNull());
  expect(document.activeElement).toBe(button);
  expect(onStart).not.toHaveBeenCalled();
});

it('shows the six latest kits, and the rest on request with focus on the first one uncovered', () => {
  renderBar(storageWithKits(9));
  expect(screen.getAllByRole('button', { name: /^Start from/u })).toHaveLength(6);
  fireEvent.click(screen.getByRole('button', { name: 'Show All 9' }));
  expect(screen.getAllByRole('button', { name: /^Start from/u })).toHaveLength(9);
  expect(screen.queryByRole('button', { name: 'Show All 9' })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Start from Kit 7' }));
});
