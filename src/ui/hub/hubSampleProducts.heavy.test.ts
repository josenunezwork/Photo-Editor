// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { decodeJpegRgbaFast } from '@/../scripts/marketplaceBatch/jpegWasmDecode';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { deriveClassicalSubject } from '@/lib/automation/generalImage/methodLocalSubject';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { assessProjectSampleSubject } from '@/lib/library/projectPhotoPrepSubject';
import { mendOutline } from '@/lib/marketplace/outlineFromPhoto';
import { localMethodFixture } from '@/test/localMethodFixture';
import { closeObjectModelDevice, objectModelDevice } from '@/ui/projects/away/objectModelDevice.testFixture';
import { browserProjectMethodSubjectEvidence } from '@/ui/projects/project-methods-lazy/projectMethodBrowserSubject';
import { SAMPLE_PRODUCTS } from './hubSampleProductNames';

// Someone's first look at a project must not start with a question about a 176 MB download, so every photo of the sample
// project has to be cut out by the plain-background step, from the check before the run to the check of its outline.

vi.mock('@litertjs/core', () => ({ loadLiteRt: async () => undefined, isWebGPUSupported: () => false, loadAndCompile: vi.fn(), Tensor: class {} }));
afterEach(closeObjectModelDevice);

const FOLDER = 'src/ui/hub/samples';
const photos = readdirSync(FOLDER).filter(name => name.startsWith('sample-product-'));

it.each(photos)('%s is cut out on this device, with no model to download', async name => {
  expect(photos).toHaveLength(SAMPLE_PRODUCTS.files.length);
  const device = objectModelDevice();
  const { width, height, data: rgba } = decodeJpegRgbaFast(readFileSync(`${FOLDER}/${name}`));
  const photo = { width, height, rgba } as LocalMethodSource;
  expect(assessProjectSampleSubject(photo, true)).toMatchObject({ subjectRefusal: null, subjectConfidence: expect.any(Number) });
  const look = parseStoredGeneralImageMethodDefinition(await localMethodFixture())!;
  expect((await browserProjectMethodSubjectEvidence(look, photo))?.refusalReason ?? null).toBeNull();
  // A cut-out that takes in the shadow at the foot is held back afterwards, and the project could not take its own look.
  expect(mendOutline(photo, deriveClassicalSubject(photo).evidence.alpha!, [255, 255, 255])).toMatchObject({ held: null });
  expect(device.modelRequests()).toBe(0);
}, 60_000);
