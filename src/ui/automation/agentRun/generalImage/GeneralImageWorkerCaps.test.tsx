// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GeneralImageWorkerCaps } from './GeneralImageWorkerCaps';

const five = { sessionMicros: 5_000_000, dailyMicros: 5_000_000 };
const twenty = { sessionMicros: 5_000_000, dailyMicros: 20_000_000 };
const confirmation = 'c'.repeat(64);
const question = { code: 'confirmation-required', confirmation, from: five, to: twenty };
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
let posts: unknown[];
let replies: Response[];

beforeEach(() => {
  posts = [];
  replies = [];
  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method === 'GET') return answer(200, five);
    posts.push(JSON.parse(String(init.body)));
    return replies.shift()!;
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function saveDaily(dollars: string): Promise<void> {
  const { container } = render(<GeneralImageWorkerCaps pairingAddress={`http://127.0.0.1:48732#${'a'.repeat(64)}`} />);
  const details = container.querySelector('details')!;
  details.open = true;
  fireEvent(details, new Event('toggle'));
  await waitFor(() => expect(container.querySelector('fieldset')?.disabled).toBe(false));
  fireEvent.change(container.querySelectorAll('input')[1]!, { target: { value: dollars } });
  fireEvent.submit(container.querySelector('form')!);
}

it('asks with both amounts, and Cancel sends nothing more', async () => {
  replies = [answer(409, question)];
  await saveDaily('20');
  const dialog = await screen.findByRole('alertdialog');
  expect(dialog.textContent).toMatch(/\$5 to \$20\?/);
  const [cancel] = dialog.querySelectorAll('button');
  await waitFor(() => expect(document.activeElement).toBe(cancel));
  fireEvent.click(cancel!);
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  // The explicit null makes an engine from before confirmations refuse the raise instead of applying it.
  expect(posts).toEqual([{ ...twenty, confirmation: null }]);
});

it('says that a lowered limit waits for the same answer', async () => {
  replies = [answer(409, { ...question, to: { sessionMicros: 5_000_000, dailyMicros: 20_000_000 }, from: { sessionMicros: 9_000_000, dailyMicros: 5_000_000 } })];
  await saveDaily('20');
  expect((await screen.findByRole('alertdialog')).textContent).toMatch(/\$5 to \$20\?.*\$9 to \$5/);
});

it('sends the confirmation with the same amounts only after the person says yes', async () => {
  replies = [answer(409, question), answer(200, twenty)];
  await saveDaily('20');
  const dialog = await screen.findByRole('alertdialog');
  expect(posts).toHaveLength(1);
  fireEvent.click(dialog.querySelectorAll('button')[1]!);
  await waitFor(() => expect(posts).toEqual([{ ...twenty, confirmation: null }, { ...twenty, confirmation }]));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
});

it('lowers a limit without asking', async () => {
  const lowered = { ...five, dailyMicros: 2_000_000 };
  replies = [answer(200, lowered)];
  await saveDaily('2');
  await waitFor(() => expect(posts).toEqual([lowered]));
  expect(screen.queryByRole('alertdialog')).toBeNull();
});
