// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { QualityChoiceAnswer, QualityChoiceRequest } from '@/lib/run/quality/engine';
import { QualityChoiceCard } from './ProjectQualityChoice';

let host: HTMLElement, root: Root;
beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); host = document.body.appendChild(document.createElement('div')); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });

const project = { id: 'p1', name: 'Spring', createdAt: 1000 };
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
const button = (name: string) => [...document.querySelectorAll('button')].find(item => item.textContent === name)!;
const press = async (name: string) => { await act(async () => button(name).click()); await settle(); };
const type = async (value: string) => { await act(async () => {
  const field = host.querySelector<HTMLInputElement>('input[type="text"]')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}); };

async function show(canSend: boolean) {
  const saves: NonNullable<QualityChoiceRequest['save']>[] = [];
  const ask = vi.fn(async (asked: QualityChoiceRequest): Promise<QualityChoiceAnswer> => {
    if (asked.save) saves.push(asked.save);
    const at = '2026-12-23T10:00:00.000Z', last = saves.at(-1);
    return { canSend, onePhotoMicros: 135_000, standing: !last ? { standing: 'none' } : last.quality === 'best' ? { standing: 'best', limitMicros: last.limitMicros, at } : { standing: 'this-mac', at } };
  });
  await act(async () => root.render(<QualityChoiceCard ask={ask} project={project} />));
  await settle();
  return saves;
}

it('shows nothing while no project run can send', async () => {
  await show(false);
  expect(host.innerHTML).toBe('');
});

it('saves nothing until the person confirms, and then the limit on the screen', async () => {
  const saves = await show(true);
  expect(host.querySelector<HTMLInputElement>('input[type="radio"]')!.checked).toBe(true);
  await type('0.05');
  expect(button('Use Best Quality').disabled).toBe(true);
  await type('30');
  await press('Use Best Quality');
  expect(saves).toEqual([]);
  await press('Allow $30.00');
  expect(saves).toMatchObject([{ quality: 'best', limitMicros: 30_000_000 }]);
  expect(host.textContent).toContain('$30.00');

  await press('Change');
  await act(async () => host.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]!.click());
  expect(saves).toHaveLength(1);
  await press('Use On This Mac Only');
  expect(saves[1]).toMatchObject({ quality: 'this-mac' });
});
