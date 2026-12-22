// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { localMethodFixture } from '@/test/localMethodFixture';
import { wasAnsweredWithoutModel } from '@/lib/segmentation/objectModelChoice';
import { withdrawObjectModelDownload } from '@/ui/projects/away/objectModelAsk';
import { closeObjectModelDevice, objectModelDevice, photoThatNeedsTheModel } from '@/ui/projects/away/objectModelDevice.testFixture';
import { ObjectModelNeedLine } from '@/ui/projects/away/ObjectModelNeedLine';
import { useObjectModelNeed, type ObjectModelNeed } from '@/ui/projects/away/objectModelNeed';
import { browserProjectMethodSubjectEvidence } from './projectMethodBrowserSubject';
import { projectMethodSubjectEvidence } from './projectMethodSamConnection';

// Every screen that tries a look on a photo gets its evidence from one of these two functions. Both run for real here,
// from the photo to the model worker, with a counted network.

vi.mock('@litertjs/core', () => ({ loadLiteRt: async () => undefined, isWebGPUSupported: () => false, loadAndCompile: vi.fn(), Tensor: class {} }));
vi.stubGlobal('__AGENTIC_PROVIDERS__', false);

let definition: GeneralImageMethodDefinition;
beforeEach(async () => {
  localStorage.clear();
  definition = parseStoredGeneralImageMethodDefinition(await localMethodFixture())!;
});
afterEach(async () => {
  cleanup();
  withdrawObjectModelDownload();
  await closeObjectModelDevice();
});

let need: ObjectModelNeed;
function Host() {
  need = useObjectModelNeed();
  return <ObjectModelNeedLine need={need} />;
}

it.each([['on this device', browserProjectMethodSubjectEvidence], ['with a paired engine', projectMethodSubjectEvidence]] as const)(
  'a photo that needs the model, tried %s, asks first and requests nothing before Download', async (_name, evidence) => {
    const device = objectModelDevice();
    render(<Host />);
    const source = photoThatNeedsTheModel() as LocalMethodSource;
    const tried = async () => {
      const token = need.start();
      const answer = await need.watch(evidence)(definition, source);
      need.finish(token);
      return answer;
    };
    let answer = undefined as Awaited<ReturnType<typeof tried>>;
    await act(async () => { answer = await tried(); });
    expect(answer?.refusalReason).toContain('local-object-model-unavailable');
    expect(device.modelRequests()).toBe(0);

    fireEvent.click(await screen.findByRole('button', { name: 'Not Now' }));
    await act(async () => { await tried(); });
    expect(device.modelRequests()).toBe(0);
    expect(screen.getByRole('status').textContent).toBe('1 photo can’t get this look without the download.');

    fireEvent.click(screen.getByRole('button', { name: 'Download…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    await vi.waitFor(() => expect(device.modelRequests()).toBe(1));
  });

/** A studio photo: a smooth vignette backdrop and a product two levels above the tone it sits on. */
function faintProductOnVignette() {
  const width = 320, height = 320, rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const fall = 1 - 0.5 * Math.hypot((x - 160) / 160, (y - 160) / 160) ** 2;
    const lift = x >= 110 && x < 210 && y >= 90 && y < 240 ? 2 : 0;
    rgba.set([130 * fall + lift, 150 * fall + lift, 200 * fall + lift, 255], (y * width + x) * 4);
  }
  return { width, height, rgba } as LocalMethodSource;
}

it('a faint product on a studio backdrop asks too, and its answer without the model is not kept for the next try', async () => {
  const device = objectModelDevice();
  render(<Host />);
  const source = faintProductOnVignette();
  const answers: Awaited<ReturnType<typeof browserProjectMethodSubjectEvidence>>[] = [];
  for (let i = 0; i < 2; i++) await act(async () => {
    const token = need.start();
    answers.push(await need.watch(browserProjectMethodSubjectEvidence)(definition, source));
    need.finish(token);
  });
  expect(answers[0]!.refusalReason).toBe('low-contrast');
  expect(wasAnsweredWithoutModel(answers[0]!)).toBe(true);
  expect(answers[1]).not.toBe(answers[0]);
  await screen.findByRole('button', { name: 'Download' });
  expect(need.photos).toBe(1);
  expect(device.modelRequests()).toBe(0);
});
