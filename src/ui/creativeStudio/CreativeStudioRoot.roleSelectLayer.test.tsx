// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { CreativeStudioRoot } from './CreativeStudioRoot';

beforeAll(() => {
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
  if (!Element.prototype.hasPointerCapture) Element.prototype.hasPointerCapture = () => false;
  if (!Element.prototype.setPointerCapture) Element.prototype.setPointerCapture = () => undefined;
  if (!Element.prototype.releasePointerCapture) Element.prototype.releasePointerCapture = () => undefined;
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const LAYERS = new Map([...readFileSync('src/theme/tokens.css', 'utf8').matchAll(/--z-([\w-]+):\s*(\d+);/g)].map(m => [m[1]!, Number(m[2])]));

// Tailwind's `!z-*` wins over a plain `z-*`; otherwise the last one written wins in this check.
function stackingLevel(className: string): number {
  const levels = [...className.matchAll(/(?<![\w-])(!?)z-([a-z-]+)/g)].map(m => ({ important: m[1] === '!', level: LAYERS.get(m[2]!) ?? 0 }));
  const important = levels.filter(entry => entry.important);
  return (important.length > 0 ? important : levels).at(-1)?.level ?? 0;
}

it('opens the Reference Role listbox above the Creative Studio workspace layer', async () => {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn((file: File) => `blob:${file.name}`) });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() });
  class FakeImage {
    naturalWidth = 64;
    naturalHeight = 64;
    onload: (() => void) | null = null;
    set src(_value: string) { queueMicrotask(() => this.onload?.()); }
  }
  vi.stubGlobal('Image', FakeImage);
  const user = userEvent.setup();
  render(<CanvasActionsProvider><TooltipProvider><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></TooltipProvider></CanvasActionsProvider>);
  await user.click(screen.getAllByRole('button', { name: 'References' })[0]!);
  const bytes = new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80, 1, 2, 3, 4]);
  await user.upload(document.querySelector('input[type="file"]') as HTMLInputElement, [new File([bytes], 'first.webp', { type: 'image/webp' })]);
  await screen.findByRole('img', { name: 'Reference preview: first.webp' });

  const trigger = screen.getByRole('combobox', { name: 'Role for first.webp' });
  trigger.focus();
  await user.keyboard('{Enter}');
  const listbox = await screen.findByRole('listbox');
  const studio = document.querySelector('[data-creative-studio-root="true"]')!;
  expect(stackingLevel(listbox.className)).toBeGreaterThan(stackingLevel(studio.className));
});
