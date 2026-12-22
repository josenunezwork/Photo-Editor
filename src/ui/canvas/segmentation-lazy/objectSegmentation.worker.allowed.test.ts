// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OBJECT_MODEL_ALLOWED_KEY, OBJECT_MODEL_NOT_ALLOWED } from '@/lib/segmentation/objectModelChoice';
import { ObjectSegmentationPort } from '@/lib/segmentation/objectSegmentationPort';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { allowObjectModelDownload, withdrawObjectModelDownload } from '@/ui/projects/away/objectModelAsk';
import { closeObjectModelDevice, objectModelDevice } from '@/ui/projects/away/objectModelDevice.testFixture';
import { connectObjectSegmentation, fetchPageObjectModelEarly, pageObjectSegmentation, warmPageObjectSegmentation } from './objectSegmentationClient';

// The one door every caller of the look model goes through: the real page client and the real worker, with a counted
// network. Nothing may ask the network for the model without the person's yes, whoever asks the worker.

vi.mock('@/lib/segmentation/salientObjectModel', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/segmentation/salientObjectModel')>();
  return { ...actual, SALIENT_OBJECT_MODEL: { ...actual.SALIENT_OBJECT_MODEL, byteLength: 64 } };
});
const digest = vi.hoisted(() => ({ intact: true }));
vi.mock('@/lib/automation/core/digest', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/core/digest')>(),
  sha256Bytes: async () => digest.intact ? SALIENT_OBJECT_MODEL.sha256 : 'damaged',
}));
const compile = vi.hoisted(() => vi.fn());
vi.mock('@litertjs/core', () => ({
  loadLiteRt: async () => undefined, isWebGPUSupported: () => false, loadAndCompile: compile,
  Tensor: class { delete() { /* Nothing to free. */ } },
}));

const frame = { width: 1, height: 1, rgba: new Uint8Array([1, 2, 3, 255]) };
const settle = () => new Promise(resolve => setTimeout(resolve, 30));
const model = () => new Response(new Uint8Array(64));

beforeEach(() => {
  localStorage.clear();
  digest.intact = true;
  compile.mockImplementation(async () => ({ delete: () => undefined,
    run: async () => [{ data: async () => new Float32Array(1024 * 1024).fill(0.7), delete: () => undefined }] }));
});
afterEach(async () => {
  withdrawObjectModelDownload();
  await closeObjectModelDevice();
  vi.unstubAllGlobals();
});

it('refuses a page request, a run’s request and both warmers without the yes, and requests nothing', async () => {
  const device = objectModelDevice();
  await expect(pageObjectSegmentation().model().segmentObject(frame)).rejects.toThrow(OBJECT_MODEL_NOT_ALLOWED);
  const run = connectObjectSegmentation(vi.fn());
  const port = new ObjectSegmentationPort(run.port);
  await expect(port.model().segmentObject(frame)).rejects.toThrow(OBJECT_MODEL_NOT_ALLOWED);
  warmPageObjectSegmentation();
  fetchPageObjectModelEarly();
  await settle();
  expect(device.modelRequests()).toBe(0);
  expect(compile).not.toHaveBeenCalled();
  port.close();
  run.disconnect();
});

it('downloads for a request on a saved yes, once', async () => {
  localStorage.setItem(OBJECT_MODEL_ALLOWED_KEY, '1');
  const device = objectModelDevice();
  const answer = pageObjectSegmentation().model().segmentObject(frame);
  await vi.waitFor(() => expect(device.modelRequests()).toBe(1));
  device.requests[0]!.answer(model());
  expect((await answer).alpha.length).toBeGreaterThan(0);
  await pageObjectSegmentation().model().segmentObject(frame);
  expect(device.modelRequests()).toBe(1);
});

it('uses a model already on this device without a yes, and refuses instead of replacing a damaged copy', async () => {
  const device = objectModelDevice({ cached: true });
  digest.intact = false;
  await expect(pageObjectSegmentation().model().segmentObject(frame)).rejects.toThrow(OBJECT_MODEL_NOT_ALLOWED);
  expect(device.state.cached).toBe(false);
  digest.intact = true;
  device.state.cached = true;
  expect((await pageObjectSegmentation().model().segmentObject(frame)).alpha.length).toBeGreaterThan(0);
  expect(device.modelRequests()).toBe(0);
});

it('answers a try that waits for the download the person pressed, with one request', async () => {
  const device = objectModelDevice();
  allowObjectModelDownload();
  await vi.waitFor(() => expect(device.modelRequests()).toBe(1));
  const waiting = pageObjectSegmentation().model().segmentObject(frame);
  await settle();
  device.requests[0]!.answer(model());
  expect((await waiting).alpha.length).toBeGreaterThan(0);
  expect(device.modelRequests()).toBe(1);
});

it('stops the download on Cancel even while a try waits for it, and starts no other', async () => {
  const device = objectModelDevice();
  allowObjectModelDownload();
  await vi.waitFor(() => expect(device.modelRequests()).toBe(1));
  const waiting = pageObjectSegmentation().model().segmentObject(frame);
  const refused = expect(waiting).rejects.toThrow(OBJECT_MODEL_NOT_ALLOWED);
  await settle();
  withdrawObjectModelDownload();
  await refused;
  expect(device.requests[0]!.signal?.aborted).toBe(true);
  await settle();
  expect(device.modelRequests()).toBe(1);
});

it('leaves a download on a saved yes to the try that waits for it when its screen goes', async () => {
  localStorage.setItem(OBJECT_MODEL_ALLOWED_KEY, '1');
  const device = objectModelDevice();
  const leave = fetchPageObjectModelEarly();
  await vi.waitFor(() => expect(device.modelRequests()).toBe(1));
  const waiting = pageObjectSegmentation().model().segmentObject(frame);
  await settle();
  leave();
  await settle();
  expect(device.requests[0]!.signal?.aborted).toBe(false);
  device.requests[0]!.answer(model());
  expect((await waiting).alpha.length).toBeGreaterThan(0);
  expect(device.modelRequests()).toBe(1);
});

it('hears a yes taken back in another tab', async () => {
  localStorage.setItem(OBJECT_MODEL_ALLOWED_KEY, '1');
  const device = objectModelDevice();
  pageObjectSegmentation();
  localStorage.clear();
  window.dispatchEvent(new StorageEvent('storage', { key: OBJECT_MODEL_ALLOWED_KEY }));
  await expect(pageObjectSegmentation().model().segmentObject(frame)).rejects.toThrow(OBJECT_MODEL_NOT_ALLOWED);
  expect(device.modelRequests()).toBe(0);
});
