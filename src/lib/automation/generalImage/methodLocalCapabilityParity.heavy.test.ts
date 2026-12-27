import { homedir } from 'node:os';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import jpeg from 'jpeg-js';
import { describe, expect, it, vi } from 'vitest';
import { readSmbLockerPhotoNames, smbMailboxPhotoNames } from '@/../tests/runner/smb-development-photo-files';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import {
  buildLocalMethodMarkEvidence,
  learnBrandMarks,
  type BrandMarkRaster,
} from './methodBrandMarks';
import { localMethodCatalog, localMethodIdentity } from './methodLocalCatalog';
import { runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import type { GeneralImageMethodDefinition } from './methodTypes';

const SMB_ROOT = [
  resolve(process.cwd(), 'tests/fixtures/photos/smb'),
  `${homedir()}/Projects/Photo Editor/tests/fixtures/photos/smb`,
].find(p => existsSync(join(p, 'lockers')) && existsSync(join(p, 'mailboxes')));

// Re-pinned after a1e2f31bf5 (cx/mtcedge, declared identity-change: soft shade under the matte edge), as in methodLocalRunner.test.ts.
// Two of them again after 5d8e607095 (declared by shopmend: the faint end of a kept shadow runs out evenly): 51 nearly white
// pixels by at most 6 steps in one photo, one pixel by 3 in the other, looked at enlarged.
const EXPECTED_MAIN_LOCKER_DIGESTS: Readonly<Record<string, string>> = {
  '01-61362GY-A_f1.jpg': '8d2625b628f0101257fb26fbc09f9d8d97a47092fcb9b2bd7eeddd31d2606c36',
  '06-66016TN-A_f.jpg': 'cf18eb0adb6cd8e4ec3a3bd7dd570c601e104e5c08f975b701ad019a982074c4',
  '10-54368TN-A_f.jpg': '8894119cc377de0c54930946c25e08cce3c928a5deaa8366e025cf34732c098e',
  '29-41361SW_f.jpg': '2a1bd4edf6b8c26feaf7dd9c969b177b55704a2b000f6abb8b876f7360a5e787',
  '34-46368WF_f.jpg': 'ae7ab497bb66acdeabff761229d5887c8a10d99932d35fd42ef3819cffd36bb6',
  '78-66165gy-u_f.jpg': '934a524c2a21a293b4e1d1b1e8aa946757c5570ef1d04c23956e3c65c084e22d',
  '79-92368gy-u_f2.jpg': 'b2b6a553a5b2b528075bb980f67601d0617a40b7f5da8db774cf26c877858453',
};

async function loadRaster(filePath: string): Promise<BrandMarkRaster> {
  const bytes = new Uint8Array(await readFile(filePath));
  if (filePath.toLowerCase().endsWith('.png')) {
    const dec = await decodePngPixels(bytes);
    return { width: dec.width, height: dec.height, rgba: dec.data };
  }
  const dec = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 100 });
  return {
    width: dec.width,
    height: dec.height,
    rgba: new Uint8Array(dec.data.buffer, dec.data.byteOffset, dec.data.byteLength),
  };
}

async function readSetRasters(dir: string, files: readonly string[], overrideDir?: string) {
  return Promise.all(files.map(async name => {
    const useOverride = overrideDir && name !== '64-18-23364BLU_f.jpg' && existsSync(join(overrideDir, name));
    const chosenPath = useOverride ? join(overrideDir, name) : join(dir, name);
    return { name, raster: await loadRaster(chosenPath) };
  }));
}

async function buildNoCapabilityLook(): Promise<GeneralImageMethodDefinition> {
  const catalog = await localMethodCatalog();
  return {
    schema: 'general-image-method-v6',
    name: 'Parity Look Without Capabilities',
    purpose: 'Verify looks without capabilities remain byte-identical',
    appliesWhen: 'One whole product',
    excludes: 'Multiple products',
    guidance: '',
    parameters: [],
    referenceSlots: [],
    artifact: {
      kind: 'recipe',
      execution: 'device-local',
      capabilityRevision: catalog.revision,
      referenceProfileDigest: null,
      targetProfile: {
        width: 1000,
        height: 1000,
        background: '#ffffff',
        tone: { mode: 'preserve' },
        shadow: 'keep',
      },
      limits: catalog.limits,
      helpers: [
        { ...await localMethodIdentity('subject-evidence'), policy: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('frame-subject'), margin: 0.05 },
        { ...await localMethodIdentity('background-fill'), mode: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('shadow'), preserve: true },
      ],
      recipe: { id: 'parity', name: 'Parity', description: 'Parity', loop: 'product-cleanup', tags: [], steps: [{ type: 'fit-to-window' }] },
      checks: [
        { ...await localMethodIdentity('subject-position'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.05 },
        { ...await localMethodIdentity('subject-fill'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.05 },
        { ...await localMethodIdentity('background-evenness'), scope: 'background', unit: 'channel-rms', required: true, maximum: 6 },
        { ...await localMethodIdentity('background-residual'), scope: 'background', unit: 'channel-rms', required: true, maximum: 8 },
        { ...await localMethodIdentity('source-preservation'), scope: 'subject', unit: 'fraction', required: true, maximum: 0 },
        { ...await localMethodIdentity('output-size'), scope: 'output', unit: 'pixels', required: true },
      ],
      onCheckFailure: 'needs-check',
      maxEnlargement: 1.25,
      whenTooSmall: 'keep-size',
    },
  };
}

// Lockers and mailboxes are separate tests with their own budgets: each is one full runLocalMethod pass per real
// photo (inherently heavy), and a single shared 180 s budget timed out under machine load although both halves pass alone.
describe.skipIf(!SMB_ROOT)('Ruling 6: looks without capabilities remain byte-identical on real SMB photos', () => {
  let lookPromise = null as Promise<GeneralImageMethodDefinition> | null;
  const sharedLook = () => (lookPromise ??= buildNoCapabilityLook());

  const summarizeSet = async (
    label: string,
    items: readonly { readonly name: string; readonly raster: BrandMarkRaster }[],
    openSpy: ReturnType<typeof vi.fn>,
    pinnedDigests?: Readonly<Record<string, string>>,
  ) => {
    const look = await sharedLook();
    const markSet = learnBrandMarks(items.map(i => i.raster));
    let ready = 0;
    let needsCheck = 0;
    let pinnedMatched = 0;

    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx]!;
      const baseSource: LocalMethodSource = {
        width: item.raster.width,
        height: item.raster.height,
        rgba: item.raster.rgba,
        identity: item.name,
        revision: '1',
        decoder: 'test-srgb',
        orientation: 1,
        profile: 'srgb',
      };
      const markEvidence = await buildLocalMethodMarkEvidence(baseSource, markSet);
      const source: LocalMethodSource = { ...baseSource, markEvidence };

      const withOpts = await runLocalMethod(look, source, {}, undefined, {
        openCapabilitySandbox: openSpy,
      });
      expect(withOpts.receipt.capabilityVerdicts, `${label}/${item.name} no capabilityVerdicts`).toBeUndefined();
      expect(withOpts.receipt.capabilityMeasurements, `${label}/${item.name} no capabilityMeasurements`).toBeUndefined();

      const expectedDigest = pinnedDigests?.[item.name];
      if (expectedDigest || idx < 5) {
        const withoutOpts = await runLocalMethod(look, source);
        expect(withOpts.status, `${label}/${item.name} status`).toBe(withoutOpts.status);
        expect(withOpts.receipt.failures, `${label}/${item.name} failures`).toEqual(withoutOpts.receipt.failures);
        expect(withOpts.receipt.maskDigest, `${label}/${item.name} maskDigest`).toBe(withoutOpts.receipt.maskDigest);
        expect(withOpts.receipt.outputPixelDigest, `${label}/${item.name} outputPixelDigest`).toBe(withoutOpts.receipt.outputPixelDigest);
        expect(withOpts.receipt.planDigest, `${label}/${item.name} planDigest`).toBe(withoutOpts.receipt.planDigest);
        expect(withoutOpts.receipt.capabilityVerdicts).toBeUndefined();
        expect(withoutOpts.receipt.capabilityMeasurements).toBeUndefined();
      }

      if (withOpts.status === 'checks-passed') ready++;
      else needsCheck++;

      if (expectedDigest) {
        expect(withOpts.status, `${label}/${item.name} pinned status`).toBe('checks-passed');
        expect(withOpts.receipt.outputPixelDigest, `${label}/${item.name} pinned main digest`).toBe(expectedDigest);
        pinnedMatched++;
      }
    }

    if (pinnedDigests) {
      expect(pinnedMatched).toBe(Object.keys(pinnedDigests).length);
    }
    expect(openSpy).not.toHaveBeenCalled();
    expect(ready + needsCheck).toBe(items.length);
    // Log exact counts so test output records real-photo parity numbers.
    console.info(
      `[capability-parity] ${label}=${items.length} (ready=${ready}, needs-check=${needsCheck}`
      + `${pinnedDigests ? `, pinned-main=${pinnedMatched}/${Object.keys(pinnedDigests).length}` : ''}), sandboxOpens=0`,
    );
  };

  it('matches pinned main output digests and runs all real SMB lockers with zero capability invocation or receipt drift', async () => {
    const lockers = await readSetRasters(join(SMB_ROOT!, 'lockers'),
      await readSmbLockerPhotoNames(SMB_ROOT!), join(SMB_ROOT!, 'lockers-1000'));
    expect(lockers.length).toBeGreaterThan(0);
    await summarizeSet('lockers', lockers, vi.fn(), EXPECTED_MAIN_LOCKER_DIGESTS);
  }, 180_000);

  it('runs all real SMB mailboxes with zero capability invocation or receipt drift', async () => {
    const mailboxes = await readSetRasters(join(SMB_ROOT!, 'mailboxes'), smbMailboxPhotoNames);
    expect(mailboxes.length).toBeGreaterThan(0);
    await summarizeSet('mailboxes', mailboxes, vi.fn());
  }, 180_000);
});
