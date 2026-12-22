// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { saveBrandKit } from '@/lib/library/brandKitStore';
import { AskBrandLogoHint, asksToAddLogo } from './AskBrandLogoHint';
import { ASK_COPY } from './askCopy';

afterEach(() => { cleanup(); localStorage.clear(); });

it('reads a request to add a logo, not one to take a logo away', () => {
  for (const words of ['add my logo', 'Put our logo in the corner', 'place the logo']) expect(asksToAddLogo(words), words).toBe(true);
  for (const words of ['remove the logo', 'erase the logo and add a border', 'add a border', 'warmer']) expect(asksToAddLogo(words), words).toBe(false);
});

it('shows only once a kit on this device has a logo', async () => {
  const kit = { name: 'Shop', swatches: [], lookName: 'White', lookText: JSON.stringify({ schema: 'general-image-method-v6' }) };
  saveBrandKit(kit);
  render(<AskBrandLogoHint />);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(screen.queryByText(ASK_COPY.brandKitLogo)).toBeNull();
  act(() => { saveBrandKit({ ...kit, name: 'Other', logo: { id: 'bl-0123456789abcdef', width: 4, height: 4, bytes: 90 } }); });
  expect(await screen.findByText(ASK_COPY.brandKitLogo)).toBeTruthy();
});
